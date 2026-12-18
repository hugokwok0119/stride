// Chart standard v2.4 (docs/superpowers/specs/2026-10-20-ui-redesign-design.md): the maths behind every trend chart.
// Pure: the React chart component only draws what buildChart returns.

export interface ChartSpec {
  kind: "metric" | "chance";
  horizon: number;
  history: Array<[week: number, value: number]>;
  forecast: Array<[week: number, low: number | null, mean: number, high: number | null]>;
  lambda: number;
  invert?: boolean;
  target?: number | null;
  deadlineWeek?: number | null;
  likelyWeek?: number | null;
  /** Optional smoothing for unbanded metric trends; predictive distributions retain their supplied values. */
  smoothForecast?: number;
  yFixed?: { lo: number; hi: number; ticks: number[] };
  steps: number[];
}

export interface ChartModel {
  width: 338;
  height: 232;
  plot: { left: number; right: number; top: number; bottom: number };
  x(week: number): number;
  past: string;
  future: string;
  band: string;
  dots: Array<{ x: number; y: number }>;
  ticksX: Array<{ x: number; label: string }>;
  ticksY: Array<{ y: number; value: number }>;
  now: { x: number; y: number | null };
  empty: boolean;
  marker: null | { kind: "deadline" | "likely"; x: number; label: string; pillX: number; pillWidth: number };
  goal: null | { x: number; y: number; value: number };
  nowValue: number | null;
  valueAt(week: number): number;
}

type Point = [number, number];
type Rows = ReadonlyArray<ReadonlyArray<number | null>>;

const W = 338, H = 232;
const sgn = (w: number) => (w < 0 ? "−" : "+") + Math.abs(w);

// Whittaker smoother: penalised least squares on a weekly grid with a second-difference penalty.
function whittaker(obs: Point[], t0: number, t1: number, lam: number): Point[] {
  const n = t1 - t0 + 1, w = new Array<number>(n).fill(0), z = new Array<number>(n).fill(0);
  for (const [t, y] of obs) { const i = Math.min(n - 1, Math.max(0, Math.round(t - t0))); w[i] += 1; z[i] += y; }
  const A = Array.from({ length: n }, (_, i) => { const r = new Array<number>(n).fill(0); r[i] = w[i]; return r; });
  const c = [1, -2, 1];
  for (let k = 0; k + 2 < n; k++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) A[k + a][k + b] += lam * c[a] * c[b];
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [z[i], z[p]] = [z[p], z[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; if (!f) continue; for (let k = i; k < n; k++) A[r][k] -= f * A[i][k]; z[r] -= f * z[i]; }
  }
  for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = i + 1; k < n; k++) s -= A[i][k] * z[k]; z[i] = s / A[i][i]; }
  return z.map((v, i) => [t0 + i, v]);
}

// Linear interpolation of column k of a table sorted by week, clamped at both ends.
function interp(rows: Rows, t: number, k: number): number {
  if (t <= rows[0][0]!) return rows[0][k]!;
  for (let i = 1; i < rows.length; i++) if (t <= rows[i][0]!) { const a = rows[i - 1], b = rows[i], u = (t - a[0]!) / (b[0]! - a[0]!); return a[k]! + u * (b[k]! - a[k]!); }
  return rows[rows.length - 1][k]!;
}

// Value axis: among steps giving 4 to 6 ticks, the one that wastes the least range (ties go to fewer ticks); it ends on ticks.
function axis(lo: number, hi: number, steps: number[]) {
  const opts = steps.map((st) => { const a = Math.floor(lo / st) * st, b = Math.ceil(hi / st) * st; return { st, a, b, n: Math.round((b - a) / st) + 1 }; });
  const ok = opts.filter((o) => o.n >= 4 && o.n <= 6).sort((p, q) => (p.b - p.a) - (q.b - q.a) || p.n - q.n);
  const pick = ok.length ? ok[0] : opts.reduce((p, o) => (Math.abs(o.n - 5) < Math.abs(p.n - 5) ? o : p));
  const ticks: number[] = []; for (let v = pick.a; v <= pick.b + 1e-9; v += pick.st) ticks.push(v);
  return { lo: pick.a, hi: pick.b, ticks };
}

// Smooth SVG path through points (Catmull-Rom as cubic Béziers). `hold` clamps each control point's y between its
// segment's end values, so every segment stays monotone and a flat-then-rising curve never dips past its data (rule 7).
function smoothPath(pts: Point[], x: (t: number) => number, y: (v: number) => number, hold = false): string {
  const P = pts.map((p) => [x(p[0]), y(p[1])]);
  if (P.length < 2) return "";
  let d = "M" + P[0][0].toFixed(1) + " " + P[0][1].toFixed(1);
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    // Uneven date spacing can otherwise send a control past a nearby fractional deadline.
    c1[0] = Math.min(p2[0], Math.max(p1[0], c1[0])); c2[0] = Math.min(p2[0], Math.max(p1[0], c2[0]));
    if (hold) { const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]); c1[1] = Math.min(hi, Math.max(lo, c1[1])); c2[1] = Math.min(hi, Math.max(lo, c2[1])); }
    d += " C" + c1[0].toFixed(1) + " " + c1[1].toFixed(1) + " " + c2[0].toFixed(1) + " " + c2[1].toFixed(1) + " " + p2[0].toFixed(1) + " " + p2[1].toFixed(1);
  }
  return d;
}

export function buildChart(s: ChartSpec): ChartModel {
  const left = 58, right = W - 12, top = 22, bottom = H - 58;
  const span = s.horizon, xMin = s.kind === "chance" ? 0 : -span, xMax = span;
  const fc = s.forecast.filter((r) => r[0] <= xMax + 1e-9);
  const tStart = fc[0][0], tEnd = fc[fc.length - 1][0];
  const banded = fc[0][1] != null;
  const shown = s.history.filter((h) => h[0] >= xMin && h[0] <= 0);
  const hasPast = shown.length > 1;
  // Keep every supplied sample, including a fractional deadline, alongside the weekly display grid.
  const weeks = new Set(fc.map((r) => r[0]));
  for (let t = Math.ceil(tStart); t < tEnd; t++) weeks.add(t);
  let med: Point[] = [...weeks].sort((a, b) => a - b).map((t) => [t, interp(fc, t, 2)]);
  // Smooth only unbanded plan trends. A probability interval must keep its original centre and edges.
  if (s.smoothForecast && !banded && s.kind === "metric" && Math.ceil(tEnd) - Math.floor(tStart) >= 2) {
    const z = whittaker(med, Math.floor(tStart), Math.ceil(tEnd), s.smoothForecast);
    const first = med[0][1] - interp(z, tStart, 1), last = med.at(-1)![1] - interp(z, tEnd, 1);
    // Preserve Now (ruling U11) and the exact endpoint, including when it falls between whole weeks.
    med = med.map(([t, v], i): Point => {
      if (i === 0 || i === med.length - 1) return [t, v];
      const u = (t - tStart) / (tEnd - tStart);
      return [t, interp(z, t, 1) + first * (1 - u) + last * u];
    });
  }
  const m = (t: number) => interp(med, t, 1);
  let pastPts: Point[] = [], nowValue = med[0][0] === 0 ? med[0][1] : null;
  const futurePts = med.slice();
  if (hasPast) {
    // Free smooth fit through the sessions in the window, then eased over the last K weeks into the model's value and slope
    // today (cubic Hermite), so past and forecast form one line with no jump, kink or hook.
    const z = whittaker(shown, Math.round(Math.min(...shown.map((h) => h[0]))), 0, s.lambda);
    const zAt = (t: number) => interp(z, t, 1);
    const K = Math.max(1, Math.min(span >= 25 ? 6 : 4, -z[0][0] - 1));
    const back = -K - 1 >= z[0][0];
    const v0 = zAt(-K), d0 = (zAt(-K + 1) - zAt(back ? -K - 1 : -K)) / (back ? 2 : 1), v1 = m(0), d1 = m(1) - m(0);
    pastPts = z.filter((p) => p[0] <= -K).concat(Array.from({ length: K * 4 }, (_, i): Point => {
      const u = (i + 1) / (K * 4), t = -K + u * K;
      return [t, (2 * u ** 3 - 3 * u ** 2 + 1) * v0 + (u ** 3 - 2 * u ** 2 + u) * K * d0 + (-2 * u ** 3 + 3 * u ** 2) * v1 + (u ** 3 - u ** 2) * K * d1];
    }));
    nowValue = v1;
  }
  // Draw the supplied predictive edges, including today's uncertainty and any later narrowing.
  // Subtracting today's variance or forcing widths to grow would change the interval's probability meaning.
  const bandPts: Array<[number, number, number]> = banded
    ? futurePts.map(([t]) => [t, interp(fc, t, 1), interp(fc, t, 3)]) : [];
  const vals = [...pastPts.map((p) => p[1]), ...shown.map((h) => h[1]), ...futurePts.map((p) => p[1]), ...bandPts.flatMap((p) => [p[1], p[2]]), ...(s.target != null ? [s.target] : [])];
  // Rule 7: chance charts always sit on a fixed 0-100% axis.
  const ax = s.yFixed ?? (s.kind === "chance" ? { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] } : axis(Math.min(...vals), Math.max(...vals), s.steps));
  const x = (t: number) => left + (t - xMin) / (xMax - xMin) * (right - left);
  const y = (v: number) => { const r = (v - ax.lo) / (ax.hi - ax.lo); return s.invert ? top + r * (bottom - top) : bottom - r * (bottom - top); };
  const band = bandPts.length ? smoothPath(bandPts.map((p) => [p[0], p[1]]), x, y) + " L" + bandPts.slice().reverse().map((p) => x(p[0]).toFixed(1) + " " + y(p[2]).toFixed(1)).join(" L") + " Z" : "";
  // Axis row: Now pill (44 px, centred on Now), marker pill and numbered ticks that do not collide.
  const nowX = x(0), nowPillX = nowX - 22;
  // Marker: the deadline you set or, with no deadline, the week the forecast says you reach the goal. Labelled in weeks from now.
  const markWeek = s.deadlineWeek ?? s.likelyWeek ?? null;
  const markLabel = markWeek != null ? sgn(Math.round(markWeek)) : "";
  const dX = markWeek != null ? x(markWeek) : null;
  const dW = 34 + markLabel.length * 6.6;
  // The pill flips left at the right edge so its triangle still sits on the exact week.
  const flip = dX != null && dX - 10 + dW > right + 10;
  const dPillX = dX == null ? 0 : flip ? dX + 10 - dW : dX - 10;
  // Tick step: the candidate that keeps labels 30 px apart and shows the most ticks after Now (ties go to the larger step).
  const fits = (t: number) => { const tx = x(t); return (tx - 11 > nowPillX + 46 || tx + 11 < nowPillX - 2) && (dX == null || tx + 11 < dPillX - 2 || tx - 11 > dPillX + dW + 2); };
  const tickSet = (st: number) => { const out: number[] = []; for (let t = Math.ceil(xMin / st) * st; t <= xMax; t += st) if (t !== 0 && fits(t)) out.push(t); return out; };
  const roomy = (st: number) => x(st) - x(0) >= 30;
  const candidates = [4, 5, 6, 8, 10].filter(roomy);
  // Horizons past ~44 weeks leave no standard step 30 px apart: fall back to the smallest wider step that fits.
  if (!candidates.length) candidates.push([13, 26, 52].find(roomy) ?? 52);
  const ahead = (ts: number[]) => ts.filter((t) => t > 0).length;
  const tickPick = candidates.map((st) => ({ st, t: tickSet(st) }))
    .reduce((p, c) => (ahead(c.t) > ahead(p.t) || (ahead(c.t) === ahead(p.t) && c.st > p.st) ? c : p));
  const valueAt = (t: number) => (hasPast && t <= 0 ? interp(pastPts, t, 1) : interp(futurePts, t, 1));
  return {
    width: W, height: H, plot: { left, right, top, bottom }, x,
    past: pastPts.length > 1 ? smoothPath(pastPts, x, y) : "",
    future: smoothPath(futurePts, x, y, s.kind === "chance"),
    band,
    dots: shown.map((h) => ({ x: x(h[0]), y: y(h[1]) })),
    ticksX: tickPick.t.map((t) => ({ x: x(t), label: sgn(t) })),
    ticksY: ax.ticks.map((v) => ({ y: y(v), value: v })),
    now: { x: nowX, y: nowValue != null ? y(nowValue) : null },
    empty: s.kind !== "chance" && !hasPast,
    marker: dX == null ? null : { kind: s.deadlineWeek != null ? "deadline" : "likely", x: dX, label: markLabel, pillX: dPillX, pillWidth: dW },
    goal: s.target != null && markWeek != null ? { x: x(markWeek), y: y(s.target), value: s.target } : null,
    nowValue,
    valueAt,
  };
}
