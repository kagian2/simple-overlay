import { emit } from "@tauri-apps/api/event";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke, listen } from "../shared/bridge";
import { latestSnapshot, startLive, useLive } from "../shared/live";
import { Engine, LEVELS } from "./engine";
import "./bench.css";

export interface BenchParams {
  test: "gpu" | "combined" | "vram";
  level: number;
  /** Seconds; 0 = until stopped. */
  duration: number;
  /** Share of free video memory for the VRAM test. */
  vramPct: number;
  scored: boolean;
}

export interface GpuResult {
  test: BenchParams["test"];
  level: string;
  width: number;
  height: number;
  seconds: number;
  frames: number;
  avgFps: number;
  low1: number;
  score: number;
  vramMb: number;
  vramPasses: number;
  vramErrors: number;
  crashed: boolean;
  stoppedEarly: boolean;
}

const params: BenchParams = { test: "gpu", level: 1, duration: 60, vramPct: 0.75, scored: true, ...((window as unknown as { __BENCH?: Partial<BenchParams> }).__BENCH ?? {}) };
const WARMUP = 3;

function fmtTime(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function Bench() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useLive();
  const [hud, setHud] = useState({ fps: 0, ft: 0, elapsed: 0, vramMb: 0, passes: 0, errors: 0, msg: "" });
  const [error, setError] = useState("");
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => {
    startLive();
    let engine: Engine;
    try {
      engine = new Engine(canvas.current!);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      return;
    }
    engine.level = LEVELS[Math.max(0, Math.min(3, params.level))];
    const vram = params.test === "vram";
    if (vram) engine.level = LEVELS[0];

    // Video memory to fill: a share of what's free, once the first sensor reading is in.
    let targetMb: number | null = null;
    const pickTarget = (elapsed: number) => {
      const v = latestSnapshot().v;
      if (v.vram_total === undefined && elapsed < 2) return;
      const total = v.vram_total ?? 4096;
      const used = v.vram_used ?? 0;
      targetMb = Math.max(256, (total - used - 300) * params.vramPct);
    };

    const t0 = performance.now();
    let frames = 0;
    let scoredFrames = 0;
    const frameTimes: number[] = [];
    let last = t0;
    let winFrames = 0;
    let winStart = t0;
    let raf = 0;
    let done = false;

    const finish = (stoppedEarly: boolean) => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      const seconds = Math.max(0.001, (performance.now() - t0) / 1000 - WARMUP);
      const sorted = [...frameTimes].sort((a, b) => b - a);
      const worst = sorted.slice(0, Math.max(1, Math.floor(sorted.length * 0.01)));
      const avgWorst = worst.reduce((a, b) => a + b, 0) / worst.length;
      const avgFps = scoredFrames / seconds;
      const pixels = canvas.current ? canvas.current.width * canvas.current.height : 1;
      const result: GpuResult = {
        test: params.test,
        level: engine.level.name,
        width: canvas.current?.width ?? 0,
        height: canvas.current?.height ?? 0,
        seconds,
        frames: scoredFrames,
        avgFps,
        low1: avgWorst > 0 ? 1000 / avgWorst : 0,
        score: Math.round(avgFps * 100 * (pixels / 2073600) * (params.level + 1)),
        vramMb: engine.vramMb,
        vramPasses: engine.passes,
        vramErrors: engine.vramErrors,
        crashed: engine.lost,
        stoppedEarly,
      };
      engine.dispose();
      emit("bench-gpu-result", result).finally(() => invoke("bench_close_gpu").catch(() => window.close()));
    };
    stopRef.current = () => finish(true);

    const loop = (now: number) => {
      if (done) return;
      if (engine.lost) {
        setHud((h) => ({ ...h, msg: "The graphics driver stopped responding" }));
        finish(false);
        return;
      }
      const elapsed = (now - t0) / 1000;
      if (vram) {
        // Grow a little each frame so the window stays responsive while it fills.
        if (targetMb === null) pickTarget(elapsed);
        else if (!engine.allocate(targetMb)) engine.verifyStep(2);
      }
      engine.draw(elapsed);

      frames++;
      winFrames++;
      const dt = now - last;
      last = now;
      if (elapsed > WARMUP) {
        scoredFrames++;
        frameTimes.push(dt);
        if (frameTimes.length > 200000) frameTimes.splice(0, 100000);
      }
      if (now - winStart >= 500) {
        const fps = (winFrames * 1000) / (now - winStart);
        const ft = (now - winStart) / winFrames;
        winFrames = 0;
        winStart = now;
        invoke("bench_fps", { fps, frametime: ft }).catch(() => {});
        setHud({ fps, ft, elapsed, vramMb: engine.vramMb, passes: engine.passes, errors: engine.vramErrors, msg: "" });
      }
      if (params.duration > 0 && elapsed >= params.duration + WARMUP) {
        finish(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onKey = (e: KeyboardEvent) => e.key === "Escape" && finish(true);
    window.addEventListener("keydown", onKey);
    const offStop = listen<null>("bench-stop", () => finish(true));
    return () => {
      offStop();
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
    };
  }, []);

  const v = live.snap.v;
  const left = params.duration > 0 ? Math.max(0, params.duration + WARMUP - hud.elapsed) : null;
  const level = LEVELS[Math.max(0, Math.min(3, params.level))].name;
  const title = params.test === "vram" ? "Video memory test" : params.test === "combined" ? "CPU and GPU stress" : `GPU stress, ${level.toLowerCase()}`;

  return (
    <>
      <canvas ref={canvas} className="bench-canvas" />
      <div className="bench-hud">
        <div className="hud-title">{title}</div>
        {error ? (
          <div className="hud-error">{error}</div>
        ) : (
          <>
            <div className="hud-fps"><b>{Math.round(hud.fps)}</b><span>FPS</span><em>{hud.ft.toFixed(1)} ms</em></div>
            <dl>
              {v.gpu_temp !== undefined && <><dt>GPU</dt><dd>{Math.round(v.gpu_temp)} °C</dd></>}
              {v.gpu_usage !== undefined && <><dt>Load</dt><dd>{Math.round(v.gpu_usage)} %</dd></>}
              {v.gpu_clock !== undefined && <><dt>Clock</dt><dd>{Math.round(v.gpu_clock)} MHz</dd></>}
              {v.gpu_power !== undefined && <><dt>Power</dt><dd>{Math.round(v.gpu_power)} W</dd></>}
              {params.test === "combined" && v.cpu_temp !== undefined && <><dt>CPU</dt><dd>{Math.round(v.cpu_temp)} °C</dd></>}
              {params.test === "vram" && <><dt>Filled</dt><dd>{(hud.vramMb / 1024).toFixed(1)} GB</dd><dt>Passes</dt><dd>{hud.passes}</dd><dt>Errors</dt><dd className={hud.errors ? "bad" : ""}>{hud.errors}</dd></>}
            </dl>
            <div className="hud-time">
              {hud.elapsed < WARMUP ? "Warming up" : left !== null ? `${fmtTime(left)} left` : `${fmtTime(hud.elapsed)} running`}
            </div>
            {hud.msg && <div className="hud-error">{hud.msg}</div>}
          </>
        )}
        <button type="button" className="hud-stop" onClick={() => (error ? invoke("bench_close_gpu") : stopRef.current())}>Stop (Esc)</button>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Bench /></StrictMode>);
