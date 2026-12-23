//! The sampler: one background thread that reads every provider on a fixed interval and
//! broadcasts a snapshot to all windows.

mod fps;
pub use fps::locate as locate_presentmon;
mod lhm;
pub use lhm::LHM_PORT;
mod nvidia;
mod pdh;
mod system;

use crate::recorder::Session;
use crate::winutil;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Clone)]
pub struct Settings {
    pub sample_ms: u64,
    pub presentmon_path: String,
}

#[derive(Serialize, Clone, Default)]
pub struct ExtraDef {
    pub id: String,
    pub name: String,
    pub unit: String,
    pub group: String,
}

/// Which sensor ids have produced data, plus names for ids the UI doesn't know
/// (everything LibreHardwareMonitor exposes).
#[derive(Serialize, Clone, Default)]
pub struct Catalog {
    pub available: Vec<String>,
    pub extra: Vec<ExtraDef>,
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    pub elevated: bool,
    pub presentmon: String,
    pub presentmon_path: Option<String>,
    pub nvidia: Option<String>,
    pub lhm: bool,
    pub battery: bool,
    pub recording: bool,
}

#[derive(Serialize, Clone)]
pub struct Snapshot {
    pub t: u64,
    pub v: BTreeMap<String, f64>,
    pub ft: Vec<f32>,
    pub fg: String,
}

pub struct Shared {
    pub settings: Mutex<Settings>,
    pub catalog: Mutex<Catalog>,
    pub status: Mutex<Status>,
    pub recording: Mutex<Option<Session>>,
    pub close_to_tray: AtomicBool,
    /// Raw config and latest snapshot as JSON, for the OBS browser source.
    pub config_json: Mutex<String>,
    pub snapshot_json: Mutex<String>,
    /// True when we launched LibreHardwareMonitor and should close it on exit.
    pub started_lhm: AtomicBool,
    /// Frame rate reported by the benchmark window: (when, fps, frametime ms).
    pub bench_fps: Mutex<Option<(Instant, f64, f64)>>,
    /// Virtual-key code of the crosshair hold key, 0 = off.
    pub hold_vk: AtomicU32,
    pub rec_dir: PathBuf,
    pub pm_dirs: Vec<PathBuf>,
}

impl Shared {
    pub fn new(rec_dir: PathBuf, pm_dirs: Vec<PathBuf>) -> Self {
        Self {
            settings: Mutex::new(Settings { sample_ms: 500, presentmon_path: String::new() }),
            catalog: Mutex::new(Catalog::default()),
            status: Mutex::new(Status { elevated: winutil::is_elevated(), ..Default::default() }),
            recording: Mutex::new(None),
            close_to_tray: AtomicBool::new(true),
            config_json: Mutex::new(String::new()),
            snapshot_json: Mutex::new(String::new()),
            started_lhm: AtomicBool::new(false),
            bench_fps: Mutex::new(None),
            hold_vk: AtomicU32::new(0),
            rec_dir,
            pm_dirs,
        }
    }
    pub fn is_recording(&self) -> bool {
        self.recording.lock().unwrap().is_some()
    }
    #[allow(dead_code)]
    pub fn close_to_tray(&self) -> bool {
        self.close_to_tray.load(Ordering::Relaxed)
    }
}

pub fn spawn(app: AppHandle, shared: Arc<Shared>) {
    std::thread::Builder::new()
        .name("sampler".into())
        .spawn(move || run(app, shared))
        .expect("sampler thread");
}

fn run(app: AppHandle, shared: Arc<Shared>) {
    let mut sys = system::SystemProvider::new();
    let mut pdh = pdh::Pdh::new();
    let nv = nvidia::Nvidia::new();
    let mut lhm = lhm::Lhm::new();
    let mut fps = fps::Fps::new();
    let own = std::process::id();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut extra_count = 0usize;

    {
        let mut st = shared.status.lock().unwrap();
        st.nvidia = nv.as_ref().map(|n| n.name.clone());
    }

    // Finding PresentMon means listing folders; do it every few seconds, not every sample.
    let mut pm_path: Option<std::path::PathBuf> = None;
    let mut pm_key = String::new();
    let mut pm_checked: Option<Instant> = None;

    loop {
        let t0 = Instant::now();
        let settings = shared.settings.lock().unwrap().clone();
        if pm_key != settings.presentmon_path || pm_checked.map(|t| t.elapsed() > Duration::from_secs(5)).unwrap_or(true) {
            pm_path = fps::locate(&settings.presentmon_path, &shared.pm_dirs);
            pm_key = settings.presentmon_path.clone();
            pm_checked = Some(Instant::now());
        }
        fps.set_exe(pm_path.clone());

        // Order matters: the first provider to report an id wins.
        let mut raw: Vec<(String, f64)> = Vec::with_capacity(128);
        if let Some(p) = pdh.as_mut() {
            p.sample(&mut raw);
        }
        sys.sample(&mut raw);
        if let Some(n) = &nv {
            n.sample(&mut raw);
        }
        lhm.sample(&mut raw);
        let battery = winutil::battery();
        if let Some((pct, charging)) = battery {
            raw.push(("battery_pct".into(), pct));
            raw.push(("battery_charging".into(), if charging { 1.0 } else { 0.0 }));
        }
        let (fg_pid, fg_exe) = winutil::foreground().unwrap_or((0, String::new()));
        let ft = fps.sample(fg_pid, own, &mut raw);

        // While the benchmark window is up, its frame rate is the one that matters.
        if let Some((at, f, ftm)) = *shared.bench_fps.lock().unwrap() {
            if at.elapsed() < Duration::from_millis(1500) {
                raw.retain(|(k, _)| !matches!(k.as_str(), "fps" | "frametime" | "fps_low1" | "fps_low01"));
                raw.insert(0, ("fps".into(), f));
                raw.insert(0, ("frametime".into(), ftm));
            }
        }

        let mut v: BTreeMap<String, f64> = BTreeMap::new();
        for (k, x) in raw {
            if x.is_finite() {
                v.entry(k).or_insert(x);
            }
        }
        if let Some(x) = v.remove("cpu_usage_sys") {
            v.entry("cpu_usage".into()).or_insert(x);
        }

        // Catalog: grows as sensors appear; never shrinks during a session.
        let before = seen.len();
        seen.extend(v.keys().cloned());
        let extras = lhm.defs();
        if seen.len() != before || extras.len() != extra_count {
            extra_count = extras.len();
            let cat = Catalog { available: seen.iter().cloned().collect(), extra: extras };
            *shared.catalog.lock().unwrap() = cat.clone();
            let _ = app.emit("catalog", cat);
        }

        if let Some(s) = shared.recording.lock().unwrap().as_mut() {
            s.push(&v, &ft, &fg_exe);
        }

        {
            let mut st = shared.status.lock().unwrap();
            st.presentmon = fps.status.clone();
            st.presentmon_path = pm_path.as_ref().map(|p| p.to_string_lossy().into_owned());
            st.lhm = lhm.connected();
            st.battery = battery.is_some();
            st.recording = shared.is_recording();
        }

        let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        let snap = Snapshot { t, v, ft, fg: fg_exe };
        // Serialize once: the same text goes to the windows and to the OBS source.
        if let Ok(j) = serde_json::to_string(&snap) {
            if let Ok(raw) = serde_json::value::RawValue::from_string(j.clone()) {
                let _ = app.emit("snapshot", raw);
            }
            *shared.snapshot_json.lock().unwrap() = j;
        }

        let interval = Duration::from_millis(settings.sample_ms.clamp(100, 5000));
        let spent = t0.elapsed();
        std::thread::sleep(interval.saturating_sub(spent).max(Duration::from_millis(30)));
    }
}
