import { emit } from "@tauri-apps/api/event";
import { AlertTriangle, CheckCircle2, Cpu, Flame, Layers, MemoryStick, Monitor, Play, Square, XCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BenchParams, GpuResult } from "../../bench/main";
import { api, inTauri, listen, type BenchStatus } from "../../shared/bridge";
import { useDef } from "../../shared/catalog";
import { useLive } from "../../shared/live";
import type { Snapshot } from "../../shared/types";
import { useEditor } from "../store";
import { Button, Field, Segmented } from "../ui";

type Test = "gpu" | "cpu" | "combined" | "ram" | "vram";

const TESTS: { id: Test; name: string; icon: typeof Cpu; desc: string }[] = [
  { id: "gpu", name: "GPU stress", icon: Flame, desc: "A heavy 3D scene. Tests cooling, clocks and driver stability." },
  { id: "cpu", name: "CPU stress", icon: Cpu, desc: "Loads every core with checked math. Wrong answers mean an unstable CPU." },
  { id: "combined", name: "CPU and GPU", icon: Layers, desc: "Both at once. The hardest test for the power supply and airflow." },
  { id: "ram", name: "System memory", icon: MemoryStick, desc: "Fills RAM with patterns and reads them back to find bad memory." },
  { id: "vram", name: "Video memory", icon: Monitor, desc: "Fills graphics memory and checks it, for unstable memory overclocks." },
];

const RES = [
  { value: "720", label: "1280×720", w: 1280, h: 720, fs: false },
  { value: "1080", label: "1920×1080", w: 1920, h: 1080, fs: false },
  { value: "full", label: "Full screen", w: 1920, h: 1080, fs: true },
];

const MODES = [
  { value: 60, label: "Scored, 1 min" },
  { value: 300, label: "5 min" },
  { value: 900, label: "15 min" },
  { value: 1800, label: "30 min" },
  { value: 0, label: "Until I stop" },
];

const STATS = ["cpu_temp", "gpu_temp", "gpu_hotspot", "cpu_clock", "gpu_clock", "cpu_power", "gpu_power", "cpu_usage", "gpu_usage", "fps"];

interface Report {
  test: Test;
  seconds: number;
  gpu?: GpuResult;
  cpu?: { threads: number; score: number; errors: number };
  mem?: { gb: number; passes: number; errors: number; bandwidth: number };
  stats: { id: string; min: number; avg: number; max: number }[];
  verdict: "pass" | "warn" | "fail" | "stopped";
  notes: string[];
}

interface Sample { t: number; v: Record<string, number> }

const usesGpu = (t: Test) => t === "gpu" || t === "combined" || t === "vram";
const usesCpu = (t: Test) => t === "cpu" || t === "combined";

function fmtTime(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/** Looks at what happened during the run and decides pass, warning or fail. */
function analyze(test: Test, samples: Sample[], seconds: number, gpu?: GpuResult, st?: BenchStatus, stoppedEarly = false): Report {
  const stats = STATS.map((id) => {
    const xs = samples.map((s) => s.v[id]).filter((x) => x !== undefined && Number.isFinite(x));
    if (!xs.length) return null;
    return { id, min: Math.min(...xs), avg: xs.reduce((a, b) => a + b, 0) / xs.length, max: Math.max(...xs) };
  }).filter((x): x is NonNullable<typeof x> => !!x);
  const peak = (id: string) => stats.find((s) => s.id === id)?.max;

  const notes: string[] = [];
  let fail = false;
  let warn = false;

  const cpu = usesCpu(test) && st ? { threads: st.cpu_threads, score: Math.round(st.cpu_blocks / Math.max(1, st.elapsed)), errors: st.cpu_errors } : undefined;
  const mem = test === "ram" && st ? { gb: st.mem_allocated_gb, passes: st.mem_passes, errors: st.mem_errors, bandwidth: (st.mem_verified_gb * 2) / Math.max(1, st.elapsed) } : undefined;

  if (cpu?.errors) { fail = true; notes.push(`The CPU got ${cpu.errors} calculation${cpu.errors === 1 ? "" : "s"} wrong. An overclock or undervolt is unstable, or the CPU is overheating.`); }
  if (mem?.errors) { fail = true; notes.push(`${mem.errors} memory errors. Check your RAM overclock or XMP/EXPO profile, or test the sticks one by one.`); }
  if (gpu?.vramErrors) { fail = true; notes.push(`${gpu.vramErrors} video memory errors. Lower the graphics card's memory overclock.`); }
  if (gpu?.crashed) { fail = true; notes.push("The graphics driver stopped responding. The GPU overclock is unstable or the card is overheating."); }

  const cpuT = peak("cpu_temp");
  const gpuT = peak("gpu_temp");
  const hot = peak("gpu_hotspot");
  if (cpuT !== undefined && cpuT >= 95) { warn = true; notes.push(`The CPU reached ${Math.round(cpuT)} °C, where it slows itself down. Check the cooler mount and fan curve.`); }
  if (gpuT !== undefined && gpuT >= 85) { warn = true; notes.push(`The GPU reached ${Math.round(gpuT)} °C. Above about 85 °C most cards cut clocks.`); }
  if (hot !== undefined && hot >= 100) { warn = true; notes.push(`The GPU hot spot reached ${Math.round(hot)} °C. Thermal paste or pads may need replacing.`); }

  const thermal = samples.filter((s) => s.v.gpu_throttle_thermal === 1).length;
  if (thermal && samples.length) {
    warn = true;
    notes.push(`The GPU slowed down because of heat ${Math.round((thermal / samples.length) * 100)}% of the time.`);
  }
  const power = samples.filter((s) => s.v.gpu_throttle_power === 1).length;
  if (power && samples.length > 4) notes.push(`The GPU sat at its power limit ${Math.round((power / samples.length) * 100)}% of the time. That's normal under full load.`);

  // Clock drop over the run (skips the first seconds while boost settles).
  for (const [id, name] of [["gpu_clock", "GPU"], ["cpu_clock", "CPU"]] as const) {
    if (id === "gpu_clock" && !usesGpu(test)) continue;
    if (id === "cpu_clock" && !usesCpu(test)) continue;
    const xs = samples.filter((s) => s.t > 8).map((s) => s.v[id]).filter((x) => x !== undefined);
    if (xs.length < 20) continue;
    const q = Math.floor(xs.length / 4);
    const first = xs.slice(0, q).reduce((a, b) => a + b, 0) / q;
    const lastQ = xs.slice(-q).reduce((a, b) => a + b, 0) / q;
    if (first > 0 && lastQ < first * 0.93) {
      warn = true;
      notes.push(`${name} clock fell from ${Math.round(first)} to ${Math.round(lastQ)} MHz during the run.`);
    }
  }

  if (!fail && !warn) notes.unshift("No errors, no overheating and steady clocks.");
  const verdict = fail ? "fail" : stoppedEarly ? "stopped" : warn ? "warn" : "pass";
  return { test, seconds, gpu, cpu, mem, stats, verdict, notes };
}

export function BenchmarkPage() {
  const notify = useEditor((s) => s.notify);
  const def = useDef();
  const live = useLive();
  const [test, setTest] = useState<Test>("gpu");
  const [level, setLevel] = useState(2);
  const [res, setRes] = useState("720");
  const [mode, setMode] = useState(60);
  const [threads, setThreads] = useState<"all" | "one">("all");
  const [memPct, setMemPct] = useState(0.5);
  const [vramPct, setVramPct] = useState(0.75);

  const [running, setRunning] = useState<{ test: Test; started: number; duration: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [status, setStatus] = useState<BenchStatus | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const samples = useRef<Sample[]>([]);
  const finishing = useRef(false);
  const runRef = useRef(running);
  runRef.current = running;

  // Collect raw sensor readings while a test runs.
  useEffect(() => {
    if (!running) return;
    const off = listen<Snapshot>("snapshot", (s) => samples.current.push({ t: (Date.now() - running.started) / 1000, v: s.v }));
    const id = window.setInterval(() => {
      setNow(Date.now());
      api.benchStatus().then(setStatus).catch(() => {});
    }, 500);
    return () => { off(); clearInterval(id); };
  }, [running]);

  const finish = async (gpu?: GpuResult, stoppedEarly = false) => {
    const r = runRef.current;
    if (!r || finishing.current) return;
    finishing.current = true;
    const st = await api.benchStop().catch(() => undefined);
    const seconds = (Date.now() - r.started) / 1000;
    setReport(analyze(r.test, samples.current, seconds, gpu, st, stoppedEarly || !!gpu?.stoppedEarly));
    setRunning(null);
    finishing.current = false;
  };

  // The 3D window reports when it's done, or that it was closed.
  useEffect(() => {
    const a = listen<GpuResult>("bench-gpu-result", (g) => finish(g, g.stoppedEarly));
    const b = listen<null>("bench-gpu-closed", () => window.setTimeout(() => runRef.current && usesGpu(runRef.current.test) && finish(undefined, true), 800));
    return () => { a(); b(); };
  }, []);

  // Timed end for tests without a 3D window.
  useEffect(() => {
    if (!running || usesGpu(running.test) || !running.duration) return;
    if ((now - running.started) / 1000 >= running.duration) finish();
  }, [now, running]);

  const start = async () => {
    if (!inTauri) return notify("Benchmarks run in the desktop app");
    samples.current = [];
    setReport(null);
    setStatus(null);
    try {
      if (usesCpu(test)) await api.benchStart(threads === "one" ? 1 : 1024, 0);
      if (test === "ram") await api.benchStart(0, memPct);
      if (usesGpu(test)) {
        const r = RES.find((x) => x.value === res)!;
        const params: BenchParams = { test: test === "vram" ? "vram" : test === "combined" ? "combined" : "gpu", level, duration: mode, vramPct, scored: mode === 60 };
        await api.benchOpenGpu(params, r.w, r.h, r.fs);
      }
      setRunning({ test, started: Date.now(), duration: mode });
      setNow(Date.now());
    } catch (e) {
      await api.benchStop().catch(() => {});
      notify(`Couldn't start: ${e}`);
    }
  };

  const stop = async () => {
    if (running && usesGpu(running.test)) {
      // Ask the 3D window to wrap up so its numbers make it into the report.
      await emit("bench-stop").catch(() => {});
      window.setTimeout(() => runRef.current && finish(undefined, true), 2500);
    } else {
      finish(undefined, true);
    }
  };

  const elapsed = running ? (now - running.started) / 1000 : 0;
  const v = live.snap.v;
  const cur = TESTS.find((t) => t.id === test)!;

  return (
    <div className="page narrow bench-page">
      <header className="page-head">
        <div>
          <h1>Benchmark</h1>
          <p className="muted">Stress your PC to check cooling and stability, or run the scored test before and after a change to compare.</p>
        </div>
      </header>

      <div className="bench-tests" role="radiogroup" aria-label="Test">
        {TESTS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={test === t.id} disabled={!!running}
            className={`bench-test${test === t.id ? " on" : ""}`} onClick={() => setTest(t.id)}>
            <t.icon size={18} strokeWidth={1.75} />
            <b>{t.name}</b>
            <span>{t.desc}</span>
          </button>
        ))}
      </div>

      <section className="group bench-options">
        {(test === "gpu" || test === "combined") && (
          <Field label="Load">
            <Segmented<number> value={level} onChange={setLevel} options={["Light", "Medium", "Heavy", "Extreme"].map((n, i) => ({ value: i, label: n }))} />
          </Field>
        )}
        {usesGpu(test) && (
          <Field label="Window">
            <Segmented<string> value={res} onChange={setRes} options={RES.map((r) => ({ value: r.value, label: r.label }))} />
          </Field>
        )}
        {usesCpu(test) && (
          <Field label="Cores" hint="One core shows single-thread speed and boost">
            <Segmented<"all" | "one"> value={threads} onChange={setThreads} options={[{ value: "all", label: "All cores" }, { value: "one", label: "One core" }]} />
          </Field>
        )}
        {test === "ram" && (
          <Field label="Memory to test" hint="Share of what's free now">
            <Segmented<number> value={memPct} onChange={setMemPct} options={[0.25, 0.5, 0.75, 0.9].map((p) => ({ value: p, label: `${p * 100}%` }))} />
          </Field>
        )}
        {test === "vram" && (
          <Field label="Video memory to test" hint="Share of what's free now">
            <Segmented<number> value={vramPct} onChange={setVramPct} options={[0.5, 0.75, 0.9].map((p) => ({ value: p, label: `${p * 100}%` }))} />
          </Field>
        )}
        <Field label="Length" hint={mode === 60 ? "Same settings, comparable score" : "Long runs find heat and stability problems"}>
          <Segmented<number> value={mode} onChange={setMode} options={MODES} />
        </Field>
      </section>

      <div className={`record-panel${running ? " live" : ""}`}>
        <div>
          <span className="record-time num">
            {running ? (running.duration ? `${fmtTime(Math.max(0, running.duration + (usesGpu(running.test) ? 3 : 0) - elapsed))} left` : fmtTime(elapsed)) : cur.name}
          </span>
          <p className="muted">
            {running
              ? usesGpu(running.test) ? "The test window is open. Your overlay shows on top of it." : "Running in the background. Keep the PC idle for a clean result."
              : "Close games and heavy apps first. Stop any time."}
          </p>
        </div>
        {running ? (
          <Button variant="danger" onClick={stop}><Square size={14} /> Stop</Button>
        ) : (
          <Button variant="primary" onClick={start}><Play size={14} /> Start test</Button>
        )}
      </div>

      {running && (
        <dl className="session-stats bench-live">
          {usesGpu(running.test) && <Stat label="FPS" value={v.fps} />}
          {usesCpu(running.test) && status && <Stat label="CPU score" value={status.cpu_blocks / Math.max(1, status.elapsed)} />}
          {usesCpu(running.test) && status && <Stat label="CPU errors" value={status.cpu_errors} bad={status.cpu_errors > 0} />}
          {running.test === "ram" && status && (
            <>
              <Stat label="Tested" value={status.mem_allocated_gb} unit="GB" digits={1} />
              <Stat label="Passes" value={status.mem_passes} />
              <Stat label="Errors" value={status.mem_errors} bad={status.mem_errors > 0} />
            </>
          )}
          {["cpu_temp", "cpu_clock", "cpu_power", "gpu_temp", "gpu_clock", "gpu_power"].map((id) =>
            v[id] !== undefined ? <Stat key={id} label={def(id).name} value={v[id]} unit={def(id).unit} /> : null,
          )}
        </dl>
      )}

      {report && <ReportView r={report} def={def} />}
    </div>
  );
}

function Stat({ label, value, unit, digits = 0, bad }: { label: string; value: number | undefined; unit?: string; digits?: number; bad?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={`num${bad ? " bad" : ""}`}>{value === undefined ? "–" : value.toFixed(digits)}{unit && <small> {unit}</small>}</dd>
    </div>
  );
}

function ReportView({ r, def }: { r: Report; def: ReturnType<typeof useDef> }) {
  const icon: Record<Report["verdict"], ReactNode> = {
    pass: <CheckCircle2 size={20} />,
    warn: <AlertTriangle size={20} />,
    fail: <XCircle size={20} />,
    stopped: <Square size={18} />,
  };
  const title = { pass: "Passed", warn: "Passed with warnings", fail: "Failed", stopped: "Stopped early" }[r.verdict];
  return (
    <article className={`session bench-report v-${r.verdict}`}>
      <header>
        <div className="row gap-xs bench-verdict">
          {icon[r.verdict]}
          <div>
            <h3>{title}</h3>
            <p className="muted">{TESTS.find((t) => t.id === r.test)?.name}, {fmtTime(r.seconds)}</p>
          </div>
        </div>
      </header>
      <dl className="session-stats">
        {r.gpu && r.gpu.test !== "vram" && (
          <>
            <Stat label="GPU score" value={r.gpu.score} />
            <Stat label="Average" value={r.gpu.avgFps} unit="FPS" />
            <Stat label="1% low" value={r.gpu.low1} unit="FPS" />
          </>
        )}
        {r.gpu?.test === "vram" && (
          <>
            <Stat label="Tested" value={r.gpu.vramMb / 1024} unit="GB" digits={1} />
            <Stat label="Passes" value={r.gpu.vramPasses} />
            <Stat label="Errors" value={r.gpu.vramErrors} bad={r.gpu.vramErrors > 0} />
          </>
        )}
        {r.cpu && (
          <>
            <Stat label={r.cpu.threads === 1 ? "CPU score, one core" : `CPU score, ${r.cpu.threads} threads`} value={r.cpu.score} />
            <Stat label="CPU errors" value={r.cpu.errors} bad={r.cpu.errors > 0} />
          </>
        )}
        {r.mem && (
          <>
            <Stat label="Tested" value={r.mem.gb} unit="GB" digits={1} />
            <Stat label="Passes" value={r.mem.passes} />
            <Stat label="Errors" value={r.mem.errors} bad={r.mem.errors > 0} />
            <Stat label="Speed" value={r.mem.bandwidth} unit="GB/s" digits={1} />
          </>
        )}
      </dl>
      <ul className="bench-notes">
        {r.notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      {r.gpu && r.gpu.test !== "vram" && (
        <p className="muted small">{r.gpu.level} load at {r.gpu.width}×{r.gpu.height}. Compare scores only between runs with the same settings.</p>
      )}
      {r.stats.length > 0 && (
        <table className="bench-table">
          <thead><tr><th>Sensor</th><th>Lowest</th><th>Average</th><th>Peak</th></tr></thead>
          <tbody>
            {r.stats.map((s) => {
              const d = def(s.id);
              const dg = d.unit === "V" ? 3 : 0;
              return (
                <tr key={s.id}>
                  <td>{d.name}</td>
                  <td className="num">{s.min.toFixed(dg)} <small>{d.unit}</small></td>
                  <td className="num">{s.avg.toFixed(dg)} <small>{d.unit}</small></td>
                  <td className="num">{s.max.toFixed(dg)} <small>{d.unit}</small></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </article>
  );
}
