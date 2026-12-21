import { useEffect, useState } from "react";
import { api, listen } from "../shared/bridge";
import { startCatalog } from "../shared/catalog";
import { setSmoothing, startLive, useLive } from "../shared/live";
import { normalizeConfig } from "../shared/presets";
import { OverlayView } from "../shared/render/OverlayView";
import type { Config, Layout } from "../shared/types";

function useScreen() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

/** The layout to draw right now, or null when focus mode hides the overlay. */
export function resolveLayout(config: Config, fgExe: string): Layout | null {
  const fg = fgExe.toLowerCase();
  const profile = fg ? config.profiles.find((p) => p.exe && p.exe.toLowerCase() === fg) : undefined;
  if (config.focusOnly && !profile) return null;
  return (
    config.layouts.find((l) => l.id === profile?.layoutId) ??
    config.layouts.find((l) => l.id === config.activeLayoutId) ??
    config.layouts[0] ??
    null
  );
}

/** Renders the live overlay for the player's screen or for the OBS browser source. */
export function Surface({ surface }: { surface: "screen" | "stream" }) {
  const [config, setConfig] = useState<Config | null>(null);
  const live = useLive();
  const { w, h } = useScreen();

  useEffect(() => {
    startLive();
    startCatalog();
    const apply = (json: string | null) => {
      const c = normalizeConfig(json ? JSON.parse(json) : null);
      setSmoothing(c.smoothing);
      setConfig(c);
    };
    api.loadConfig().then(apply);
    return listen<string>("config", apply);
  }, []);

  if (!config) return null;
  const layout = resolveLayout(config, live.snap.fg);
  if (!layout) return null;
  return <OverlayView widgets={layout.widgets} live={live} width={w} height={h} surface={surface} />;
}
