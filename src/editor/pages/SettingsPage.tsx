import { useEffect, useState } from "react";
import { api, inTauri } from "../../shared/bridge";
import { defaultConfig } from "../../shared/presets";
import type { MonitorInfo, Theme } from "../../shared/types";
import { exportLayouts, importLayouts } from "../files";
import { useEditor } from "../store";
import { Button, Segmented, Select, Toggle } from "../ui";
import { SourceCards, useStatus } from "./SensorsPage";

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div>
        <h3>{title}</h3>
        {hint && <p className="muted">{hint}</p>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export function SettingsPage() {
  const config = useEditor((s) => s.config);
  const update = useEditor((s) => s.update);
  const notify = useEditor((s) => s.notify);
  const status = useStatus();
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [checking, setChecking] = useState(false);
  const [obs, setObs] = useState<{ running: boolean; url: string | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!config.obsEnabled) return;
    const load = () => api.obsStatus().then(setObs).catch(() => {});
    const t = window.setTimeout(load, 400);
    return () => clearTimeout(t);
  }, [config.obsEnabled, config.obsPort]);

  const checkNow = async () => {
    setChecking(true);
    try {
      const u = await api.checkUpdate();
      if (u) useEditor.getState().setUpdate(u);
      else notify("You have the latest version");
    } catch (e) {
      notify(String(e));
    }
    setChecking(false);
  };

  useEffect(() => {
    api.monitors().then((m) => m && setMonitors(m));
    if (inTauri) api.autostartGet().then(setAutostart).catch(() => {});
  }, []);

  const toggleAutostart = async (on: boolean) => {
    if (!inTauri) return;
    try {
      await api.autostartSet(on);
    } catch (e) {
      notify(String(e));
    }
    setAutostart(await api.autostartGet());
  };

  const reset = () => {
    if (!window.confirm("Reset every layout, profile and setting to the defaults? Your recordings stay.")) return;
    update((c) => Object.assign(c, defaultConfig()));
    notify("Settings reset. Ctrl+Z on the Layout page undoes it.");
  };

  return (
    <div className="page narrow">
      <header className="page-head"><h1>Settings</h1></header>

      <h2 className="group-title">General</h2>
      <div className="card-list">
        <Row title="Theme">
          <Segmented<Theme> value={config.theme} onChange={(v) => update((c) => void (c.theme = v), { history: false })}
            options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        </Row>
        <Row title="Run as administrator" hint={status?.elevated ? "On now. Needed for CPU temperatures and FPS in some games. Only the first start asks for permission." : "Needed for CPU temperatures and FPS in some games. Takes effect next start; Windows asks once."}>
          <Toggle checked={config.runAsAdmin} onChange={(v) => update((c) => void (c.runAsAdmin = v), { history: false })} label="Run as administrator" />
        </Row>
        <Row title="Start with Windows" hint="Opens quietly in the tray with the overlay running.">
          <Toggle checked={autostart} onChange={toggleAutostart} label="Start with Windows" />
        </Row>
        <Row title="Open stats window on start" hint="Every sensor in one window you can keep on another monitor. Also in the tray menu.">
          <div className="row gap-s">
            {inTauri && <Button small onClick={() => api.openPopout().catch((e) => notify(String(e)))}>Open now</Button>}
            <Toggle checked={config.popoutOnStart} onChange={(v) => update((c) => void (c.popoutOnStart = v), { history: false })} label="Open stats window on start" />
          </div>
        </Row>
        <Row title="Check for updates" hint="Looks for a new release on GitHub when the app starts.">
          <div className="row gap-s">
            <Button small onClick={checkNow} disabled={checking}>{checking ? "Checking" : "Check now"}</Button>
            <Toggle checked={config.autoUpdate} onChange={(v) => update((c) => void (c.autoUpdate = v), { history: false })} label="Check for updates on start" />
          </div>
        </Row>
        <Row title="Keep running when closed" hint="Closing this window leaves the overlay on screen. Quit from the tray icon.">
          <Toggle checked={config.closeToTray} onChange={(v) => update((c) => void (c.closeToTray = v), { history: false })} label="Keep running when closed" />
        </Row>
      </div>

      <h2 className="group-title">Overlay</h2>
      <div className="card-list">
        <Row title="Display" hint="Which screen the overlay covers.">
          <Select
            value={config.monitor} width={240}
            onChange={(v) => update((c) => void (c.monitor = v), { history: false })}
            options={[
              { value: -1, label: "Main display" },
              ...monitors.map((m) => ({ value: m.index, label: `${m.name.replace(/^\\\\\.\\/, "")} · ${Math.round(m.width * m.scale)}×${Math.round(m.height * m.scale)}` })),
            ]}
          />
        </Row>
        <Row title="Update rate" hint="How often values refresh. Faster costs a little more CPU.">
          <Segmented value={config.sampleMs} onChange={(v) => update((c) => void (c.sampleMs = v), { history: false })}
            options={[{ value: 250, label: "4×/s" }, { value: 500, label: "2×/s" }, { value: 1000, label: "1×/s" }, { value: 2000, label: "Every 2 s" }]} />
        </Row>
        <Row title="Smoothing" hint="Averages values over a moment so numbers stop flickering. Graphs and recordings stay exact.">
          <Segmented value={config.smoothing} onChange={(v) => update((c) => void (c.smoothing = v), { history: false })}
            options={[{ value: 0, label: "Off" }, { value: 0.4, label: "Light" }, { value: 0.65, label: "Medium" }, { value: 0.82, label: "Strong" }]} />
        </Row>
        <Row title="PresentMon location" hint={status?.presentmon_path ? `Using ${status.presentmon_path}` : "Leave empty to find it automatically."}>
          <input className="text-input mono" style={{ width: 260 }} placeholder="C:\Tools\PresentMon.exe" value={config.presentmonPath}
            onChange={(e) => update((c) => void (c.presentmonPath = e.target.value), { history: false })} />
        </Row>
      </div>

      <h2 className="group-title">Streaming and recording</h2>
      <div className="card-list">
        <Row title="Hide the overlay from captures" hint="You still see it. OBS, Discord screen share, Game Bar and screenshots don't.">
          <Toggle checked={config.hideFromCapture} onChange={(v) => update((c) => void (c.hideFromCapture = v), { history: false })} label="Hide the overlay from captures" />
        </Row>
        <Row title="OBS browser source" hint="Widgets set to Stream only appear here, so viewers see them and you don't. Works with OBS and Streamlabs.">
          <Toggle checked={config.obsEnabled} onChange={(v) => update((c) => void (c.obsEnabled = v), { history: false })} label="OBS browser source" />
        </Row>
        {config.obsEnabled && (
          <div className="setting-row obs-detail">
            <div>
              {obs?.error ? <p className="error">{obs.error}. Pick another port.</p> : (
                <>
                  <p>In OBS, add a <strong>Browser</strong> source with this address. Set its width and height to your screen resolution.</p>
                  <p className="muted">Turn on Hide the overlay from captures too, or widgets set to Both show up twice in a display capture.</p>
                </>
              )}
            </div>
            <div className="row gap-xs">
              <input className="text-input mono" readOnly value={obs?.url ?? `http://127.0.0.1:${config.obsPort}/`} style={{ width: 200 }} onFocus={(e) => e.target.select()} />
              <Button small onClick={() => { navigator.clipboard.writeText(obs?.url ?? `http://127.0.0.1:${config.obsPort}/`); notify("Address copied"); }}>Copy</Button>
              <input className="text-input mono" type="number" min={1024} max={65535} value={config.obsPort} style={{ width: 80 }} aria-label="Port"
                onChange={(e) => update((c) => void (c.obsPort = Number(e.target.value) || 4477), { history: false })} />
            </div>
          </div>
        )}
      </div>

      <h2 className="group-title">Sensor sources</h2>
      <div className="card-list">
        <Row title="Start LibreHardwareMonitor with simple overlay" hint="Runs it hidden in the tray for CPU temperature, fans and voltages.">
          <Toggle checked={config.lhmAutoStart} onChange={(v) => update((c) => void (c.lhmAutoStart = v), { history: false })} label="Start LibreHardwareMonitor with simple overlay" />
        </Row>
      </div>
      <SourceCards status={status} compact />

      <h2 className="group-title">Layouts</h2>
      <div className="card-list">
        <Row title="Back up or share layouts" hint="Exports every layout to one file. Importing adds to what you have.">
          <div className="row gap-xs">
            <Button onClick={() => exportLayouts(config.layouts, "simple overlay layouts")}>Export all</Button>
            <Button onClick={importLayouts}>Import</Button>
          </div>
        </Row>
        <Row title="Reset everything" hint="Restores the default layouts, profiles, hotkeys and settings.">
          <Button variant="danger" onClick={reset}>Reset</Button>
        </Row>
      </div>
    </div>
  );
}
