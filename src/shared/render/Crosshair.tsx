import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { listen } from "../bridge";
import type { Crosshair } from "../types";

// ---- hold key state (overlay only; the backend watches the key) ----

let held = false;
const holdSubs = new Set<() => void>();
let holdStarted = false;

/** Starts listening for the crosshair hold key. Call once in windows that draw the live overlay. */
export function startCrosshairHold() {
  if (holdStarted) return;
  holdStarted = true;
  listen<boolean>("crosshair-hold", (v) => {
    held = v;
    holdSubs.forEach((f) => f());
  });
}

function useHeld() {
  return useSyncExternalStore(
    (f) => (holdSubs.add(f), () => holdSubs.delete(f)),
    () => held,
  );
}

// ---- effects: one shared 12 Hz clock, only running while an effect is on screen ----
// A CSS animation would repaint the overlay at the monitor's refresh rate over the game.

let fxTime = 0;
let fxTimer = 0;
const fxSubs = new Set<() => void>();

function subscribeFx(f: () => void) {
  fxSubs.add(f);
  if (!fxTimer) {
    fxTimer = window.setInterval(() => {
      fxTime = performance.now();
      fxSubs.forEach((s) => s());
    }, 83);
  }
  return () => {
    fxSubs.delete(f);
    if (!fxSubs.size && fxTimer) {
      clearInterval(fxTimer);
      fxTimer = 0;
    }
  };
}

const noFx = () => () => {};

function useFx(effect: Crosshair["effect"], opacity: number): CSSProperties {
  const t = useSyncExternalStore(effect && effect !== "none" ? subscribeFx : noFx, () => fxTime);
  if (effect === "pulse") return { opacity: opacity * (1 - 0.65 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 1600))) };
  if (effect === "cycle") return { opacity, filter: `hue-rotate(${Math.round(((t / 4000) * 360) % 360)}deg)` };
  return { opacity };
}

type Mode = "outline" | "fill";

/**
 * Draws a crosshair in physical pixels: sizes are in screen pixels and the SVG is scaled by
 * 1/devicePixelRatio, so a 1px line stays one crisp pixel at 125% or 150% display scaling.
 */
export function CrosshairMark({ c: base, physical = true, live = true }: { c: Crosshair; physical?: boolean; live?: boolean }) {
  const isHeld = useHeld() && live;
  const fx = useFx(base.effect, base.opacity ?? 1);
  const dpr = physical ? window.devicePixelRatio || 1 : 1;

  let c = base;
  if (isHeld) {
    if (c.holdAction === "hide") return null;
    if (c.holdAction === "color") c = { ...c, color: c.holdColor };
    if (c.holdAction === "shrink") c = { ...c, size: Math.max(1, Math.round(c.size / 2)), gap: Math.round(c.gap / 2), outer: false };
  }

  if (c.shape === "image" && c.image) {
    const px = c.imageSize / dpr;
    return (
      <img src={c.image} width={px} height={px} alt="" draggable={false}
        style={{ display: "block", imageRendering: "pixelated", ...fx }} />
    );
  }
  if (c.shape === "pixel" && c.pixel) return <PixelMark c={c} dpr={dpr} fx={fx} />;

  const t = Math.max(1, c.thickness);
  const ow = c.outline ? Math.max(1, c.outlineWidth) : 0;
  const ringR = c.shape === "circle-cross" ? c.gap + c.size + t + 1 : c.size;
  const reach = Math.max(
    c.gap + c.size,
    c.shape.startsWith("circle") ? ringR + t : 0,
    c.shape === "square" || c.shape === "diamond" || c.shape === "triangle" ? c.size * 1.5 + t : 0,
    c.outer ? c.outerGap + c.outerLength : 0,
    c.dotSize,
    2,
  );
  const R = Math.ceil(reach + ow + 2);
  // Odd thickness needs a half-pixel center so lines land on whole pixels.
  const ctr = R + (t % 2 ? 0.5 : 0);
  const size = R * 2 + 1;
  const ink = (m: Mode) => (m === "outline" ? c.outlineColor : c.color);
  const grow = (m: Mode) => (m === "outline" ? ow : 0);

  const armSet = (g: number, L: number, th: number, rot: boolean, skipTop: boolean, alpha = 1) => {
    const cc = R + (th % 2 ? 0.5 : 0);
    const rects = [
      { x: cc + g, y: cc - th / 2, w: L, h: th },
      { x: cc - g - L, y: cc - th / 2, w: L, h: th },
      { x: cc - th / 2, y: cc + g, w: th, h: L },
      ...(skipTop ? [] : [{ x: cc - th / 2, y: cc - g - L, w: th, h: L }]),
    ];
    return (m: Mode) => (
      <g transform={rot ? `rotate(45 ${cc} ${cc})` : undefined} opacity={alpha}>
        {rects.map((r, i) => (
          <rect key={i} x={r.x - grow(m)} y={r.y - grow(m)} width={r.w + grow(m) * 2} height={r.h + grow(m) * 2} fill={ink(m)} />
        ))}
      </g>
    );
  };
  const stroke = (m: Mode) => ({ fill: "none", stroke: ink(m), strokeWidth: t + grow(m) * 2 });

  const ring = (m: Mode) => <circle cx={ctr} cy={ctr} r={ringR} {...stroke(m)} />;
  const square = (m: Mode) => <rect x={ctr - c.size} y={ctr - c.size} width={c.size * 2} height={c.size * 2} {...stroke(m)} />;
  const diamond = (m: Mode) => {
    const s = c.size * 1.3;
    return <polygon points={`${ctr},${ctr - s} ${ctr + s},${ctr} ${ctr},${ctr + s} ${ctr - s},${ctr}`} {...stroke(m)} strokeLinejoin="miter" />;
  };
  const triangle = (m: Mode) => {
    const s = c.size * 1.4;
    return <polygon points={`${ctr},${ctr - s} ${ctr + s * 0.87},${ctr + s * 0.5} ${ctr - s * 0.87},${ctr + s * 0.5}`} {...stroke(m)} strokeLinejoin="miter" />;
  };
  const chevron = (m: Mode) => (
    <polyline
      points={`${ctr - c.size},${ctr + c.size * 0.75} ${ctr},${ctr} ${ctr + c.size},${ctr + c.size * 0.75}`}
      {...stroke(m)} strokeLinecap="square" strokeLinejoin="miter"
    />
  );
  const dot = (m: Mode) => {
    const r = c.dotSize / 2 + grow(m);
    return c.dotSize <= 3
      ? <rect x={R + 0.5 - r} y={R + 0.5 - r} width={r * 2} height={r * 2} fill={ink(m)} />
      : <circle cx={R + 0.5} cy={R + 0.5} r={r} fill={ink(m)} />;
  };

  const parts: ((m: Mode) => ReactNode)[] = [];
  if (c.shape === "cross" || c.shape === "circle-cross") parts.push(armSet(c.gap, c.size, t, false, false));
  if (c.shape === "t") parts.push(armSet(c.gap, c.size, t, false, true));
  if (c.shape === "x") parts.push(armSet(c.gap, c.size, t, true, false));
  if (c.shape.startsWith("circle")) parts.push(ring);
  if (c.shape === "square") parts.push(square);
  if (c.shape === "diamond") parts.push(diamond);
  if (c.shape === "triangle") parts.push(triangle);
  if (c.shape === "chevron") parts.push(chevron);
  if (c.outer && c.shape !== "dot") parts.push(armSet(c.outerGap, c.outerLength, Math.max(1, c.outerThickness), c.shape === "x", c.shape === "t", c.outerOpacity));
  if (c.shape === "dot" || c.shape === "circle-dot" || c.dot) parts.push(dot);

  const crisp = c.shape === "cross" || c.shape === "t" || c.shape === "square";
  return (
    <svg
      width={size / dpr} height={size / dpr} viewBox={`0 0 ${size} ${size}`}
      shapeRendering={crisp ? "crispEdges" : "geometricPrecision"}
      style={{ display: "block", ...fx }} aria-hidden
    >
      {ow > 0 && parts.map((p, i) => <g key={`o${i}`}>{p("outline")}</g>)}
      {parts.map((p, i) => <g key={`f${i}`}>{p("fill")}</g>)}
    </svg>
  );
}

function PixelMark({ c, dpr, fx }: { c: Crosshair; dpr: number; fx: CSSProperties }) {
  const art = c.pixel!;
  const s = Math.max(1, Math.round(c.pixelScale));
  const n = art.size;
  const cells: ReactNode[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const ch = art.data[y * n + x];
      if (!ch || ch === ".") continue;
      const col = art.palette[Number(ch)] ?? c.color;
      cells.push(<rect key={y * n + x} x={x} y={y} width={1} height={1} fill={col} />);
    }
  }
  return (
    <svg width={(n * s) / dpr} height={(n * s) / dpr} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges"
      style={{ display: "block", ...fx }} aria-hidden>
      {cells}
    </svg>
  );
}
