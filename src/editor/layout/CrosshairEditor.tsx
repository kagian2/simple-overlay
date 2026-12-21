import { useRef } from "react";
import { BASE_CROSSHAIR, CROSSHAIR_STYLES } from "../../shared/presets";
import { CrosshairMark } from "../../shared/render/Crosshair";
import type { Crosshair, CrosshairShape, Widget } from "../../shared/types";
import { editWidget, useEditor } from "../store";
import { Button, ColorField, Field, Section, Select, Slider, Toggle } from "../ui";

const SHAPES: { value: CrosshairShape; label: string }[] = [
  { value: "cross", label: "Cross" },
  { value: "t", label: "T" },
  { value: "x", label: "X" },
  { value: "dot", label: "Dot" },
  { value: "circle", label: "Circle" },
  { value: "circle-dot", label: "Circle and dot" },
  { value: "chevron", label: "Chevron" },
  { value: "image", label: "Your own image" },
];

const COLORS = ["#3CFF8F", "#00F0FF", "#FFFFFF", "#FFE14D", "#FF3D7F", "#FF2E2E"];

export function CrosshairEditor({ w }: { w: Widget }) {
  const checkpoint = useEditor((s) => s.checkpoint);
  const notify = useEditor((s) => s.notify);
  const file = useRef<HTMLInputElement>(null);
  const c: Crosshair = w.crosshair ?? BASE_CROSSHAIR;
  const set = (patch: Partial<Crosshair>, continuous = false) =>
    editWidget(w.id, (x) => void (x.crosshair = { ...(x.crosshair ?? BASE_CROSSHAIR), ...patch }), { history: !continuous });

  const pickImage = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 512 * 1024) {
      notify("Pick an image under 512 KB");
      return;
    }
    const r = new FileReader();
    r.onload = () => set({ shape: "image", image: String(r.result) });
    r.readAsDataURL(f);
  };

  return (
    <Section title="Crosshair">
      <div className="xhair-styles">
        {CROSSHAIR_STYLES.map((s) => {
          const preview = { ...c, ...s.value, outline: c.outline };
          return (
            <button key={s.name} type="button" className="xhair-style" title={s.name} onClick={() => set(s.value)}>
              <span className="xhair-preview"><CrosshairMark c={preview} physical={false} /></span>
              <span>{s.name}</span>
            </button>
          );
        })}
      </div>
      <Field label="Shape">
        <Select value={c.shape} options={SHAPES} width={180} onChange={(v) => (v === "image" && !c.image ? file.current?.click() : set({ shape: v }))} />
      </Field>
      {c.shape === "image" ? (
        <>
          <Field label="Image"><Button small onClick={() => file.current?.click()}>{c.image ? "Replace image" : "Choose PNG"}</Button></Field>
          <Field label="Size"><Slider value={c.imageSize} min={8} max={256} unit="px" onCommit={checkpoint} onChange={(v) => set({ imageSize: v }, true)} /></Field>
        </>
      ) : (
        <>
          <Field label="Color">
            <span className="row gap-xs wrap">
              <input type="color" className="swatch" value={c.color} aria-label="Crosshair color" onPointerDown={checkpoint} onChange={(e) => set({ color: e.target.value.toUpperCase() }, true)} />
              {COLORS.map((col) => (
                <button key={col} type="button" className={`mini-swatch${c.color === col ? " on" : ""}`} style={{ background: col }} aria-label={col} onClick={() => set({ color: col })} />
              ))}
            </span>
          </Field>
          {c.shape !== "dot" && (
            <>
              <Field label={c.shape.startsWith("circle") ? "Radius" : "Length"}>
                <Slider value={c.size} min={1} max={40} unit="px" onCommit={checkpoint} onChange={(v) => set({ size: v }, true)} />
              </Field>
              <Field label="Thickness"><Slider value={c.thickness} min={1} max={10} unit="px" onCommit={checkpoint} onChange={(v) => set({ thickness: v }, true)} /></Field>
            </>
          )}
          {(c.shape === "cross" || c.shape === "t" || c.shape === "x") && (
            <Field label="Center gap"><Slider value={c.gap} min={0} max={30} unit="px" onCommit={checkpoint} onChange={(v) => set({ gap: v }, true)} /></Field>
          )}
          {c.shape !== "dot" && c.shape !== "circle-dot" && (
            <Field label="Center dot"><Toggle checked={c.dot} onChange={(v) => set({ dot: v })} label="Center dot" /></Field>
          )}
          {(c.dot || c.shape === "dot" || c.shape === "circle-dot") && (
            <Field label="Dot size"><Slider value={c.dotSize} min={1} max={12} unit="px" onCommit={checkpoint} onChange={(v) => set({ dotSize: v }, true)} /></Field>
          )}
          <Field label="Outline" hint="Keeps it visible on bright scenes"><Toggle checked={c.outline} onChange={(v) => set({ outline: v })} label="Outline" /></Field>
          {c.outline && (
            <>
              <Field label="Outline color"><ColorField value={c.outlineColor} onCommit={checkpoint} onChange={(v) => set({ outlineColor: v }, true)} /></Field>
              <Field label="Outline width"><Slider value={c.outlineWidth} min={1} max={4} unit="px" onCommit={checkpoint} onChange={(v) => set({ outlineWidth: v }, true)} /></Field>
            </>
          )}
        </>
      )}
      <Button small variant="ghost" onClick={() => editWidget(w.id, (x) => { x.x = 0.5; x.y = 0.5; x.anchor = "mc"; })}>Center on screen</Button>
      <input ref={file} type="file" accept="image/png,image/gif,image/webp" hidden onChange={(e) => pickImage(e.target.files?.[0])} />
    </Section>
  );
}
