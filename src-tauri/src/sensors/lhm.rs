//! LibreHardwareMonitor bridge. LHM publishes every sensor it reads to WMI while it runs;
//! that is the only driver-backed way to get CPU temperature, fans and voltages without
//! shipping our own kernel driver. If LHM isn't running, this provider stays quiet.

use super::ExtraDef;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use wmi::{COMLibrary, Variant, WMIConnection};

pub struct Lhm {
    com: Option<COMLibrary>,
    conn: Option<WMIConnection>,
    last_try: Option<Instant>,
    last_read: Option<Instant>,
    cache: Vec<(String, f64)>,
    defs: Vec<ExtraDef>,
    hw_names: HashMap<String, String>,
}

impl Lhm {
    pub fn new() -> Self {
        Self {
            com: COMLibrary::new().ok(),
            conn: None,
            last_try: None,
            last_read: None,
            cache: Vec::new(),
            defs: Vec::new(),
            hw_names: HashMap::new(),
        }
    }

    pub fn connected(&self) -> bool {
        self.conn.is_some() && !self.cache.is_empty()
    }

    pub fn defs(&self) -> Vec<ExtraDef> {
        self.defs.clone()
    }

    fn connect(&mut self) {
        if self.conn.is_some() {
            return;
        }
        if let Some(t) = self.last_try {
            if t.elapsed() < Duration::from_secs(15) {
                return;
            }
        }
        self.last_try = Some(Instant::now());
        let Some(com) = self.com else { return };
        self.conn = WMIConnection::with_namespace_path("ROOT\\LibreHardwareMonitor", com).ok();
        if let Some(c) = &self.conn {
            let rows: Vec<HashMap<String, Variant>> =
                c.raw_query("SELECT Identifier, Name FROM Hardware").unwrap_or_default();
            self.hw_names = rows
                .iter()
                .filter_map(|r| Some((s(r.get("Identifier")?)?, s(r.get("Name")?)?)))
                .collect();
        }
    }

    pub fn sample(&mut self, out: &mut Vec<(String, f64)>) {
        self.connect();
        let fresh = self.last_read.map(|t| t.elapsed() < Duration::from_millis(900)).unwrap_or(false);
        if !fresh {
            if let Some(c) = &self.conn {
                match c.raw_query::<HashMap<String, Variant>>(
                    "SELECT Identifier, Name, SensorType, Value, Parent FROM Sensor",
                ) {
                    Ok(rows) if !rows.is_empty() => {
                        self.read(rows);
                        self.last_read = Some(Instant::now());
                    }
                    _ => {
                        // LHM closed: drop the connection and retry later.
                        self.conn = None;
                        self.cache.clear();
                    }
                }
            }
        }
        out.extend(self.cache.iter().cloned());
    }

    fn read(&mut self, rows: Vec<HashMap<String, Variant>>) {
        let mut vals = Vec::with_capacity(rows.len() + 8);
        let mut defs = Vec::with_capacity(rows.len());
        let mut mapped: Vec<(String, f64)> = Vec::new();

        for r in &rows {
            let (Some(id), Some(name), Some(kind), Some(value)) = (
                r.get("Identifier").and_then(s),
                r.get("Name").and_then(s),
                r.get("SensorType").and_then(s),
                r.get("Value").and_then(f),
            ) else {
                continue;
            };
            let parent = r.get("Parent").and_then(s).unwrap_or_default();
            let (unit, scale) = unit_for(&kind);
            let value = value * scale;
            let key = format!("lhm{}", id.replace('/', "."));
            let hw = self.hw_names.get(&parent).cloned().unwrap_or_else(|| parent.clone());
            defs.push(ExtraDef {
                id: key.clone(),
                name: format!("{name} ({})", kind.to_lowercase()),
                unit: unit.into(),
                group: hw,
            });
            vals.push((key, value));

            // Well-known ids, used when no better source reported them.
            let cpu = parent.contains("cpu");
            let gpu = parent.contains("gpu");
            let n = name.to_lowercase();
            let well_known = match kind.as_str() {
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
                    mapped.push((w.into(), value));
                }
            }
        }
        mapped.extend(vals);
        self.cache = mapped;
        self.defs = defs;
    }
}

fn s(v: &Variant) -> Option<String> {
    match v {
        Variant::String(x) => Some(x.clone()),
        _ => None,
    }
}

fn f(v: &Variant) -> Option<f64> {
    match v {
        Variant::R4(x) => Some(*x as f64),
        Variant::R8(x) => Some(*x),
        Variant::I4(x) => Some(*x as f64),
        Variant::UI4(x) => Some(*x as f64),
        _ => None,
    }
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
