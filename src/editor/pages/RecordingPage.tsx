import { useCallback, useEffect, useState } from "react";
import { Circle, FolderOpen, Square, Trash2 } from "lucide-react";
import { api, listen } from "../../shared/bridge";
import { useDef } from "../../shared/catalog";
import type { RecordingSummary } from "../../shared/types";
import { useEditor } from "../store";
import { Button, IconButton } from "../ui";

function duration(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m ? `${m} min ${sec} s` : `${sec} s`;
}

const HIGHLIGHT = ["gpu_temp", "cpu_temp", "gpu_usage", "cpu_usage", "gpu_power", "ram_used"];

export function RecordingPage() {
  const hotkey = useEditor((s) => s.config.hotkeys.toggleRecording);
  const notify = useEditor((s) => s.notify);
  const def = useDef();
  const [active, setActive] = useState(false);
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [list, setList] = useState<RecordingSummary[]>([]);

  const refresh = useCallback(() => api.recordings().then((l) => setList(l ?? [])), []);

  useEffect(() => {
    refresh();
    api.status().then((s) => {
      if (s?.recording) {
        setActive(true);
        setSince(Date.now());
      }
    });
    const off = listen<{ active: boolean }>("recording", (e) => {
      setActive(e.active);
      setSince(e.active ? Date.now() : null);
      if (!e.active) refresh();
    });
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      off();
      clearInterval(id);
    };
  }, [refresh]);

  const toggle = async () => {
    try {
      if (active) await api.stopRecording();
      else await api.startRecording();
    } catch (e) {
      notify(`Recording failed: ${e}`);
    }
  };

  const openFolder = async () => {
    const dir = await api.recordingsDir();
    if (dir) (await import("@tauri-apps/plugin-opener")).openPath(dir);
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>Recording</h1>
          <p className="muted">Records every sensor to a CSV file you can open in Excel, then sums up the session: average FPS, lows and peak temperatures.</p>
        </div>
        <Button onClick={openFolder}><FolderOpen size={15} /> Open folder</Button>
      </header>

      <div className={`record-panel${active ? " live" : ""}`}>
        <div>
          <span className="record-time num">{active && since ? duration((now - since) / 1000) : "Ready"}</span>
          <p className="muted">{active ? "Recording every sample." : hotkey ? `Press ${hotkey} in game, or start here.` : "Start here, or set a hotkey to start in game."}</p>
        </div>
        <Button variant={active ? "danger" : "primary"} onClick={toggle}>
          {active ? <><Square size={14} /> Stop recording</> : <><Circle size={14} /> Start recording</>}
        </Button>
      </div>

      <div className="sessions">
        {list.length === 0 && <p className="empty">Finished sessions show up here.</p>}
        {list.map((r) => (
          <article key={r.csv} className="session">
            <header>
              <div>
                <h3>{r.game || "Desktop"}</h3>
                <p className="muted">{new Date(r.started).toLocaleString()} · {duration(r.duration_s)}</p>
              </div>
              <div className="row gap-xs">
                <Button small onClick={() => import("@tauri-apps/plugin-opener").then((o) => o.openPath(r.csv))}>Open CSV</Button>
                <IconButton label="Delete recording" onClick={async () => { await api.deleteRecording(r.csv); refresh(); }}><Trash2 size={15} /></IconButton>
              </div>
            </header>
            <dl className="session-stats">
              <div><dt>Average</dt><dd className="num">{r.avg_fps ? r.avg_fps.toFixed(0) : "–"}<small> FPS</small></dd></div>
              <div><dt>1% low</dt><dd className="num">{r.low1 ? r.low1.toFixed(0) : "–"}<small> FPS</small></dd></div>
              <div><dt>0.1% low</dt><dd className="num">{r.low01 ? r.low01.toFixed(0) : "–"}<small> FPS</small></dd></div>
              {HIGHLIGHT.map((id) => {
                const s = r.stats.find((x) => x.id === id);
                if (!s) return null;
                const d = def(id);
                return (
                  <div key={id}>
                    <dt>{d.name}, peak</dt>
                    <dd className="num">{s.max.toFixed(d.unit === "GB" ? 1 : 0)}<small> {d.unit}</small></dd>
                  </div>
                );
              })}
            </dl>
          </article>
        ))}
      </div>
    </div>
  );
}
