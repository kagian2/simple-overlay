import type { ReactNode } from "react";
import type { Crosshair } from "../types";

/**
 * Draws a crosshair in physical pixels: sizes are in screen pixels and the SVG is scaled by
 * 1/devicePixelRatio, so a 1px line stays one crisp pixel at 125% or 150% display scaling.
 */
export function CrosshairMark({ c, physical = true }: { c: Crosshair; physical?: boolean }) {
  const dpr = physical ? window.devicePixelRatio || 1 : 1;
  if (c.shape === "image" && c.image) {
    const px = c.imageSize / dpr;
    return <img src={c.image} width={px} height={px} alt="" draggable={false} style={{ display: "block", imageRendering: "pixelated" }} />;
  }

  const t = Math.max(1, c.thickness);
  const ow = c.outline ? Math.max(1, c.outlineWidth) : 0;
  const reach = Math.max(c.gap + c.size, c.shape === "circle" || c.shape === "circle-dot" ? c.size + t : 0, c.dotSize, 2);
  const R = Math.ceil(reach + ow + 2);
  // Odd thickness needs a half-pixel center so lines land on whole pixels.
  const ctr = R + (t % 2 ? 0.5 : 0);
  const size = R * 2 + 1;

  const arms = (rot: boolean, skipTop: boolean) => {
    const g = c.gap;
    const L = c.size;
    const rects = [
      { x: ctr + g, y: ctr - t / 2, w: L, h: t },
      { x: ctr - g - L, y: ctr - t / 2, w: L, h: t },
      { x: ctr - t / 2, y: ctr + g, w: t, h: L },
      ...(skipTop ? [] : [{ x: ctr - t / 2, y: ctr - g - L, w: t, h: L }]),
    ];
    return (mode: "outline" | "fill") => (
      <g transform={rot ? `rotate(45 ${ctr} ${ctr})` : undefined}>
        {rects.map((r, i) => (
          <rect
            key={i}
            x={r.x - (mode === "outline" ? ow : 0)}
            y={r.y - (mode === "outline" ? ow : 0)}
            width={r.w + (mode === "outline" ? ow * 2 : 0)}
            height={r.h + (mode === "outline" ? ow * 2 : 0)}
            fill={mode === "outline" ? c.outlineColor : c.color}
          />
        ))}
      </g>
    );
  };

  const ring = (mode: "outline" | "fill") => (
    <circle cx={ctr} cy={ctr} r={c.size} fill="none" stroke={mode === "outline" ? c.outlineColor : c.color} strokeWidth={t + (mode === "outline" ? ow * 2 : 0)} />
  );
  const chevron = (mode: "outline" | "fill") => (
    <polyline
      points={`${ctr - c.size},${ctr + c.size * 0.75} ${ctr},${ctr} ${ctr + c.size},${ctr + c.size * 0.75}`}
      fill="none" stroke={mode === "outline" ? c.outlineColor : c.color}
      strokeWidth={t + (mode === "outline" ? ow * 2 : 0)} strokeLinecap="square" strokeLinejoin="miter"
    />
  );
  const dot = (mode: "outline" | "fill") => {
    const r = c.dotSize / 2 + (mode === "outline" ? ow : 0);
    return c.dotSize <= 3
      ? <rect x={R + 0.5 - r} y={R + 0.5 - r} width={r * 2} height={r * 2} fill={mode === "outline" ? c.outlineColor : c.color} />
      : <circle cx={R + 0.5} cy={R + 0.5} r={r} fill={mode === "outline" ? c.outlineColor : c.color} />;
  };

  const parts: ((m: "outline" | "fill") => ReactNode)[] = [];
  if (c.shape === "cross") parts.push(arms(false, false));
  if (c.shape === "t") parts.push(arms(false, true));
  if (c.shape === "x") parts.push(arms(true, false));
  if (c.shape === "circle" || c.shape === "circle-dot") parts.push(ring);
  if (c.shape === "chevron") parts.push(chevron);
  if (c.shape === "dot" || c.shape === "circle-dot" || c.dot) parts.push(dot);

  return (
    <svg
      width={size / dpr} height={size / dpr} viewBox={`0 0 ${size} ${size}`}
      shapeRendering={c.shape === "cross" || c.shape === "t" ? "crispEdges" : "geometricPrecision"}
      style={{ display: "block" }} aria-hidden
    >
      {ow > 0 && parts.map((p, i) => <g key={`o${i}`}>{p("outline")}</g>)}
      {parts.map((p, i) => <g key={`f${i}`}>{p("fill")}</g>)}
    </svg>
  );
}
