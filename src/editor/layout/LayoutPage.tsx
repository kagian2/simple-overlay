import { useEffect, useState } from "react";
import {
  Download, Grid2x2Check, LayoutTemplate, MoreHorizontal, Pencil, Plus, Redo2, Undo2, Upload,
} from "lucide-react";
import { api } from "../../shared/bridge";
import { uid } from "../../shared/presets";
import type { MonitorInfo, StageScene } from "../../shared/types";
import { exportLayouts, importLayouts } from "../files";
import { activeLayout, editWidget, useEditor } from "../store";
import { Button, IconButton, Menu, Segmented, Select, Toggle } from "../ui";
import { Inspector } from "./Inspector";
import { PresetGallery } from "./PresetGallery";
import { Stage } from "./Stage";

export function LayoutPage() {
  const config = useEditor((s) => s.config);
  const { update, undo, redo, select, setDemo, notify } = useEditor.getState();
  const past = useEditor((s) => s.past.length);
  const future = useEditor((s) => s.future.length);
  const demo = useEditor((s) => s.demo);
  const [gallery, setGallery] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const layout = activeLayout(config);

  useEffect(() => void api.monitors().then((m) => m && setMonitors(m)), []);
  const mon = monitors.find((m) => m.index === config.monitor) ?? monitors.find((m) => m.primary) ?? monitors[0];
  const screenW = mon?.width ?? 1920;
  const screenH = mon?.height ?? 1080;

  // Keyboard: nudge, delete, duplicate, undo/redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog]")) return;
      const s = useEditor.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (ctrl && e.key.toLowerCase() === "y") {
        e.preventDefault();
        s.redo();
        return;
      }
      const id = s.selected;
      if (!id) return;
      if (e.key === "Escape") s.select(null);
      if (e.key === "Delete" || e.key === "Backspace") {
        s.update((c) => {
          const l = activeLayout(c);
          l.widgets = l.widgets.filter((w) => w.id !== id);
        });
        s.select(null);
      }
      if (ctrl && e.key.toLowerCase() === "d") {
        e.preventDefault();
        const w = activeLayout(s.config).widgets.find((x) => x.id === id);
        if (!w) return;
        const copy = { ...structuredClone(w), id: uid(), name: `${w.name} copy`, y: Math.min(1, w.y + 0.05) };
        s.update((c) => void activeLayout(c).widgets.push(copy));
        s.select(copy.id);
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const a = arrows[e.key];
      if (a) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        if (!e.repeat) s.checkpoint();
        editWidget(id, (w) => {
          w.x = Math.min(1, Math.max(0, w.x + (a[0] * step) / screenW));
          w.y = Math.min(1, Math.max(0, w.y + (a[1] * step) / screenH));
        }, { history: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screenW, screenH]);

  const addLayout = () => {
    const id = uid();
    update((c) => {
      c.layouts.push({ id, name: `Layout ${c.layouts.length + 1}`, widgets: [] });
      c.activeLayoutId = id;
    });
    select(null);
    setRenaming(true);
  };

  const duplicateLayout = () => {
    const copy = { ...structuredClone(layout), id: uid(), name: `${layout.name} copy` };
    update((c) => {
      c.layouts.push(copy);
      c.activeLayoutId = copy.id;
    });
    notify(`Duplicated “${layout.name}”`);
  };

  const deleteLayout = () => {
    if (config.layouts.length < 2) {
      notify("Keep at least one layout");
      return;
    }
    update((c) => {
      c.layouts = c.layouts.filter((l) => l.id !== layout.id);
      c.profiles = c.profiles.filter((p) => p.layoutId !== layout.id);
      c.activeLayoutId = c.layouts[0].id;
    });
    select(null);
    notify(`Deleted “${layout.name}”. Ctrl+Z brings it back.`);
  };

  return (
    <div className="layout-page">
      <div className="toolbar">
        <div className="row gap-xs">
          {renaming ? (
            <input
              className="text-input layout-name-input" autoFocus defaultValue={layout.name} aria-label="Layout name"
              onBlur={(e) => {
                const name = e.target.value.trim() || layout.name;
                update((c) => void (activeLayout(c).name = name));
                setRenaming(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") setRenaming(false);
              }}
            />
          ) : (
            <Select
              value={layout.id} width={200}
              options={config.layouts.map((l) => ({ value: l.id, label: l.name }))}
              onChange={(id) => {
                update((c) => void (c.activeLayoutId = id), { history: false });
                select(null);
              }}
            />
          )}
          <IconButton label="Rename layout" onClick={() => setRenaming(true)}><Pencil size={15} /></IconButton>
          <IconButton label="New empty layout" onClick={addLayout}><Plus size={16} /></IconButton>
          <Menu trigger={(t) => <IconButton label="More layout actions" onClick={t}><MoreHorizontal size={16} /></IconButton>}>
            {(close) => (
              <>
                <button role="menuitem" onClick={() => { duplicateLayout(); close(); }}>Duplicate layout</button>
                <button role="menuitem" onClick={() => { exportLayouts([layout], layout.name); close(); }}><Upload size={14} /> Export layout</button>
                <button role="menuitem" onClick={() => { importLayouts(); close(); }}><Download size={14} /> Import layout</button>
                <hr />
                <button role="menuitem" className="danger" onClick={() => { deleteLayout(); close(); }}>Delete layout</button>
              </>
            )}
          </Menu>
          <span className="toolbar-sep" />
          <Button onClick={() => setGallery(true)}><LayoutTemplate size={15} /> Presets</Button>
        </div>

        <div className="row gap-xs">
          <IconButton label="Undo (Ctrl+Z)" onClick={undo} disabled={!past}><Undo2 size={16} /></IconButton>
          <IconButton label="Redo (Ctrl+Y)" onClick={redo} disabled={!future}><Redo2 size={16} /></IconButton>
          <IconButton label={config.snap ? "Snapping on (hold Alt to skip)" : "Snapping off"} active={config.snap}
            onClick={() => update((c) => void (c.snap = !c.snap), { history: false })}>
            <Grid2x2Check size={16} />
          </IconButton>
          <span className="toolbar-sep" />
          <Segmented<StageScene>
            value={config.scene}
            onChange={(v) => update((c) => void (c.scene = v), { history: false })}
            options={[
              { value: "day", label: "Day", title: "Bright game scene" },
              { value: "night", label: "Night", title: "Dark game scene" },
              { value: "dark", label: "Dark", title: "Plain dark" },
              { value: "light", label: "Light", title: "Plain light" },
            ]}
          />
          <label className="inline-toggle" title="Fill every sensor with sample values so you can style without a game running">
            <Toggle checked={demo} onChange={setDemo} label="Sample data" />
            Sample data
          </label>
          <span className="toolbar-sep" />
          <label className="inline-toggle strong">
            <Toggle checked={config.overlayVisible} onChange={(v) => update((c) => void (c.overlayVisible = v), { history: false })} label="Overlay on screen" />
            Overlay on screen
          </label>
        </div>
      </div>

      <div className="layout-body">
        <Stage screenW={screenW} screenH={screenH} />
        <Inspector />
      </div>

      {gallery && <PresetGallery onClose={() => setGallery(false)} />}
    </div>
  );
}
