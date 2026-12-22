// The stats window: every sensor on one screen, meant to sit on a second or third monitor.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pin, PinOff } from "lucide-react";
import { api, inTauri, listen } from "../shared/bridge";
import { startCatalog, useDef } from "../shared/catalog";
import { setDemo, startLive, useLive, type LiveView } from "../shared/live";
import { normalizeConfig } from "../shared/presets";
import { displayUnit, formatValue, GROUP_ORDER, KNOWN, maxFor } from "../shared/sensors";
import { niceMax, Spark } from "../shared/render/marks";
import type { Theme } from "../shared/types";

/** Shown in the frames section at the top, not in the panels. */
const HERO = new Set(["fps", "fps_low1", "fps_low01", "frametime"]);
/** Totals are shown next to their "used" value; the clock is in the title bar. */
const SKIP = new Set(["vram_total", "ram_total", "time", "battery_charging"]);
const TOTAL: Record<string, string> = { ram_used: "ram_total", vram_used: "vram_total" };
const KNOWN_ORDER = Object.keys(KNOWN);

function useTheme() {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    const apply = (json: string | null) => setTheme(normalizeConfig(json ? JSON.parse(json) : null).theme);
    api.loadConfig().then(apply).catch(() => {});
    return listen<string>("config", apply);
  }, []);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function tempTone(unit: string, v: number | undefined) {
  if (unit !== "°C" || v === undefined) return undefined;
  if (v >= 90) return "hot";
  if (v >= 80) return "warn";
  return undefined;
}

function avg(a: number[]) {
  return a.length ? a.reduce((s, x) => s + x, 0) / a.length : undefined;
}

function Frames({ live }: { live: LiveView }) {
  const v = live.snap.v;
  const ft = live.frametimes();
  const [ref, width] = useWidth<HTMLDivElement>();
  const recent = ft.slice(-120);
  const ftAvg = avg(recent);
  const ftMax = recent.length ? Math.max(...recent) : undefined;
  const top = Math.max(20, niceMax(ft));
  const running = v.fps !== undefined;
  return (
    <section className="pop-frames">
      <div className="pop-fps">
        <span className="pop-fps-num num">{running ? Math.round(v.fps) : "–"}</span>
        <span className="pop-fps-unit">FPS</span>
      </div>
      <dl className="pop-lows">
        <div><dt>1% low</dt><dd className="num">{formatValue("fps_low1", v.fps_low1, "FPS")}</dd></div>
        <div><dt>0.1% low</dt><dd className="num">{formatValue("fps_low01", v.fps_low01, "FPS")}</dd></div>
        <div><dt>Frametime</dt><dd className="num">{ftAvg !== undefined ? ftAvg.toFixed(1) : "–"}<small> ms</small></dd></div>
        <div><dt>Worst frame</dt><dd className="num">{ftMax !== undefined ? ftMax.toFixed(1) : "–"}<small> ms</small></dd></div>
      </dl>
      <div className="pop-ft" ref={ref}>
        {running && ft.length > 1 ? (
          <>
            <span className="pop-ft-scale mono">{top} ms</span>
            {width > 0 && <Spark data={ft} width={width} height={96} color="currentColor" max={top} points={360} />}
          </>
        ) : (
          <p className="pop-ft-empty">Frame times show while a game is running</p>
        )}
      </div>
    </section>
  );
}

interface Row {
  id: string;
  name: string;
  unit: string;
  max?: number;
}

function Panel({ title, rows, live }: { title: string; rows: Row[]; live: LiveView }) {
  const v = live.snap.v;
  return (
    <section className="pop-panel">
      <h2>{title}</h2>
      <div className="pop-rows">
        {rows.map((r) => {
          const x = v[r.id];
          const hist = live.history(r.id);
          const total = TOTAL[r.id] && v[TOTAL[r.id]];
          const tone = tempTone(r.unit, x);
          return (
            <div key={r.id} className="pop-row" title={r.name}>
              <span className="pop-name">{r.name}</span>
              <span className="pop-spark">
                <Spark data={hist} width={72} height={20} color="currentColor" max={r.max ?? niceMax(hist)} points={120} />
              </span>
              <span className={`pop-val num${tone ? ` ${tone}` : ""}`}>
                {formatValue(r.id, x, r.unit)}
                <small>{displayUnit(r.unit, x, false) && `\u2009${displayUnit(r.unit, x, false)}`}</small>
                {total ? <small className="pop-total"> / {formatValue(r.id, total, r.unit)}</small> : null}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Cores({ ids, live }: { ids: string[]; live: LiveView }) {
  return (
    <section className="pop-panel pop-cores-panel">
      <h2>CPU cores</h2>
      <div className="pop-cores">
        {ids.map((id) => {
          const x = live.snap.v[id] ?? 0;
          return (
            <div key={id} className="pop-core" title={`Core ${id.slice(9)}: ${x.toFixed(0)}%`}>
              <span className="pop-core-bar"><span style={{ height: `${Math.max(0, Math.min(100, x))}%` }} /></span>
              <span className="pop-core-n mono">{id.slice(9)}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Clock() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, []);
  return <span className="mono">{formatValue("time", 0, "")}</span>;
}

export function Popout() {
  const live = useLive();
  const def = useDef();
  const [pinned, setPinned] = useState(false);
  useTheme();

  useEffect(() => {
    startLive();
    startCatalog();
    if (!inTauri) setDemo(true);
    else api.popoutPinned().then(setPinned).catch(() => {});
  }, []);

  const togglePin = () => {
    const on = !pinned;
    setPinned(on);
    api.popoutPin(on).catch(() => {});
  };

  // Group every sensor that has a reading.
  const groups = new Map<string, Row[]>();
  const cores: string[] = [];
  for (const id of Object.keys(live.snap.v)) {
    if (HERO.has(id) || SKIP.has(id)) continue;
    if (/^cpu_core_\d+$/.test(id)) {
      cores.push(id);
      continue;
    }
    const d = def(id);
    if (!groups.has(d.group)) groups.set(d.group, []);
    groups.get(d.group)!.push({ id, name: d.name, unit: d.unit, max: maxFor(d, id, live.snap.v) });
  }
  cores.sort((a, b) => Number(a.slice(9)) - Number(b.slice(9)));
  const rank = (g: string) => (GROUP_ORDER.indexOf(g) === -1 ? 100 : GROUP_ORDER.indexOf(g));
  const ordered = [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  for (const [, rows] of ordered) {
    const pos = (id: string) => (KNOWN_ORDER.indexOf(id) === -1 ? 1000 : KNOWN_ORDER.indexOf(id));
    rows.sort((a, b) => pos(a.id) - pos(b.id) || a.name.localeCompare(b.name));
  }
  const fg = live.snap.fg;
  const empty = ordered.length === 0 && cores.length === 0;

  return (
    <div className="pop">
      <header className="pop-bar">
        <span className={`pop-live${live.snap.t ? " on" : ""}`} aria-hidden />
        <span className="pop-game">{fg ? fg.replace(/\.exe$/i, "") : "No game in focus"}</span>
        <span className="pop-spacer" />
        <Clock />
        {inTauri && (
          <button type="button" className={`pop-pin${pinned ? " on" : ""}`} onClick={togglePin} aria-pressed={pinned} title={pinned ? "Stop keeping on top" : "Keep on top"}>
            {pinned ? <PinOff size={16} strokeWidth={1.75} /> : <Pin size={16} strokeWidth={1.75} />}
          </button>
        )}
      </header>
      <div className="pop-body">
        <Frames live={live} />
        {empty ? (
          <p className="pop-wait">Waiting for sensor readings</p>
        ) : (
          <div className="pop-grid">
            {ordered.map(([g, rows]) => (
              <Panel key={g} title={g} rows={rows} live={live} />
            ))}
            {cores.length > 0 && <Cores ids={cores} live={live} />}
          </div>
        )}
      </div>
    </div>
  );
}
