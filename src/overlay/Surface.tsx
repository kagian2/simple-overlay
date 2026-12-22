import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, inTauri, listen } from "../shared/bridge";
import { startCatalog } from "../shared/catalog";
import { setSmoothing, startLive, useLive } from "../shared/live";
import { normalizeConfig } from "../shared/presets";
import { startCrosshairHold } from "../shared/render/Crosshair";
import { OverlayView } from "../shared/render/OverlayView";
import { BASE_CROSSHAIR, presetWidgets } from "../shared/presets";
import type { Config, Layout, Widget } from "../shared/types";

/** The size widgets are laid out against. On screen that is the monitor, not the window:
 *  the window shrinks to the widgets so the game isn't covered by a full-screen layer. */
function useScreen(fitted: boolean) {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    if (fitted) {
      api.overlayScreen().then(([w, h]) => setSize({ w, h })).catch(() => {});
      return listen<[number, number]>("overlay-screen", ([w, h]) => setSize({ w, h }));
    }
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [fitted]);
  return size;
}

const PAD = 16;
const STEP = 32;

/** Bounding box of every drawn widget, padded and snapped to a grid so small changes
 *  (a number gaining a digit) don't resize the window. */
function measure(root: HTMLElement, ox: number, oy: number, sw: number, sh: number) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  root.querySelectorAll<HTMLElement>(".so-pos").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    x0 = Math.min(x0, r.left + ox);
    y0 = Math.min(y0, r.top + oy);
    x1 = Math.max(x1, r.right + ox);
    y1 = Math.max(y1, r.bottom + oy);
  });
  if (x0 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.max(0, Math.floor((x0 - PAD) / STEP) * STEP);
  const y = Math.max(0, Math.floor((y0 - PAD) / STEP) * STEP);
  const r = Math.min(sw, Math.ceil((x1 + PAD) / STEP) * STEP);
  const b = Math.min(sh, Math.ceil((y1 + PAD) / STEP) * STEP);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, b - y) };
}

/** The layout to draw right now, or null when focus mode hides the overlay. */
export function resolveLayout(config: Config, fgExe: string): Layout | null {
  const fg = fgExe.toLowerCase();
  const profile = fg ? config.profiles.find((p) => p.exe && p.exe.toLowerCase() === fg) : undefined;
  if (config.focusOnly && !profile) return null;
  const layout =
    config.layouts.find((l) => l.id === profile?.layoutId) ??
    config.layouts.find((l) => l.id === config.activeLayoutId) ??
    config.layouts[0] ??
    null;
  if (!layout || !profile?.crosshair) return layout;

  // Per-game crosshair: none, or a saved one in place of (or added to) the layout's own.
  if (profile.crosshair === "none") return { ...layout, widgets: layout.widgets.filter((w) => w.kind !== "crosshair") };
  const saved = config.crosshairs.find((s) => s.id === profile.crosshair);
  if (!saved) return layout;
  const has = layout.widgets.some((w) => w.kind === "crosshair");
  const widgets: Widget[] = has
    ? layout.widgets.map((w) => (w.kind === "crosshair" ? { ...w, crosshair: saved.c, hidden: false } : w))
    : [...layout.widgets, gameCrosshair(saved.c)];
  return { ...layout, widgets };
}

function gameCrosshair(c: Widget["crosshair"]): Widget {
  const base = { ...BASE_CROSSHAIR, ...c };
  return { ...presetWidgets("crosshair")[0], id: "game-crosshair", crosshair: base };
}

/** Renders the live overlay for the player's screen or for the OBS browser source. */
export function Surface({ surface }: { surface: "screen" | "stream" }) {
  const [config, setConfig] = useState<Config | null>(null);
  const live = useLive();
  const fitted = surface === "screen" && inTauri;
  const { w, h } = useScreen(fitted);
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const sent = useRef("");

  // After every render, fit the window to what was drawn.
  useLayoutEffect(() => {
    if (!fitted || !ref.current) return;
    const r = measure(ref.current, offset.x, offset.y, w, h);
    const key = `${r.x},${r.y},${r.w},${r.h}`;
    if (key === sent.current) return;
    sent.current = key;
    api.overlayRegion(r.x, r.y, r.w, r.h).catch(() => {});
    if (r.w > 0 && (r.x !== offset.x || r.y !== offset.y)) setOffset({ x: r.x, y: r.y });
  });

  useEffect(() => {
    startLive();
    startCatalog();
    if (surface === "screen") startCrosshairHold();
    const apply = (json: string | null) => {
      const c = normalizeConfig(json ? JSON.parse(json) : null);
      setSmoothing(c.smoothing);
      setConfig(c);
    };
    api.loadConfig().then(apply);
    return listen<string>("config", apply);
  }, []);

  const layout = config ? resolveLayout(config, live.snap.fg) : null;
  if (!fitted) return layout ? <OverlayView widgets={layout.widgets} live={live} width={w} height={h} surface={surface} /> : null;
  return (
    <div ref={ref} style={{ position: "absolute", left: -offset.x, top: -offset.y }}>
      {layout && <OverlayView widgets={layout.widgets} live={live} width={w} height={h} surface={surface} />}
    </div>
  );
}
