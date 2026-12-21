//! Windows performance counters: CPU utility and clock, disk throughput.

use windows::core::HSTRING;
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterValue,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE, PDH_FMT_DOUBLE,
};

pub struct Pdh {
    query: isize,
    counters: Vec<(&'static str, isize)>,
}

const COUNTERS: &[(&str, &str)] = &[
    ("cpu_usage", r"\Processor Information(_Total)\% Processor Utility"),
    ("cpu_perf", r"\Processor Information(_Total)\% Processor Performance"),
    ("cpu_base", r"\Processor Information(_Total)\Processor Frequency"),
    ("disk_read", r"\PhysicalDisk(_Total)\Disk Read Bytes/sec"),
    ("disk_write", r"\PhysicalDisk(_Total)\Disk Write Bytes/sec"),
];

impl Pdh {
    pub fn new() -> Option<Self> {
        unsafe {
            let mut query: isize = 0;
            if PdhOpenQueryW(windows::core::PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut counters = Vec::new();
            for (id, path) in COUNTERS {
                let mut c: isize = 0;
                if PdhAddEnglishCounterW(query, &HSTRING::from(*path), 0, &mut c) == 0 {
                    counters.push((*id, c));
                }
            }
            PdhCollectQueryData(query);
            Some(Self { query, counters })
        }
    }

    pub fn sample(&mut self, out: &mut Vec<(String, f64)>) {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return;
            }
            let mut raw = std::collections::HashMap::new();
            for (id, c) in &self.counters {
                let mut v = PDH_FMT_COUNTERVALUE::default();
                if PdhGetFormattedCounterValue(*c, PDH_FMT_DOUBLE, None, &mut v) == 0 && v.CStatus == 0 {
                    raw.insert(*id, v.Anonymous.doubleValue);
                }
            }
            if let Some(u) = raw.get("cpu_usage") {
                out.push(("cpu_usage".into(), u.clamp(0.0, 100.0)));
            }
            if let (Some(p), Some(b)) = (raw.get("cpu_perf"), raw.get("cpu_base")) {
                if *b > 0.0 {
                    out.push(("cpu_clock".into(), b * p / 100.0));
                }
            }
            if let Some(r) = raw.get("disk_read") {
                out.push(("disk_read".into(), r / 1_048_576.0));
            }
            if let Some(w) = raw.get("disk_write") {
                out.push(("disk_write".into(), w / 1_048_576.0));
            }
        }
    }
}

impl Drop for Pdh {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.query);
        }
    }
}
