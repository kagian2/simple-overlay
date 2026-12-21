import { useState } from "react";
import {
  ArrowDown, ArrowUp, CaseSensitive, ChartSpline, CircleGauge, Copy, Crosshair, Eye, EyeOff, Hash, Minus, Plus, Rows3, Pill, PanelTop, Trash2,
} from "lucide-react";
import { CrosshairEditor } from "./CrosshairEditor";
import { BASE_CROSSHAIR } from "../../shared/presets";
import type { Surface } from "../../shared/types";
import { useDef } from "../../shared/catalog";
import { newWidget, uid } from "../../shared/presets";
import type { Widget, WidgetKind, WidgetStyle } from "../../shared/types";
import { activeLayout, editWidget, findWidget, useEditor } from "../store";
import { AnchorPicker, Button, ColorField, Field, IconButton, NumberInput, Section, Segmented, Select, Slider, Toggle } from "../ui";
import { SensorPicker } from "./SensorPicker";
import { anchorFrac } from "../../shared/render/OverlayView";

export const KINDS: { kind: WidgetKind; name: string; hint: string; icon: typeof Pill }[] = [
  { kind: "pill", name: "Pill", hint: "Rounded capsule, values in a row", icon: Pill },
  { kind: "strip", name: "Bar", hint: "Thin line, good along an edge", icon: PanelTop },
  { kind: "classic", name: "Classic", hint: "Rows grouped by device", icon: Rows3 },
  { kind: "gauges", name: "Gauges", hint: "Ring per sensor", icon: CircleGauge },
  { kind: "graph", name: "Graph", hint: "Live history per sensor", icon: ChartSpline },
  { kind: "minimal", name: "Minimal", hint: "Numbers only, no box", icon: Hash },
  { kind: "crosshair", name: "Crosshair", hint: "Centered aim point", icon: Crosshair },
  { kind: "text", name: "Text", hint: "Your own words and live values", icon: CaseSensitive },
];

const FONTS = ["Bahnschrift", "Segoe UI Variable Display", "Segoe UI", "Cascadia Mono", "Consolas", "Arial", "Verdana", "Impact"];

export function Inspector() {
  const config = useEditor((s) => s.config);
  const selected = useEditor((s) => s.selected);
  const w = findWidget(config, selected);
  return <aside className="inspector">{w ? <WidgetInspector w={w} /> : <LayoutInspector />}</aside>;
}

function LayoutInspector() {
  const config = useEditor((s) => s.config);
  const update = useEditor((s) => s.update);
  const select = useEditor((s) => s.select);
  const layout = activeLayout(config);
  const add = (kind: WidgetKind) => {
    const w = newWidget(kind);
    update((c) => void activeLayout(c).widgets.push(w));
    select(w.id);
  };
  return (
    <>
      <div className="inspector-head">
        <h2>{layout.name}</h2>
        <p className="muted">Click a widget on the canvas to edit it, or drag it to move it.</p>
      </div>
      <Section title="Add a widget">
        <div className="kind-grid">
          {KINDS.map(({ kind, name, hint, icon: Icon }) => (
            <button key={kind} type="button" className="kind-btn" onClick={() => add(kind)} title={hint}>
              <Icon size={18} strokeWidth={1.75} />
              <span>{name}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title={`Widgets in this layout (${layout.widgets.length})`}>
        {layout.widgets.length === 0 && <p className="muted">None yet.</p>}
        <ul className="widget-list">
          {layout.widgets.map((w) => (
            <li key={w.id}>
              <button type="button" className="widget-list-name" onClick={() => select(w.id)}>
                <span>{w.name}</span>
                <span className="muted">{w.items.length} sensor{w.items.length === 1 ? "" : "s"}</span>
              </button>
              <IconButton label={w.hidden ? "Show widget" : "Hide widget"} onClick={() => editWidget(w.id, (x) => void (x.hidden = !x.hidden))}>
                {w.hidden ? <EyeOff size={15} /> : <Eye size={15} />}
              </IconButton>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function WidgetInspector({ w }: { w: Widget }) {
  const update = useEditor((s) => s.update);
  const select = useEditor((s) => s.select);
  const checkpoint = useEditor((s) => s.checkpoint);
  const def = useDef();
  const [picking, setPicking] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);

  const set = (fn: (x: Widget) => void) => editWidget(w.id, fn);
  const live = (fn: (x: Widget) => void) => editWidget(w.id, fn, { history: false });
  const st = <K extends keyof WidgetStyle>(k: K, v: WidgetStyle[K], continuous = false) =>
    (continuous ? live : set)((x) => void (x.style[k] = v));

  const remove = () => {
    update((c) => {
      const l = activeLayout(c);
      l.widgets = l.widgets.filter((x) => x.id !== w.id);
    });
    select(null);
  };
  const duplicate = () => {
    const copy: Widget = { ...structuredClone(w), id: uid(), name: `${w.name} copy`, y: Math.min(1, w.y + 0.05) };
    update((c) => void activeLayout(c).widgets.push(copy));
    select(copy.id);
  };
  const moveItem = (i: number, d: number) =>
    set((x) => {
      const j = i + d;
      if (j < 0 || j >= x.items.length) return;
      [x.items[i], x.items[j]] = [x.items[j], x.items[i]];
    });

  const isCross = w.kind === "crosshair";
  const isText = w.kind === "text";
  const s = w.style;
  const canSpark = w.kind !== "gauges" && w.kind !== "graph";
  const needsMax = w.kind === "gauges" || w.kind === "graph";

  return (
    <>
      <div className="inspector-head">
        <input className="title-input" value={w.name} onChange={(e) => live((x) => void (x.name = e.target.value))} onFocus={checkpoint} aria-label="Widget name" />
        <div className="row gap-xs">
          <IconButton label={w.hidden ? "Show widget" : "Hide widget"} onClick={() => set((x) => void (x.hidden = !x.hidden))}>
            {w.hidden ? <EyeOff size={16} /> : <Eye size={16} />}
          </IconButton>
          <IconButton label="Duplicate (Ctrl+D)" onClick={duplicate}><Copy size={16} /></IconButton>
          <IconButton label="Delete (Del)" onClick={remove}><Trash2 size={16} /></IconButton>
        </div>
      </div>

      <Section title="Style">
        <div className="kind-row">
          {KINDS.map(({ kind, name, icon: Icon }) => (
            <button key={kind} type="button" className={`kind-chip${w.kind === kind ? " on" : ""}`} onClick={() => set((x) => {
              x.kind = kind;
              if (kind === "crosshair") x.crosshair ??= { ...BASE_CROSSHAIR };
              if (kind === "text") x.text ??= "";
            })} title={name}>
              <Icon size={15} strokeWidth={1.75} />
              {name}
            </button>
          ))}
        </div>
      </Section>

      {isCross && <CrosshairEditor w={w} />}

      {isText && (
        <Section title="Text">
          <textarea
            className="text-area" rows={3} value={w.text ?? ""} onFocus={checkpoint}
            placeholder="Type anything. {fps} or {gpu_temp} inserts a live value."
            onChange={(e) => live((x) => void (x.text = e.target.value))}
          />
          <p className="muted small">Insert a reading with its name in braces: {"{fps}"}, {"{cpu_temp}"}, {"{time}"}. The Sensors page lists every name.</p>
        </Section>
      )}

      {!isCross && !isText && <Section title={`Sensors (${w.items.length})`} actions={<Button small onClick={() => setPicking(true)}><Plus size={14} /> Add</Button>}>
        {w.items.length === 0 && <p className="muted">Add the readings you want this widget to show.</p>}
        <ul className="item-list">
          {w.items.map((it, i) => {
            const d = def(it.sensor);
            const open = openItem === it.id;
            return (
              <li key={it.id} className={open ? "open" : ""}>
                <div className="item-row">
                  <input
                    type="color" className="swatch" value={it.color || s.text} aria-label={`${d.name} color`}
                    onPointerDown={checkpoint}
                    onChange={(e) => live((x) => void (x.items[i].color = e.target.value.toUpperCase()))}
                  />
                  <button type="button" className="item-name" onClick={() => setOpenItem(open ? null : it.id)} aria-expanded={open}>
                    <span>{it.label || d.name}</span>
                    {it.label && <span className="muted">{d.name}</span>}
                  </button>
                  <IconButton label="Move up" onClick={() => moveItem(i, -1)} disabled={i === 0}><ArrowUp size={14} /></IconButton>
                  <IconButton label="Move down" onClick={() => moveItem(i, 1)} disabled={i === w.items.length - 1}><ArrowDown size={14} /></IconButton>
                  <IconButton label="Remove" onClick={() => set((x) => void x.items.splice(i, 1))}><Minus size={14} /></IconButton>
                </div>
                {open && (
                  <div className="item-detail">
                    <Field label="Label">
                      <input className="text-input" placeholder={d.short} value={it.label ?? ""} onFocus={checkpoint}
                        onChange={(e) => live((x) => void (x.items[i].label = e.target.value || undefined))} />
                    </Field>
                    {needsMax && (
                      <Field label="Scale maximum" hint={d.unit}>
                        <NumberInput value={it.max} onChange={(v) => set((x) => void (x.items[i].max = v))} width={90} />
                      </Field>
                    )}
                    {canSpark && (
                      <Field label="Mini graph">
                        <Toggle checked={!!it.spark} onChange={(v) => set((x) => void (x.items[i].spark = v))} label="Mini graph" />
                      </Field>
                    )}
                    {it.color && <Button small variant="ghost" onClick={() => set((x) => void delete x.items[i].color)}>Use widget text color</Button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Section>}

      <Section title="Position">
        <Field stack label="Show on" hint={(w.show ?? "both") === "stream" ? "Only in the OBS source, never on your screen" : (w.show ?? "both") === "screen" ? "Never in the OBS source" : undefined}>
          <Segmented<Surface> value={w.show ?? "both"} onChange={(v) => set((x) => void (x.show = v))}
            options={[{ value: "both", label: "Both" }, { value: "screen", label: "My screen" }, { value: "stream", label: "Stream only" }]} />
        </Field>
        <Field label="Anchor" hint="Grows away from this point">
          <AnchorPicker value={w.anchor} onChange={(a) => set((x) => {
            const [ax, ay] = anchorFrac(a);
            x.anchor = a;
            // Snap to the matching screen edge so the choice is visible straight away.
            x.x = ax === 0 ? 0.01 : ax === 1 ? 0.99 : 0.5;
            x.y = ay === 0 ? 0.018 : ay === 1 ? 0.982 : 0.5;
          })} />
        </Field>
        <Field label="Horizontal">
          <Slider value={Math.round(w.x * 1000) / 10} min={0} max={100} step={0.1} unit="%" onCommit={checkpoint} onChange={(v) => live((x) => void (x.x = v / 100))} />
        </Field>
        <Field label="Vertical">
          <Slider value={Math.round(w.y * 1000) / 10} min={0} max={100} step={0.1} unit="%" onCommit={checkpoint} onChange={(v) => live((x) => void (x.y = v / 100))} />
        </Field>
        <Field label="Size">
          <Slider value={w.scale} min={0.5} max={3} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={checkpoint} onChange={(v) => live((x) => void (x.scale = v))} />
        </Field>
        <Field label="Opacity">
          <Slider value={w.opacity} min={0.1} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={checkpoint} onChange={(v) => live((x) => void (x.opacity = v))} />
        </Field>
      </Section>

      {!isCross && <Section title={isText ? "Font" : "Text"}>
        <Field label="Font">
          <Select value={FONTS.includes(s.font) ? s.font : "custom"} width={180}
            options={[...FONTS.map((f) => ({ value: f, label: f })), { value: "custom", label: "Other font…" }]}
            onChange={(v) => st("font", v === "custom" ? "" : v)} />
        </Field>
        {!FONTS.includes(s.font) && (
          <Field label="Font name">
            <input className="text-input" value={s.font} placeholder="Any installed font" onChange={(e) => st("font", e.target.value, true)} onFocus={checkpoint} />
          </Field>
        )}
        <Field label="Size">
          <Slider value={s.fontSize} min={9} max={40} unit="px" onCommit={checkpoint} onChange={(v) => st("fontSize", v, true)} />
        </Field>
        <Field label="Weight">
          <Select value={s.fontWeight} width={180} onChange={(v) => st("fontWeight", v)}
            options={[{ value: 400, label: "Regular" }, { value: 500, label: "Medium" }, { value: 600, label: "Semibold" }, { value: 700, label: "Bold" }]} />
        </Field>
        <Field label="Values"><ColorField value={s.text} onCommit={checkpoint} onChange={(v) => st("text", v, true)} /></Field>
        <Field label="Labels"><ColorField value={s.label} onCommit={checkpoint} onChange={(v) => st("label", v, true)} /></Field>
        <Field label="Units"><ColorField value={s.unit} onCommit={checkpoint} onChange={(v) => st("unit", v, true)} /></Field>
        <Field label="Show labels"><Toggle checked={s.showLabels} onChange={(v) => st("showLabels", v)} label="Show labels" /></Field>
        <Field label="Show units"><Toggle checked={s.showUnits} onChange={(v) => st("showUnits", v)} label="Show units" /></Field>
        <Field label="Outline" hint="Readable without a background"><Toggle checked={s.outline} onChange={(v) => st("outline", v)} label="Outline" /></Field>
      </Section>}

      {!isCross && <Section title="Box">
        <Field label="Background"><ColorField value={s.bg} onCommit={checkpoint} onChange={(v) => st("bg", v, true)} /></Field>
        <Field label="Background opacity">
          <Slider value={s.bgOpacity} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)}%`} onCommit={checkpoint} onChange={(v) => st("bgOpacity", v, true)} />
        </Field>
        <Field label="Corner radius">
          <Slider value={Math.min(s.radius, 40)} min={0} max={40} format={(v) => (v >= 40 ? "Round" : `${v}px`)} onCommit={checkpoint} onChange={(v) => st("radius", v >= 40 ? 999 : v, true)} />
        </Field>
        <Field label="Padding"><Slider value={s.padding} min={0} max={32} unit="px" onCommit={checkpoint} onChange={(v) => st("padding", v, true)} /></Field>
        <Field label="Spacing"><Slider value={s.gap} min={0} max={40} unit="px" onCommit={checkpoint} onChange={(v) => st("gap", v, true)} /></Field>
        <Field label="Border"><ColorField value={s.border} onCommit={checkpoint} onChange={(v) => st("border", v, true)} /></Field>
        <Field label="Border opacity">
          <Slider value={s.borderOpacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={checkpoint} onChange={(v) => st("borderOpacity", v, true)} />
        </Field>
        <Field label="Shadow"><Toggle checked={s.shadow} onChange={(v) => st("shadow", v)} label="Shadow" /></Field>
        {w.kind !== "classic" && (
          <Field label={isText ? "Alignment" : "Direction"}>
            <Segmented value={s.direction} onChange={(v) => st("direction", v)} options={isText ? [{ value: "row", label: "Left" }, { value: "column", label: "Center" }] : [{ value: "row", label: "Across" }, { value: "column", label: "Down" }]} />
          </Field>
        )}
        {(w.kind === "pill" || w.kind === "strip") && (
          <Field label="Separator">
            <Segmented value={s.separator} onChange={(v) => st("separator", v)} options={[{ value: "none", label: "None" }, { value: "dot", label: "Dot" }, { value: "bar", label: "Line" }]} />
          </Field>
        )}
      </Section>}

      {!isCross && !isText && (w.kind === "graph" || w.kind === "gauges" || w.items.some((i) => i.spark)) && (
        <Section title={w.kind === "gauges" ? "Gauges" : "Graphs"}>
          <Field label="Default color" hint="Sensors with their own color keep it">
            <ColorField value={s.accent} onCommit={checkpoint} onChange={(v) => st("accent", v, true)} />
          </Field>
          {w.kind === "graph" && (
            <>
              <Field label="Width"><Slider value={s.graphWidth} min={80} max={600} step={10} unit="px" onCommit={checkpoint} onChange={(v) => st("graphWidth", v, true)} /></Field>
              <Field label="Height"><Slider value={s.graphHeight} min={20} max={200} step={2} unit="px" onCommit={checkpoint} onChange={(v) => st("graphHeight", v, true)} /></Field>
            </>
          )}
          {w.kind === "gauges" && (
            <>
              <Field label="Size"><Slider value={s.gaugeSize} min={36} max={160} step={2} unit="px" onCommit={checkpoint} onChange={(v) => st("gaugeSize", v, true)} /></Field>
              <Field label="Ring thickness"><Slider value={s.gaugeThickness} min={2} max={20} unit="px" onCommit={checkpoint} onChange={(v) => st("gaugeThickness", v, true)} /></Field>
            </>
          )}
        </Section>
      )}

      {picking && (
        <SensorPicker
          used={new Set(w.items.map((i) => i.sensor))}
          onClose={() => setPicking(false)}
          onPick={(id) => set((x) => {
            const at = x.items.findIndex((i) => i.sensor === id);
            if (at >= 0) x.items.splice(at, 1);
            else x.items.push({ id: uid(), sensor: id });
          })}
        />
      )}
    </>
  );
}
