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

  useEffect(() => {
    api.monitors().then((m) => m && setMonitors(m));
    if (inTauri) import("@tauri-apps/plugin-autostart").then((a) => a.isEnabled().then(setAutostart));
  }, []);

  const toggleAutostart = async (on: boolean) => {
    if (!inTauri) return;
    const a = await import("@tauri-apps/plugin-autostart");
    await (on ? a.enable() : a.disable());
    setAutostart(await a.isEnabled());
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
        <Row title="Start with Windows" hint="Opens quietly in the tray with the overlay running.">
          <Toggle checked={autostart} onChange={toggleAutostart} label="Start with Windows" />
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
        <Row title="PresentMon location" hint={status?.presentmon_path ? `Using ${status.presentmon_path}` : "Leave empty to find it automatically."}>
          <input className="text-input mono" style={{ width: 260 }} placeholder="C:\Tools\PresentMon.exe" value={config.presentmonPath}
            onChange={(e) => update((c) => void (c.presentmonPath = e.target.value), { history: false })} />
        </Row>
      </div>

      <h2 className="group-title">Sensor sources</h2>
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
