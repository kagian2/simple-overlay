//! NVIDIA GPUs through NVML (loaded from the driver at runtime; absent on other vendors).

use nvml_wrapper::enum_wrappers::device::{Clock, TemperatureSensor};
use nvml_wrapper::Nvml;

pub struct Nvidia {
    nvml: Nvml,
    pub name: String,
}

impl Nvidia {
    pub fn new() -> Option<Self> {
        let nvml = Nvml::init().ok()?;
        let name = nvml.device_by_index(0).ok()?.name().unwrap_or_default();
        Some(Self { nvml, name })
    }

    pub fn sample(&self, out: &mut Vec<(String, f64)>) {
        let Ok(d) = self.nvml.device_by_index(0) else { return };
        if let Ok(u) = d.utilization_rates() {
            out.push(("gpu_usage".into(), u.gpu as f64));
        }
        if let Ok(t) = d.temperature(TemperatureSensor::Gpu) {
            out.push(("gpu_temp".into(), t as f64));
        }
        if let Ok(c) = d.clock_info(Clock::Graphics) {
            out.push(("gpu_clock".into(), c as f64));
        }
        if let Ok(c) = d.clock_info(Clock::Memory) {
            out.push(("gpu_mem_clock".into(), c as f64));
        }
        if let Ok(m) = d.memory_info() {
            let mib = 1_048_576.0;
            out.push(("vram_used".into(), m.used as f64 / mib));
            out.push(("vram_total".into(), m.total as f64 / mib));
            if m.total > 0 {
                out.push(("vram_pct".into(), m.used as f64 / m.total as f64 * 100.0));
            }
        }
        if let Ok(p) = d.power_usage() {
            out.push(("gpu_power".into(), p as f64 / 1000.0));
        }
        if let Ok(f) = d.fan_speed(0) {
            out.push(("gpu_fan".into(), f as f64));
        }
    }
}
