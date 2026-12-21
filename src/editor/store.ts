import { create } from "zustand";
import { api, inTauri, listen, type UpdateInfo } from "../shared/bridge";
import { defaultConfig, normalizeConfig } from "../shared/presets";
import type { Config, Layout, Widget } from "../shared/types";

export type Page = "layout" | "sensors" | "profiles" | "hotkeys" | "recording" | "benchmark" | "settings";

interface EditorState {
  config: Config;
  loaded: boolean;
  page: Page;
  selected: string | null;
  demo: boolean;
  past: Config[];
  future: Config[];
  saveErrors: string[];
  toast: string | null;
  update_: UpdateInfo | null;
  setUpdate: (u: UpdateInfo | null) => void;
  init: () => Promise<void>;
  /** Mutates a copy of the config. `history: false` for continuous edits (drag, sliders mid-move). */
  update: (fn: (c: Config) => void, opts?: { history?: boolean }) => void;
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  setPage: (p: Page) => void;
  select: (id: string | null) => void;
  setDemo: (on: boolean) => void;
  notify: (msg: string) => void;
}

let saveTimer: number | undefined;
let toastTimer: number | undefined;

function scheduleSave(c: Config) {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    api.saveConfig(JSON.stringify(c)).then(
      (errs) => useEditor.setState({ saveErrors: errs ?? [] }),
      (e) => useEditor.setState({ saveErrors: [String(e)] }),
    );
  }, 120);
}

export const useEditor = create<EditorState>((set, get) => ({
  config: defaultConfig(),
  loaded: false,
  page: "layout",
  selected: null,
  demo: false,
  past: [],
  future: [],
  saveErrors: [],
  toast: null,
  update_: null,
  setUpdate: (u) => set({ update_: u }),

  init: async () => {
    const json = await api.loadConfig().catch(() => null);
    let config: Config;
    try {
      config = normalizeConfig(json ? JSON.parse(json) : null);
    } catch {
      config = defaultConfig();
    }
    set({ config, loaded: true });
    scheduleSave(config);
    if (inTauri && config.autoUpdate) api.checkUpdate().then((u) => u && set({ update_: u })).catch(() => {});

    listen<boolean>("overlay-visible", (v) => get().update((c) => void (c.overlayVisible = v), { history: false }));
    listen<string>("hotkey", (action) => {
      if (action === "toggle-crosshair") {
        get().update((c) => {
          const all = c.layouts.flatMap((l) => l.widgets).filter((w) => w.kind === "crosshair");
          const show = all.every((w) => w.hidden);
          all.forEach((w) => (w.hidden = !show));
        }, { history: false });
        return;
      }
      if (action === "next-crosshair") {
        const lib = get().config.crosshairs;
        if (!lib.length) return;
        get().update((c) => {
          const all = c.layouts.flatMap((l) => l.widgets).filter((w) => w.kind === "crosshair");
          const cur = JSON.stringify(all[0]?.crosshair ?? null);
          const i = lib.findIndex((s) => JSON.stringify(s.c) === cur);
          const next = lib[(i + 1) % lib.length];
          all.forEach((w) => { w.crosshair = structuredClone(next.c); w.hidden = false; });
        }, { history: false });
        return;
      }
      if (action !== "next-layout") return;
      get().update((c) => {
        const i = c.layouts.findIndex((l) => l.id === c.activeLayoutId);
        c.activeLayoutId = c.layouts[(i + 1) % c.layouts.length].id;
      }, { history: false });
    });
  },

  update: (fn, opts) => {
    const prev = get().config;
    const next = structuredClone(prev);
    fn(next);
    const history = opts?.history ?? true;
    set((s) => ({
      config: next,
      past: history ? [...s.past.slice(-79), prev] : s.past,
      future: history ? [] : s.future,
    }));
    scheduleSave(next);
  },

  checkpoint: () => set((s) => ({ past: [...s.past.slice(-79), s.config], future: [] })),

  undo: () => {
    const { past, config, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    set({ config: prev, past: past.slice(0, -1), future: [config, ...future] });
    scheduleSave(prev);
  },

  redo: () => {
    const { past, config, future } = get();
    if (!future.length) return;
    const next = future[0];
    set({ config: next, past: [...past, config], future: future.slice(1) });
    scheduleSave(next);
  },

  setPage: (page) => set({ page }),
  select: (selected) => set({ selected }),
  setDemo: (demo) => set({ demo }),
  notify: (msg) => {
    clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 2600);
  },
}));

export function activeLayout(c: Config): Layout {
  return c.layouts.find((l) => l.id === c.activeLayoutId) ?? c.layouts[0];
}

export function findWidget(c: Config, id: string | null): Widget | undefined {
  if (!id) return undefined;
  return activeLayout(c).widgets.find((w) => w.id === id);
}

/** Edit one widget of the active layout. */
export function editWidget(id: string, fn: (w: Widget) => void, opts?: { history?: boolean }) {
  useEditor.getState().update((c) => {
    const w = activeLayout(c).widgets.find((x) => x.id === id);
    if (w) fn(w);
  }, opts);
}
