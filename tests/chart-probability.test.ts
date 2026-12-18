import assert from "node:assert/strict";
import test from "node:test";

import { buildChart, type ChartModel } from "../lib/charts/series.ts";
import { forecastHandstand } from "../lib/engine/calisthenics.ts";
import type { Activity } from "../lib/engine/types.ts";

const asOf = "2026-10-21T00:00:00.000Z";
const day = (n: number) => new Date(Date.parse(asOf) + n * 86_400_000).toISOString();
const weekOf = (date: string) => (Date.parse(date) - Date.parse(asOf)) / (7 * 86_400_000);
const pathEnd = (path: string) => path.match(/-?[\d.]+/g)!.slice(-2).map(Number);
const yOf = (m: ChartModel, value: number) => {
  const a = m.ticksY[0], b = m.ticksY.at(-1)!;
  return a.y + (value - a.value) * (b.y - a.y) / (b.value - a.value);
};
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) <= 0.050001, `${actual} vs ${expected}`);

function bandEdges(path: string) {
  const [lowerPart, ...upperParts] = path.replace(/ Z$/, "").split(" L");
  const nums = lowerPart.replace(/[MC]/g, " ").trim().split(/\s+/).map(Number);
  const lower = [nums.slice(0, 2)];
  for (let i = 2; i < nums.length; i += 6) lower.push(nums.slice(i + 4, i + 6));
  const upper = upperParts.map((p) => p.trim().split(" ").map(Number)).reverse();
  assert.equal(lower.length, upper.length);
  return { lower, upper };
}

for (const days of [3, 10]) test(`${days}-day engine metric and target probability reach the exact chart deadline`, () => {
  const f = forecastHandstand([], asOf, day(days));
  const end = days / 7;
  const m = buildChart({ kind: "metric", horizon: end, history: [], lambda: 20, steps: [1, 2, 5],
    target: 1, deadlineWeek: end, forecast: f.points.map((p) => [weekOf(p.date), p.band.low, p.band.mean, p.band.high]) });
  assert.equal(m.valueAt(end), f.points.at(-1)!.band.mean);
  assert.ok(Math.abs(m.valueAt(end) - days / 7) < 1e-12);
  assert.ok(m.future.length > 0);
  near(pathEnd(m.future)[0], m.x(end));
  near(pathEnd(m.future)[1], yOf(m, days / 7));
  const { lower, upper } = bandEdges(m.band);
  near(lower.at(-1)![0], m.x(end));
  near(upper.at(-1)![1], yOf(m, f.points.at(-1)!.band.high));
  const chance = buildChart({ kind: "chance", horizon: end, history: [], lambda: 0, steps: [],
    forecast: f.points.map((p) => [weekOf(p.date), null, 100 * f.pAtLeast(1, Date.parse(p.date) / 86_400_000), null]) });
  assert.ok(chance.future.length > 0);
  assert.equal(chance.valueAt(end), 100 * f.pAtLeast(1, Date.parse(day(days)) / 86_400_000));
  if (days === 10) assert.ok(Math.abs(chance.valueAt(end) - 54.32024699944298) < 1e-6);
  near(pathEnd(chance.future)[0], chance.x(end));
});

for (const smoothForecast of [undefined, 6]) test(`predictive edges remain raw and may narrow with two history points, smoothing ${smoothForecast ?? "off"}`, () => {
  const rows: Array<[number, number, number, number]> = [[0, 7, 12, 17], [1, 10, 14, 18], [2, 12, 13, 14]];
  const m = buildChart({ kind: "metric", horizon: 2, history: [[-2, 10], [-1, 11]],
    forecast: rows, lambda: 20, steps: [2, 5, 10], smoothForecast });
  const { lower, upper } = bandEdges(m.band);
  for (const [week, low, mean, high] of rows) {
    near(lower[week][1], yOf(m, low));
    near(upper[week][1], yOf(m, high));
    assert.equal(m.valueAt(week), mean);
  }
});

test("observed handstand chart retains today's predictive interval and the exact deadline", () => {
  const holds: Activity[] = [10, 11].map((holdSeconds, i) => ({
    id: `hold${i}`, date: day(-14 + i * 7), kind: "strength", durationSeconds: null, distanceMeters: null,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null,
    sets: [{ exercise: "free handstand", reps: null, holdSeconds, stage: 4, groups: ["push"], loadLb: null }],
  }));
  const f = forecastHandstand(holds, asOf, day(10));
  const m = buildChart({ kind: "metric", horizon: 2, history: [[-2, 10], [-1, 11]], lambda: 20, steps: [2, 5, 10],
    forecast: f.points.map((p) => [weekOf(p.date), p.band.low, p.band.mean, p.band.high]) });
  const { lower, upper } = bandEdges(m.band);
  near(lower[0][1], yOf(m, 6.915907917669888));
  near(upper[0][1], yOf(m, 17.084092082330116));
  near(lower[1][1], yOf(m, 7.12222762021116));
  near(upper[1][1], yOf(m, 18.877772379788844));
  assert.equal(m.valueAt(10 / 7), f.points.at(-1)!.band.mean);
});

for (const end of [3 / 7, 10 / 7, 3, 3.7]) {
  for (const smoothForecast of [undefined, 6]) test(`endpoint ${end} is retained once, smoothing ${smoothForecast ?? "off"}`, () => {
    const m = buildChart({ kind: "metric", horizon: Math.max(1, Math.ceil(end)), history: [], lambda: 20, steps: [1, 2, 5], smoothForecast,
      forecast: [[0, null, 2, null], ...(end > 1 ? [[1, null, 5, null] as [number, null, number, null]] : []), [end, null, 3, null]] });
    assert.equal(m.nowValue, 2);
    assert.equal(m.valueAt(end), 3);
    near(pathEnd(m.future)[0], m.x(end));
    assert.equal((m.future.match(/ C/g) ?? []).length, Math.ceil(end));
    assert.doesNotMatch(m.future, /NaN|Infinity/);
  });
}

test("a deadline just after a whole week keeps every path control inside its dated segment", () => {
  for (const kind of ["metric", "chance"] as const) {
    const m = buildChart({ kind, horizon: 1.01, history: [], lambda: 20, steps: [1, 2, 5],
      forecast: [[0, 0, 1, 2], [1, 0, 2, 4], [1.01, 0, 3, 5]] });
    const nums = m.future.replace(/[MC]/g, " ").trim().split(/\s+/).map(Number);
    let startX = nums[0];
    for (let i = 2; i < nums.length; i += 6) {
      const endX = nums[i + 4];
      assert.ok(nums[i] >= startX && nums[i] <= endX, `first control ${nums[i]} outside ${startX}..${endX}`);
      assert.ok(nums[i + 2] >= startX && nums[i + 2] <= endX, `second control ${nums[i + 2]} outside ${startX}..${endX}`);
      startX = endX;
    }
  }
});
