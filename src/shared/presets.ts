import type { Config, Crosshair, Item, Layout, Widget, WidgetKind, WidgetStyle } from "./types";

export const uid = () => Math.random().toString(36).slice(2, 10);

export const BASE_STYLE: WidgetStyle = {
  font: "Bahnschrift",
  fontSize: 15,
  fontWeight: 600,
  text: "#FFFFFF",
  label: "#9DB1C2",
  unit: "#B8C4CE",
  accent: "#3CC2AE",
  bg: "#0E1216",
  bgOpacity: 0.7,
  border: "#FFFFFF",
  borderOpacity: 0,
  radius: 10,
  padding: 10,
  gap: 12,
  shadow: false,
  outline: false,
  showLabels: true,
  showUnits: true,
  direction: "row",
  separator: "none",
  graphWidth: 220,
  graphHeight: 56,
  gaugeSize: 68,
  gaugeThickness: 6,
};

const items = (...ids: (string | Partial<Item> & { sensor: string })[]): Item[] =>
  ids.map((x) => (typeof x === "string" ? { id: uid(), sensor: x } : { id: uid(), ...x }));

function widget(kind: WidgetKind, name: string, pos: Pick<Widget, "x" | "y" | "anchor">, its: Item[], style: Partial<WidgetStyle>): Widget {
  return { id: uid(), name, kind, ...pos, scale: 1, opacity: 1, items: its, style: { ...BASE_STYLE, ...style } };
}

export const BASE_CROSSHAIR: Crosshair = {
  shape: "cross",
  color: "#3CFF8F",
  size: 8,
  thickness: 2,
  gap: 4,
  dot: false,
  dotSize: 2,
  outline: true,
  outlineColor: "#000000",
  outlineWidth: 1,
  imageSize: 32,
  opacity: 1,
  outer: false,
  outerLength: 4,
  outerThickness: 2,
  outerGap: 14,
  outerOpacity: 0.5,
  pixelScale: 2,
  effect: "none",
  holdAction: "none",
  holdColor: "#FF2E2E",
};

/** Quick starting points shown in the crosshair editor. */
export const CROSSHAIR_STYLES: { name: string; value: Partial<Crosshair> }[] = [
  { name: "Classic", value: { shape: "cross", size: 8, thickness: 2, gap: 4, dot: false } },
  { name: "Cross and dot", value: { shape: "cross", size: 6, thickness: 2, gap: 5, dot: true, dotSize: 2 } },
  { name: "Dot", value: { shape: "dot", dotSize: 4, dot: true } },
  { name: "Circle", value: { shape: "circle-dot", size: 10, thickness: 2, dot: true, dotSize: 2 } },
  { name: "T", value: { shape: "t", size: 7, thickness: 2, gap: 3 } },
  { name: "Chevron", value: { shape: "chevron", size: 8, thickness: 2 } },
  { name: "Circle cross", value: { shape: "circle-cross", size: 6, thickness: 1, gap: 3, dot: false } },
  { name: "Square", value: { shape: "square", size: 6, thickness: 1, dot: true, dotSize: 2 } },
  { name: "Diamond", value: { shape: "diamond", size: 7, thickness: 1, dot: true, dotSize: 2 } },
  { name: "Triangle", value: { shape: "triangle", size: 7, thickness: 1, dot: false } },
  { name: "Inner and outer", value: { shape: "cross", size: 4, thickness: 2, gap: 3, dot: false, outer: true, outerLength: 3, outerGap: 12 } },
];

export interface Preset {
  id: string;
  name: string;
  description: string;
  make: () => Widget[];
}

export const PRESETS: Preset[] = [
  {
    id: "pill",
    name: "Pill",
    description: "A small capsule in the corner with the three numbers that matter.",
    make: () => [
      widget("pill", "Pill", { x: 0.988, y: 0.018, anchor: "tr" },
        items("fps", "gpu_temp", "cpu_temp"),
        { fontSize: 14, radius: 999, padding: 7, gap: 10, bgOpacity: 0.72, separator: "dot", label: "#8FA2B3" }),
    ],
  },
  {
    id: "strip",
    name: "Compact bar",
    description: "One thin line along the top edge. Lots of data, little height.",
    make: () => [
      widget("strip", "Top bar", { x: 0.5, y: 0, anchor: "tc" },
        items("fps", "frametime", "gpu_usage", "gpu_temp", "vram_used", "cpu_usage", "cpu_temp", "ram_used", "time"),
        { fontSize: 13, radius: 0, padding: 6, gap: 14, bgOpacity: 0.62, separator: "bar", fontWeight: 500 }),
    ],
  },
  {
    id: "classic",
    name: "Afterburner classic",
    description: "Dense rows per device, colored labels, no background. Built for benchmarking.",
    make: () => [
      widget("classic", "Classic", { x: 0.012, y: 0.02, anchor: "tl" },
        items(
          "gpu_usage", "gpu_temp", "gpu_clock", "gpu_power", "vram_used",
          "cpu_usage", "cpu_temp", "cpu_clock",
          "ram_used",
          { sensor: "fps" }, { sensor: "frametime", spark: true },
        ),
        {
          fontSize: 17, fontWeight: 700, bgOpacity: 0, outline: true, label: "#FF9A3C", unit: "#F2F2F2",
          text: "#FFFFFF", showLabels: false, gap: 10, padding: 4, accent: "#FF9A3C",
        }),
    ],
  },
  {
    id: "gauges",
    name: "Gauges",
    description: "Rings for load and temperature. Readable at a glance from the corner of your eye.",
    make: () => [
      widget("gauges", "Gauges", { x: 0.012, y: 0.975, anchor: "bl" },
        items(
          { sensor: "gpu_usage", color: "#3CC2AE" },
          { sensor: "gpu_temp", color: "#FF8F5A" },
          { sensor: "cpu_usage", color: "#6FA8FF" },
          { sensor: "cpu_temp", color: "#FFB547" },
          { sensor: "ram_pct", color: "#C792EA" },
        ),
        { fontSize: 15, radius: 16, padding: 12, gap: 14, bgOpacity: 0.6 }),
    ],
  },
  {
    id: "minimal",
    name: "Minimal corner",
    description: "Just the numbers, stacked, with a thin outline so they read over anything.",
    make: () => [
      widget("minimal", "Minimal", { x: 0.99, y: 0.02, anchor: "tr" },
        items("fps", "gpu_temp", "cpu_temp"),
        { fontSize: 20, bgOpacity: 0, outline: true, direction: "column", gap: 2, padding: 0, label: "#D3DCE4" }),
    ],
  },
  {
    id: "dashboard",
    name: "Graph dashboard",
    description: "Frametime, load and temperatures as stacked live graphs, so you can spot what's holding you back.",
    make: () => [
      widget("graph", "Dashboard", { x: 0.988, y: 0.5, anchor: "mr" },
        items(
          { sensor: "frametime", color: "#3CC2AE" },
          { sensor: "gpu_usage", color: "#6FA8FF" },
          { sensor: "cpu_usage", color: "#C792EA" },
          { sensor: "gpu_temp", color: "#FF8F5A" },
          { sensor: "cpu_temp", color: "#FFB547" },
        ),
        { fontSize: 12, radius: 12, padding: 12, gap: 10, bgOpacity: 0.62, graphWidth: 220, graphHeight: 40, direction: "column" }),
    ],
  },
  {
    id: "crosshair",
    name: "Crosshair",
    description: "A crisp crosshair in the exact center of the screen. Shape, size, gap, color and outline are all yours.",
    make: () => [{
      ...widget("crosshair", "Crosshair", { x: 0.5, y: 0.5, anchor: "mc" }, [], { bgOpacity: 0 }),
      crosshair: { ...BASE_CROSSHAIR },
    }],
  },
  {
    id: "text",
    name: "Custom text",
    description: "Your own words, with live values mixed in. Type {fps} or {gpu_temp} to insert a reading.",
    make: () => [{
      ...widget("text", "Text", { x: 0.5, y: 0.03, anchor: "tc" }, [], { fontSize: 16, bgOpacity: 0.6, padding: 8, radius: 8 }),
      text: "Playing at {fps} FPS",
    }],
  },
  {
    id: "graph",
    name: "Frametime graph",
    description: "A live frametime trace with the current value. Spikes show stutter.",
    make: () => [
      widget("graph", "Frametime", { x: 0.012, y: 0.975, anchor: "bl" },
        items({ sensor: "frametime", color: "#3CC2AE" }),
        { fontSize: 13, radius: 10, padding: 10, bgOpacity: 0.62, graphWidth: 260, graphHeight: 64 }),
    ],
  },
];

export function newWidget(kind: WidgetKind): Widget {
  const presetFor: Record<WidgetKind, string> = {
    pill: "pill", strip: "strip", classic: "classic", gauges: "gauges", minimal: "minimal", graph: "graph",
    crosshair: "crosshair", text: "text",
  };
  const w = PRESETS.find((p) => p.id === presetFor[kind])!.make()[0];
  return { ...w, x: 0.5, y: kind === "crosshair" ? 0.5 : 0.4, anchor: "mc" };
}

export function presetWidgets(id: string): Widget[] {
  return PRESETS.find((p) => p.id === id)!.make();
}

export function layoutFromPreset(presetId: string, name?: string): Layout {
  const p = PRESETS.find((x) => x.id === presetId) ?? PRESETS[0];
  return { id: uid(), name: name ?? p.name, widgets: p.make() };
}

export const DEFAULT_HOTKEYS = {
  toggleOverlay: "Ctrl+Shift+O",
  nextLayout: "Ctrl+Shift+L",
  toggleRecording: "Ctrl+Shift+R",
  toggleCrosshair: "Ctrl+Shift+X",
  nextCrosshair: "Ctrl+Shift+C",
};

/** Fills fields added in later versions so old configs and imports keep working. */
export function normalizeConfig(raw: unknown): Config {
  const d = defaultConfig();
  const c = (raw && typeof raw === "object" ? raw : {}) as Partial<Config>;
  const layouts = Array.isArray(c.layouts) && c.layouts.length ? c.layouts.map(normalizeLayout) : d.layouts;
  return {
    ...d,
    ...c,
    hotkeys: { ...d.hotkeys, ...(c.hotkeys ?? {}) },
    layouts,
    activeLayoutId: layouts.some((l) => l.id === c.activeLayoutId) ? c.activeLayoutId! : layouts[0].id,
    profiles: Array.isArray(c.profiles) ? c.profiles : [],
    crosshairs: Array.isArray(c.crosshairs) ? c.crosshairs.map((s) => ({ ...s, c: { ...BASE_CROSSHAIR, ...s.c } })) : [],
    version: 1,
  };
}

export function normalizeLayout(l: Layout): Layout {
  return {
    id: l.id || uid(),
    name: l.name || "Layout",
    widgets: (l.widgets ?? []).map((w) => ({
      ...w,
      id: w.id || uid(),
      scale: w.scale ?? 1,
      opacity: w.opacity ?? 1,
      items: (w.items ?? []).map((i) => ({ ...i, id: i.id || uid() })),
      style: { ...BASE_STYLE, ...(w.style ?? {}) },
      crosshair: w.kind === "crosshair" || w.crosshair ? { ...BASE_CROSSHAIR, ...(w.crosshair ?? {}) } : undefined,
    })),
  };
}

export function defaultConfig(): Config {
  const everyday = layoutFromPreset("pill", "Everyday");
  const bench: Layout = {
    id: uid(),
    name: "Benchmark",
    widgets: [...presetWidgets("classic"), ...presetWidgets("graph")],
  };
  return {
    version: 1,
    theme: "system",
    layouts: [everyday, bench],
    activeLayoutId: everyday.id,
    profiles: [],
    hotkeys: DEFAULT_HOTKEYS,
    sampleMs: 500,
    monitor: -1,
    presentmonPath: "",
    closeToTray: true,
    overlayVisible: true,
    scene: "day",
    snap: true,
    focusOnly: false,
    hideFromCapture: false,
    obsEnabled: false,
    obsPort: 4477,
    smoothing: 0,
    autoUpdate: true,
    lhmAutoStart: true,
    crosshairs: [],
    crosshairHoldKey: "",
    runAsAdmin: true,
    popoutOnStart: false,
  };
}
