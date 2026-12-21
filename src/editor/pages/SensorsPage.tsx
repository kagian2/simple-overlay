import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api } from "../../shared/bridge";
import { useAllSensors } from "../../shared/catalog";
import { useLive } from "../../shared/live";
import { formatValue } from "../../shared/sensors";
import type { Status } from "../../shared/types";
import { Button } from "../ui";

export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    const load = () => api.status().then(setStatus).catch(() => {});
    load();
    const id = window.setInterval(load, 2000);
    return () => clearInterval(id);
  }, []);
  return status;
}

export function SourceCards({ status, compact }: { status: Status | null; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fpsOk = status?.presentmon === "Running";
  const download = async () => {
    setBusy(true);
    setErr("");
    try {
      await api.downloadPresentmon();
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  };
  return (
    <div className={`sources${compact ? " compact" : ""}`}>
      <article className="source">
        <header><span className={`dot${fpsOk ? " live" : ""}`} /> <h3>Framerate</h3></header>
        <p>{status?.presentmon ?? "Checking"}</p>
        <p className="muted">FPS, frametime and lows come from PresentMon, Intel's open-source frame tracker. It needs administrator rights.</p>
        <div className="row gap-xs wrap">
          {!status?.presentmon_path && <Button small variant="primary" onClick={download} disabled={busy}>{busy ? "Downloading" : "Download PresentMon"}</Button>}
          {status && !status.elevated && <Button small onClick={() => api.relaunchAdmin()}>Restart as administrator</Button>}
        </div>
        {err && <p className="error">{err}</p>}
      </article>
      <article className="source">
        <header><span className={`dot${status?.nvidia ? " live" : ""}`} /> <h3>Graphics card</h3></header>
        <p>{status?.nvidia ?? "No NVIDIA card found"}</p>
        <p className="muted">NVIDIA cards are read directly. AMD and Intel graphics come through LibreHardwareMonitor.</p>
      </article>
      <article className="source">
        <header><span className={`dot${status?.lhm ? " live" : ""}`} /> <h3>LibreHardwareMonitor</h3></header>
        <p>{status?.lhm ? "Connected" : "Not running"}</p>
        <p className="muted">
          Windows doesn't expose CPU temperature, fans or voltages without a driver. Run LibreHardwareMonitor in the background and
          all of its sensors show up here.
        </p>
        {!status?.lhm && <LhmActions />}
      </article>
    </div>
  );
}

function LhmActions() {
  const [st, setSt] = useState<{ installed: boolean; running: boolean; serving: boolean } | null>(null);
  const [busy, setBusy] = useState<"" | "install" | "start">("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const load = () => api.lhmStatus().then(setSt).catch(() => {});
    load();
    const id = window.setInterval(load, 3000);
    return () => clearInterval(id);
  }, []);
  const run = async (what: "install" | "start") => {
    setBusy(what);
    setErr("");
    try {
      await (what === "install" ? api.installLhm() : api.startLhm());
    } catch (e) {
      setErr(String(e));
    }
    setBusy("");
  };
  if (!st) return null;
  return (
    <>
      <div className="row gap-xs wrap">
        {!st.installed && (
          <Button small variant="primary" onClick={() => run("install")} disabled={!!busy}>
            {busy === "install" ? "Downloading" : "Install automatically"}
          </Button>
        )}
        {st.installed && !st.running && (
          <Button small variant="primary" onClick={() => run("start")} disabled={!!busy}>{busy ? "Starting" : "Start it"}</Button>
        )}
        {st.running && st.serving && <span className="muted">Running, waiting for its first readings</span>}
        {st.running && !st.serving && st.installed && (
          <Button small variant="primary" onClick={() => run("start")} disabled={!!busy}>{busy ? "Restarting" : "Restart it"}</Button>
        )}
      </div>
      {st.running && !st.serving && (
        <p className="muted small">
          It&apos;s running but not sharing readings. Restart it from here, or in LibreHardwareMonitor turn on Options, Remote Web Server, Run
          (port 8085).
        </p>
      )}
      {!st.installed && <p className="muted small">Downloads it from its official GitHub page and runs it hidden in the tray. Windows asks for admin once per start.</p>}
      {err && <p className="error">{err}</p>}
    </>
  );
}

export function SensorsPage() {
  const status = useStatus();
  const groups = useAllSensors();
  const live = useLive();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const count = groups.reduce((n, g) => n + g.sensors.filter((s) => s.available).length, 0);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Sensors</h1>
          <p className="muted">{count} sensors are reporting right now.</p>
        </div>
        <span className="search">
          <Search size={15} />
          <input placeholder="Search sensors" value={q} onChange={(e) => setQ(e.target.value)} />
        </span>
      </header>
      <SourceCards status={status} />
      <div className="sensor-table">
        {groups.map((g) => {
          const rows = g.sensors.filter((s) => !needle || `${s.name} ${s.group}`.toLowerCase().includes(needle));
          if (!rows.length) return null;
          return (
            <section key={g.group}>
              <h2>{g.group}</h2>
              <table>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} className={s.available ? "" : "waiting"}>
                      <td><span className={`dot${s.available ? " live" : ""}`} /></td>
                      <td>{s.name}</td>
                      <td className="num right">{s.available ? formatValue(s.id, live.snap.v[s.id], s.unit) : "Waiting for data"}</td>
                      <td className="unit">{s.available ? s.unit : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
    </div>
  );
}
