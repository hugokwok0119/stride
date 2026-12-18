import assert from "node:assert/strict";
import test from "node:test";

import { forecastHandstand, forecastPullUps, weeklyHardSets } from "../lib/engine/calisthenics.ts";
import type { Activity, CalisthenicsSet } from "../lib/engine/types.ts";

const asOf = "2026-10-18T00:00:00.000Z";
const day = (days: number) => new Date(Date.parse(asOf) + days * 86_400_000).toISOString();
const width = (band: { low: number; high: number }) => band.high - band.low;

function set(overrides: Partial<CalisthenicsSet>): CalisthenicsSet {
  return { exercise: "pull-up", reps: 5, holdSeconds: null, stage: null, groups: ["pull"], loadLb: null, ...overrides };
}

function strength(date: string, sets: CalisthenicsSet[]): Activity {
  return {
    id: date, date, kind: "strength", durationSeconds: 1800, distanceMeters: null,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null, sets,
  };
}

test("cold-start pull-up band is wide and narrows with data", () => {
  const cold = forecastPullUps([], asOf, day(84));
  const reps = [3, 4, 3, 4, 5, 4, 5, 5];
  const logged = reps.map((r, i) => strength(day(-49 + i * 7), [set({ reps: r }), set({ reps: r - 1 })]));
  const warm = forecastPullUps(logged, asOf, day(84));
  assert.equal(cold.points.length, 13);
  assert.ok(width(cold.points.at(-1)!.band) > 2 * width(warm.points.at(-1)!.band), `${width(cold.points.at(-1)!.band)} vs ${width(warm.points.at(-1)!.band)}`);
  assert.ok(cold.points.every(({ band }) => band.low >= 0 && band.mean >= 0));
  assert.match(cold.reason, /no pull-up sets/i);
  assert.match(warm.reason, /8 weeks/);
});

test("likely date for 10 is null when the band never reaches 10 before until", () => {
  const forecast = forecastPullUps([], asOf, day(56));
  assert.equal(forecast.likelyDateFor10, null);
  assert.ok(forecast.points.every(({ band }) => band.high < 10));
  // Eight reps now and gaining: 10 is likely within the horizon.
  const strong = Array.from({ length: 6 }, (_, i) => strength(day(-35 + i * 7), [set({ reps: 7 + i * 0.5 })]));
  const date = forecastPullUps(strong, asOf, day(140)).likelyDateFor10;
  assert.ok(date !== null && date > asOf && date <= day(140), String(date));
});

test("a 26-week break does not credit gains", () => {
  const reps = [4, 4, 5, 5, 6, 6, 7, 7];
  const logged = reps.map((r, i) => strength(day(-26 * 7 - 49 + i * 7), [set({ reps: r })]));
  const forecast = forecastPullUps(logged, asOf, day(84));
  assert.ok(forecast.points[0].band.mean <= 8, String(forecast.points[0].band.mean));
  assert.notEqual(forecast.likelyDateFor10, asOf);
  assert.equal(forecast.points[1].date, day(7));
  assert.match(forecast.reason, /182 days ago/);
});

test("no handstand data gives stage null and an explicit reason", () => {
  const forecast = forecastHandstand([strength(day(-3), [set({})])], asOf, day(28));
  assert.equal(forecast.stage, null);
  assert.match(forecast.reason, /no handstand/i);
  assert.equal(forecast.points.length, 5);
  assert.ok(forecast.points.every(({ band }) => band.low >= 0 && band.mean >= 0));
});

test("handstand stage is the best logged and free holds drive the forecast", () => {
  const holds = [5, 8, 10, 12].map((s, i) => strength(day(-28 + i * 7), [
    set({ exercise: "free handstand", reps: null, holdSeconds: s, stage: 4, groups: ["push"] }),
    set({ exercise: "wall handstand", reps: null, holdSeconds: 60, stage: 1, groups: ["push"] }),
  ]));
  const forecast = forecastHandstand(holds, asOf, day(28));
  assert.equal(forecast.stage, 4);
  assert.ok(forecast.points[0].band.mean > 8 && forecast.points[0].band.mean < 20, String(forecast.points[0].band.mean));
});

test("weekly hard sets count logged sets per group over the last 7 days", () => {
  const activities = [
    strength(day(-2), [set({}), set({}), set({ exercise: "pike push-up", groups: ["push"] })]),
    strength(day(-6), [set({ exercise: "l-sit pull-up", groups: ["pull", "core"] })]),
    strength(day(-8), [set({}), set({})]),
    strength(day(1), [set({})]),
  ];
  assert.deepEqual(weeklyHardSets(activities, asOf), { legs: 0, push: 1, pull: 3, core: 1, cardio: 0 });
});

test("pull-up and handstand forecasts flag a prior-only start", () => {
  assert.equal(forecastPullUps([], asOf, day(28)).prior, true);
  assert.equal(forecastPullUps([strength(day(-3), [set({})])], asOf, day(28)).prior, false);
  // A wall hold sets the stage but is no free-hold observation.
  const wall = [strength(day(-3), [set({ exercise: "wall handstand", reps: null, holdSeconds: 60, stage: 1, groups: ["push"] })])];
  assert.equal(forecastHandstand(wall, asOf, day(28)).prior, true);
  assert.equal(forecastHandstand([strength(day(-3), [set({ exercise: "free handstand", reps: null, holdSeconds: 8, stage: 4, groups: ["push"] })])], asOf, day(28)).prior, false);
});
