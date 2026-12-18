import assert from "node:assert/strict";
import test from "node:test";

import { fatigueAt } from "../lib/engine/fatigue.ts";
import { estimateHeartRateProfile, loadSeries, sessionLoad } from "../lib/engine/load.ts";
import type { Activity, CalisthenicsSet } from "../lib/engine/types.ts";
import type { ProfileFact } from "../lib/journal.ts";

const hr = { rest: 60, max: 190, reason: "test" };

function activity(overrides: Partial<Activity>): Activity {
  return {
    id: "a1", date: "2026-10-01T07:00:00.000Z", kind: "run", durationSeconds: 3600, distanceMeters: null,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null, sets: [], ...overrides,
  };
}

function set(exercise: string, groups: CalisthenicsSet["groups"]): CalisthenicsSet {
  return { exercise, reps: 8, holdSeconds: null, stage: null, groups, loadLb: null };
}

function fact(field: string, value: number, occurredAt = "2026-10-01T00:00:00.000Z"): ProfileFact {
  return {
    id: `${field}-${occurredAt}`, field, value, originalValue: value, normalizedValue: value, originalUnit: "bpm", normalizedUnit: "bpm",
    occurredAt, supersedesId: null, verification: "user_confirmed",
    provenance: { source: "user", kind: "measured", sourceName: null, externalId: null, recordedAt: occurredAt },
  } as ProfileFact;
}

test("TRIMP for 50 min at 157 bpm with rest 60 max 190", () => {
  const x = 97 / 130;
  const load = sessionLoad(activity({ durationSeconds: 3000, avgHeartRate: 157 }), hr);
  assert.ok(Math.abs(load - 50 * x * 0.64 * Math.exp(1.92 * x)) < 1e-9);
});

test("falls back to duration load when heart rate is missing", () => {
  assert.equal(sessionLoad(activity({ kind: "walk", durationSeconds: 1800 }), hr), 12);
});

test("heart-rate profile prefers profile facts, then observed max, then defaults", () => {
  const observed = [activity({ maxHeartRate: 181 }), activity({ maxHeartRate: 176 })];
  assert.deepEqual([estimateHeartRateProfile([], []).rest, estimateHeartRateProfile([], []).max], [60, 190]);
  assert.equal(estimateHeartRateProfile(observed, []).max, 181);
  const fromFacts = estimateHeartRateProfile(observed, [fact("hr_rest", 52), fact("hr_max", 186), fact("hr_max", 188, "2026-10-05T00:00:00.000Z")]);
  assert.deepEqual([fromFacts.rest, fromFacts.max], [52, 188]);
  assert.match(fromFacts.reason, /profile/);
});

test("a max heart rate not above resting falls back to defaults with a reason", () => {
  const profile = estimateHeartRateProfile([], [fact("hr_rest", 70), fact("hr_max", 65)]);
  assert.deepEqual([profile.rest, profile.max], [60, 190]);
  assert.match(profile.reason, /max HR 65 is not above resting HR 70/);
});

test("unconfirmed or AI-sourced heart-rate facts are ignored", () => {
  const unconfirmed = { ...fact("hr_max", 200), verification: "unverified" } as ProfileFact;
  const ai = { ...fact("hr_rest", 40), provenance: { ...fact("hr_rest", 40).provenance, source: "ai" } } as ProfileFact;
  assert.deepEqual([estimateHeartRateProfile([], [unconfirmed, ai]).rest, estimateHeartRateProfile([], [unconfirmed, ai]).max], [60, 190]);
});

test("superseded heart-rate facts are ignored", () => {
  const observed = [activity({ maxHeartRate: 181 })];
  const wrong = fact("hr_max", 220, "2026-10-05T00:00:00.000Z");
  const cleared = { ...fact("hr_max", 0, "2026-10-06T00:00:00.000Z"), value: null, supersedesId: wrong.id };
  assert.equal(estimateHeartRateProfile(observed, [wrong, cleared]).max, 181);
  const backdated = { ...fact("hr_max", 186, "2026-10-01T00:00:00.000Z"), id: "fix", supersedesId: wrong.id };
  assert.equal(estimateHeartRateProfile(observed, [wrong, backdated]).max, 186);
});

test("acute and chronic decay over a 60-day gap", () => {
  const series = loadSeries([activity({ date: "2026-08-01T07:00:00.000Z" })], hr, "2026-08-01T00:00:00.000Z", "2026-09-30T12:00:00.000Z");
  assert.equal(series.length, 61);
  const peak = series[0];
  const last = series.at(-1)!;
  assert.equal(peak.load, 60);
  assert.ok(last.acute < 0.01 * peak.acute);
  assert.equal(last.ratio, null);
  assert.equal(last.date, "2026-09-30T00:00:00.000Z");
});

test("load series warms up from activities before the window", () => {
  const series = loadSeries([activity({ date: "2026-08-01T07:00:00.000Z" })], hr, "2026-08-03T00:00:00.000Z", "2026-08-03T00:00:00.000Z");
  assert.equal(series.length, 1);
  assert.equal(series[0].load, 0);
  assert.ok(series[0].acute > 0);
});

test("leg fatigue halves after 48 hours", () => {
  const run = activity({ date: "2026-10-01T07:00:00.000Z", durationSeconds: 1800 });
  const atEnd = fatigueAt([run], hr, "2026-10-01T07:30:00.000Z").legs;
  const later = fatigueAt([run], hr, "2026-10-03T07:30:00.000Z").legs;
  assert.ok(atEnd > 0);
  assert.ok(Math.abs(later / atEnd - 0.5) < 0.005);
});

test("a 120-minute run at 75% heart-rate reserve finishing now scores 100", () => {
  const run = activity({ durationSeconds: 7200, avgHeartRate: 60 + 0.75 * 130 });
  const fatigue = fatigueAt([run], hr, "2026-10-01T09:00:00.000Z");
  assert.ok(Math.abs(fatigue.legs - 100) < 1e-9);
  assert.ok(Math.abs(fatigue.cardio - 100) < 1e-9);
  assert.equal(fatigue.push, 0);
});

test("a pull-up session loads pull, not legs", () => {
  const session = activity({ kind: "strength", sets: [set("pull-up", ["pull"]), set("pull-up", ["pull"])] });
  const fatigue = fatigueAt([session], hr, "2026-10-01T08:00:00.000Z");
  assert.ok(fatigue.pull > 0);
  assert.equal(fatigue.legs, 0);
});

test("strength with no sets spreads fatigue across push, pull, legs and core", () => {
  const fatigue = fatigueAt([activity({ kind: "strength" })], hr, "2026-10-01T08:00:00.000Z");
  assert.ok(fatigue.push > 0);
  assert.deepEqual([fatigue.pull, fatigue.legs, fatigue.core], [fatigue.push, fatigue.push, fatigue.push]);
  assert.equal(fatigue.cardio, 0);
});

test("activities after asOf do not count", () => {
  const fatigue = fatigueAt([activity({ date: "2026-10-02T07:00:00.000Z" })], hr, "2026-10-01T08:00:00.000Z");
  assert.equal(fatigue.legs, 0);
});
