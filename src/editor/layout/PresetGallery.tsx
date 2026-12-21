import { useLive } from "../../shared/live";
import { layoutFromPreset, PRESETS, uid } from "../../shared/presets";
import { OverlayView } from "../../shared/render/OverlayView";
import { activeLayout, useEditor } from "../store";
import { Button, Dialog } from "../ui";
import { Scene } from "./Stage";

const W = 480;
const H = 270;
const THUMB = 300;

export function PresetGallery({ onClose }: { onClose: () => void }) {
  const live = useLive();
  const update = useEditor((s) => s.update);
  const select = useEditor((s) => s.select);
  const notify = useEditor((s) => s.notify);
  const scene = useEditor((s) => s.config.scene);
  const s = THUMB / W;

  const addToLayout = (id: string) => {
    const widgets = PRESETS.find((p) => p.id === id)!.make();
    update((c) => {
      const existing = activeLayout(c).widgets;
      // Don't stack on top of a widget already in that corner: step away from the edge.
      for (const w of widgets) {
        const step = w.anchor[0] === "b" ? -0.13 : 0.13;
        while (existing.some((e) => e.anchor === w.anchor && Math.abs(e.x - w.x) < 0.1 && Math.abs(e.y - w.y) < 0.1)) {
          w.y = Math.min(0.98, Math.max(0.02, w.y + step));
          if (w.y <= 0.02 || w.y >= 0.98) break;
        }
      }
      existing.push(...widgets);
    });
    select(widgets[0].id);
    notify(`Added ${PRESETS.find((p) => p.id === id)!.name} to this layout`);
    onClose();
  };
  const newLayout = (id: string) => {
    const l = layoutFromPreset(id);
    l.id = uid();
    update((c) => {
      c.layouts.push(l);
      c.activeLayoutId = l.id;
    });
    select(null);
    notify(`Created layout “${l.name}”`);
    onClose();
  };

  return (
    <Dialog title="Start from a preset" onClose={onClose} width={1000}>
      <p className="muted dialog-lede">Every preset is a starting point. Once it's on the canvas you can change any sensor, color or size.</p>
      <div className="preset-grid">
        {PRESETS.map((p) => (
          <article key={p.id} className="preset-card">
            <div className="preset-thumb" style={{ width: THUMB, height: H * s }}>
              <div style={{ width: W, height: H, transform: `scale(${s})`, transformOrigin: "0 0", position: "relative" }}>
                <Scene scene={scene === "light" ? "day" : scene} />
                <OverlayView widgets={p.make()} live={live} width={W} height={H} />
              </div>
            </div>
            <div className="preset-meta">
              <h3>{p.name}</h3>
              <p>{p.description}</p>
              <div className="row gap-s">
                <Button small variant="primary" onClick={() => addToLayout(p.id)}>Add to this layout</Button>
                <Button small onClick={() => newLayout(p.id)}>New layout</Button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </Dialog>
  );
}
