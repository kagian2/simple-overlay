export type Anchor = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br";

/** How a widget lays out its sensors. */
export type WidgetKind = "pill" | "strip" | "classic" | "gauges" | "graph" | "minimal" | "crosshair" | "text";

/** Where a widget appears: the player's screen, the OBS browser source, or both. */
export type Surface = "both" | "screen" | "stream";

export type CrosshairShape =
  | "cross" | "t" | "x" | "dot" | "circle" | "circle-dot" | "circle-cross" | "chevron"
  | "square" | "diamond" | "triangle" | "pixel" | "image";

/** Drawn crosshair: `data` has size*size characters, "." empty or a digit indexing `palette`. */
export interface PixelArt {
  size: number;
  palette: string[];
  data: string;
}

export type CrosshairEffect = "none" | "pulse" | "cycle";
export type HoldAction = "none" | "hide" | "color" | "shrink";

export interface Crosshair {
  shape: CrosshairShape;
  color: string;
  /** Arm length, or ring radius, in screen pixels. */
  size: number;
  thickness: number;
  gap: number;
  dot: boolean;
  dotSize: number;
  outline: boolean;
  outlineColor: string;
  outlineWidth: number;
  image?: string;
  imageSize: number;
  /** 0..1, for the whole crosshair. */
  opacity: number;
  /** Second set of lines further out (Valorant's outer lines). */
  outer: boolean;
  outerLength: number;
  outerThickness: number;
  outerGap: number;
  outerOpacity: number;
  pixel?: PixelArt;
  /** Screen pixels per drawn pixel. */
  pixelScale: number;
  effect: CrosshairEffect;
  /** What happens while the hold key (Config.crosshairHoldKey) is down. */
  holdAction: HoldAction;
  holdColor: string;
}

export interface SavedCrosshair {
  id: string;
  name: string;
  c: Crosshair;
}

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
  show?: Surface;
  items: Item[];
  style: WidgetStyle;
  crosshair?: Crosshair;
  /** Text widget content. {sensor_id} inserts a live value. */
  text?: string;
}

export interface Layout {
  id: string;
  name: string;
  widgets: Widget[];
}

export interface Profile {
  id: string;
  exe: string;
  /** Empty = the default (active) layout. */
  layoutId: string;
  /** "" = the layout's own crosshair, "none" = hide crosshairs, otherwise a saved crosshair id. */
  crosshair?: string;
}

export interface Hotkeys {
  toggleOverlay: string;
  nextLayout: string;
  toggleRecording: string;
  toggleCrosshair: string;
  nextCrosshair: string;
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
  /** Only draw the overlay while a game from the profiles list has focus. */
  focusOnly: boolean;
  hideFromCapture: boolean;
  obsEnabled: boolean;
  obsPort: number;
  /** 0 = off, up to 0.85 = heavy averaging of displayed values. */
  smoothing: number;
  autoUpdate: boolean;
  lhmAutoStart: boolean;
  crosshairs: SavedCrosshair[];
  /** Key or mouse button watched for the crosshair hold action ("RMB", "Shift", ...). "" = off. */
  crosshairHoldKey: string;
  /** Relaunch elevated (through a scheduled task, so no prompt after the first time). */
  runAsAdmin: boolean;
  /** Open the stats window when the app starts. */
  popoutOnStart: boolean;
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
