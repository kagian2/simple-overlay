import { Eraser, FlipHorizontal2, Paintbrush, PaintBucket, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { CrosshairMark } from "../../shared/render/Crosshair";
import type { Crosshair, PixelArt } from "../../shared/types";
import { Button, Dialog, Field, Segmented, Slider } from "../ui";

const SIZES = [9, 15, 21, 31];
const DEFAULT_PALETTE = ["#3CFF8F", "#000000", "#FFFFFF", "#FF2E2E"];

export function blankArt(size = 15, palette = DEFAULT_PALETTE): PixelArt {
  const data = Array.from({ length: size * size }, (_, i) => {
    // Start from a small plus so the canvas isn't empty.
    const x = i % size;
    const y = Math.floor(i / size);
    const m = (size - 1) / 2;
    const onArm = (x === m && Math.abs(y - m) >= 2 && Math.abs(y - m) <= 4) || (y === m && Math.abs(x - m) >= 2 && Math.abs(x - m) <= 4);
    return onArm ? "0" : ".";
  }).join("");
  return { size, palette: [...palette], data };
}

/** Resize around the center so the drawing stays centered. */
function resize(art: PixelArt, n: number): PixelArt {
  const off = (n - art.size) / 2;
  let data = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const sx = x - off;
      const sy = y - off;
      data += sx >= 0 && sy >= 0 && sx < art.size && sy < art.size ? art.data[sy * art.size + sx] : ".";
    }
  }
  return { ...art, size: n, data };
}

type Tool = "paint" | "erase" | "fill";

export function PixelEditor({ c, onSave, onClose }: { c: Crosshair; onSave: (art: PixelArt, scale: number) => void; onClose: () => void }) {
  const [art, setArt] = useState<PixelArt>(() => c.pixel ?? blankArt());
  const [ink, setInk] = useState(0);
  const [tool, setTool] = useState<Tool>("paint");
  const [mirror, setMirror] = useState(true);
  const [scale, setScale] = useState(c.pixelScale || 2);
  const painting = useRef<string | null>(null);
  const n = art.size;
  const cell = Math.floor(Math.min(440 / n, 28));

  const put = (cells: string[], x: number, y: number, v: string) => {
    const pts = mirror
      ? [[x, y], [n - 1 - x, y], [x, n - 1 - y], [n - 1 - x, n - 1 - y]]
      : [[x, y]];
    for (const [px, py] of pts) cells[py * n + px] = v;
  };

  const fill = (cells: string[], x: number, y: number, v: string) => {
    const from = cells[y * n + x];
    if (from === v) return;
    const stack = [[x, y]];
    while (stack.length) {
      const [px, py] = stack.pop()!;
      if (px < 0 || py < 0 || px >= n || py >= n || cells[py * n + px] !== from) continue;
      cells[py * n + px] = v;
      stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
  };

  const apply = (x: number, y: number) => {
    const v = tool === "erase" ? "." : String(ink);
    setArt((a) => {
      const cells = a.data.split("");
      if (tool === "fill") fill(cells, x, y, v);
      else put(cells, x, y, v);
      return { ...a, data: cells.join("") };
    });
  };

  const onDown = (x: number, y: number, e: React.PointerEvent) => {
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    painting.current = "on";
    apply(x, y);
  };

  const preview: Crosshair = { ...c, shape: "pixel", pixel: art, pixelScale: scale };

  return (
    <Dialog
      title="Draw a crosshair"
      width={820}
      onClose={onClose}
      footer={
        <div className="row gap-xs" style={{ justifyContent: "flex-end" }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onSave(art, scale)}>Use this crosshair</Button>
        </div>
      }
    >
      <div className="pixel-editor" onPointerUp={() => (painting.current = null)} onPointerLeave={() => (painting.current = null)}>
        <div
          className="pixel-grid"
          style={{ gridTemplateColumns: `repeat(${n}, ${cell}px)`, ["--cell" as string]: `${cell}px` }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {Array.from({ length: n * n }, (_, i) => {
            const x = i % n;
            const y = Math.floor(i / n);
            const ch = art.data[i];
            const center = x === (n - 1) / 2 && y === (n - 1) / 2;
            return (
              <span
                key={i}
                className={`pixel${center ? " center" : ""}`}
                style={{ background: ch && ch !== "." ? art.palette[Number(ch)] : undefined }}
                onPointerDown={(e) => onDown(x, y, e)}
                onPointerEnter={() => painting.current && tool !== "fill" && apply(x, y)}
              />
            );
          })}
        </div>

        <div className="pixel-side">
          <Field label="Tool" stack>
            <Segmented<Tool>
              value={tool}
              onChange={setTool}
              options={[
                { value: "paint", label: <Paintbrush size={16} />, title: "Paint" },
                { value: "erase", label: <Eraser size={16} />, title: "Erase" },
                { value: "fill", label: <PaintBucket size={16} />, title: "Fill area" },
              ]}
            />
          </Field>
          <Field label="Colors" hint="Click to pick, double-click to change" stack>
            <span className="row gap-xs">
              {art.palette.map((col, i) => (
                <label key={i} className={`pixel-ink${ink === i ? " on" : ""}`} style={{ background: col }} title={col}
                  onClick={(e) => { if (e.detail < 2) { e.preventDefault(); setInk(i); setTool((t) => (t === "erase" ? "paint" : t)); } }}>
                  <input type="color" value={col} onChange={(e) => {
                    const v = e.target.value.toUpperCase();
                    setArt((a) => ({ ...a, palette: a.palette.map((p, j) => (j === i ? v : p)) }));
                  }} />
                </label>
              ))}
            </span>
          </Field>
          <Field label="Mirror" hint="Draws all four quarters at once">
            <Button small variant={mirror ? "primary" : "plain"} onClick={() => setMirror(!mirror)}>
              <FlipHorizontal2 size={14} /> {mirror ? "On" : "Off"}
            </Button>
          </Field>
          <Field label="Canvas" stack>
            <Segmented<number> value={n} onChange={(v) => setArt((a) => resize(a, v))} options={SIZES.map((s) => ({ value: s, label: `${s}` }))} />
          </Field>
          <Field label="Pixel size" hint="Screen pixels per square">
            <Slider value={scale} min={1} max={6} unit="x" onChange={setScale} />
          </Field>
          <div className="pixel-preview">
            <span className="muted small">Actual size</span>
            <div className="pixel-preview-box"><CrosshairMark c={preview} /></div>
          </div>
          <Button small variant="ghost" onClick={() => setArt((a) => ({ ...a, data: ".".repeat(a.size * a.size) }))}>
            <Trash2 size={14} /> Clear
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
