import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { adherence } from "../lib/engine/adherence.ts";
import { backtestRunning } from "../lib/engine/backtest.ts";
import { efficiencyNoise, localLinearTrend } from "../lib/engine/kalman.ts";
import type { Activity } from "../lib/engine/types.ts";

// Written by `python -m stride_analysis.fixtures`; synthetic dates from 2024-01-01.
interface Fixture {
  kalman: Array<{
    name: string; t: number[]; y: number[];
    filtered: Array<{ t: number; level: number; slope: number; variance: number }>;
    forecast: Array<{ t: number; mean: number; low: number; high: number }>;
  }>;
  backtest: {
    rest: number;
    runs: Array<{ date: string; durationSeconds: number; distanceMeters: number; avgHeartRate: number }>;
    expected: { folds: number; mae: { model: number; lastValue: number; linear: number } | null; coverage80: number | null };
  };
  adherence: Array<{ name: string; dates: string[]; asOf: string; mean: number; low: number; high: number; expectedSessionsPerWeek: number }>;
}

const fixture: Fixture = JSON.parse(readFileSync(new URL("./fixtures/analysis/engine-parity.json", import.meta.url), "utf8"));

const close = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);

const run = (date: string, i: number, row: Partial<Activity> = {}): Activity => ({
  id: `r${i}`, date, kind: "run", durationSeconds: null, distanceMeters: null,
  elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null, sets: [], ...row,
});

test("Kalman states and forecasts match the Python harness", () => {
  for (const series of fixture.kalman) {
    const trend = localLinearTrend(series.t.map((t, i) => ({ t, y: series.y[i] })), efficiencyNoise);
    assert.equal(trend.filtered.length, series.filtered.length);
    trend.filtered.forEach((state, i) => {
      for (const key of ["t", "level", "slope", "variance"] as const) {
        close(state[key], series.filtered[i][key], 1e-9, `${series.name} filtered[${i}].${key}`);
      }
    });
    for (const expected of series.forecast) {
      const band = trend.forecast(expected.t);
      for (const key of ["mean", "low", "high"] as const) close(band[key], expected[key], 1e-9, `${series.name} forecast(${expected.t}).${key}`);
    }
  }
});

test("the running backtest matches the Python harness", () => {
  const { rest, runs, expected } = fixture.backtest;
  const result = backtestRunning(runs.map((r, i) => run(r.date, i, r)), { rest, max: 190, reason: "fixture" });
  assert.equal(result.folds, expected.folds);
  for (const key of ["model", "lastValue", "linear"] as const) close(result.mae![key], expected.mae![key], 1e-9, `mae.${key}`);
  close(result.coverage80!, expected.coverage80!, 1e-9, "coverage80");
});

test("adherence matches the Python harness", () => {
  for (const c of fixture.adherence) {
    const result = adherence(c.dates.map((date, i) => run(date, i)), 0, c.asOf);
    close(result.pTrainWeek.mean, c.mean, 1e-9, `${c.name} mean`);
    // The engine reads quantiles off a 2,000-step grid.
    close(result.pTrainWeek.low, c.low, 1e-3, `${c.name} low`);
    close(result.pTrainWeek.high, c.high, 1e-3, `${c.name} high`);
    close(result.expectedSessionsPerWeek, c.expectedSessionsPerWeek, 1e-9, `${c.name} expectedSessionsPerWeek`);
  }
});
