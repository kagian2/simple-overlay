//! Records every sample to CSV and writes a summary JSON next to it when stopped.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::time::Instant;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Stat {
    pub id: String,
    pub avg: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Summary {
    pub name: String,
    pub started: String,
    pub game: String,
    pub duration_s: f64,
    pub csv: String,
    pub frames: usize,
    pub avg_fps: Option<f64>,
    pub low1: Option<f64>,
    pub low01: Option<f64>,
    pub stats: Vec<Stat>,
}

pub struct Session {
    name: String,
    started: String,
    start: Instant,
    csv_path: PathBuf,
    writer: BufWriter<File>,
    columns: Vec<String>,
    acc: BTreeMap<String, (f64, f64, f64, usize)>,
    frametimes: Vec<f32>,
    games: BTreeMap<String, usize>,
}

impl Session {
    pub fn start(dir: PathBuf) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        let now = chrono::Local::now();
        let name = now.format("%Y-%m-%d %H-%M-%S").to_string();
        let csv_path = dir.join(format!("{name}.csv"));
        let writer = BufWriter::new(File::create(&csv_path)?);
        Ok(Self {
            name,
            started: now.to_rfc3339(),
            start: Instant::now(),
            csv_path,
            writer,
            columns: Vec::new(),
            acc: BTreeMap::new(),
            frametimes: Vec::new(),
            games: BTreeMap::new(),
        })
    }

    pub fn push(&mut self, values: &BTreeMap<String, f64>, frametimes: &[f32], fg: &str) {
        if self.columns.is_empty() {
            self.columns = values.keys().cloned().collect();
            let _ = writeln!(self.writer, "time_s,foreground,{}", self.columns.join(","));
        }
        let t = self.start.elapsed().as_secs_f64();
        let row: Vec<String> = self
            .columns
            .iter()
            .map(|c| values.get(c).map(|v| format!("{v:.2}")).unwrap_or_default())
            .collect();
        let _ = writeln!(self.writer, "{t:.3},{},{}", fg.replace(',', " "), row.join(","));
        for (k, v) in values {
            let e = self.acc.entry(k.clone()).or_insert((0.0, f64::MAX, f64::MIN, 0));
            e.0 += v;
            e.1 = e.1.min(*v);
            e.2 = e.2.max(*v);
            e.3 += 1;
        }
        self.frametimes.extend_from_slice(frametimes);
        if !frametimes.is_empty() && !fg.is_empty() {
            *self.games.entry(fg.to_string()).or_default() += frametimes.len();
        }
    }

    pub fn finish(mut self) -> Summary {
        let _ = self.writer.flush();
        let duration_s = self.start.elapsed().as_secs_f64();
        let frames = self.frametimes.len();
        let (mut avg_fps, mut low1, mut low01) = (None, None, None);
        if frames >= 20 {
            let total: f64 = self.frametimes.iter().map(|x| *x as f64).sum();
            avg_fps = Some(frames as f64 * 1000.0 / total);
            let mut s = self.frametimes.clone();
            s.sort_by(|a, b| b.partial_cmp(a).unwrap());
            let at = |p: f64| 1000.0 / s[((s.len() as f64 * p) as usize).min(s.len() - 1)] as f64;
            low1 = Some(at(0.01));
            low01 = Some(at(0.001));
        }
        let stats = self
            .acc
            .iter()
            .map(|(k, (sum, min, max, n))| Stat {
                id: k.clone(),
                avg: sum / *n as f64,
                min: *min,
                max: *max,
            })
            .collect();
        let game = self
            .games
            .iter()
            .max_by_key(|(_, n)| **n)
            .map(|(g, _)| g.clone())
            .unwrap_or_default();
        let summary = Summary {
            name: self.name.clone(),
            started: self.started.clone(),
            game,
            duration_s,
            csv: self.csv_path.to_string_lossy().into_owned(),
            frames,
            avg_fps,
            low1,
            low01,
            stats,
        };
        if let Ok(json) = serde_json::to_string_pretty(&summary) {
            let _ = std::fs::write(self.csv_path.with_extension("json"), json);
        }
        summary
    }
}

pub fn list(dir: &PathBuf) -> Vec<Summary> {
    let mut v: Vec<Summary> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
                .filter_map(|e| std::fs::read_to_string(e.path()).ok())
                .filter_map(|s| serde_json::from_str(&s).ok())
                .collect()
        })
        .unwrap_or_default();
    v.sort_by(|a: &Summary, b| b.started.cmp(&a.started));
    v
}
