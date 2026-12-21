export type Anchor = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br";

/** How a widget lays out its sensors. */
export type WidgetKind = "pill" | "strip" | "classic" | "gauges" | "graph" | "minimal";

export interface Item {
  id: string;
  sensor: string;
  /** Overrides the sensor's short name. */
  label?: string;
  /** Value color; falls back to the widget's text color. */
  color?: string;
  /** Upper bound for gauges and graphs; falls back to the sensor's max. */
  max?: number;
  /** Small inline graph next to the value (classic and minimal). */
  spark?: boolean;
}

export interface WidgetStyle {
  font: string;
  fontSize: number;
  fontWeight: number;
  text: string;
  label: string;
  unit: string;
  accent: string;
  bg: string;
  bgOpacity: number;
  border: string;
  borderOpacity: number;
  radius: number;
  padding: number;
  gap: number;
  shadow: boolean;
  outline: boolean;
  showLabels: boolean;
  showUnits: boolean;
  direction: "row" | "column";
  separator: "none" | "dot" | "bar";
  graphWidth: number;
  graphHeight: number;
  gaugeSize: number;
  gaugeThickness: number;
}

export interface Widget {
  id: string;
  name: string;
  kind: WidgetKind;
  /** Position of the anchor point, as a fraction of the screen (0..1). */
  x: number;
  y: number;
  anchor: Anchor;
  scale: number;
  opacity: number;
  hidden?: boolean;
  items: Item[];
  style: WidgetStyle;
}

export interface Layout {
  id: string;
  name: string;
  widgets: Widget[];
}

export interface Profile {
  id: string;
  exe: string;
  layoutId: string;
}

export interface Hotkeys {
  toggleOverlay: string;
  nextLayout: string;
  toggleRecording: string;
}

export type Theme = "system" | "light" | "dark";
export type StageScene = "day" | "night" | "dark" | "light";

export interface Config {
  version: 1;
  theme: Theme;
  layouts: Layout[];
  activeLayoutId: string;
  profiles: Profile[];
  hotkeys: Hotkeys;
  sampleMs: number;
  monitor: number;
  presentmonPath: string;
  closeToTray: boolean;
  overlayVisible: boolean;
  scene: StageScene;
  snap: boolean;
}

export interface SensorDef {
  id: string;
  name: string;
  short: string;
  unit: string;
  group: string;
  max?: number;
  available: boolean;
}

export interface Snapshot {
  t: number;
  v: Record<string, number>;
  ft: number[];
  fg: string;
}

export interface Status {
  elevated: boolean;
  presentmon: string;
  presentmon_path: string | null;
  nvidia: string | null;
  lhm: boolean;
  battery: boolean;
  recording: boolean;
}

export interface RecordingSummary {
  name: string;
  started: string;
  game: string;
  duration_s: number;
  csv: string;
  frames: number;
  avg_fps: number | null;
  low1: number | null;
  low01: number | null;
  stats: { id: string; avg: number; min: number; max: number }[];
}

export interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}
