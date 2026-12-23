mod bench;
mod elevate;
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

/// The overlay window covers only the area its widgets use, not the whole monitor: a
/// full-screen transparent layer costs the GPU on every game frame. The page reports that
/// area (in CSS pixels from the monitor's top-left); empty means nothing to draw.
#[derive(Clone, Copy, Default)]
struct Region {
    known: bool,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

static REGION: Mutex<Region> = Mutex::new(Region { known: false, x: 0.0, y: 0.0, w: 0.0, h: 0.0 });
static WANT_VISIBLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static SCREEN: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

/// The monitor size in CSS pixels, as the overlay page lays out widgets.
fn monitor_logical(app: &AppHandle, index: i64) -> Option<(f64, f64, i32, i32, f64)> {
    let mons = app.available_monitors().unwrap_or_default();
    let m = usize::try_from(index)
        .ok()
        .and_then(|i| mons.get(i).cloned())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let sf = m.scale_factor();
    let (p, s) = (m.position(), m.size());
    Some((s.width as f64 / sf, s.height as f64 / sf, p.x, p.y, sf))
}

fn place_overlay(app: &AppHandle, _index: i64) {
    refit_overlay(app);
}

/// Moves and sizes the overlay onto its widgets, shows or hides it, and tells the page when
/// the monitor changed size (a game switching resolution). Returns true if anything moved.
fn refit_overlay(app: &AppHandle) -> bool {
    let index = app.state::<AppState>().applied.lock().unwrap().monitor.unwrap_or(-1);
    let (Some(w), Some((lw, lh, mx, my, sf))) = (app.get_webview_window("overlay"), monitor_logical(app, index)) else {
        return false;
    };
    {
        let mut screen = SCREEN.lock().unwrap();
        if (screen.0 - lw).abs() > 0.5 || (screen.1 - lh).abs() > 0.5 {
            *screen = (lw, lh);
            let _ = app.emit_to("overlay", "overlay-screen", (lw, lh));
        }
    }
    let r = *REGION.lock().unwrap();
    let (rx, ry, rw, rh) = if r.known { (r.x, r.y, r.w, r.h) } else { (0.0, 0.0, lw, lh) };
    let empty = rw < 1.0 || rh < 1.0;
    let visible = w.is_visible().unwrap_or(false);
    if empty || !WANT_VISIBLE.load(Ordering::Relaxed) {
        if visible {
            let _ = w.hide();
        }
        return false;
    }
    let x = mx + (rx * sf).floor() as i32;
    let y = my + (ry * sf).floor() as i32;
    let width = ((rw * sf).ceil() as u32).max(1);
    let height = ((rh * sf).ceil() as u32).max(1);
    let fits = w.outer_position().ok().map(|p| p.x == x && p.y == y).unwrap_or(false)
        && w.outer_size().ok().map(|s| s.width == width && s.height == height).unwrap_or(false);
    if !fits {
        let _ = w.set_size(PhysicalSize::new(width, height));
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    if !visible {
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_ignore_cursor_events(true);
    }
    !fits || !visible
}

/// WebView2 keeps drawing in a hidden or minimized window (a crosshair effect animating
/// in the hidden overlay cost a third of a CPU core). Tell each webview whether anyone can
/// see it, so it stops painting, animating and running timers at full rate when not.
fn sync_rendering(app: &AppHandle) {
    static LAST: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::new());
    for (label, w) in app.webview_windows() {
        let shown = w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false);
        let mut last = LAST.lock().unwrap();
        match last.iter_mut().find(|(l, _)| *l == label) {
            Some((_, s)) if *s == shown => continue,
            Some((_, s)) => *s = shown,
            None => last.push((label.clone(), shown)),
        }
        drop(last);
        let _ = w.with_webview(move |pw| unsafe {
            let _ = pw.controller().SetIsVisible(shown);
        });
    }
}

fn set_overlay_visible_inner(app: &AppHandle, visible: bool) {
    WANT_VISIBLE.store(visible, Ordering::Relaxed);
    refit_overlay(app);
}

fn overlay_visible(_app: &AppHandle) -> bool {
    WANT_VISIBLE.load(Ordering::Relaxed)
}

#[tauri::command]
fn overlay_region(app: AppHandle, x: f64, y: f64, w: f64, h: f64) {
    *REGION.lock().unwrap() = Region { known: true, x, y, w, h };
    refit_overlay(&app);
}

#[tauri::command]
fn overlay_screen(app: AppHandle) -> (f64, f64) {
    let index = app.state::<AppState>().applied.lock().unwrap().monitor.unwrap_or(-1);
    monitor_logical(&app, index).map(|m| (m.0, m.1)).unwrap_or((1920.0, 1080.0))
}
fn toggle_overlay(app: &AppHandle) {
    let v = !overlay_visible(app);
    set_overlay_visible_inner(app, v);
    let _ = app.emit("overlay-visible", v);
    mutate_config(app, |c| c["overlayVisible"] = serde_json::Value::Bool(v));
}

/// Changes the saved config from the backend (hotkeys), so they work with the editor
/// closed. Open windows get the new config.
fn mutate_config(app: &AppHandle, f: impl FnOnce(&mut serde_json::Value)) {
    let Some(path) = config_path(app) else { return };
    let Some(mut v) = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) else {
        return;
    };
    f(&mut v);
    let json = v.to_string();
    if std::fs::write(&path, &json).is_err() {
        return;
    }
    let state = app.state::<AppState>();
    apply_config(app, &state, &json);
    let _ = app.emit("config", &json);
    let _ = app.emit_to("main", "config-external", &json);
}

fn crosshair_widgets(c: &mut serde_json::Value) -> Vec<&mut serde_json::Value> {
    let mut out = Vec::new();
    if let Some(layouts) = c["layouts"].as_array_mut() {
        for l in layouts {
            if let Some(ws) = l["widgets"].as_array_mut() {
                out.extend(ws.iter_mut().filter(|w| w["kind"] == "crosshair"));
            }
        }
    }
    out
}

fn run_hotkey(app: &AppHandle, action: &str) {
    match action {
        "toggle-crosshair" => mutate_config(app, |c| {
            let mut all = crosshair_widgets(c);
            let show = all.iter().all(|w| w["hidden"].as_bool().unwrap_or(false));
            for w in all.iter_mut() {
                w["hidden"] = serde_json::Value::Bool(!show);
            }
        }),
        "next-crosshair" => mutate_config(app, |c| {
            let lib: Vec<serde_json::Value> = c["crosshairs"].as_array().cloned().unwrap_or_default();
            if lib.is_empty() {
                return;
            }
            let mut all = crosshair_widgets(c);
            let cur = all.first().map(|w| w["crosshair"].clone()).unwrap_or_default();
            let next = lib.iter().position(|s| s["c"] == cur).map(|i| (i + 1) % lib.len()).unwrap_or(0);
            for w in all.iter_mut() {
                w["crosshair"] = lib[next]["c"].clone();
                w["hidden"] = serde_json::Value::Bool(false);
            }
        }),
        "next-layout" => mutate_config(app, |c| {
            let ids: Vec<String> = c["layouts"]
                .as_array()
                .map(|ls| ls.iter().filter_map(|l| l["id"].as_str().map(String::from)).collect())
                .unwrap_or_default();
            if ids.is_empty() {
                return;
            }
            let cur = c["activeLayoutId"].as_str().unwrap_or("");
            let i = ids.iter().position(|id| id == cur).map(|i| (i + 1) % ids.len()).unwrap_or(0);
            c["activeLayoutId"] = serde_json::Value::String(ids[i].clone());
        }),
        _ => {}
    }
}

/// The editor only exists while it's open: closing it to the tray destroys its webview
/// (about 150 MB), and opening it again builds a new one.
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else { return };
    let Ok(w) = WebviewWindowBuilder::from_config(app, &cfg).and_then(|b| b.build()) else { return };
    let close_to_tray = app.state::<AppState>().shared.clone();
    let w2 = w.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { api, .. } = e {
            if close_to_tray.close_to_tray.load(Ordering::Relaxed) {
                api.prevent_close();
                let _ = w2.hide();
                // Give a pending settings save a moment, then free the webview.
                let w3 = w2.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    if !w3.is_visible().unwrap_or(true) {
                        let _ = w3.destroy();
                    }
                });
            } else {
                w2.app_handle().exit(0);
            }
        }
    });
    let _ = w.show();
    let _ = w.set_focus();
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
                    other => run_hotkey(app, other),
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
        // Everything the sensors need, fetched once: PawnIO (CPU temperature driver),
        // LibreHardwareMonitor, then PresentMon for FPS.
        if winutil::is_elevated() && !tools::pawnio_installed() {
            let _ = tools::install_pawnio();
        }
        let exe = match tools::lhm_exe(&data) {
            Some(e) => e,
            None => match tools::install_lhm(&data) {
                Ok(e) => e,
                Err(_) => return,
            },
        };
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

// ---------- stats window ----------

/// Where the stats window was and whether it stays on top, kept between runs.
#[derive(Serialize, serde::Deserialize, Clone, Copy, Default)]
struct PopoutPlace {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    maximized: bool,
    pinned: bool,
}

static POPOUT: Mutex<Option<PopoutPlace>> = Mutex::new(None);

fn popout_file(app: &AppHandle) -> PathBuf {
    data_dir(app).join("popout.json")
}

fn popout_saved(app: &AppHandle) -> Option<PopoutPlace> {
    if let Some(p) = *POPOUT.lock().unwrap() {
        return Some(p);
    }
    let p = std::fs::read_to_string(popout_file(app)).ok().and_then(|s| serde_json::from_str::<PopoutPlace>(&s).ok());
    *POPOUT.lock().unwrap() = p;
    p
}

fn popout_save(app: &AppHandle) {
    if let Some(p) = *POPOUT.lock().unwrap() {
        let _ = std::fs::create_dir_all(data_dir(app));
        let _ = std::fs::write(popout_file(app), serde_json::to_string(&p).unwrap_or_default());
    }
}

fn popout_track(w: &tauri::WebviewWindow) {
    let maximized = w.is_maximized().unwrap_or(false);
    let mut g = POPOUT.lock().unwrap();
    let mut p = g.unwrap_or_default();
    p.maximized = maximized;
    if !maximized && !w.is_minimized().unwrap_or(false) {
        if let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) {
            p.x = pos.x;
            p.y = pos.y;
            p.w = size.width;
            p.h = size.height;
        }
    }
    *g = Some(p);
}

/// Opens the stats window where it was last, or brings it forward.
fn open_popout_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("popout") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let saved = popout_saved(app);
    let mut b = WebviewWindowBuilder::new(app, "popout", WebviewUrl::App("popout.html".into()))
        .title("simple overlay stats")
        .inner_size(1100.0, 760.0)
        .min_inner_size(360.0, 280.0)
        .resizable(true)
        .visible(false);
    if let Some(i) = app.default_window_icon().cloned() {
        b = b.icon(i).map_err(|e| e.to_string())?;
    }
    let w = b.build().map_err(|e| e.to_string())?;
    match saved {
        // Only restore if that spot is still on a connected monitor.
        Some(p) if p.w > 0 && on_some_monitor(app, p.x + 40, p.y + 20) => {
            let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
            let _ = w.set_size(PhysicalSize::new(p.w, p.h));
            if p.maximized {
                let _ = w.maximize();
            }
        }
        _ => {
            let _ = w.center();
        }
    }
    if saved.map(|p| p.pinned).unwrap_or(false) {
        let _ = w.set_always_on_top(true);
    }
    let _ = w.show();
    let a = app.clone();
    let w2 = w.clone();
    w.on_window_event(move |e| match e {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => popout_track(&w2),
        WindowEvent::Destroyed => popout_save(&a),
        _ => {}
    });
    Ok(())
}

fn on_some_monitor(app: &AppHandle, x: i32, y: i32) -> bool {
    app.available_monitors().unwrap_or_default().iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        x >= p.x && y >= p.y && x < p.x + s.width as i32 && y < p.y + s.height as i32
    })
}

#[tauri::command]
async fn open_popout(app: AppHandle) -> Result<(), String> {
    open_popout_inner(&app)
}

#[tauri::command]
fn popout_pinned(app: AppHandle) -> bool {
    popout_saved(&app).map(|p| p.pinned).unwrap_or(false)
}

#[tauri::command]
fn popout_pin(app: AppHandle, on: bool) {
    if let Some(w) = app.get_webview_window("popout") {
        let _ = w.set_always_on_top(on);
    }
    let mut g = POPOUT.lock().unwrap();
    let mut p = g.unwrap_or_default();
    p.pinned = on;
    *g = Some(p);
    drop(g);
    popout_save(&app);
}

// ---------- start with Windows ----------

/// Elevated: a sign-in scheduled task (Windows won't start elevated apps from the Run key).
/// Otherwise the normal Run key entry.
#[tauri::command]
fn autostart_get(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    elevate::logon_task_enabled() || app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn autostart_set(app: AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    if winutil::is_elevated() && elevate::wanted() {
        elevate::set_logon_task(on)?;
        let _ = al.disable();
        Ok(())
    } else {
        if !on {
            let _ = elevate::set_logon_task(false);
        }
        if on { al.enable() } else { al.disable() }.map_err(|e| e.to_string())
    }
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
    let _ = app.emit_to("popout", "config", &json);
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
    tauri::async_runtime::spawn_blocking(move || tools::fetch_presentmon(&dir))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- app ----------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let minimized = std::env::args().any(|a| a == "--minimized");

    // Sensors need administrator rights (CPU temperatures, FPS in some games). Hand over to
    // an elevated copy, through the scheduled task when it exists so there's no prompt.
    if elevate::relaunch_elevated_if_needed(minimized) {
        return;
    }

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
            {
                let pm_dir = data.join("presentmon");
                let pm_dirs = shared.pm_dirs.clone();
                let custom = shared.settings.lock().unwrap().presentmon_path.clone();
                std::thread::spawn(move || {
                    elevate::register_launch_task();
                    if sensors::locate_presentmon(&custom, &pm_dirs).is_none() {
                        let _ = tools::fetch_presentmon(&pm_dir);
                    }
                });
            }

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
                    let popout_on_start = serde_json::from_str::<serde_json::Value>(&json)
                        .map(|v| v["popoutOnStart"].as_bool().unwrap_or(false))
                        .unwrap_or(false);
                    if popout_on_start {
                        let _ = open_popout_inner(&handle);
                    }
                }
                None => {
                    place_overlay(&handle, -1);
                    set_overlay_visible_inner(&handle, true);
                }
            }

            // Follow display mode changes quickly; some games grab topmost when they take
            // focus, so re-assert it now and then (and right after a resize).
            let h2 = handle.clone();
            std::thread::spawn(move || {
                let mut tick = 0u32;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    tick = tick.wrapping_add(1);
                    sync_rendering(&h2);
                    let Some(w) = h2.get_webview_window("overlay") else { continue };
                    let moved = refit_overlay(&h2);
                    if !w.is_visible().unwrap_or(false) {
                        continue;
                    }
                    if moved || tick % 4 == 0 {
                        let _ = w.set_always_on_top(true);
                    }
                }
            });

            // Tray.
            let open = MenuItem::with_id(app, "open", "Open simple overlay", true, None::<&str>)?;
            let stats = MenuItem::with_id(app, "stats", "Open stats window", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle", "Show or hide overlay", true, None::<&str>)?;
            let rec = MenuItem::with_id(app, "record", "Start or stop recording", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &stats, &toggle, &rec, &sep, &quit])?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().cloned().expect("icon"))
                .tooltip("simple overlay")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "stats" => {
                        let _ = open_popout_inner(app);
                    }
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

            if !minimized {
                show_main(&handle);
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
            overlay_region,
            overlay_screen,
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
            autostart_get,
            autostart_set,
            bench_start,
            bench_stop,
            bench_status,
            bench_open_gpu,
            bench_close_gpu,
            open_popout,
            popout_pin,
            popout_pinned,
            bench_fps,
        ])
        .build(tauri::generate_context!())
        .expect("error while building simple overlay")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                let state = app.state::<AppState>();
                stop_recording_inner(app, &state.shared);
                state.bench.stop();
                popout_save(app);
                // Close LHM if we started it (only possible when we run elevated too).
                if state.shared.started_lhm.load(Ordering::Relaxed) {
                    tools::kill_lhm();
                }
            }
        });
}
