import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, listen } from "../shared/bridge";
import { startCatalog } from "../shared/catalog";
import { startLive, useLive } from "../shared/live";
import { normalizeConfig } from "../shared/presets";
import { OverlayView } from "../shared/render/OverlayView";
import type { Config } from "../shared/types";

function useScreen() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

function Overlay() {
  const [config, setConfig] = useState<Config | null>(null);
  const live = useLive();
  const { w, h } = useScreen();

  useEffect(() => {
    startLive();
    startCatalog();
    api.loadConfig().then((json) => setConfig(normalizeConfig(json ? JSON.parse(json) : null)));
    return listen<string>("config", (json) => setConfig(normalizeConfig(JSON.parse(json))));
  }, []);

  if (!config) return null;
  // A game profile wins over the active layout while that game has focus.
  const fg = live.snap.fg.toLowerCase();
  const profile = fg ? config.profiles.find((p) => p.exe.toLowerCase() === fg) : undefined;
  const layout =
    config.layouts.find((l) => l.id === profile?.layoutId) ??
    config.layouts.find((l) => l.id === config.activeLayoutId) ??
    config.layouts[0];
  if (!layout) return null;
  return <OverlayView widgets={layout.widgets} live={live} width={w} height={h} />;
}

createRoot(document.getElementById("root")!).render(<Overlay />);
