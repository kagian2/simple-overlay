// Live sensor values and short history, kept outside React state so graphs can read
// ring buffers without copying. Components subscribe through useLive().

import { useSyncExternalStore } from "react";
import { demoSnapshot, listen } from "./bridge";
import type { Snapshot } from "./types";

const HISTORY = 240;
const FT_HISTORY = 360;

let latest: Snapshot = { t: 0, v: {}, ft: [], fg: "" };
let demo = false;
let demoLatest: Snapshot | null = null;
const history = new Map<string, number[]>();
const demoHistory = new Map<string, number[]>();
let frametimes: number[] = [];
let demoFrametimes: number[] = [];
let version = 0;
const subs = new Set<() => void>();

function push(map: Map<string, number[]>, s: Snapshot) {
  for (const [k, v] of Object.entries(s.v)) {
    let arr = map.get(k);
    if (!arr) map.set(k, (arr = []));
    arr.push(v);
    if (arr.length > HISTORY) arr.splice(0, arr.length - HISTORY);
  }
}

function pushFt(arr: number[], ft: number[]): number[] {
  const next = arr.concat(ft);
  return next.length > FT_HISTORY ? next.slice(next.length - FT_HISTORY) : next;
}

function notify() {
  version++;
  subs.forEach((f) => f());
}

let started = false;
export function startLive() {
  if (started) return;
  started = true;
  listen<Snapshot>("snapshot", (s) => {
    latest = s;
    push(history, s);
    frametimes = pushFt(frametimes, s.ft);
    if (!demo) notify();
  });
  // Demo stream runs alongside so the editor can preview a full overlay on any machine.
  window.setInterval(() => {
    if (!demo) return;
    const s = demoSnapshot();
    demoLatest = s;
    push(demoHistory, s);
    demoFrametimes = pushFt(demoFrametimes, s.ft);
    notify();
  }, 500);
}

export function setDemo(on: boolean) {
  demo = on;
  if (on && !demoLatest) {
    for (let i = 0; i < 60; i++) {
      const s = demoSnapshot();
      demoLatest = s;
      push(demoHistory, s);
      demoFrametimes = pushFt(demoFrametimes, s.ft);
    }
  }
  notify();
}

export interface LiveView {
  snap: Snapshot;
  history: (id: string) => number[];
  frametimes: () => number[];
  version: number;
}

function view(): LiveView {
  const d = demo && demoLatest;
  return {
    snap: d ? demoLatest! : latest,
    history: (id) => (d ? demoHistory : history).get(id) ?? [],
    frametimes: () => (d ? demoFrametimes : frametimes),
    version,
  };
}

let cached: LiveView = view();
let cachedVersion = -1;

export function useLive(): LiveView {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => {
      if (cachedVersion !== version) {
        cached = view();
        cachedVersion = version;
      }
      return cached;
    },
  );
}

export function latestSnapshot() {
  return latest;
}
