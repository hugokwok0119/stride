import assert from "node:assert/strict";
import test from "node:test";

import { buildChart, type ChartModel, type ChartSpec } from "../lib/charts/series.ts";

// Synthetic fixtures shaped like the demo's charts (no real training data).
const halfMarathon: ChartSpec = {
  kind: "metric",
  horizon: 30,
  history: [[-27.6, 7900], [-27.3, 8300], [-27.1, 7100], [-26.8, 7600], [-26.4, 6600], [-26.0, 7500], [-14.1, 8400], [-5.0, 9100], [-2.5, 11400], [-1.3, 11000]],
  forecast: Array.from({ length: 16 }, (_, i) => {
    const w = 2 * i, mean = 10800 + 120 * (1 - Math.exp(-w / 6));
    return [w, mean - 1100 - 45 * w, mean, mean + 1250 + 75 * w] as [number, number, number, number];
  }),
  lambda: 120,
  invert: true,
  deadlineWeek: 29.8,
  steps: [600, 900, 1200, 1800, 2400, 3600],
};

const fuji: ChartSpec = {
  kind: "metric",
  horizon: 37,
  history: Array.from({ length: 26 }, (_, i) => {
    const w = i - 25;
    return [w, w < -21 ? 33 : w < -18 ? 31 : w < -14 ? 62 : w < -3 ? 50 + (w % 3) : 27] as [number, number];
  }),
  forecast: Array.from({ length: 19 }, (_, i) => {
    const w = 2 * i, mean = 27 + 0.15 * w;
    return [w, mean - 16 + 0.15 * w, mean, mean + 27 + 0.1 * w] as [number, number, number, number];
  }),
  lambda: 60,
  target: 80,
  deadlineWeek: 36.6,
  steps: [10, 20, 25],
};

const pullUpPrior: ChartSpec = {
  kind: "metric",
  horizon: 32,
  history: [],
  forecast: Array.from({ length: 17 }, (_, i) => {
    const w = 2 * i, mean = 3 + 0.25 * w;
    return [w, Math.max(0, mean - 4 + 0.1 * w), mean, mean + 4 + 0.08 * w] as [number, number, number, number];
  }),
  lambda: 60,
  target: 10,
  likelyWeek: 29,
  steps: [2, 4, 5],
};

const squat: ChartSpec = {
  kind: "metric",
  horizon: 12,
  history: Array.from({ length: 10 }, (_, i) => [i - 10, 120 + 2.5 * i + (i % 2 ? 2 : -1)] as [number, number]),
  forecast: [0, 2, 4, 6, 8, 10, 12].map((w) => [w, 146 + 1.2 * w - 4 - 0.8 * w, 146 + 1.2 * w, 146 + 1.2 * w + 4 + 0.8 * w] as [number, number, number, number]),
  lambda: 80,
  steps: [5, 10, 20],
};

// Pixel y for a value, read off the model's own y ticks (the scale is linear).
const yOf = (m: ChartModel) => {
  const a = m.ticksY[0], b = m.ticksY.at(-1)!;
  return (v: number) => a.y + (v - a.value) * (b.y - a.y) / (b.value - a.value);
};

// Band widths in pixels, week by week: lower edge from the curve's end points, upper edge from the reversed L points.
function bandWidths(m: ChartModel): number[] {
  const [lowerPart, ...upperParts] = m.band.replace(/ Z$/, "").split(" L");
  const lowerNums = lowerPart.replace(/[MC]/g, " ").trim().split(/\s+/).map(Number);
  const lower = [lowerNums.slice(0, 2)];
  for (let i = 2; i < lowerNums.length; i += 6) lower.push(lowerNums.slice(i + 4, i + 6));
  const upper = upperParts.map((p) => p.trim().split(" ").map(Number)).reverse();
  assert.equal(lower.length, upper.length);
  return lower.map((p, i) => Math.abs(p[1] - upper[i][1]));
}

test("past and forecast get equal width", () => {
  for (const spec of [halfMarathon, fuji, pullUpPrior, squat]) {
    const m = buildChart(spec);
    assert.ok(Math.abs(m.x(0) - (m.plot.left + m.plot.right) / 2) < 1e-9);
    assert.equal(m.x(-spec.horizon), m.plot.left);
    assert.equal(m.x(spec.horizon), m.plot.right);
  }
});

// The demo's own maths bends most just before Now (the Hermite ease is steepest at its end), so "largest turn near Now
// <= largest turn elsewhere" fails on the demo fixtures too. These checks pin the two defects the standard forbids instead.
test("no kink or hook at Now", () => {
  for (const spec of [halfMarathon, fuji]) {
    const m = buildChart(spec), y = yOf(m);
    const pts: Array<[number, number]> = [];
    for (let t = -1.25; t <= 1.25 + 1e-9; t += 0.25) pts.push([m.x(t), y(m.valueAt(t))]);
    const turn = (i: number) => Math.abs(
      Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]) - Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]));
    // No kink: the hand-over at Now (sample 5) turns no more than the ease just before it.
    assert.ok(turn(5) <= turn(4), `turn at Now ${turn(5)} > before ${turn(4)}`);
    // No hook: within 1 week of Now the line never doubles back by more than half a pixel.
    const ys = pts.slice(1, -1).map((p) => p[1]);
    const overshoot = Math.max(...ys) - Math.min(...ys) - Math.abs(ys.at(-1)! - ys[0]);
    assert.ok(overshoot <= 0.5, `doubles back ${overshoot} px`);
    assert.equal(m.nowValue, m.valueAt(0));
  }
});

test("axis starts and ends on a tick, 4 to 6 ticks", () => {
  for (const spec of [halfMarathon, fuji, pullUpPrior, squat]) {
    const m = buildChart(spec);
    assert.ok(m.ticksY.length >= 4 && m.ticksY.length <= 6, `${m.ticksY.length} ticks`);
    const ends = [m.ticksY[0].y, m.ticksY.at(-1)!.y].sort((a, b) => a - b);
    assert.deepEqual(ends, [m.plot.top, m.plot.bottom]);
  }
  // Up is better: an inverted axis puts its lowest value at the top.
  const half = buildChart(halfMarathon);
  assert.equal(half.ticksY[0].y, half.plot.top);
});

test("band widths preserve the supplied predictive interval at each sampled week", () => {
  for (const spec of [halfMarathon, fuji, squat]) {
    const m = buildChart(spec), widths = bandWidths(m), y = yOf(m);
    for (const [week, low, , high] of spec.forecast) {
      assert.ok(Math.abs(widths[week] - Math.abs(y(high!) - y(low!))) <= 0.1, `width at ${week}`);
    }
  }
});

test("no history: empty is true and the band starts wide", () => {
  const m = buildChart(pullUpPrior);
  assert.equal(m.empty, true);
  assert.equal(m.past, "");
  assert.deepEqual(m.dots, []);
  const w = bandWidths(m);
  assert.ok(w[0] > 10, `starts at ${w[0]} px`);
  const last = pullUpPrior.forecast.at(-1)!;
  assert.ok(Math.abs(w.at(-1)! - Math.abs(yOf(m)(last[3]!) - yOf(m)(last[1]!))) <= 0.1);
  assert.equal(buildChart(halfMarathon).empty, false);
});

test("deadline marker label is +30 and its triangle sits on x(29.8)", () => {
  const m = buildChart(halfMarathon);
  assert.equal(m.marker?.kind, "deadline");
  assert.equal(m.marker?.label, "+30");
  assert.equal(m.marker?.x, m.x(29.8));
  // Flipped at the right edge: the pill ends 10 px past the triangle.
  assert.ok(Math.abs(m.marker!.pillX + m.marker!.pillWidth - (m.x(29.8) + 10)) < 1e-9);
  // Goal circle at (deadline week, target).
  const f = buildChart(fuji);
  assert.equal(f.goal?.x, f.x(36.6));
  assert.ok(Math.abs(f.goal!.y - yOf(f)(80)) < 1e-9);
  assert.equal(f.goal?.value, 80);
});

test("likely marker used only when no deadline", () => {
  const likely = buildChart(pullUpPrior);
  assert.equal(likely.marker?.kind, "likely");
  assert.equal(likely.marker?.label, "+29");
  assert.equal(likely.goal?.x, likely.x(29));
  const both = buildChart({ ...pullUpPrior, deadlineWeek: 20 });
  assert.equal(both.marker?.kind, "deadline");
  assert.equal(both.marker?.label, "+20");
  assert.equal(both.goal?.x, both.x(20));
  assert.equal(buildChart(squat).marker, null);
  assert.equal(buildChart(squat).goal, null);
});

test("sessions outside the window are neither drawn nor fitted", () => {
  const plain = buildChart(squat);
  const withOld = buildChart({ ...squat, history: [[-40, 60], ...squat.history] });
  assert.deepEqual(JSON.parse(JSON.stringify(withOld)), JSON.parse(JSON.stringify(plain)));
  assert.equal(withOld.dots.length, squat.history.length);
});

test("chance charts start at Now on a fixed axis", () => {
  const m = buildChart({ kind: "chance", horizon: 32, history: [], forecast: [[0, null, 5, null], [16, null, 40, null], [32, null, 70, null]], lambda: 0, likelyWeek: 29, yFixed: { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] }, steps: [] });
  assert.equal(m.x(0), m.plot.left);
  assert.equal(m.empty, false);
  assert.equal(m.band, "");
  assert.deepEqual(m.ticksY.map((t) => t.value), [0, 25, 50, 75, 100]);
});

test("x ticks stay 30 px apart on long horizons", () => {
  const m = buildChart({ ...squat, horizon: 52, forecast: [[0, 140, 146, 152], [52, 120, 180, 240]] });
  assert.ok(m.ticksX.length > 0);
  for (let i = 1; i < m.ticksX.length; i++) assert.ok(m.ticksX[i].x - m.ticksX[i - 1].x >= 30);
  assert.ok(m.ticksX.every((t) => t.label !== "+0" && t.label !== "−0"));
});

test("chance charts default to the fixed 0-100% axis", () => {
  const m = buildChart({ kind: "chance", horizon: 32, history: [], forecast: [[0, null, 5, null], [16, null, 40, null], [32, null, 70, null]], lambda: 0, likelyWeek: 29, steps: [] });
  assert.deepEqual(m.ticksY.map((t) => t.value), [0, 25, 50, 75, 100]);
});

test("chance curves never leave the plot: a flat-then-step series does not dip below 0%", () => {
  const rows: Array<[number, number]> = [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0], [12, 44.2], [14, 65.4], [16, 84]];
  const m = buildChart({ kind: "chance", horizon: 16, history: [], forecast: rows.map(([w, p]) => [w, null, p, null]), lambda: 0, steps: [] });
  const ys = [...m.future.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((pair) => Number(pair[2]));
  assert.ok(ys.length > rows.length);
  for (const y of ys) assert.ok(y >= m.plot.top && y <= m.plot.bottom, `y ${y} outside ${m.plot.top}..${m.plot.bottom}`);
});

test("metric forecast paths pass through the supplied means", () => {
  const m = buildChart(fuji), y = yOf(m);
  const nums = m.future.replace(/[MC]/g, " ").trim().split(/\s+/).map(Number);
  const endpoints = [nums.slice(0, 2)];
  for (let i = 2; i < nums.length; i += 6) endpoints.push(nums.slice(i + 4, i + 6));
  for (const [week, , mean] of fuji.forecast) {
    assert.ok(Math.abs(endpoints[week][0] - m.x(week)) <= 0.050001);
    assert.ok(Math.abs(endpoints[week][1] - y(mean)) <= 0.050001);
  }
});

test("a smoothed forecast keeps its first value, so Now equals the value it starts from (ruling U11)", () => {
  const planned: ChartSpec = {
    kind: "metric", horizon: 4, lambda: 20, steps: [1, 2, 5, 10], smoothForecast: 6,
    history: [[-4, 7.3], [-3, 5.7], [-2, 7.4], [-1, 6.7], [0, 7.5]],
    forecast: [[0, null, 7.5, null], [0.7, null, 8.3, null], [1.7, null, 9.1, null], [2.7, null, 10, null], [3.7, null, 7, null]],
  };
  assert.equal(buildChart(planned).nowValue, 7.5);
  assert.equal(buildChart({ ...planned, history: [] }).nowValue, 7.5);
});
