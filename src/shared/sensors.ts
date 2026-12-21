import type { SensorDef } from "./types";

type Def = Omit<SensorDef, "id" | "available">;

/** Every sensor the backend can produce by name. LHM sensors arrive with their own names. */
export const KNOWN: Record<string, Def> = {
  fps: { name: "Framerate", short: "FPS", unit: "FPS", group: "Frames", max: 240 },
  fps_low1: { name: "1% low", short: "1% low", unit: "FPS", group: "Frames", max: 240 },
  fps_low01: { name: "0.1% low", short: "0.1% low", unit: "FPS", group: "Frames", max: 240 },
  frametime: { name: "Frametime", short: "Frametime", unit: "ms", group: "Frames", max: 40 },

  gpu_usage: { name: "GPU load", short: "GPU", unit: "%", group: "GPU", max: 100 },
  gpu_temp: { name: "GPU temperature", short: "GPU", unit: "°C", group: "GPU", max: 100 },
  gpu_hotspot: { name: "GPU hot spot", short: "Hot spot", unit: "°C", group: "GPU", max: 110 },
  gpu_clock: { name: "GPU core clock", short: "Core", unit: "MHz", group: "GPU", max: 3000 },
  gpu_mem_clock: { name: "GPU memory clock", short: "Mem", unit: "MHz", group: "GPU", max: 12000 },
  gpu_power: { name: "GPU power", short: "Power", unit: "W", group: "GPU", max: 450 },
  gpu_fan: { name: "GPU fan", short: "Fan", unit: "%", group: "GPU", max: 100 },
  gpu_voltage: { name: "GPU core voltage", short: "Volt", unit: "V", group: "GPU", max: 1.2 },
  vram_used: { name: "VRAM used", short: "VRAM", unit: "MB", group: "GPU" },
  vram_total: { name: "VRAM total", short: "VRAM total", unit: "MB", group: "GPU" },
  vram_pct: { name: "VRAM usage", short: "VRAM", unit: "%", group: "GPU", max: 100 },

  cpu_usage: { name: "CPU load", short: "CPU", unit: "%", group: "CPU", max: 100 },
  cpu_temp: { name: "CPU temperature", short: "CPU", unit: "°C", group: "CPU", max: 100 },
  cpu_clock: { name: "CPU clock", short: "Clock", unit: "MHz", group: "CPU", max: 6000 },
  cpu_power: { name: "CPU package power", short: "Power", unit: "W", group: "CPU", max: 250 },
  cpu_voltage: { name: "CPU core voltage", short: "Volt", unit: "V", group: "CPU", max: 1.5 },

  ram_used: { name: "RAM used", short: "RAM", unit: "GB", group: "Memory" },
  ram_total: { name: "RAM total", short: "RAM total", unit: "GB", group: "Memory" },
  ram_pct: { name: "RAM usage", short: "RAM", unit: "%", group: "Memory", max: 100 },

  disk_read: { name: "Disk read", short: "Read", unit: "MB/s", group: "Disk & network" },
  disk_write: { name: "Disk write", short: "Write", unit: "MB/s", group: "Disk & network" },
  net_down: { name: "Download", short: "Down", unit: "MB/s", group: "Disk & network" },
  net_up: { name: "Upload", short: "Up", unit: "MB/s", group: "Disk & network" },

  battery_pct: { name: "Battery", short: "Battery", unit: "%", group: "System", max: 100 },
  battery_charging: { name: "Charging", short: "Charging", unit: "", group: "System" },
  time: { name: "Clock", short: "Time", unit: "", group: "System" },
};

export const GROUP_ORDER = ["Frames", "GPU", "CPU", "Memory", "Disk & network", "System", "CPU cores"];

/** Sensors computed in the UI, always available. */
export const LOCAL_SENSORS = new Set(["time"]);

export function describe(id: string, extra?: Map<string, Def>): Def {
  const k = KNOWN[id];
  if (k) return k;
  const core = /^cpu_core_(\d+)$/.exec(id);
  if (core) return { name: `Core ${core[1]} load`, short: `C${core[1]}`, unit: "%", group: "CPU cores", max: 100 };
  const e = extra?.get(id);
  if (e) return e;
  return { name: id, short: id, unit: "", group: "Other" };
}

/** Upper bound used by gauges and graph scales. */
export function maxFor(def: Def, id: string, values: Record<string, number>): number | undefined {
  if (def.max) return def.max;
  if (id === "vram_used") return values.vram_total;
  if (id === "ram_used") return values.ram_total;
  if (def.unit === "%") return 100;
  if (def.unit === "°C") return 100;
  return undefined;
}

const DECIMALS: Record<string, number> = {
  "%": 0, "°C": 0, MHz: 0, W: 0, FPS: 0, MB: 0, RPM: 0,
  GB: 1, ms: 1, "MB/s": 1, V: 3, A: 1,
};

export function formatValue(id: string, v: number | undefined, unit: string): string {
  if (id === "time") {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  if (v === undefined || !Number.isFinite(v)) return "–";
  if (id === "battery_charging") return v > 0 ? "Yes" : "No";
  if (unit === "MB" && v >= 1024) return (v / 1024).toFixed(1);
  const d = DECIMALS[unit] ?? (Math.abs(v) < 10 ? 1 : 0);
  if (unit === "MB/s" && v >= 100) return v.toFixed(0);
  return v.toFixed(d);
}

/** Display unit; MB flips to GB when the value is large, °C shortens to °. */
export function displayUnit(unit: string, v: number | undefined, compact: boolean): string {
  if (unit === "MB" && v !== undefined && v >= 1024) return "GB";
  if (compact && unit === "°C") return "°";
  return unit;
}
