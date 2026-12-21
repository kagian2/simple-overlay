import { useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, ChevronDown, Minus, Plus, RefreshCw, Search } from "lucide-react";
import { api, type ProcInfo } from "../../shared/bridge";
import { useLive } from "../../shared/live";
import { uid } from "../../shared/presets";
import { useEditor } from "../store";
import { Button, IconButton, Select, Toggle } from "../ui";

const IGNORE = new Set(["simple-overlay.exe", "simple overlay.exe", "explorer.exe", ""]);

/** A text field for an exe name with a dropdown of everything that's running. */
function AppPicker({ value, onChange, autoOpen }: { value: string; onChange: (exe: string) => void; autoOpen?: boolean }) {
  const [open, setOpen] = useState(!!autoOpen);
  const [procs, setProcs] = useState<ProcInfo[] | null>(null);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const load = () => {
    setProcs(null);
    api.processes().then((p) => setProcs(p ?? [])).catch(() => setProcs([]));
  };
  useEffect(() => {
    if (open && !procs) load();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", off);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", off);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (procs ?? []).filter((p) => !n || p.exe.includes(n) || p.title.toLowerCase().includes(n));
  }, [procs, q]);
  const windowed = shown.filter((p) => p.windowed);
  const rest = shown.filter((p) => !p.windowed);

  const pick = (exe: string) => {
    onChange(exe);
    setOpen(false);
    setQ("");
  };

  return (
    <div className="app-picker" ref={box}>
      <input
        className="text-input mono" placeholder="game.exe" value={value} aria-label="Game exe name"
        onChange={(e) => onChange(e.target.value.trim().toLowerCase())}
      />
      <button type="button" className="app-picker-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        Running apps <ChevronDown size={14} />
      </button>
      {open && (
        <div className="app-menu" role="listbox">
          <div className="app-menu-bar">
            <span className="search">
              <Search size={14} />
              <input autoFocus placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
            </span>
            <IconButton label="Refresh list" onClick={load}><RefreshCw size={14} /></IconButton>
          </div>
          <div className="app-menu-list">
            {!procs && <p className="muted pad">Looking for running apps</p>}
            {procs && !shown.length && <p className="muted pad">Nothing matches. You can type the exe name in the field instead.</p>}
            {windowed.length > 0 && <h4>Apps with a window</h4>}
            {windowed.map((p) => (
              <button key={p.exe} type="button" role="option" className="app-row" onClick={() => pick(p.exe)}>
                <AppWindow size={15} />
                <span className="app-title">{p.title}</span>
                <span className="mono muted">{p.exe}</span>
              </button>
            ))}
            {rest.length > 0 && <h4>Background processes</h4>}
            {rest.map((p) => (
              <button key={p.exe} type="button" role="option" className="app-row" onClick={() => pick(p.exe)}>
                <span />
                <span className="mono">{p.exe}</span>
                <span />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ProfilesPage() {
  const config = useEditor((s) => s.config);
  const update = useEditor((s) => s.update);
  const live = useLive();
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const lastApp = useRef("");
  if (!IGNORE.has(live.snap.fg)) lastApp.current = live.snap.fg;
  const detected = lastApp.current;
  const active = config.layouts.find((l) => l.id === config.activeLayoutId);
  const layouts = [
    { value: "", label: `Default (${active?.name ?? "active layout"})` },
    ...config.layouts.map((l) => ({ value: l.id, label: l.name })),
  ];
  const crosshairs = [
    { value: "", label: "Layout's crosshair" },
    { value: "none", label: "No crosshair" },
    ...config.crosshairs.map((s) => ({ value: s.id, label: s.name })),
  ];

  const add = (exe = "") => {
    const id = uid();
    update((c) => void c.profiles.push({ id, exe, layoutId: "" }));
    if (!exe) setJustAdded(id);
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>Game profiles</h1>
          <p className="muted">
            List your games here. Each one can use its own layout, picked automatically while that game has focus.
          </p>
        </div>
      </header>

      <div className="card-list">
        <div className="setting-row">
          <div>
            <h3>Only show the overlay in these games</h3>
            <p className="muted">
              {config.focusOnly
                ? "The overlay is hidden everywhere else: desktop, browser, Discord."
                : "Off: the overlay shows over everything, and games below just pick their layout."}
            </p>
          </div>
          <Toggle checked={config.focusOnly} onChange={(v) => update((c) => void (c.focusOnly = v))} label="Only show the overlay in these games" />
        </div>
      </div>

      {config.focusOnly && config.profiles.length === 0 && (
        <div className="callout warn"><span>No games in the list yet, so the overlay won't show anywhere. Add one below.</span></div>
      )}

      {detected && !config.profiles.some((p) => p.exe.toLowerCase() === detected) && (
        <div className="callout">
          <AppWindow size={18} />
          <span>Last app in focus: <strong className="mono">{detected}</strong></span>
          <Button small variant="primary" onClick={() => add(detected)}>Add it</Button>
        </div>
      )}

      <div className="profile-list">
        {config.profiles.length === 0 && (
          <p className="empty">No games yet. Add one and pick it from the running apps, or type its exe name.</p>
        )}
        {config.profiles.map((p, i) => (
          <div key={p.id} className="profile-row">
            <AppPicker
              value={p.exe} autoOpen={justAdded === p.id}
              onChange={(exe) => update((c) => void (c.profiles[i].exe = exe), { history: false })}
            />
            <span className="muted">uses</span>
            <Select value={p.layoutId} options={layouts} width={200} onChange={(v) => update((c) => void (c.profiles[i].layoutId = v))} />
            <Select value={p.crosshair ?? ""} options={crosshairs} width={170} onChange={(v) => update((c) => void (c.profiles[i].crosshair = v))} />
            <IconButton label="Remove game" onClick={() => update((c) => void c.profiles.splice(i, 1))}><Minus size={15} /></IconButton>
          </div>
        ))}
      </div>
      <div><Button onClick={() => add()}><Plus size={15} /> Add game</Button></div>
    </div>
  );
}
