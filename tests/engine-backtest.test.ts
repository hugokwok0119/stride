import assert from "node:assert/strict";
import test from "node:test";

import { backtestRunning } from "../lib/engine/backtest.ts";
import type { Activity } from "../lib/engine/types.ts";

const hr = { rest: 60, max: 190, reason: "test" };
const wiggle = [0.12, -0.08, 0.05, -0.11, 0.07, -0.03];
const weekly = (i: number) => new Date(Date.parse("2026-01-05T07:00:00.000Z") + i * 7 * 86_400_000).toISOString();
// A 30-minute run at 155 bpm (95 above rest) with the given efficiency.
const runAt = (i: number, eff: number): Activity => ({
  id: `r${i}`, date: weekly(i), kind: "run", durationSeconds: 1800, distanceMeters: eff * 30 * 95,
  elevationGainMeters: null, avgHeartRate: 155, maxHeartRate: null, sets: [],
});

test("on a constant series the model error is near zero and coverage is reported", () => {
  const result = backtestRunning(Array.from({ length: 20 }, (_, i) => runAt(i, 1.8)), hr);
  assert.equal(result.folds, 10);
  assert.ok(result.mae!.model < 1e-9);
  assert.equal(result.coverage80, 1);
  assert.match(result.reason, /Over 10 runs/);
});

test("too few runs returns null metrics with a reason", () => {
  // A run without heart rate does not count.
  const activities = [...Array.from({ length: 14 }, (_, i) => runAt(i, 1.8)), { ...runAt(14, 1.8), avgHeartRate: null }];
  const result = backtestRunning(activities, hr);
  assert.deepEqual([result.folds, result.mae, result.coverage80], [4, null, null]);
  assert.match(result.reason, /at least 5/);
});

test("never uses the target run in its own forecast", () => {
  const history = Array.from({ length: 20 }, (_, i) => runAt(i, 1.8 * (1 + wiggle[i % wiggle.length])));
  // Both values sit far above the last fold's prediction, so if the prediction ignores the target the summed error moves by their gap.
  const [low, high] = [5.4, 10.8].map((eff) => backtestRunning([...history, runAt(20, eff)], hr));
  assert.equal(low.folds, 11);
  assert.ok(Math.abs((high.mae!.model - low.mae!.model) * low.folds - (10.8 - 5.4)) < 1e-9);
});
