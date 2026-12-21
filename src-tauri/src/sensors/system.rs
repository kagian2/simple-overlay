//! Per-core load, memory and network through sysinfo.

use std::time::Instant;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, Networks, RefreshKind, System};

pub struct SystemProvider {
    sys: System,
    nets: Networks,
    last_net: Instant,
}

impl SystemProvider {
    pub fn new() -> Self {
        let sys = System::new_with_specifics(
            RefreshKind::nothing()
                .with_cpu(CpuRefreshKind::nothing().with_cpu_usage())
                .with_memory(MemoryRefreshKind::nothing().with_ram()),
        );
        Self {
            sys,
            nets: Networks::new_with_refreshed_list(),
            last_net: Instant::now(),
        }
    }

    pub fn sample(&mut self, out: &mut Vec<(String, f64)>) {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();

        // Fallback only: PDH's "% Processor Utility" (matches Task Manager) wins when present.
        out.push(("cpu_usage_sys".into(), self.sys.global_cpu_usage() as f64));
        for (i, cpu) in self.sys.cpus().iter().enumerate() {
            out.push((format!("cpu_core_{}", i + 1), cpu.cpu_usage() as f64));
        }

        let gib = 1_073_741_824.0;
        let used = self.sys.used_memory() as f64;
        let total = self.sys.total_memory() as f64;
        if total > 0.0 {
            out.push(("ram_used".into(), used / gib));
            out.push(("ram_total".into(), total / gib));
            out.push(("ram_pct".into(), used / total * 100.0));
        }

        self.nets.refresh(true);
        let dt = self.last_net.elapsed().as_secs_f64().max(0.05);
        self.last_net = Instant::now();
        let (mut rx, mut tx) = (0u64, 0u64);
        for (_, n) in self.nets.iter() {
            rx += n.received();
            tx += n.transmitted();
        }
        out.push(("net_down".into(), rx as f64 / dt / 1_048_576.0));
        out.push(("net_up".into(), tx as f64 / dt / 1_048_576.0));
    }
}
