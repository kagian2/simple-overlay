import { Check, Copy, Pencil, Save, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { BASE_CROSSHAIR, CROSSHAIR_STYLES, uid } from "../../shared/presets";
import { CrosshairMark } from "../../shared/render/Crosshair";
import type { Crosshair, CrosshairEffect, CrosshairShape, HoldAction, Widget } from "../../shared/types";
import { fromCode, toCs2, toValorant } from "../../shared/xhairCodes";
import { editWidget, useEditor } from "../store";
import { Button, ColorField, Field, Section, Segmented, Select, Slider, Toggle } from "../ui";
import { PixelEditor, blankArt } from "./PixelEditor";

const SHAPES: { value: CrosshairShape; label: string }[] = [
  { value: "cross", label: "Cross" },
  { value: "t", label: "T" },
  { value: "x", label: "X" },
  { value: "dot", label: "Dot" },
  { value: "circle", label: "Circle" },
  { value: "circle-dot", label: "Circle and dot" },
  { value: "circle-cross", label: "Circle and cross" },
  { value: "square", label: "Square" },
  { value: "diamond", label: "Diamond" },
  { value: "triangle", label: "Triangle" },
  { value: "chevron", label: "Chevron" },
  { value: "pixel", label: "Drawn (pixel art)" },
  { value: "image", label: "Your own image" },
];

const HOLD_KEYS = [
  { value: "", label: "Off" },
  { value: "RMB", label: "Right mouse" },
  { value: "Mouse4", label: "Mouse 4" },
  { value: "Mouse5", label: "Mouse 5" },
  { value: "Shift", label: "Shift" },
  { value: "Ctrl", label: "Ctrl" },
  { value: "Alt", label: "Alt" },
  { value: "Space", label: "Space" },
  ...["C", "E", "F", "Q", "V", "X", "Z"].map((k) => ({ value: k, label: k })),
];

const COLORS = ["#3CFF8F", "#00F0FF", "#FFFFFF", "#FFE14D", "#FF3D7F", "#FF2E2E"];
const LINES: CrosshairShape[] = ["cross", "t", "x", "circle-cross"];

export function CrosshairEditor({ w }: { w: Widget }) {
  const checkpoint = useEditor((s) => s.checkpoint);
  const notify = useEditor((s) => s.notify);
  const update = useEditor((s) => s.update);
  const saved = useEditor((s) => s.config.crosshairs);
  const holdKey = useEditor((s) => s.config.crosshairHoldKey);
  const file = useRef<HTMLInputElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState("");
  const c: Crosshair = { ...BASE_CROSSHAIR, ...(w.crosshair ?? {}) };
  const set = (patch: Partial<Crosshair>, continuous = false) =>
    editWidget(w.id, (x) => void (x.crosshair = { ...BASE_CROSSHAIR, ...(x.crosshair ?? {}), ...patch }), { history: !continuous });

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

  const onShape = (v: CrosshairShape) => {
    if (v === "image" && !c.image) return file.current?.click();
    if (v === "pixel") {
      if (!c.pixel) set({ shape: "pixel", pixel: blankArt() });
      else set({ shape: "pixel" });
      return setDrawing(true);
    }
    set({ shape: v });
  };

  const importCode = () => {
    try {
      const { c: next, game } = fromCode(code);
      set({ ...next, holdAction: c.holdAction, holdColor: c.holdColor, effect: c.effect });
      setCode("");
      notify(`Imported your ${game} crosshair`);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  };

  const copy = async (what: "CS2" | "Valorant") => {
    const text = what === "CS2" ? toCs2(c) : toValorant(c);
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(what);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const saveToLibrary = () => {
    const name = `Crosshair ${saved.length + 1}`;
    update((cfg) => void cfg.crosshairs.push({ id: uid(), name, c: structuredClone(c) }));
    notify(`Saved as ${name}`);
  };

  const simple = c.shape !== "image" && c.shape !== "pixel";

  return (
    <>
      <Section title="Crosshair">
        <div className="xhair-styles">
          {CROSSHAIR_STYLES.map((s) => {
            const preview = { ...c, ...s.value, outline: c.outline, color: c.color, effect: "none" as const };
            return (
              <button key={s.name} type="button" className="xhair-style" title={s.name} onClick={() => set({ outer: false, ...s.value })}>
                <span className="xhair-preview"><CrosshairMark c={preview} physical={false} live={false} /></span>
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
        <Field label="Shape">
          <Select value={c.shape} options={SHAPES} width={180} onChange={onShape} />
        </Field>

        {c.shape === "image" && (
          <>
            <Field label="Image"><Button small onClick={() => file.current?.click()}>{c.image ? "Replace image" : "Choose PNG"}</Button></Field>
            <Field label="Size"><Slider value={c.imageSize} min={8} max={256} unit="px" onCommit={checkpoint} onChange={(v) => set({ imageSize: v }, true)} /></Field>
          </>
        )}

        {c.shape === "pixel" && (
          <>
            <Field label="Drawing"><Button small onClick={() => setDrawing(true)}><Pencil size={14} /> Edit drawing</Button></Field>
            <Field label="Pixel size"><Slider value={c.pixelScale} min={1} max={6} unit="x" onCommit={checkpoint} onChange={(v) => set({ pixelScale: v }, true)} /></Field>
          </>
        )}

        {simple && (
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
                <Field label={c.shape.startsWith("circle") && c.shape !== "circle-cross" ? "Radius" : "Length"}>
                  <Slider value={c.size} min={1} max={40} unit="px" onCommit={checkpoint} onChange={(v) => set({ size: v }, true)} />
                </Field>
                <Field label="Thickness"><Slider value={c.thickness} min={1} max={10} unit="px" onCommit={checkpoint} onChange={(v) => set({ thickness: v }, true)} /></Field>
              </>
            )}
            {LINES.includes(c.shape) && (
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
        <Field label="Opacity">
          <Slider value={Math.round(c.opacity * 100)} min={10} max={100} unit="%" onCommit={checkpoint} onChange={(v) => set({ opacity: v / 100 }, true)} />
        </Field>
        <Button small variant="ghost" onClick={() => editWidget(w.id, (x) => { x.x = 0.5; x.y = 0.5; x.anchor = "mc"; })}>Center on screen</Button>
        <input ref={file} type="file" accept="image/png,image/gif,image/webp" hidden onChange={(e) => pickImage(e.target.files?.[0])} />
      </Section>

      {simple && c.shape !== "dot" && (
        <Section title="Outer lines" defaultOpen={c.outer}>
          <Field label="Outer lines" hint="A second set further out, like Valorant"><Toggle checked={c.outer} onChange={(v) => set({ outer: v })} label="Outer lines" /></Field>
          {c.outer && (
            <>
              <Field label="Length"><Slider value={c.outerLength} min={1} max={30} unit="px" onCommit={checkpoint} onChange={(v) => set({ outerLength: v }, true)} /></Field>
              <Field label="Thickness"><Slider value={c.outerThickness} min={1} max={10} unit="px" onCommit={checkpoint} onChange={(v) => set({ outerThickness: v }, true)} /></Field>
              <Field label="Offset"><Slider value={c.outerGap} min={0} max={60} unit="px" onCommit={checkpoint} onChange={(v) => set({ outerGap: v }, true)} /></Field>
              <Field label="Opacity"><Slider value={Math.round(c.outerOpacity * 100)} min={5} max={100} unit="%" onCommit={checkpoint} onChange={(v) => set({ outerOpacity: v / 100 }, true)} /></Field>
            </>
          )}
        </Section>
      )}

      <Section title="Effects" defaultOpen={c.effect !== "none" || c.holdAction !== "none"}>
        <Field label="Animation" stack>
          <Segmented<CrosshairEffect>
            value={c.effect}
            onChange={(v) => set({ effect: v })}
            options={[{ value: "none", label: "None" }, { value: "pulse", label: "Pulse" }, { value: "cycle", label: "Color cycle" }]}
          />
        </Field>
        <Field label="Hold key" hint="Watched without blocking it in the game">
          <Select value={holdKey} options={HOLD_KEYS} width={140} onChange={(v) => update((cfg) => void (cfg.crosshairHoldKey = v))} />
        </Field>
        {holdKey && (
          <Field label="While held" stack>
            <Segmented<HoldAction>
              value={c.holdAction}
              onChange={(v) => set({ holdAction: v })}
              options={[
                { value: "none", label: "Nothing" },
                { value: "hide", label: "Hide" },
                { value: "color", label: "Color" },
                { value: "shrink", label: "Shrink" },
              ]}
            />
          </Field>
        )}
        {holdKey && c.holdAction === "color" && (
          <Field label="Held color"><ColorField value={c.holdColor} onCommit={checkpoint} onChange={(v) => set({ holdColor: v }, true)} /></Field>
        )}
      </Section>

      <Section title="Share codes" defaultOpen={false}>
        <div className="code-import">
          <input className="text-input" value={code} placeholder="CSGO-… or 0;P;…" onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && code.trim() && importCode()} aria-label="Crosshair code" />
          <Button small variant="primary" disabled={!code.trim()} onClick={importCode}>Import</Button>
        </div>
        <p className="muted small">Paste a code from CS2 or Valorant. Sizes are matched for a 1080p screen.</p>
        {simple && (
          <div className="row gap-xs wrap">
            <Button small onClick={() => copy("CS2")}>{copied === "CS2" ? <Check size={14} /> : <Copy size={14} />} Copy CS2 code</Button>
            <Button small onClick={() => copy("Valorant")}>{copied === "Valorant" ? <Check size={14} /> : <Copy size={14} />} Copy Valorant code</Button>
          </div>
        )}
      </Section>

      <Section title="Saved crosshairs" actions={<Button small variant="ghost" onClick={saveToLibrary}><Save size={14} /> Save this one</Button>}>
        {saved.length === 0 ? (
          <p className="muted small">Save crosshairs to switch between them with a hotkey or give each game its own.</p>
        ) : (
          <div className="xhair-lib">
            {saved.map((s) => (
              <div key={s.id} className="xhair-lib-row">
                <button type="button" className="xhair-lib-use" title="Use this crosshair" onClick={() => set(structuredClone(s.c))}>
                  <span className="xhair-preview small"><CrosshairMark c={{ ...s.c, effect: "none" }} physical={false} live={false} /></span>
                </button>
                <input className="text-input" value={s.name} aria-label="Name"
                  onChange={(e) => update((cfg) => { const x = cfg.crosshairs.find((y) => y.id === s.id); if (x) x.name = e.target.value; }, { history: false })} />
                <button type="button" className="icon-btn" title="Save the current crosshair over this one"
                  onClick={() => update((cfg) => { const x = cfg.crosshairs.find((y) => y.id === s.id); if (x) x.c = structuredClone(c); })}>
                  <Save size={15} />
                </button>
                <button type="button" className="icon-btn" title="Delete" onClick={() => update((cfg) => void (cfg.crosshairs = cfg.crosshairs.filter((y) => y.id !== s.id)))}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>

      {drawing && (
        <PixelEditor
          c={c}
          onClose={() => setDrawing(false)}
          onSave={(art, scale) => {
            set({ shape: "pixel", pixel: art, pixelScale: scale });
            setDrawing(false);
          }}
        />
      )}
    </>
  );
}
