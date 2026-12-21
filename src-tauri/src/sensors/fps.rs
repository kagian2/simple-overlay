//! Framerate through PresentMon (Intel's ETW-based present tracker), run as a hidden child
//! process that streams CSV to stdout. Needs admin or the "Performance Log Users" group.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const SESSION: &str = "SimpleOverlay";

#[derive(Default)]
struct Feed {
    frames: Vec<(u32, f32)>,
    err: String,
}

pub struct Fps {
    feed: Arc<Mutex<Feed>>,
    child: Option<Child>,
    pub status: String,
    exe: Option<PathBuf>,
    last_spawn: Option<Instant>,
    target: u32,
    history: VecDeque<(Instant, f32)>,
    job: Option<crate::winutil::KillJob>,
}

impl Fps {
    pub fn new() -> Self {
        Self {
            job: crate::winutil::KillJob::new(),
            feed: Arc::new(Mutex::new(Feed::default())),
            child: None,
            status: "PresentMon not found".into(),
            exe: None,
            last_spawn: None,
            target: 0,
            history: VecDeque::new(),
        }
    }

    /// Point at a PresentMon exe (or None to stop). Restarts the capture if it changed.
    pub fn set_exe(&mut self, exe: Option<PathBuf>) {
        if self.exe == exe {
            return;
        }
        self.stop();
        self.exe = exe;
        self.last_spawn = None;
        self.status = match &self.exe {
            Some(_) => "Starting".into(),
            None => "PresentMon not found".into(),
        };
    }

    pub fn stop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    fn ensure_running(&mut self) {
        if let Some(c) = self.child.as_mut() {
            match c.try_wait() {
                Ok(None) => return,
                _ => {
                    self.child = None;
                    let err = self.feed.lock().unwrap().err.clone();
                    self.status = if err.to_lowercase().contains("privilege")
                        || err.to_lowercase().contains("access")
                        || err.to_lowercase().contains("performance log users")
                    {
                        "Needs admin: run simple overlay as administrator".into()
                    } else if err.trim().is_empty() {
                        "PresentMon stopped".into()
                    } else {
                        format!("PresentMon: {}", err.lines().next().unwrap_or("").trim())
                    };
                }
            }
        }
        let Some(exe) = self.exe.clone() else { return };
        if let Some(t) = self.last_spawn {
            if t.elapsed() < Duration::from_secs(10) {
                return;
            }
        }
        self.last_spawn = Some(Instant::now());
        self.feed.lock().unwrap().err.clear();

        let spawned = Command::new(&exe)
            .args([
                "--output_stdout",
                "--no_console_stats",
                "--stop_existing_session",
                "--session_name",
                SESSION,
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();

        match spawned {
            Ok(mut child) => {
                if let Some(job) = &self.job {
                    job.assign(&child);
                }
                let out = child.stdout.take();
                let err = child.stderr.take();
                let feed = self.feed.clone();
                if let Some(out) = out {
                    std::thread::spawn(move || read_csv(out, feed));
                }
                let feed = self.feed.clone();
                if let Some(mut err) = err {
                    std::thread::spawn(move || {
                        let mut s = String::new();
                        let _ = err.read_to_string(&mut s);
                        feed.lock().unwrap().err = s;
                    });
                }
                self.child = Some(child);
                self.status = "Running".into();
            }
            Err(e) => self.status = format!("Can't start PresentMon: {e}"),
        }
    }

    /// Returns this tick's frametimes for the target process and pushes fps values.
    pub fn sample(&mut self, fg_pid: u32, own_pid: u32, out: &mut Vec<(String, f64)>) -> Vec<f32> {
        self.ensure_running();
        let frames = std::mem::take(&mut self.feed.lock().unwrap().frames);

        // Follow the foreground app; keep the last game while the editor has focus.
        if fg_pid != 0 && fg_pid != own_pid && fg_pid != self.target {
            if frames.iter().any(|(p, _)| *p == fg_pid) {
                self.target = fg_pid;
                self.history.clear();
            }
        }
        let now = Instant::now();
        let mine: Vec<f32> = frames
            .iter()
            .filter(|(p, _)| *p == self.target)
            .map(|(_, ms)| *ms)
            .filter(|ms| *ms > 0.0 && *ms < 2000.0)
            .collect();
        for ms in &mine {
            self.history.push_back((now, *ms));
        }
        while let Some((t, _)) = self.history.front() {
            if now.duration_since(*t) > Duration::from_secs(10) {
                self.history.pop_front();
            } else {
                break;
            }
        }
        if self.history.is_empty() || now.duration_since(self.history.back().unwrap().0) > Duration::from_secs(2) {
            return mine;
        }

        // Average fps over the most recent second of frames.
        let (mut sum, mut n) = (0.0f64, 0usize);
        for (_, ms) in self.history.iter().rev() {
            sum += *ms as f64;
            n += 1;
            if sum >= 1000.0 {
                break;
            }
        }
        if sum > 0.0 {
            out.push(("fps".into(), n as f64 * 1000.0 / sum));
            out.push(("frametime".into(), sum / n as f64));
        }
        let mut all: Vec<f32> = self.history.iter().map(|(_, ms)| *ms).collect();
        all.sort_by(|a, b| b.partial_cmp(a).unwrap());
        let pick = |pct: f64| -> f64 {
            let i = ((all.len() as f64 * pct).floor() as usize).min(all.len() - 1);
            1000.0 / all[i] as f64
        };
        if all.len() >= 20 {
            out.push(("fps_low1".into(), pick(0.01)));
            out.push(("fps_low01".into(), pick(0.001)));
        }
        mine
    }
}

impl Drop for Fps {
    fn drop(&mut self) {
        self.stop();
    }
}

fn read_csv(out: impl Read, feed: Arc<Mutex<Feed>>) {
    let reader = BufReader::new(out);
    let mut pid_col = None;
    let mut ms_col = None;
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let cols: Vec<&str> = line.split(',').collect();
        if pid_col.is_none() || cols.first() == Some(&"Application") {
            // Header row. PresentMon 1.x calls it MsBetweenPresents, 2.x FrameTime.
            pid_col = cols.iter().position(|c| c.eq_ignore_ascii_case("ProcessID"));
            ms_col = cols
                .iter()
                .position(|c| c.eq_ignore_ascii_case("MsBetweenPresents"))
                .or_else(|| cols.iter().position(|c| c.eq_ignore_ascii_case("FrameTime")));
            continue;
        }
        let (Some(pc), Some(mc)) = (pid_col, ms_col) else { continue };
        let (Some(p), Some(m)) = (cols.get(pc), cols.get(mc)) else { continue };
        if let (Ok(p), Ok(m)) = (p.trim().parse::<u32>(), m.trim().parse::<f32>()) {
            let mut f = feed.lock().unwrap();
            if f.frames.len() < 100_000 {
                f.frames.push((p, m));
            }
        }
    }
}

/// Finds PresentMon: an explicit path, then next to the app, then the app's data folder.
pub fn locate(explicit: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let explicit = explicit.trim().trim_matches('"');
    if !explicit.is_empty() && Path::new(explicit).is_file() {
        return Some(PathBuf::from(explicit));
    }
    for d in dirs {
        let Ok(rd) = std::fs::read_dir(d) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_lowercase();
            if name.starts_with("presentmon") && name.ends_with(".exe") && !name.contains("service") {
                return Some(e.path());
            }
        }
    }
    None
}
