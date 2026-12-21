import { api, inTauri } from "../shared/bridge";
import { normalizeLayout, uid } from "../shared/presets";
import type { Layout } from "../shared/types";
import { useEditor } from "./store";

const FILTER = [{ name: "simple overlay layout", extensions: ["json"] }];

export async function exportLayouts(layouts: Layout[], suggested: string) {
  const json = JSON.stringify({ app: "simple-overlay", version: 1, layouts }, null, 2);
  if (!inTauri) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = `${suggested}.json`;
    a.click();
    return;
  }
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({ defaultPath: `${suggested}.json`, filters: FILTER });
  if (!path) return;
  await api.writeText(path, json);
  useEditor.getState().notify(`Exported ${layouts.length === 1 ? "layout" : `${layouts.length} layouts`}`);
}

/** Imports a file with one or more layouts. New ids keep imports from colliding. */
export async function importLayouts() {
  if (!inTauri) return;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({ multiple: false, filters: FILTER });
  if (!path || Array.isArray(path)) return;
  const { notify, update } = useEditor.getState();
  try {
    const data = JSON.parse(await api.readText(path));
    const list: Layout[] = Array.isArray(data?.layouts) ? data.layouts : data?.widgets ? [data] : [];
    if (!list.length) throw new Error("no layouts");
    const fresh = list.map((l) => {
      const n = normalizeLayout(l);
      return { ...n, id: uid(), widgets: n.widgets.map((w) => ({ ...w, id: uid() })) };
    });
    update((c) => {
      c.layouts.push(...fresh);
      c.activeLayoutId = fresh[0].id;
    });
    notify(`Imported ${fresh.length === 1 ? `“${fresh[0].name}”` : `${fresh.length} layouts`}`);
  } catch {
    notify("That file isn't a simple overlay layout");
  }
}
