import { useEffect, useRef, useState, type PointerEvent as RPE } from "react";
import { useLive } from "../../shared/live";
import { OverlayView } from "../../shared/render/OverlayView";
import type { StageScene, Widget } from "../../shared/types";
import { activeLayout, editWidget, useEditor } from "../store";
import { Segmented } from "../ui";

export function Scene({ scene }: { scene: StageScene }) {
  if (scene === "dark") return <div className="scene" style={{ background: "#1B1F24" }} />;
  if (scene === "light") return <div className="scene" style={{ background: "#E7EBEF" }} />;
  const night = scene === "night";
  return (
    <svg className="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id={`sky-${scene}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={night ? "#0A1230" : "#7DB7DE"} />
          <stop offset="1" stopColor={night ? "#2B3A63" : "#E3F1F6"} />
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill={`url(#sky-${scene})`} />
      <circle cx="1180" cy={night ? 190 : 250} r={night ? 46 : 70} fill={night ? "#E9EEF8" : "#FFF6D8"} opacity={night ? 0.9 : 1} />
      <path d="M0 560 L180 420 L330 520 L520 360 L700 500 L880 390 L1080 520 L1260 400 L1450 500 L1600 430 L1600 900 L0 900Z" fill={night ? "#1C2748" : "#8FAABD"} />
      <path d="M0 640 L240 540 L420 610 L640 520 L860 620 L1100 540 L1340 630 L1600 560 L1600 900 L0 900Z" fill={night ? "#142036" : "#5E8466"} />
      <path d="M0 740 Q400 680 800 720 T1600 700 L1600 900 L0 900Z" fill={night ? "#0E1626" : "#3F6145"} />
      <path d="M760 900 L800 720 L812 720 L900 900Z" fill={night ? "#1E2638" : "#8C8A7E"} opacity="0.85" />
    </svg>
  );
}

const MARGIN = 16;
const SNAP_PX = 10;

export function Stage({ screenW, screenH }: { screenW: number; screenH: number }) {
  const config = useEditor((s) => s.config);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const layout = activeLayout(config);
  const live = useLive();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [zoom, setZoom] = useState<"fit" | 0.75 | 1>("fit");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = Math.max(0.1, Math.min((size.w - 40) / screenW, (size.h - 72) / screenH));
  const scale = zoom === "fit" ? fit : zoom;

  const snapAxis = (v: number, len: number) => {
    const targets = [0, MARGIN / len, 0.5, 1 - MARGIN / len, 1];
    for (const t of targets) if (Math.abs(v - t) * len < SNAP_PX) return { v: t, hit: t };
    return { v: Math.round((v * len) / 4) * 4 / len, hit: undefined };
  };

  const onPointerDown = (e: RPE, w: Widget) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    select(w.id);
    const start = { x: e.clientX, y: e.clientY, wx: w.x, wy: w.y };
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / scale / screenW;
      const dy = (ev.clientY - start.y) / scale / screenH;
      if (!moved) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
        moved = true;
        useEditor.getState().checkpoint();
      }
      let nx = Math.min(1, Math.max(0, start.wx + dx));
      let ny = Math.min(1, Math.max(0, start.wy + dy));
      const snap = useEditor.getState().config.snap && !ev.altKey;
      if (snap) {
        const sx = snapAxis(nx, screenW);
        const sy = snapAxis(ny, screenH);
        nx = sx.v;
        ny = sy.v;
        setGuides({ x: sx.hit, y: sy.hit });
      }
      editWidget(w.id, (x) => {
        x.x = nx;
        x.y = ny;
      }, { history: false });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGuides({});
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="stage-wrap">
    <div className="stage" ref={box} onPointerDown={() => select(null)}>
      <div className="stage-screen" style={{ width: screenW * scale, height: screenH * scale }}>
        <div className="stage-inner" style={{ width: screenW, height: screenH, transform: `scale(${scale})`, ["--inv" as string]: 1 / scale }}>
          <Scene scene={config.scene} />
          <OverlayView widgets={layout.widgets} live={live} width={screenW} height={screenH} edit={{ selected, onPointerDown }} />
          {guides.x !== undefined && <div className="guide guide-v" style={{ left: guides.x * screenW, width: 1 / scale }} />}
          {guides.y !== undefined && <div className="guide guide-h" style={{ top: guides.y * screenH, height: 1 / scale }} />}
        </div>
      </div>
      {layout.widgets.length === 0 && (
        <p className="stage-empty">This layout is empty. Add a widget or start from a preset.</p>
      )}
    </div>
      <div className="stage-zoom">
        <Segmented
          value={zoom}
          onChange={setZoom}
          options={[
            { value: "fit", label: "Fit", title: "Whole screen" },
            { value: 0.75, label: "75%" },
            { value: 1, label: "Actual size", title: "Exactly as big as in game" },
          ]}
        />
        <span className="muted">{screenW} × {screenH}</span>
      </div>
    </div>
  );
}
