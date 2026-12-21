// The two data marks: a single-series sparkline/area and a 270° ring gauge.
// Per the dataviz rules: 2px line, area at 22% of the line color, track at 18%.

export function niceMax(values: number[], floor = 1): number {
  let m = floor;
  for (const v of values) if (v > m) m = v;
  const steps = [1, 2, 2.5, 5, 10];
  const mag = Math.pow(10, Math.floor(Math.log10(m)));
  for (const s of steps) if (s * mag >= m) return s * mag;
  return 10 * mag;
}

export function Spark({
  data, width, height, color, max, area = true, points = 120,
}: { data: number[]; width: number; height: number; color: string; max?: number; area?: boolean; points?: number }) {
  const d = data.length > points ? data.slice(data.length - points) : data;
  const top = max ?? niceMax(d);
  if (d.length < 2) return <svg width={width} height={height} aria-hidden />;
  const stepX = width / (points - 1);
  const offset = (points - d.length) * stepX;
  const y = (v: number) => height - 1 - (Math.max(0, Math.min(v, top)) / top) * (height - 2);
  let line = "";
  d.forEach((v, i) => {
    line += `${i ? "L" : "M"}${(offset + i * stepX).toFixed(1)} ${y(v).toFixed(1)}`;
  });
  const fill = `${line}L${width} ${height}L${offset.toFixed(1)} ${height}Z`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ display: "block", overflow: "visible" }}>
      {area && <path d={fill} fill={color} fillOpacity={0.22} />}
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Ring({
  value, max, size, thickness, color,
}: { value: number | undefined; max: number; size: number; thickness: number; color: string }) {
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75;
  const frac = value === undefined || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(1, value / max));
  const common = {
    cx: size / 2, cy: size / 2, r, fill: "none", strokeWidth: thickness, strokeLinecap: "round" as const,
    transform: `rotate(135 ${size / 2} ${size / 2})`,
  };
  return (
    <svg width={size} height={size} aria-hidden style={{ display: "block" }}>
      <circle {...common} stroke={color} strokeOpacity={0.18} strokeDasharray={`${arc} ${c}`} />
      {frac > 0 && <circle {...common} stroke={color} strokeDasharray={`${arc * frac} ${c}`} />}
    </svg>
  );
}
