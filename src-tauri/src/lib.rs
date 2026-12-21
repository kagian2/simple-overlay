mod bench;
mod obs;
mod recorder;
mod sensors;
mod tools;
mod winutil;

use sensors::{Catalog, Shared, Status};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};

/// What the last applied config changed, so saving only re-registers what differs.
#[derive(Default)]
struct Applied {
    monitor: Option<i64>,
    hotkeys: Option<String>,
    capture_hidden: Option<bool>,
    obs: Option<(bool, u16)>,
    obs_server: Option<obs::ObsServer>,
    obs_error: Option<String>,
    lhm_auto: Option<bool>,
}

struct AppState {
    shared: Arc<Shared>,
    applied: Mutex<Applied>,
    bench: bench::Bench,
}

#[derive(Serialize)]
struct MonitorInfo {
    index: usize,
    name: String,
    width: f64,
    height: f64,
    scale: f64,
    primary: bool,
}

#[derive(Serialize, Clone)]
struct RecordingEvent {
    active: bool,
    summary: Option<recorder::Summary>,
}

fn config_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("config.json"))
}

// ---------- overlay window ----------

fn place_overlay(app: &AppHandle, index: i64) {
    let Some(w) = app.get_webview_window("overlay") else { return };
    let mons = app.available_monitors().unwrap_or_default();
    let mon = usize::try_from(index)
        .ok()
        .and_then(|i| mons.get(i).cloned())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = mon {
        let p = m.position();
        let s = m.size();
        let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
        let _ = w.set_size(PhysicalSize::new(s.width, s.height));
    }
}

fn set_overlay_visible_inner(app: &AppHandle, visible: bool) {
    if let Some(w) = app.get_webview_window("overlay") {
        if visible {
            let _ = w.show();
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(true);
        } else {
            let _ = w.hide();
        }
    }
}

fn overlay_visible(app: &AppHandle) -> bool {
    app.get_webview_window("overlay").and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

fn toggle_overlay(app: &AppHandle) {
    let v = !overlay_visible(app);
    set_overlay_visible_inner(app, v);
    let _ = app.emit("overlay-visible", v);
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// ---------- recording ----------

fn start_recording_inner(app: &AppHandle, shared: &Shared) -> Result<(), String> {
    let mut rec = shared.recording.lock().unwrap();
    if rec.is_some() {
        return Ok(());
    }
    *rec = Some(recorder::Session::start(shared.rec_dir.clone()).map_err(|e| e.to_string())?);
    let _ = app.emit("recording", RecordingEvent { active: true, summary: None });
    Ok(())
}

fn stop_recording_inner(app: &AppHandle, shared: &Shared) -> Option<recorder::Summary> {
    let session = shared.recording.lock().unwrap().take()?;
    let summary = session.finish();
    let _ = app.emit("recording", RecordingEvent { active: false, summary: Some(summary.clone()) });
    Some(summary)
}

fn toggle_recording(app: &AppHandle) {
    let shared = app.state::<AppState>().shared.clone();
    if shared.is_recording() {
        stop_recording_inner(app, &shared);
    } else {
        let _ = start_recording_inner(app, &shared);
    }
}

// ---------- hotkeys ----------

fn register_hotkeys(app: &AppHandle, keys: &[(String, &'static str)]) -> Vec<String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut errors = Vec::new();
    for (combo, action) in keys {
        if combo.trim().is_empty() {
            continue;
        }
        let action = *action;
        let res = gs.on_shortcut(combo.as_str(), move |app, _sc, ev| {
            if ev.state == ShortcutState::Pressed {
                match action {
                    "toggle-overlay" => toggle_overlay(app),
                    "toggle-recording" => toggle_recording(app),
                    other => {
                        let _ = app.emit("hotkey", other);
                    }
                }
            }
        });
        if let Err(e) = res {
            errors.push(format!("{combo}: {e}"));
        }
    }
    errors
}

/// Applies the parts of the editor's config that the backend owns.
fn apply_config(app: &AppHandle, state: &AppState, json: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
        return vec!["Config is not valid JSON".into()];
    };
    {
        let mut s = state.shared.settings.lock().unwrap();
        s.sample_ms = v["sampleMs"].as_u64().unwrap_or(500);
        s.presentmon_path = v["presentmonPath"].as_str().unwrap_or("").to_string();
    }
    state
        .shared
        .close_to_tray
        .store(v["closeToTray"].as_bool().unwrap_or(true), Ordering::Relaxed);

    *state.shared.config_json.lock().unwrap() = json.to_string();
    let mut applied = state.applied.lock().unwrap();

    // Invisible to OBS, Discord and screenshots, still visible on the monitor.
    let hide = v["hideFromCapture"].as_bool().unwrap_or(false);
    if applied.capture_hidden != Some(hide) {
        applied.capture_hidden = Some(hide);
        if let Some(w) = app.get_webview_window("overlay") {
            let _ = w.set_content_protected(hide);
        }
    }

    let obs_on = v["obsEnabled"].as_bool().unwrap_or(false);
    let port = v["obsPort"].as_u64().unwrap_or(4477).clamp(1024, 65535) as u16;
    if applied.obs != Some((obs_on, port)) {
        applied.obs = Some((obs_on, port));
        applied.obs_server = None;
        applied.obs_error = None;
        if obs_on {
            match obs::start(app.clone(), state.shared.clone(), port) {
                Ok(s) => applied.obs_server = Some(s),
                Err(e) => applied.obs_error = Some(e),
            }
        }
    }

    let lhm_auto = v["lhmAutoStart"].as_bool().unwrap_or(true);
    if applied.lhm_auto != Some(lhm_auto) {
        applied.lhm_auto = Some(lhm_auto);
        if lhm_auto {
            maybe_start_lhm(app, &state.shared);
        }
    }

    let monitor = v["monitor"].as_i64().unwrap_or(-1);
    if applied.monitor != Some(monitor) {
        applied.monitor = Some(monitor);
        place_overlay(app, monitor);
    }
    let visible = v["overlayVisible"].as_bool().unwrap_or(true);
    if visible != overlay_visible(app) {
        set_overlay_visible_inner(app, visible);
    }

    let hold = winutil::vk_from_name(v["crosshairHoldKey"].as_str().unwrap_or(""));
    state.shared.hold_vk.store(hold, Ordering::Relaxed);

    let hk = &v["hotkeys"];
    let keys = vec![
        (hk["nextCrosshair"].as_str().unwrap_or("").to_string(), "next-crosshair"),
        (hk["toggleOverlay"].as_str().unwrap_or("").to_string(), "toggle-overlay"),
        (hk["nextLayout"].as_str().unwrap_or("").to_string(), "next-layout"),
        (hk["toggleRecording"].as_str().unwrap_or("").to_string(), "toggle-recording"),
        (hk["toggleCrosshair"].as_str().unwrap_or("").to_string(), "toggle-crosshair"),
    ];
    let sig = format!("{keys:?}");
    if applied.hotkeys.as_deref() != Some(sig.as_str()) {
        applied.hotkeys = Some(sig);
        return register_hotkeys(app, &keys);
    }
    Vec::new()
}

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_default()
}

/// Starts LibreHardwareMonitor if it's installed and not already running.
fn maybe_start_lhm(app: &AppHandle, shared: &Arc<Shared>) {
    let data = data_dir(app);
    let shared = shared.clone();
    std::thread::spawn(move || {
        let Some(exe) = tools::lhm_exe(&data) else { return };
        if tools::lhm_running() {
            // An LHM started before this version has its web server off; restart it if we can.
            std::thread::sleep(std::time::Duration::from_secs(3));
            if !tools::lhm_serving() && tools::restart_lhm(&exe).is_ok() {
                shared.started_lhm.store(true, Ordering::Relaxed);
            }
            return;
        }
        if tools::start_lhm(&exe).is_ok() {
            shared.started_lhm.store(true, Ordering::Relaxed);
        }
    });
}

// ---------- crosshair hold key ----------

/// Watches one key or mouse button (for example right mouse to aim) without taking it away
/// from the game, and tells the overlay when it goes down or up.
fn spawn_hold_watcher(app: AppHandle, shared: Arc<Shared>) {
    std::thread::spawn(move || {
        let mut down = false;
        loop {
            let vk = shared.hold_vk.load(Ordering::Relaxed);
            let now = vk != 0 && winutil::key_down(vk);
            if now != down {
                down = now;
                let _ = app.emit("crosshair-hold", down);
            }
            std::thread::sleep(std::time::Duration::from_millis(if vk == 0 { 250 } else { 12 }));
        }
    });
}

// ---------- benchmark ----------

#[tauri::command]
fn bench_start(state: State<'_, AppState>, cpu_threads: usize, mem_pct: f64) -> Result<(), String> {
    state.bench.start(cpu_threads, mem_pct)
}

#[tauri::command]
fn bench_stop(state: State<'_, AppState>) -> bench::BenchStatus {
    *state.shared.bench_fps.lock().unwrap() = None;
    state.bench.stop()
}

#[tauri::command]
fn bench_status(state: State<'_, AppState>) -> bench::BenchStatus {
    state.bench.status()
}

/// Opens the 3D test window. It runs without vsync or a frame cap so the score reflects
/// what the card can do, which needs its own WebView2 profile.
#[tauri::command]
async fn bench_open_gpu(app: AppHandle, params: serde_json::Value, width: f64, height: f64, fullscreen: bool) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("bench") {
        let _ = w.destroy();
    }
    let init = format!("window.__BENCH = {};", params);
    let w = WebviewWindowBuilder::new(&app, "bench", WebviewUrl::App("bench.html".into()))
        .title("simple overlay benchmark")
        .inner_size(width.max(320.0), height.max(240.0))
        .fullscreen(fullscreen)
        .resizable(true)
        .focused(true)
        .center()
        .initialization_script(&init)
        .data_directory(data_dir(&app).join("bench-webview"))
        .additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-gpu-vsync --disable-frame-rate-limit",
        )
        .build()
        .map_err(|e| e.to_string())?;
    let a = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            *a.state::<AppState>().shared.bench_fps.lock().unwrap() = None;
            let _ = a.emit("bench-gpu-closed", ());
        }
    });
    Ok(())
}

#[tauri::command]
fn bench_close_gpu(app: AppHandle) {
    if let Some(w) = app.get_webview_window("bench") {
        let _ = w.close();
    }
}

/// The test window reports its frame rate so the overlay can show it like a game's.
#[tauri::command]
fn bench_fps(state: State<'_, AppState>, fps: f64, frametime: f64) {
    *state.shared.bench_fps.lock().unwrap() = Some((std::time::Instant::now(), fps, frametime));
}

// ---------- commands ----------

#[derive(Serialize)]
struct LhmStatus {
    installed: bool,
    running: bool,
    serving: bool,
}

#[tauri::command]
async fn lhm_status(app: AppHandle) -> LhmStatus {
    let data = data_dir(&app);
    tauri::async_runtime::spawn_blocking(move || LhmStatus {
        installed: tools::lhm_exe(&data).is_some(),
        running: tools::lhm_running(),
        serving: tools::lhm_serving(),
    })
    .await
    .unwrap_or(LhmStatus { installed: false, running: false, serving: false })
}

/// Downloads, installs and starts LibreHardwareMonitor.
#[tauri::command]
async fn install_lhm(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let data = data_dir(&app);
    let shared = state.shared.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let exe = tools::install_lhm(&data)?;
        tools::start_lhm(&exe)?;
        shared.started_lhm.store(true, Ordering::Relaxed);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn start_lhm(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let data = data_dir(&app);
    let exe = tools::lhm_exe(&data).ok_or("LibreHardwareMonitor isn't installed yet")?;
    let shared = state.shared.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        // Also used to restart an LHM whose web server is off.
        tools::restart_lhm(&exe)?;
        shared.started_lhm.store(true, Ordering::Relaxed);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_processes() -> Vec<tools::ProcInfo> {
    tauri::async_runtime::spawn_blocking(tools::list_processes).await.unwrap_or_default()
}

#[tauri::command]
async fn check_update() -> Result<Option<tools::UpdateInfo>, String> {
    tauri::async_runtime::spawn_blocking(tools::check_update).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn install_update(app: AppHandle, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || tools::download_and_run_installer(&url))
        .await
        .map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}

#[derive(Serialize)]
struct ObsStatus {
    running: bool,
    url: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn obs_status(state: State<AppState>) -> ObsStatus {
    let a = state.applied.lock().unwrap();
    ObsStatus {
        running: a.obs_server.is_some(),
        url: a.obs_server.as_ref().map(|s| format!("http://127.0.0.1:{}/", s.port)),
        error: a.obs_error.clone(),
    }
}

#[tauri::command]
fn load_config(app: AppHandle) -> Option<String> {
    std::fs::read_to_string(config_path(&app)?).ok()
}

/// Saves the config, applies backend settings, and forwards it to the overlay window.
/// Returns hotkey registration errors, if any.
#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, json: String) -> Result<Vec<String>, String> {
    let path = config_path(&app).ok_or("No config folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, &json).map_err(|e| e.to_string())?;
    let errors = apply_config(&app, &state, &json);
    let _ = app.emit_to("overlay", "config", &json);
    Ok(errors)
}

#[tauri::command]
fn get_catalog(state: State<AppState>) -> Catalog {
    state.shared.catalog.lock().unwrap().clone()
}

#[tauri::command]
fn get_status(state: State<AppState>) -> Status {
    state.shared.status.lock().unwrap().clone()
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<MonitorInfo> {
    let primary = app.primary_monitor().ok().flatten().map(|m| *m.position());
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(i, m)| MonitorInfo {
            index: i,
            name: m.name().cloned().unwrap_or_else(|| format!("Display {}", i + 1)),
            width: m.size().width as f64 / m.scale_factor(),
            height: m.size().height as f64 / m.scale_factor(),
            scale: m.scale_factor(),
            primary: primary == Some(*m.position()),
        })
        .collect()
}

#[tauri::command]
fn set_overlay_visible(app: AppHandle, visible: bool) {
    set_overlay_visible_inner(&app, visible);
}

#[tauri::command]
fn start_recording(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    start_recording_inner(&app, &state.shared)
}

#[tauri::command]
fn stop_recording(app: AppHandle, state: State<AppState>) -> Option<recorder::Summary> {
    stop_recording_inner(&app, &state.shared)
}

#[tauri::command]
fn list_recordings(state: State<AppState>) -> Vec<recorder::Summary> {
    recorder::list(&state.shared.rec_dir)
}

#[tauri::command]
fn recordings_dir(state: State<AppState>) -> String {
    let _ = std::fs::create_dir_all(&state.shared.rec_dir);
    state.shared.rec_dir.to_string_lossy().into_owned()
}

#[tauri::command]
fn delete_recording(csv: String) -> Result<(), String> {
    let p = PathBuf::from(&csv);
    let _ = std::fs::remove_file(p.with_extension("json"));
    std::fs::remove_file(&p).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(path, contents).map_err(|e| e.to_string())
}

#[tauri::command]
fn relaunch_admin(app: AppHandle) -> bool {
    let ok = winutil::relaunch_as_admin();
    if ok {
        app.exit(0);
    }
    ok
}

/// Downloads the PresentMon console app from its official GitHub releases.
#[tauri::command]
async fn download_presentmon(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("presentmon");
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let client = reqwest::blocking::Client::builder()
            .user_agent("simple-overlay")
            .build()
            .map_err(|e| e.to_string())?;
        let releases: serde_json::Value = client
            .get("https://api.github.com/repos/GameTechDev/PresentMon/releases?per_page=30")
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("Can't reach GitHub: {e}"))?
            .json()
            .map_err(|e| e.to_string())?;
        let url = releases
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| !r["prerelease"].as_bool().unwrap_or(false))
            .flat_map(|r| r["assets"].as_array().cloned().unwrap_or_default())
            .find_map(|a| {
                let name = a["name"].as_str()?.to_string();
                let lower = name.to_lowercase();
                (lower.starts_with("presentmon-") && lower.ends_with("-x64.exe"))
                    .then(|| a["browser_download_url"].as_str().map(String::from))
                    .flatten()
            })
            .ok_or("No PresentMon console download found in the latest releases")?;
        let bytes = client
            .get(&url)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes())
            .map_err(|e| format!("Download failed: {e}"))?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let out = dir.join("PresentMon.exe");
        std::fs::write(&out, &bytes).map_err(|e| e.to_string())?;
        Ok(out.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- app ----------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let minimized = std::env::args().any(|a| a == "--minimized");

    // When this instance runs as administrator, Windows blocks messages from a
    // normal-rights second launch, so double-clicking the exe again did nothing.
    // Let the single-instance "show yourself" message (WM_COPYDATA) through.
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{ChangeWindowMessageFilter, MSGFLT_ADD, WM_COPYDATA};
        let _ = ChangeWindowMessageFilter(WM_COPYDATA, MSGFLT_ADD);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let handle = app.handle().clone();
            let data = app.path().app_data_dir()?;
            let exe_dir = std::env::current_exe()?.parent().map(PathBuf::from).unwrap_or_default();
            let shared = Arc::new(Shared::new(
                data.join("recordings"),
                vec![exe_dir, data.join("presentmon")],
            ));
            app.manage(AppState { shared: shared.clone(), applied: Mutex::new(Applied::default()), bench: bench::Bench::default() });
            spawn_hold_watcher(handle.clone(), shared.clone());

            // Overlay: a transparent, click-through, always-on-top window over one monitor.
            let overlay = WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("overlay.html".into()))
                .title("simple overlay")
                .transparent(true)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .shadow(false)
                .focused(false)
                .visible(false)
                .build()?;
            let _ = overlay.set_ignore_cursor_events(true);

            let state = app.state::<AppState>();
            match load_config(handle.clone()) {
                Some(json) => {
                    apply_config(&handle, &state, &json);
                }
                None => {
                    place_overlay(&handle, -1);
                    set_overlay_visible_inner(&handle, true);
                }
            }

            // Some games grab topmost when they take focus; keep re-asserting it.
            let h2 = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                if let Some(w) = h2.get_webview_window("overlay") {
                    if w.is_visible().unwrap_or(false) {
                        let _ = w.set_always_on_top(true);
                    }
                }
            });

            // Tray.
            let open = MenuItem::with_id(app, "open", "Open simple overlay", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle", "Show or hide overlay", true, None::<&str>)?;
            let rec = MenuItem::with_id(app, "record", "Start or stop recording", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &toggle, &rec, &sep, &quit])?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().cloned().expect("icon"))
                .tooltip("simple overlay")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "toggle" => toggle_overlay(app),
                    "record" => toggle_recording(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            if let Some(main) = app.get_webview_window("main") {
                if !minimized {
                    let _ = main.show();
                }
                let s2 = shared.clone();
                let main2 = main.clone();
                main.on_window_event(move |e| {
                    if let WindowEvent::CloseRequested { api, .. } = e {
                        if s2.close_to_tray.load(Ordering::Relaxed) {
                            api.prevent_close();
                            let _ = main2.hide();
                        } else {
                            main2.app_handle().exit(0);
                        }
                    }
                });
            }

            sensors::spawn(handle, shared);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            get_catalog,
            get_status,
            list_monitors,
            set_overlay_visible,
            start_recording,
            stop_recording,
            list_recordings,
            recordings_dir,
            delete_recording,
            read_text,
            write_text,
            relaunch_admin,
            download_presentmon,
            lhm_status,
            install_lhm,
            start_lhm,
            list_processes,
            check_update,
            install_update,
            obs_status,
            bench_start,
            bench_stop,
            bench_status,
            bench_open_gpu,
            bench_close_gpu,
            bench_fps,
        ])
        .build(tauri::generate_context!())
        .expect("error while building simple overlay")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                let state = app.state::<AppState>();
                stop_recording_inner(app, &state.shared);
                state.bench.stop();
                // Close LHM if we started it (only possible when we run elevated too).
                if state.shared.started_lhm.load(Ordering::Relaxed) {
                    tools::kill_lhm();
                }
            }
        });
}
