import assert from "node:assert/strict";
import test from "node:test";

import { forecastHandstand, forecastPullUps } from "../lib/engine/calisthenics.ts";
import { runEngine } from "../lib/engine/index.ts";
import { objectiveFact, TEMPLATES, type Objective } from "../lib/engine/objectives.ts";
import { forecastRace } from "../lib/engine/running.ts";
import { bayesTrend } from "../lib/engine/trend.ts";
import type { Activity } from "../lib/engine/types.ts";
import type { JournalBootstrap, WorkoutSession } from "../lib/journal.ts";

const DAY_MS = 86_400_000;
const asOf = "2026-10-19T00:00:00.000Z";
const day = (n: number) => new Date(Date.parse(asOf) + n * DAY_MS).toISOString();
const today = Date.parse(asOf) / DAY_MS;
const hr = { rest: 60, max: 190, reason: "test" };
const run: Activity = {
  id: "run", date: asOf, kind: "run", durationSeconds: 1800, distanceMeters: 5000,
  elevationGainMeters: null, avgHeartRate: 60 + 0.88 * 130, maxHeartRate: null, sets: [],
};
const close = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`);

function bootstrap(objective: Objective, withRun = false): JournalBootstrap {
  const recordedAt = day(-100);
  const facts = [
    { ...objectiveFact(objective, recordedAt), createdAt: recordedAt },
    ...["hr_rest", "hr_max"].map((field, i) => ({
      ...objectiveFact(objective, recordedAt), id: field, field, value: [60, 190][i], createdAt: recordedAt,
    })),
  ];
  const session: WorkoutSession = {
    id: "run", title: "Run", status: "completed", version: 1, planVersionId: null, scheduledAt: null,
    startedAt: day(-1), completedAt: day(-0.9), timezone: "UTC", provenance: facts[0].provenance,
    originalPrescription: { exercises: [], intervals: [] }, revisions: [], actualSets: [], createdAt: day(-1),
    actualIntervals: [{ id: "i", sessionId: "run", intervalId: "summary", round: 1, durationSeconds: 1800,
      distanceMeters: 5000, completed: true, notes: null, occurredAt: day(-1), heartRateBpm: run.avgHeartRate }],
  };
  return { ownerScope: "test", plans: [], proposals: [], sessions: withRun ? [session] : [], symptoms: [], profileFacts: facts };
}

test("explicit Gaussian priors retain their standard deviations in exact predictions", () => {
  const trend = bayesTrend([], { intercept: { mean: 3, sd: 2 }, slopePerWeek: { mean: 0.7, sd: 0.7 } }, 0, 10, 1);
  const prediction = trend.predict(10);
  close(prediction.mean, 4);
  close(prediction.sd, Math.sqrt(6));
  close(trend.pAtLeast(4 + Math.sqrt(6), 10), 0.158655254);
});

test("Bayesian points include an off-grid day 10 endpoint once", () => {
  const trend = bayesTrend([], { intercept: { mean: 3, sd: 2 }, slopePerWeek: { mean: 0.7, sd: 0.7 } }, today, today + 10, 1);
  assert.deepEqual(trend.points.map((p) => p.date), [asOf, day(7), day(10)]);
  close(trend.points.at(-1)!.band.mean, 4);
  const aligned = bayesTrend([], { intercept: { mean: 3, sd: 2 }, slopePerWeek: { mean: 0.7, sd: 0.7 } }, today, today + 14, 1);
  assert.equal(aligned.points.length, 3);
});

test("censored calisthenics has probability one at nonpositive thresholds", () => {
  for (const f of [forecastPullUps([], asOf, day(10)), forecastHandstand([], asOf, day(10))]) {
    assert.equal(f.pAtLeast(0, today), 1);
    assert.equal(f.pAtLeast(-1, today), 1);
    assert.equal(f.points.at(-1)!.date, day(10));
  }
});

test("positive handstand probability uses the unclipped Gaussian", () => {
  const f = forecastHandstand([], asOf, day(10));
  // Latent mean 0; prior sd 2.5 / 1.2816; predictive sd also includes 3 s noise.
  const predictiveSd = Math.sqrt((2.5 / 1.2816) ** 2 + 9);
  close(f.pAtLeast(predictiveSd, today), 0.158655254);
});

test("race probabilities use log efficiency: median 50%, one latent sd faster 15.87%", () => {
  const f = forecastRace([run], hr, 10000, asOf, day(10));
  // One observation: level variance .0132 plus observation variance .0132.
  close(f.pAtMost(3600, today)!, 0.5);
  close(f.pAtMost(3600 * Math.exp(-Math.sqrt(0.0264)), today)!, 0.158655254);
  assert.equal(f.pAtMost(0, today), 0);
  assert.equal(f.pAtMost(-1, today), 0);
  assert.deepEqual(f.points.map((p) => p.date), [asOf, day(7), day(10)]);
  assert.equal(forecastRace([], hr, 10000, asOf, day(10)).pAtMost(3600, today), null);
});

test("a dated performance headline evaluates day 10, matching its exact curve endpoint", () => {
  const objective = TEMPLATES.max_reps({ label: "Pull-ups", date: day(10), target: 3 + 0.25 * 10 / 7 });
  const f = runEngine(bootstrap(objective), asOf).forecasts[0];
  close(f.probabilityByDate!, 0.5);
  assert.equal(f.probabilityKind, "performance_at_date");
  assert.equal(f.points.at(-1)!.date, day(10));
  assert.equal(f.chanceCurve.at(-1)!.week, 10 / 7);
  assert.equal(f.chanceCurve.at(-1)!.p, f.probabilityByDate);
});

test("hike score keeps its chart without probability or likely week", () => {
  for (const date of [null, day(10)]) {
    const objective = TEMPLATES.summit_hike({ label: "Hike", date, target: 0 });
    const f = runEngine(bootstrap(objective), asOf).forecasts[0];
    assert.ok(f.points.length > 0);
    assert.equal(f.probabilityKind, "none");
    assert.equal(f.probabilityByDate, null);
    assert.equal(f.likelyWeek, null);
    assert.deepEqual(f.chanceCurve, []);
  }
});

test("explicit race-time targets use performance events for dated and undated curves", () => {
  for (const date of [null, day(10)]) {
    const objective = { ...TEMPLATES.half_marathon({ label: "Fast 10k", date, target: 3600 }), distanceMeters: 10000 };
    const f = runEngine(bootstrap(objective, true), asOf).forecasts[0];
    assert.equal(f.probabilityKind, "performance_at_date");
    close(f.chanceCurve[0].p, 0.5);
    close(f.probabilityByDate!, 0.5);
    assert.equal(f.chanceCurve.at(-1)!.p, f.probabilityByDate);
    assert.equal(f.likelyWeek, date === null ? 0 : null);
  }
});

test("an undated explicit race goal without heart-rate runs has no invented readiness likelihood", () => {
  const objective = TEMPLATES.half_marathon({ label: "Fast half", date: null, target: 3600 });
  const f = runEngine(bootstrap(objective), asOf).forecasts[0];
  assert.equal(f.probabilityKind, "performance_at_date");
  assert.equal(f.probabilityByDate, null);
  assert.equal(f.likelyWeek, null);
  assert.deepEqual(f.chanceCurve, []);
});

test("default race targets retain the planner training-volume event", () => {
  const objective = TEMPLATES.half_marathon({ label: "Half", date: day(100) });
  const f = runEngine(bootstrap(objective), asOf).forecasts[0];
  assert.equal(f.probabilityKind, "training_volume");
  assert.equal(f.chanceCurve.at(-1)!.p, f.probabilityByDate);
});

test("distribution entrypoints reject invalid priors, noise and nonfinite targets", () => {
  const valid = { intercept: { mean: 0, sd: 1 }, slopePerWeek: { mean: 0, sd: 1 } };
  for (const sd of [0, -1, NaN, Infinity]) {
    assert.throws(() => bayesTrend([], { ...valid, intercept: { mean: 0, sd } }, 0, 10, 1), RangeError);
    assert.throws(() => bayesTrend([], { ...valid, slopePerWeek: { mean: 0, sd } }, 0, 10, 1), RangeError);
    assert.throws(() => bayesTrend([], valid, 0, 10, sd), RangeError);
  }
  assert.throws(() => bayesTrend([], { ...valid, intercept: { mean: NaN, sd: 1 } }, 0, 10, 1), RangeError);
  const trend = bayesTrend([], valid, 0, 10, 1);
  for (const target of [NaN, Infinity, -Infinity]) {
    assert.throws(() => trend.pAtLeast(target, 0), RangeError);
    assert.throws(() => forecastPullUps([], asOf, day(10)).pAtLeast(target, today), RangeError);
    assert.throws(() => forecastRace([run], hr, 10000, asOf, day(10)).pAtMost(target, today), RangeError);
  }
});

test("a shorter-than-week forecast includes today and its exact deadline", () => {
  assert.deepEqual(forecastHandstand([], asOf, day(3)).points.map((p) => p.date), [asOf, day(3)]);
  assert.deepEqual(forecastRace([run], hr, 10000, asOf, day(3)).points.map((p) => p.date), [asOf, day(3)]);
});
