//! Stress tests that run in Rust: CPU (all cores or one) and system memory.
//! The GPU and video memory tests run in their own window (bench.html, WebGL).
//!
//! The CPU test repeats a fixed block of floating point and integer work whose result is
//! known in advance. An unstable overclock or an overheating chip gets it wrong, which is
//! counted as an error, the same idea as Prime95.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Default)]
struct Counters {
    stop: AtomicBool,
    cpu_blocks: AtomicU64,
    cpu_errors: AtomicU64,
    mem_bytes: AtomicU64,
    mem_errors: AtomicU64,
    mem_passes: AtomicU64,
    mem_verified: AtomicU64,
}

struct Run {
    c: Arc<Counters>,
    started: Instant,
    cpu_threads: usize,
    mem_gb: f64,
    handles: Vec<std::thread::JoinHandle<()>>,
}

#[derive(Default)]
pub struct Bench {
    run: Mutex<Option<Run>>,
}

#[derive(Serialize, Default)]
pub struct BenchStatus {
    pub running: bool,
    pub elapsed: f64,
    pub cpu_threads: usize,
    pub cpu_blocks: u64,
    pub cpu_errors: u64,
    pub mem_gb: f64,
    pub mem_allocated_gb: f64,
    pub mem_passes: u64,
    pub mem_errors: u64,
    /// GB written and read back so far, for a bandwidth figure.
    pub mem_verified_gb: f64,
}

const BLOCK: usize = 2048;
const ROUNDS: usize = 64;

/// One block of work. Deterministic: same input, same output, on a healthy CPU.
fn cpu_block(seed: u64) -> u64 {
    let mut a = [0f64; BLOCK];
    let mut b = [0f64; BLOCK];
    let mut x = seed | 1;
    for i in 0..BLOCK {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        a[i] = (x >> 11) as f64 / (1u64 << 53) as f64;
        b[i] = (x & 0xffff) as f64 / 65536.0;
    }
    for _ in 0..ROUNDS {
        for i in 0..BLOCK {
            // Bounded mixing so values stay finite; vectorizes well.
            let na = a[i] * 0.7071 + b[i] * 0.2929 + 0.001;
            let nb = b[i] * 0.6180 + na * 0.3819 - 0.0005;
            a[i] = na;
            b[i] = nb;
        }
        a.rotate_left(1);
    }
    let mut h = 0xcbf29ce484222325u64;
    for i in 0..BLOCK {
        h ^= a[i].to_bits() ^ b[i].to_bits().rotate_left(17);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn cpu_worker(c: Arc<Counters>, golden: Vec<u64>) {
    let mut i = 0usize;
    while !c.stop.load(Ordering::Relaxed) {
        let seed = i % golden.len();
        if cpu_block(seed as u64 + 1) != golden[seed] {
            c.cpu_errors.fetch_add(1, Ordering::Relaxed);
        }
        c.cpu_blocks.fetch_add(1, Ordering::Relaxed);
        i += 1;
    }
}

fn mem_worker(c: Arc<Counters>, bytes: usize, id: u64) {
    let words = bytes / 8;
    let mut buf: Vec<u64> = Vec::new();
    // Grow in steps so stopping early doesn't wait on one huge allocation.
    let step = (256 << 20) / 8;
    while buf.len() < words && !c.stop.load(Ordering::Relaxed) {
        let n = step.min(words - buf.len());
        if buf.try_reserve(n).is_err() {
            break;
        }
        buf.extend(std::iter::repeat(0u64).take(n));
        c.mem_bytes.fetch_add((n * 8) as u64, Ordering::Relaxed);
    }
    let mut pass = 0u64;
    let patterns = [0x5555_5555_5555_5555u64, 0xAAAA_AAAA_AAAA_AAAA, 0, u64::MAX];
    while !c.stop.load(Ordering::Relaxed) && !buf.is_empty() {
        let p = patterns[(pass % 4) as usize] ^ (pass.wrapping_mul(0x9E37_79B9_7F4A_7C15)) ^ id;
        // Address-dependent values catch addressing faults, not just stuck bits.
        for (i, w) in buf.iter_mut().enumerate() {
            *w = p ^ (i as u64).wrapping_mul(0x2545_F491_4F6C_DD1D);
        }
        let mut bad = 0u64;
        for (i, w) in buf.iter().enumerate() {
            if *w != p ^ (i as u64).wrapping_mul(0x2545_F491_4F6C_DD1D) {
                bad += 1;
            }
            if i % (1 << 22) == 0 && c.stop.load(Ordering::Relaxed) {
                return;
            }
        }
        c.mem_errors.fetch_add(bad, Ordering::Relaxed);
        c.mem_verified.fetch_add((buf.len() * 8) as u64, Ordering::Relaxed);
        pass += 1;
        if id == 0 {
            c.mem_passes.store(pass, Ordering::Relaxed);
        }
    }
}

impl Bench {
    /// `cpu_threads`: 0 = off, usize::MAX = every logical core. `mem_pct`: share of free RAM, 0 = off.
    pub fn start(&self, cpu_threads: usize, mem_pct: f64) -> Result<(), String> {
        self.stop();
        let c = Arc::new(Counters::default());
        let mut handles = Vec::new();
        let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        let threads = cpu_threads.min(cores);

        if threads > 0 {
            // The reference answers, computed once before the load starts.
            let golden: Vec<u64> = (0..16).map(|s| cpu_block(s + 1)).collect();
            for t in 0..threads {
                let c = c.clone();
                let g = golden.clone();
                handles.push(
                    std::thread::Builder::new()
                        .name(format!("bench-cpu-{t}"))
                        .spawn(move || cpu_worker(c, g))
                        .map_err(|e| e.to_string())?,
                );
            }
        }

        let mut mem_gb = 0.0;
        if mem_pct > 0.0 {
            let mut sys = sysinfo::System::new();
            sys.refresh_memory();
            // Leave 1.5 GB so Windows and the game don't start paging.
            let free = sys.available_memory().saturating_sub(1536 << 20) as f64;
            let total = (free * mem_pct.clamp(0.05, 0.9)) as usize;
            mem_gb = total as f64 / 1_073_741_824.0;
            let n = 4usize.min(cores).max(1);
            for t in 0..n {
                let c = c.clone();
                let share = total / n;
                handles.push(
                    std::thread::Builder::new()
                        .name(format!("bench-mem-{t}"))
                        .spawn(move || mem_worker(c, share, t as u64))
                        .map_err(|e| e.to_string())?,
                );
            }
        }

        *self.run.lock().unwrap() = Some(Run { c, started: Instant::now(), cpu_threads: threads, mem_gb, handles });
        Ok(())
    }

    pub fn stop(&self) -> BenchStatus {
        let st = self.status();
        if let Some(run) = self.run.lock().unwrap().take() {
            run.c.stop.store(true, Ordering::Relaxed);
            // Let workers free their memory off the UI thread.
            std::thread::spawn(move || {
                for h in run.handles {
                    let _ = h.join();
                }
            });
        }
        st
    }

    pub fn status(&self) -> BenchStatus {
        let g = self.run.lock().unwrap();
        let Some(r) = g.as_ref() else { return BenchStatus::default() };
        let gb = 1_073_741_824.0;
        BenchStatus {
            running: true,
            elapsed: r.started.elapsed().as_secs_f64(),
            cpu_threads: r.cpu_threads,
            cpu_blocks: r.c.cpu_blocks.load(Ordering::Relaxed),
            cpu_errors: r.c.cpu_errors.load(Ordering::Relaxed),
            mem_gb: r.mem_gb,
            mem_allocated_gb: r.c.mem_bytes.load(Ordering::Relaxed) as f64 / gb,
            mem_passes: r.c.mem_passes.load(Ordering::Relaxed),
            mem_errors: r.c.mem_errors.load(Ordering::Relaxed),
            mem_verified_gb: r.c.mem_verified.load(Ordering::Relaxed) as f64 / gb,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_and_memory_workers_run_clean() {
        let b = Bench::default();
        b.start(2, 0.05).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(3));
        let s = b.stop();
        println!(
            "cpu blocks/s {:.0}, errors {}, mem {:.2} GB, passes {}, errors {}, verified {:.2} GB",
            s.cpu_blocks as f64 / s.elapsed, s.cpu_errors, s.mem_allocated_gb, s.mem_passes, s.mem_errors, s.mem_verified_gb
        );
        assert!(s.cpu_blocks > 0);
        assert_eq!(s.cpu_errors, 0);
        assert_eq!(s.mem_errors, 0);
        assert!(s.mem_allocated_gb > 0.0);
    }
}
