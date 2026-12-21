import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useDef } from "../catalog";
import type { LiveView } from "../live";
import { displayUnit, formatValue, maxFor } from "../sensors";
import type { Anchor, Item, Widget, WidgetStyle } from "../types";
import { niceMax, Ring, Spark } from "./marks";
import { CrosshairMark } from "./Crosshair";
import { BASE_CROSSHAIR } from "../presets";
import "./overlay-widgets.css";

const ANCHOR_FRAC: Record<Anchor, [number, number]> = {
  tl: [0, 0], tc: [0.5, 0], tr: [1, 0],
  ml: [0, 0.5], mc: [0.5, 0.5], mr: [1, 0.5],
  bl: [0, 1], bc: [0.5, 1], br: [1, 1],
};

export function anchorFrac(a: Anchor) {
  return ANCHOR_FRAC[a];
}

export function rgba(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

const GROUP_LABEL: Record<string, string> = {
  Frames: "FPS", GPU: "GPU", CPU: "CPU", Memory: "RAM", "Disk & network": "I/O", System: "SYS", "CPU cores": "CORES",
};

interface Ctx {
  live: LiveView;
  def: ReturnType<typeof useDef>;
}

function seriesFor(ctx: Ctx, sensor: string) {
  return sensor === "frametime" ? ctx.live.frametimes() : ctx.live.history(sensor);
}

function Value({ ctx, item, s, compact, showUnit = s.showUnits }: { ctx: Ctx; item: Item; s: WidgetStyle; compact?: boolean; showUnit?: boolean }) {
  const d = ctx.def(item.sensor);
  const v = ctx.live.snap.v[item.sensor];
  const unit = displayUnit(d.unit, v, !!compact);
  return (
    <span className="so-val">
      <span className="so-num" style={{ color: item.color || s.text }}>{formatValue(item.sensor, v, d.unit)}</span>
      {showUnit && unit && (
        <span className="so-unit" style={{ color: s.unit }}>{unit === "°" || unit === "°C" ? unit : `\u2009${unit}`}</span>
      )}
    </span>
  );
}

function Label({ ctx, item, s }: { ctx: Ctx; item: Item; s: WidgetStyle }) {
  return <span className="so-label" style={{ color: s.label }}>{item.label || ctx.def(item.sensor).short}</span>;
}

function Separator({ s }: { s: WidgetStyle }) {
  if (s.separator === "dot") return <span className="so-sep-dot" style={{ background: s.label }} />;
  if (s.separator === "bar") return <span className="so-sep-bar" style={{ background: s.label }} />;
  return null;
}

function InlineRow({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const s = w.style;
  const parts: ReactNode[] = [];
  w.items.forEach((it, i) => {
    if (i > 0) parts.push(<Separator key={`s${it.id}`} s={s} />);
    parts.push(
      <span key={it.id} className="so-pair">
        {s.showLabels && <Label ctx={ctx} item={it} s={s} />}
        <Value ctx={ctx} item={it} s={s} compact />
        {it.spark && <Spark data={seriesFor(ctx, it.sensor)} width={s.fontSize * 3.2} height={s.fontSize} color={it.color || s.accent} points={40} />}
      </span>,
    );
  });
  return <div className="so-inline" style={{ gap: s.gap, flexDirection: s.direction }}>{parts}</div>;
}

function Classic({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const s = w.style;
  const rows: { group: string; items: Item[] }[] = [];
  for (const it of w.items) {
    const g = ctx.def(it.sensor).group;
    const last = rows[rows.length - 1];
    if (last && last.group === g) last.items.push(it);
    else rows.push({ group: g, items: [it] });
  }
  return (
    <div className="so-classic" style={{ rowGap: s.gap * 0.25 }}>
      {rows.map((r, i) => (
        <div key={i} className="so-classic-row" style={{ columnGap: s.gap }}>
          <span className="so-classic-group" style={{ color: s.label }}>{GROUP_LABEL[r.group] ?? r.group}</span>
          {r.items.map((it) => (
            <span key={it.id} className="so-pair">
              {s.showLabels && <span className="so-label" style={{ color: s.unit }}>{it.label || ctx.def(it.sensor).short}</span>}
              <Value ctx={ctx} item={it} s={s} />
              {it.spark && <Spark data={seriesFor(ctx, it.sensor)} width={s.fontSize * 5} height={s.fontSize * 1.1} color={it.color || s.accent} points={90} area={false} />}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function Gauges({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const s = w.style;
  return (
    <div className="so-gauges" style={{ gap: s.gap, flexDirection: s.direction }}>
      {w.items.map((it) => {
        const d = ctx.def(it.sensor);
        const v = ctx.live.snap.v[it.sensor];
        const max = it.max ?? maxFor(d, it.sensor, ctx.live.snap.v) ?? niceMax(ctx.live.history(it.sensor));
        return (
          <div key={it.id} className="so-gauge" style={{ width: s.gaugeSize }}>
            <div className="so-gauge-ring" style={{ width: s.gaugeSize, height: s.gaugeSize }}>
              <Ring value={v} max={max} size={s.gaugeSize} thickness={s.gaugeThickness} color={it.color || s.accent} />
              <span className="so-gauge-value" style={{ color: s.text }}>
                {formatValue(it.sensor, v, d.unit)}
                {s.showUnits && <small style={{ color: s.unit }}>{displayUnit(d.unit, v, true)}</small>}
              </span>
            </div>
            {s.showLabels && <Label ctx={ctx} item={it} s={s} />}
          </div>
        );
      })}
    </div>
  );
}

function Graphs({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const s = w.style;
  return (
    <div className="so-graphs" style={{ gap: s.gap, flexDirection: s.direction }}>
      {w.items.map((it) => {
        const d = ctx.def(it.sensor);
        const data = seriesFor(ctx, it.sensor);
        const max =
          it.max ??
          (it.sensor === "frametime" ? Math.max(20, niceMax(data)) : maxFor(d, it.sensor, ctx.live.snap.v) ?? niceMax(data));
        return (
          <div key={it.id} className="so-graph" style={{ width: s.graphWidth }}>
            <div className="so-graph-head">
              {s.showLabels ? <Label ctx={ctx} item={it} s={s} /> : <span />}
              <Value ctx={ctx} item={it} s={s} compact />
            </div>
            <Spark
              data={data} width={s.graphWidth} height={s.graphHeight} color={it.color || s.accent} max={max}
              points={it.sensor === "frametime" ? 240 : 120}
            />
          </div>
        );
      })}
    </div>
  );
}

function Minimal({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const s = w.style;
  return (
    <div className="so-minimal" style={{ gap: s.gap, flexDirection: s.direction }}>
      {w.items.map((it) => (
        <span key={it.id} className="so-pair">
          <Value ctx={ctx} item={it} s={s} compact />
          {s.showLabels && <Label ctx={ctx} item={it} s={s} />}
          {it.spark && <Spark data={seriesFor(ctx, it.sensor)} width={s.fontSize * 3} height={s.fontSize * 0.9} color={it.color || s.accent} points={40} />}
        </span>
      ))}
    </div>
  );
}

function TextBody({ ctx, w }: { ctx: Ctx; w: Widget }) {
  const text = (w.text ?? "").replace(/\{([a-z0-9_.]+)\}/gi, (m, id: string) => {
    const d = ctx.def(id);
    if (d.group === "Other" && !(id in ctx.live.snap.v)) return m;
    return formatValue(id, ctx.live.snap.v[id], d.unit);
  });
  return <div className="so-text" style={{ whiteSpace: "pre", textAlign: w.style.direction === "column" ? "center" : undefined }}>{text || " "}</div>;
}

export function WidgetBody({ w, live, physical = true }: { w: Widget; live: LiveView; physical?: boolean }) {
  const def = useDef();
  const ctx: Ctx = { live, def };
  const s = w.style;
  if (w.kind === "crosshair") {
    return <div className="so-crosshair"><CrosshairMark c={w.crosshair ?? BASE_CROSSHAIR} physical={physical} /></div>;
  }
  const pad = w.kind === "pill" ? `${s.padding}px ${Math.round(s.padding * 1.8)}px` : w.kind === "strip" ? `${s.padding}px ${s.padding * 2}px` : `${s.padding}px`;
  const style: CSSProperties = {
    fontFamily: `"${s.font}", "Segoe UI Variable Text", "Segoe UI", sans-serif`,
    fontSize: s.fontSize,
    fontWeight: s.fontWeight,
    color: s.text,
    background: s.bgOpacity > 0 ? rgba(s.bg, s.bgOpacity) : undefined,
    border: s.borderOpacity > 0 ? `1px solid ${rgba(s.border, s.borderOpacity)}` : undefined,
    borderRadius: s.radius,
    padding: pad,
    boxShadow: s.shadow ? "0 6px 24px rgba(0,0,0,.35)" : undefined,
  };
  const body =
    w.kind === "classic" ? <Classic ctx={ctx} w={w} />
    : w.kind === "gauges" ? <Gauges ctx={ctx} w={w} />
    : w.kind === "graph" ? <Graphs ctx={ctx} w={w} />
    : w.kind === "minimal" ? <Minimal ctx={ctx} w={w} />
    : w.kind === "text" ? <TextBody ctx={ctx} w={w} />
    : <InlineRow ctx={ctx} w={w} />;
  return (
    <div className={`so-widget so-${w.kind}${s.outline ? " so-outline" : ""}`} style={style}>
      {w.items.length || w.kind === "text" ? body : <span className="so-empty">Add a sensor</span>}
    </div>
  );
}

export interface EditHooks {
  selected: string | null;
  onPointerDown: (e: ReactPointerEvent, w: Widget) => void;
}

export function OverlayView({
  widgets, live, width, height, edit, surface, physical = true,
}: {
  widgets: Widget[]; live: LiveView; width: number; height: number; edit?: EditHooks;
  /** Filters widgets by where they should appear. The editor shows all of them. */
  surface?: "screen" | "stream";
  /** False in scaled previews, where crosshairs shouldn't compensate for display scaling. */
  physical?: boolean;
}) {
  return (
    <div className="so-root" style={{ width, height }}>
      {widgets.map((w) => {
        if (w.hidden && !edit) return null;
        const show = w.show ?? "both";
        if (surface && show !== "both" && show !== surface) return null;
        const [ax, ay] = ANCHOR_FRAC[w.anchor];
        const style: CSSProperties = {
          left: w.x * width,
          top: w.y * height,
          transform: `translate(${-ax * 100}%, ${-ay * 100}%) scale(${w.scale})`,
          transformOrigin: `${ax * 100}% ${ay * 100}%`,
          opacity: w.hidden ? 0.3 : w.opacity,
        };
        return (
          <div
            key={w.id}
            data-widget={w.id}
            className={`so-pos${edit ? " so-editable" : ""}${edit?.selected === w.id ? " so-selected" : ""}${edit && show === "stream" ? " so-stream-only" : ""}`}
            style={style}
            onPointerDown={edit ? (e) => edit.onPointerDown(e, w) : undefined}
          >
            <WidgetBody w={w} live={live} physical={physical} />
          </div>
        );
      })}
    </div>
  );
}
