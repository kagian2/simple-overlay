//! LibreHardwareMonitor bridge. LHM is the only driver-backed way to get CPU temperature,
//! fans and voltages without shipping our own kernel driver. Recent LHM versions no longer
//! publish to WMI, so we read its local web server (`/data.json`), which simple overlay turns
//! on in LHM's config. If LHM isn't running, this provider stays quiet.

use super::ExtraDef;
use serde_json::Value;
use std::time::{Duration, Instant};

pub const LHM_PORT: u16 = 8085;

pub struct Lhm {
    client: Option<reqwest::blocking::Client>,
    last_read: Option<Instant>,
    fail_until: Option<Instant>,
    cache: Vec<(String, f64)>,
    defs: Vec<ExtraDef>,
}

impl Lhm {
    pub fn new() -> Self {
        Self {
            client: reqwest::blocking::Client::builder()
                .timeout(Duration::from_millis(600))
                .no_proxy()
                .build()
                .ok(),
            last_read: None,
            fail_until: None,
            cache: Vec::new(),
            defs: Vec::new(),
        }
    }

    pub fn connected(&self) -> bool {
        !self.cache.is_empty()
    }

    pub fn defs(&self) -> Vec<ExtraDef> {
        self.defs.clone()
    }

    pub fn sample(&mut self, out: &mut Vec<(String, f64)>) {
        let fresh = self.last_read.map(|t| t.elapsed() < Duration::from_millis(900)).unwrap_or(false);
        let backoff = self.fail_until.map(|t| Instant::now() < t).unwrap_or(false);
        if !fresh && !backoff {
            match self.fetch() {
                Some(root) => {
                    self.read(&root);
                    self.last_read = Some(Instant::now());
                    self.fail_until = None;
                }
                None => {
                    // LHM closed or its web server is off: retry in a few seconds.
                    self.cache.clear();
                    self.fail_until = Some(Instant::now() + Duration::from_secs(3));
                }
            }
        }
        out.extend(self.cache.iter().cloned());
    }

    fn fetch(&self) -> Option<Value> {
        let c = self.client.as_ref()?;
        let url = format!("http://127.0.0.1:{LHM_PORT}/data.json");
        c.get(url).send().ok()?.error_for_status().ok()?.json().ok()
    }

    fn read(&mut self, root: &Value) {
        let mut sensors = Vec::new();
        walk(root, "", &mut sensors);

        let mut vals = Vec::with_capacity(sensors.len() + 8);
        let mut defs = Vec::with_capacity(sensors.len());
        let mut mapped: Vec<(String, f64)> = Vec::new();

        for s in &sensors {
            let key = format!("lhm{}", s.id.replace('/', "."));
            defs.push(ExtraDef {
                id: key.clone(),
                name: format!("{} ({})", s.name, s.kind.to_lowercase()),
                unit: s.unit.into(),
                group: s.hw.clone(),
            });
            vals.push((key, s.value));

            // Well-known ids, used when no better source reported them.
            let cpu = s.id.contains("cpu");
            let gpu = s.id.contains("gpu");
            let n = s.name.to_lowercase();
            let well_known = match s.kind.as_str() {
                "Temperature" if cpu && (n == "cpu package" || n.starts_with("core (tctl") || n == "package") => Some("cpu_temp"),
                "Power" if cpu && (n == "cpu package" || n == "package") => Some("cpu_power"),
                "Temperature" if gpu && n.contains("hot spot") => Some("gpu_hotspot"),
                "Temperature" if gpu && n == "gpu core" => Some("gpu_temp"),
                "Load" if gpu && n == "gpu core" => Some("gpu_usage"),
                "Clock" if gpu && n == "gpu core" => Some("gpu_clock"),
                "Clock" if gpu && n == "gpu memory" => Some("gpu_mem_clock"),
                "Power" if gpu && (n == "gpu package" || n == "gpu power") => Some("gpu_power"),
                "Voltage" if gpu && n.contains("core") => Some("gpu_voltage"),
                "Voltage" if cpu && (n == "cpu core" || n == "core (svi2 tfn)" || n == "core (vid)") => Some("cpu_voltage"),
                _ => None,
            };
            if let Some(w) = well_known {
                if !mapped.iter().any(|(k, _)| k == w) {
                    mapped.push((w.into(), s.value));
                }
            }
        }
        // Fallback CPU temperature: hottest core when there's no package sensor.
        if !mapped.iter().any(|(k, _)| k == "cpu_temp") {
            let hottest = sensors
                .iter()
                .filter(|s| s.kind == "Temperature" && s.id.contains("cpu"))
                .map(|s| s.value)
                .fold(f64::NAN, f64::max);
            if hottest.is_finite() {
                mapped.push(("cpu_temp".into(), hottest));
            }
        }
        mapped.extend(vals);
        self.cache = mapped;
        self.defs = defs;
    }
}

struct Reading {
    id: String,
    name: String,
    kind: String,
    unit: &'static str,
    value: f64,
    hw: String,
}

/// The tree is Computer > hardware (has HardwareId) > groups > sensors (have SensorId).
fn walk(node: &Value, hw: &str, out: &mut Vec<Reading>) {
    let text = node["Text"].as_str().unwrap_or_default();
    let hw = if node.get("HardwareId").is_some() { text } else { hw };
    if let (Some(id), Some(kind)) = (node["SensorId"].as_str(), node["Type"].as_str()) {
        let (unit, scale) = unit_for(kind);
        // RawValue is unformatted (bytes/s for throughput); Value is the display string.
        let value = num(&node["RawValue"])
            .map(|v| v * scale)
            .or_else(|| num(&node["Value"]));
        if let Some(value) = value.filter(|v| v.is_finite()) {
            out.push(Reading { id: id.into(), name: text.into(), kind: kind.into(), unit, value, hw: hw.into() });
        }
    }
    if let Some(children) = node["Children"].as_array() {
        for c in children {
            walk(c, hw, out);
        }
    }
}

/// A number, or the leading number of a string like "45.5 °C" or "45,5 °C".
fn num(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    let s = v.as_str()?.trim();
    let end = s
        .char_indices()
        .find(|(i, c)| !(c.is_ascii_digit() || *c == '.' || *c == ',' || (*i == 0 && *c == '-')))
        .map(|(i, _)| i)
        .unwrap_or(s.len());
    s[..end].replace(',', ".").parse().ok()
}

fn unit_for(kind: &str) -> (&'static str, f64) {
    match kind {
        "Temperature" => ("°C", 1.0),
        "Load" | "Control" | "Level" => ("%", 1.0),
        "Clock" => ("MHz", 1.0),
        "Power" => ("W", 1.0),
        "Voltage" => ("V", 1.0),
        "Current" => ("A", 1.0),
        "Fan" => ("RPM", 1.0),
        "Flow" => ("L/h", 1.0),
        "Data" => ("GB", 1.0),
        "SmallData" => ("MB", 1.0),
        "Throughput" => ("MB/s", 1.0 / 1_048_576.0),
        "Frequency" => ("Hz", 1.0),
        "Energy" => ("mWh", 1.0),
        "Noise" => ("dBA", 1.0),
        _ => ("", 1.0),
    }
}
