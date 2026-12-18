import assert from "node:assert/strict";
import test from "node:test";

import { efficiencyNoise, localLinearTrend } from "../lib/engine/kalman.ts";
import { efficiency, forecastLongRun, forecastRace, raceSeconds } from "../lib/engine/running.ts";
import type { Activity } from "../lib/engine/types.ts";

const hr = { rest: 60, max: 190, reason: "test" };
const wiggle = [0.12, -0.08, 0.05, -0.11, 0.07, -0.03];
const steady = Array.from({ length: 30 }, (_, i) => ({ t: i * 7, y: 10 + wiggle[i % wiggle.length] }));

const day = (start: string, days: number) => new Date(Date.parse(start) + days * 86_400_000).toISOString();
// A 30-minute run at 155 bpm (95 above rest) with the given efficiency.
const runAt = (date: string, eff: number) => run({ id: date, date, distanceMeters: eff * 30 * 95, avgHeartRate: 155 });

function run(overrides: Partial<Activity>): Activity {
  return {
    id: "r1", date: "2026-10-01T07:00:00.000Z", kind: "run", durationSeconds: 1800, distanceMeters: 5000,
    elevationGainMeters: null, avgHeartRate: 150, maxHeartRate: null, sets: [], ...overrides,
  };
}

test("filter recovers a constant level", () => {
  const { filtered } = localLinearTrend(steady, efficiencyNoise);
  assert.equal(filtered.length, 30);
  assert.ok(Math.abs(filtered.at(-1)!.level - 10) < 0.2);
});

test("band widens across a 150-day gap", () => {
  const trend = localLinearTrend(steady, efficiencyNoise);
  const width = (days: number) => { const band = trend.forecast(steady.at(-1)!.t + days); return band.high - band.low; };
  assert.ok(width(150) > 2 * width(7));
  // Predictive band: even at the last observation it carries the observation noise.
  assert.ok(width(0) >= 2 * 1.2816 * Math.sqrt(efficiencyNoise.noise));
});

test("wider bands keep the race forecast centre", () => {
  const start = "2024-01-01T07:00:00.000Z";
  const activities = steady.map(({ t }, i) => runAt(day(start, t), 1.1 + wiggle[i % wiggle.length]));
  const asOf = activities.at(-1)!.date;
  const { points } = forecastRace(activities, hr, 10000, asOf, day(asOf, 150));
  // The constants before widening, from the 2026-12-17 verification.
  const before = localLinearTrend(activities.map((a) => ({ t: Date.parse(a.date) / 86_400_000, y: Math.log(efficiency(a, hr)!) })), { level: 2e-4, slope: 3e-9, noise: 0.004 });
  assert.ok(points.length > 0);
  for (const { date, band } of points) {
    const old = before.forecast(Date.parse(date) / 86_400_000);
    const seconds = (logEff: number) => raceSeconds(Math.exp(logEff), hr, 10000);
    assert.ok(Math.abs(band.mean - seconds(old.mean)) < 1e-9);
    assert.ok(band.high - band.low > seconds(old.low) - seconds(old.high));
  }
});

test("no qualifying runs gives an explicit no-data reason and empty points", () => {
  const activities = [run({ durationSeconds: 600 }), run({ kind: "strength", distanceMeters: null })];
  const race = forecastRace([...activities, run({ avgHeartRate: null })], hr, 10000, "2026-10-18T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
  const longRun = forecastLongRun(activities, "2026-10-18T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
  assert.deepEqual([race.points, longRun.points], [[], []]);
  assert.match(race.reason, /no runs/i);
  assert.match(longRun.reason, /no runs/i);
});

test("Riegel scaling from 10 km to half marathon", () => {
  // 5 km in 30 min at exactly 88% of heart-rate reserve, so the 10 km pace gives 3600 s.
  const activities = Array.from({ length: 8 }, (_, i) =>
    run({ id: `r${i}`, date: new Date(Date.parse("2026-08-01T07:00:00.000Z") + i * 7 * 86_400_000).toISOString(), avgHeartRate: 60 + 0.88 * 130 }));
  const asOf = "2026-10-01T00:00:00.000Z";
  const until = "2026-10-29T00:00:00.000Z";
  const tenK = forecastRace(activities, hr, 10000, asOf, until);
  const half = forecastRace(activities, hr, 21097.5, asOf, until);
  assert.equal(tenK.points.length, 5);
  assert.ok(Math.abs(tenK.points[0].band.mean - 3600) < 1);
  assert.ok(Math.abs(half.points[0].band.mean - 3600 * 2.10975 ** 1.06) < 1);
  assert.ok(half.points[0].band.low < half.points[0].band.mean && half.points[0].band.mean < half.points[0].band.high);
  assert.ok(Math.abs(forecastLongRun(activities, asOf, until).points[0].band.mean - 5) < 1e-9);
});

test("race band stays finite and ordered after a long gap", () => {
  const activities = Array.from({ length: 3 }, (_, i) => runAt(day("2024-01-01T07:00:00.000Z", i * 7), 1.1 + wiggle[i]));
  const { points } = forecastRace(activities, hr, 42195, day("2024-01-01T07:00:00.000Z", 2 * 7 + 400), day("2024-01-01T07:00:00.000Z", 2 * 7 + 500));
  for (const { band } of points) {
    assert.ok([band.low, band.mean, band.high].every(Number.isFinite));
    assert.ok(0 < band.low && band.low < band.mean && band.mean < band.high);
  }
});

test("a post-gap step does not move the 200-day forecast mean by more than 5%", () => {
  const start = "2024-01-01T07:00:00.000Z";
  const before = Array.from({ length: 50 }, (_, i) => runAt(day(start, i * 7), 1.1));
  const after = Array.from({ length: 6 }, (_, i) => runAt(day(start, 49 * 7 + 150 + i * 7), 0.95));
  const last = day(start, 49 * 7 + 150 + 5 * 7);
  // The point at the last run's date is the last filtered level.
  const { points } = forecastRace([...before, ...after], hr, 10000, last, day(last, 203));
  assert.ok(Math.abs(points.at(-1)!.band.mean / points[0].band.mean - 1) < 0.05);
});

test("long run counts runs without heart rate", () => {
  const activities = [run({ distanceMeters: 6000, avgHeartRate: null })];
  assert.equal(forecastRace(activities, hr, 10000, "2026-10-18T00:00:00.000Z", "2026-11-01T00:00:00.000Z").points.length, 0);
  assert.ok(Math.abs(forecastLongRun(activities, "2026-10-18T00:00:00.000Z", "2026-11-01T00:00:00.000Z").points[0].band.mean - 6) < 1e-9);
});
