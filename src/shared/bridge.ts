// One place that talks to the Rust backend. Outside Tauri (plain browser during design work)
// it falls back to generated demo data so every screen still renders.

import type { MonitorInfo, RecordingSummary, Snapshot, Status } from "./types";

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The OBS browser source page: no Tauri, data polled from the app's local server. */
export const inObs = !inTauri && typeof location !== "undefined" && /\/obs(\.html)?$/.test(location.pathname);

export interface CatalogMsg {
  available: string[];
  extra: { id: string; name: string; unit: string; group: string }[];
}

type Unlisten = () => void;

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inObs) return obsInvoke(cmd) as T;
  if (!inTauri) return mockInvoke(cmd, args) as T;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function listen<T>(event: string, cb: (payload: T) => void): Unlisten {
  let off: Unlisten | undefined;
  let dead = false;
  if (inObs) {
    let set = obsSubs.get(event);
    if (!set) obsSubs.set(event, (set = new Set()));
    const fn = cb as (p: unknown) => void;
    set.add(fn);
    startObsPoll();
    off = () => set!.delete(fn);
  } else if (inTauri) {
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<T>(event, (e) => cb(e.payload)).then((u) => (dead ? u() : (off = u))),
    );
  } else if (event === "snapshot") {
    const id = window.setInterval(() => cb(demoSnapshot() as T), 500);
    off = () => clearInterval(id);
  }
  return () => {
    dead = true;
    off?.();
  };
}

export const api = {
  loadConfig: () => invoke<string | null>("load_config"),
  saveConfig: (json: string) => invoke<string[]>("save_config", { json }),
  catalog: () => invoke<CatalogMsg>("get_catalog"),
  status: () => invoke<Status>("get_status"),
  monitors: () => invoke<MonitorInfo[]>("list_monitors"),
  setOverlayVisible: (visible: boolean) => invoke<void>("set_overlay_visible", { visible }),
  overlayRegion: (x: number, y: number, w: number, h: number) => invoke<void>("overlay_region", { x, y, w, h }),
  overlayScreen: () => invoke<[number, number]>("overlay_screen"),
  startRecording: () => invoke<void>("start_recording"),
  stopRecording: () => invoke<RecordingSummary | null>("stop_recording"),
  recordings: () => invoke<RecordingSummary[]>("list_recordings"),
  recordingsDir: () => invoke<string>("recordings_dir"),
  deleteRecording: (csv: string) => invoke<void>("delete_recording", { csv }),
  readText: (path: string) => invoke<string>("read_text", { path }),
  writeText: (path: string, contents: string) => invoke<void>("write_text", { path, contents }),
  relaunchAdmin: () => invoke<boolean>("relaunch_admin"),
  downloadPresentmon: () => invoke<string>("download_presentmon"),
  lhmStatus: () => invoke<{ installed: boolean; running: boolean; serving: boolean }>("lhm_status"),
  installLhm: () => invoke<void>("install_lhm"),
  startLhm: () => invoke<void>("start_lhm"),
  processes: () => invoke<ProcInfo[]>("list_processes"),
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  installUpdate: (url: string) => invoke<void>("install_update", { url }),
  obsStatus: () => invoke<{ running: boolean; url: string | null; error: string | null }>("obs_status"),
  openPopout: () => invoke<void>("open_popout"),
  popoutPin: (on: boolean) => invoke<void>("popout_pin", { on }),
  popoutPinned: () => invoke<boolean>("popout_pinned"),
  autostartGet: () => invoke<boolean>("autostart_get"),
  autostartSet: (on: boolean) => invoke<void>("autostart_set", { on }),
  benchStart: (cpuThreads: number, memPct: number) => invoke<void>("bench_start", { cpuThreads, memPct }),
  benchStop: () => invoke<BenchStatus>("bench_stop"),
  benchStatus: () => invoke<BenchStatus>("bench_status"),
  benchOpenGpu: (params: unknown, width: number, height: number, fullscreen: boolean) =>
    invoke<void>("bench_open_gpu", { params, width, height, fullscreen }),
  benchCloseGpu: () => invoke<void>("bench_close_gpu"),
};

export interface BenchStatus {
  running: boolean;
  elapsed: number;
  cpu_threads: number;
  cpu_blocks: number;
  cpu_errors: number;
  mem_gb: number;
  mem_allocated_gb: number;
  mem_passes: number;
  mem_errors: number;
  mem_verified_gb: number;
}

export interface ProcInfo {
  exe: string;
  title: string;
  windowed: boolean;
}

export interface UpdateInfo {
  version: string;
  current: string;
  notes: string;
  url: string;
}

// ---------- OBS browser source ----------

const obsSubs = new Map<string, Set<(p: unknown) => void>>();
let obsState: { config: unknown; snap: Snapshot | null; catalog: CatalogMsg | null } | null = null;
let obsPolling = false;
let obsFirst: Promise<void> | null = null;
let lastT = 0;
let lastConfig = "";
const obsApi = () => new URLSearchParams(location.search).get("api") ?? location.origin;

async function obsFetch() {
  try {
    const r = await fetch(`${obsApi()}/api/state`, { cache: "no-store" });
    obsState = await r.json();
  } catch {
    return;
  }
  const emit = (e: string, p: unknown) => obsSubs.get(e)?.forEach((f) => f(p));
  if (obsState?.snap && obsState.snap.t !== lastT) {
    lastT = obsState.snap.t;
    emit("snapshot", obsState.snap);
  }
  const cfg = JSON.stringify(obsState?.config ?? null);
  if (cfg !== lastConfig) {
    lastConfig = cfg;
    emit("config", cfg);
    if (obsState?.catalog) emit("catalog", obsState.catalog);
  }
}

function startObsPoll() {
  if (obsPolling) return;
  obsPolling = true;
  window.setInterval(obsFetch, 250);
}

async function obsInvoke(cmd: string): Promise<unknown> {
  obsFirst ??= obsFetch();
  await obsFirst;
  if (cmd === "load_config") return obsState?.config ? JSON.stringify(obsState.config) : null;
  if (cmd === "get_catalog") return obsState?.catalog ?? { available: [], extra: [] };
  return null;
}

// ---------- demo data ----------

let tick = 0;
const wave = (period: number, phase = 0) => Math.sin((tick / period) * Math.PI * 2 + phase);
const jitter = (n: number) => (Math.random() - 0.5) * n;

export function demoSnapshot(): Snapshot {
  tick++;
  const fps = 141 + wave(40) * 12 + jitter(6);
  const ft: number[] = [];
  for (let i = 0; i < 70; i++) ft.push(1000 / fps + jitter(1.2) + (Math.random() < 0.02 ? 9 : 0));
  const v: Record<string, number> = {
    fps,
    fps_low1: fps * 0.72,
    fps_low01: fps * 0.55,
    frametime: 1000 / fps,
    gpu_usage: 94 + wave(30) * 4 + jitter(2),
    gpu_temp: 67 + wave(90) * 3,
    gpu_hotspot: 79 + wave(90) * 3,
    gpu_clock: 1905 + jitter(30),
    gpu_mem_clock: 9501,
    gpu_power: 318 + wave(25) * 22 + jitter(8),
    gpu_fan: 58 + wave(90) * 3,
    vram_used: 9820 + wave(200) * 400,
    vram_total: 12288,
    vram_pct: ((9820 + wave(200) * 400) / 12288) * 100,
    cpu_usage: 37 + wave(15) * 10 + jitter(6),
    cpu_temp: 61 + wave(50) * 6 + jitter(1),
    cpu_clock: 4980 + jitter(80),
    cpu_power: 112 + wave(20) * 18,
    ram_used: 14.2 + wave(300) * 0.4,
    ram_total: 31.9,
    ram_pct: ((14.2 + wave(300) * 0.4) / 31.9) * 100,
    disk_read: Math.max(0, 6 + wave(12) * 10 + jitter(4)),
    disk_write: Math.max(0, 1.2 + jitter(1)),
    net_down: Math.max(0, 0.4 + wave(18) * 0.3 + jitter(0.2)),
    net_up: Math.max(0, 0.08 + jitter(0.04)),
  };
  for (let c = 1; c <= 16; c++) v[`cpu_core_${c}`] = Math.max(0, Math.min(100, 30 + wave(10 + c, c) * 28 + jitter(10)));
  return { t: Date.now(), v, ft, fg: "game.exe" };
}

function mockInvoke(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case "load_config":
      return localStorage.getItem("so-config");
    case "save_config":
      localStorage.setItem("so-config", String(args?.json ?? ""));
      return [];
    case "get_catalog":
      return { available: Object.keys(demoSnapshot().v), extra: [] };
    case "get_status":
      return {
        elevated: false, presentmon: "Demo data (running in a browser)", presentmon_path: null,
        nvidia: "Demo GPU", lhm: false, battery: false, recording: false,
      } satisfies Status;
    case "list_monitors":
      return [{ index: 0, name: "Display 1", width: 1920, height: 1080, scale: 1, primary: true }];
    case "list_recordings":
      return [];
    case "list_processes":
      return [
        { exe: "cs2.exe", title: "Counter-Strike 2", windowed: true },
        { exe: "discord.exe", title: "Discord", windowed: true },
        { exe: "eldenring.exe", title: "ELDEN RING", windowed: true },
        { exe: "steam.exe", title: "", windowed: false },
      ];
    case "lhm_status":
      return { installed: false, running: false, serving: false };
    case "obs_status":
      return { running: false, url: null, error: null };
    case "recordings_dir":
      return "";
    default:
      return null;
  }
}
