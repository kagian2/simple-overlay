import { create } from "zustand";
import { api, listen, type CatalogMsg } from "./bridge";
import { describe, GROUP_ORDER, KNOWN, LOCAL_SENSORS } from "./sensors";
import type { SensorDef } from "./types";

interface CatalogState {
  available: Set<string>;
  extra: Map<string, Omit<SensorDef, "id" | "available">>;
  set: (c: CatalogMsg) => void;
}

export const useCatalog = create<CatalogState>((set) => ({
  available: new Set(),
  extra: new Map(),
  set: (c) =>
    set({
      available: new Set(c.available),
      extra: new Map(c.extra.map((e) => [e.id, { name: e.name, short: e.name.replace(/ \(.*\)$/, ""), unit: e.unit, group: e.group }])),
    }),
}));

let started = false;
export function startCatalog() {
  if (started) return;
  started = true;
  api.catalog().then((c) => c && useCatalog.getState().set(c));
  listen<CatalogMsg>("catalog", (c) => useCatalog.getState().set(c));
}

export function useDef() {
  const extra = useCatalog((s) => s.extra);
  return (id: string) => describe(id, extra);
}

/** Every sensor the UI can offer, grouped, available ones first within a group. */
export function useAllSensors(): { group: string; sensors: SensorDef[] }[] {
  const { available, extra } = useCatalog();
  const ids = new Set<string>([...Object.keys(KNOWN), ...available, ...extra.keys()]);
  const all: SensorDef[] = [...ids]
    .filter((id) => id !== "vram_total" && id !== "ram_total")
    .map((id) => ({ id, ...describe(id, extra), available: available.has(id) || LOCAL_SENSORS.has(id) }));
  const groups = new Map<string, SensorDef[]>();
  for (const s of all) {
    const g = s.group;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(s);
  }
  const rank = (g: string) => {
    const i = GROUP_ORDER.indexOf(g);
    return i === -1 ? 100 : i;
  };
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([group, sensors]) => ({
      group,
      sensors: sensors.sort((a, b) => Number(b.available) - Number(a.available) || 0),
    }));
}
