import { useEffect, useState } from "react";
import { Button } from "./ui";
import { Activity, CircleDot, Gamepad2, Gauge, Keyboard, LayoutDashboard, PanelsTopLeft, Settings } from "lucide-react";
import { startCatalog } from "../shared/catalog";
import { setDemo as setLiveDemo, startLive } from "../shared/live";
import { api, inTauri } from "../shared/bridge";
import { LayoutPage } from "./layout/LayoutPage";
import { BenchmarkPage } from "./pages/BenchmarkPage";
import { HotkeysPage } from "./pages/HotkeysPage";
import { ProfilesPage } from "./pages/ProfilesPage";
import { RecordingPage } from "./pages/RecordingPage";
import { SensorsPage } from "./pages/SensorsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { useEditor, type Page } from "./store";

const NAV: { page: Page; name: string; icon: typeof Activity }[] = [
  { page: "layout", name: "Layout", icon: LayoutDashboard },
  { page: "sensors", name: "Sensors", icon: Activity },
  { page: "profiles", name: "Game profiles", icon: Gamepad2 },
  { page: "hotkeys", name: "Hotkeys", icon: Keyboard },
  { page: "recording", name: "Recording", icon: CircleDot },
  { page: "benchmark", name: "Benchmark", icon: Gauge },
  { page: "settings", name: "Settings", icon: Settings },
];

function useTheme() {
  const theme = useEditor((s) => s.config.theme);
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

export function App() {
  const loaded = useEditor((s) => s.loaded);
  const page = useEditor((s) => s.page);
  const setPage = useEditor((s) => s.setPage);
  const toast = useEditor((s) => s.toast);
  const demo = useEditor((s) => s.demo);
  const update = useEditor((s) => s.update_);
  const [installing, setInstalling] = useState(false);
  useTheme();

  useEffect(() => {
    startLive();
    startCatalog();
    useEditor.getState().init();
    // In a plain browser there's no backend, so start on sample data.
    if (!inTauri) useEditor.getState().setDemo(true);
  }, []);
  useEffect(() => setLiveDemo(demo), [demo]);

  if (!loaded) return null;

  return (
    <div className="app">
      <nav className="nav" aria-label="Sections">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 1024 1024" aria-hidden>
            <rect x="64" y="64" width="896" height="896" rx="208" fill="var(--accent)" />
            <path d="M292 640a220 220 0 0 1 376-155" fill="none" stroke="var(--on-accent)" strokeWidth="72" strokeLinecap="round" />
            <rect x="300" y="724" width="424" height="96" rx="48" fill="var(--on-accent)" />
          </svg>
          <span>simple overlay</span>
        </div>
        {NAV.map(({ page: p, name, icon: Icon }) => (
          <button key={p} type="button" className={`nav-item${page === p ? " on" : ""}`} onClick={() => setPage(p)} aria-current={page === p ? "page" : undefined}>
            <Icon size={17} strokeWidth={1.75} />
            {name}
          </button>
        ))}
        {inTauri && (
          <button type="button" className="nav-item nav-foot" onClick={() => api.openPopout().catch((e) => useEditor.getState().notify(String(e)))}>
            <PanelsTopLeft size={17} strokeWidth={1.75} />
            Stats window
          </button>
        )}
      </nav>
      <main className="main">
        {update && (
          <div className="update-bar" role="status">
            <span>simple overlay {update.version} is out. You have {update.current}.</span>
            <Button small variant="primary" disabled={installing} onClick={async () => {
              setInstalling(true);
              try { await api.installUpdate(update.url); } catch (e) { useEditor.getState().notify(String(e)); setInstalling(false); }
            }}>{installing ? "Downloading" : "Update now"}</Button>
            <Button small variant="ghost" onClick={() => useEditor.getState().setUpdate(null)}>Later</Button>
          </div>
        )}
        {page === "layout" && <LayoutPage />}
        {page === "sensors" && <SensorsPage />}
        {page === "profiles" && <ProfilesPage />}
        {page === "hotkeys" && <HotkeysPage />}
        {page === "recording" && <RecordingPage />}
        {page === "benchmark" && <BenchmarkPage />}
        {page === "settings" && <SettingsPage />}
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
