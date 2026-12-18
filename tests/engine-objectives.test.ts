import assert from "node:assert/strict";
import test from "node:test";

import { forecastHikeReadiness } from "../lib/engine/fuji.ts";
import { runEngine } from "../lib/engine/index.ts";
import type { HeartRateProfile } from "../lib/engine/load.ts";
import { marathonWithFallback, type Objective, objectiveFact, readObjectives, TEMPLATES } from "../lib/engine/objectives.ts";
import type { Activity, ActivityKind } from "../lib/engine/types.ts";
import { parseJournalAction } from "../lib/validation.ts";

const asOf = "2026-10-18T00:00:00.000Z";
const day = (days: number) => new Date(Date.parse(asOf) + days * 86_400_000).toISOString();
const hr: HeartRateProfile = { rest: 60, max: 190, reason: "test" };

function activity(date: string, kind: ActivityKind, durationSeconds: number, elevationGainMeters: number | null): Activity {
  return { id: date, date, kind, durationSeconds, distanceMeters: null, elevationGainMeters, avgHeartRate: null, maxHeartRate: null, sets: [] };
}

test("marathon template builds a race_time objective with 42195 m and a half-marathon fallback", () => {
  const [marathon, half] = marathonWithFallback({ label: "Spring marathon", date: "2027-05-16T00:00:00.000Z" });
  assert.equal(marathon.metric, "race_time");
  assert.equal(marathon.distanceMeters, 42195);
  assert.equal(marathon.source, "template");
  assert.equal(half.metric, "race_time");
  assert.equal(half.distanceMeters, 21097.5);
  assert.equal(marathon.fallbackId, half.id);
  assert.notEqual(marathon.id, half.id);
  assert.equal(half.label, "Half marathon (fallback for Spring marathon)");
  assert.equal(marathon.targetIsDefault, true);
  assert.equal(half.targetIsDefault, true);
  assert.equal(TEMPLATES.marathon({ label: "x", date: null, target: 4 * 3600 }).target, 4 * 3600);
});

test("objectives round-trip through profile facts", () => {
  const now = "2026-10-18T09:30:00.000Z";
  for (const o of [
    ...marathonWithFallback({ label: "Spring marathon", date: "2027-05-16T00:00:00.000Z" }),
    TEMPLATES.summit_hike({ label: "Fuji summit", date: "2027-07-05T00:00:00.000Z" }),
    TEMPLATES.max_reps({ label: "10 pull-ups", date: null, target: 10, exercise: "pull-up" }),
    TEMPLATES.skill_hold({ label: "Free handstand", date: null }),
    TEMPLATES.strength_volume({ label: "Strength volume", date: null }),
  ]) {
    const fact = objectiveFact(o, now);
    assert.deepEqual(readObjectives([{ ...fact, createdAt: now }]), [o]);
    assert.equal(fact.provenance.source, "user");
    assert.equal(fact.verification, "user_confirmed");
    assert.doesNotThrow(() => parseJournalAction({ action: "saveProfileFact", mutationId: "m1", fact }));
  }
});

test("a superseded objective is not read", () => {
  const before = TEMPLATES.summit_hike({ label: "Fuji summit", date: "2027-07-05T00:00:00.000Z" });
  const after = { ...before, date: "2027-07-12T00:00:00.000Z" };
  const old = { ...objectiveFact(before, day(-7)), createdAt: day(-7) };
  const correction = { ...objectiveFact(after, day(0)), supersedesId: old.id, createdAt: day(0) };
  const broken = { ...objectiveFact(before, day(0)), id: "broken", value: "{not json", createdAt: day(0) };
  assert.deepEqual(readObjectives([old, correction, broken]), [after]);
});

test("an objective with an unknown metric or a non-finite target is not read", () => {
  const good = TEMPLATES.max_reps({ label: "10 pull-ups", date: null });
  const fact = (id: string, o: object) => ({ ...objectiveFact(good, day(0)), id, value: JSON.stringify(o), createdAt: day(0) });
  const facts = [fact("a", { ...good, id: "a", metric: "vibes" }), fact("b", { ...good, id: "b", target: "10" }), fact("c", { ...good, id: "c", target: null }), fact("d", good)];
  assert.deepEqual(readObjectives(facts), [good]);
});

test("readiness is 100 when all three demands are met", () => {
  // Weekly 1500 m hike of 7 h for 8 weeks: every demand exceeded.
  const hikes = Array.from({ length: 8 }, (_, i) => activity(day(-53 + i * 7), "hike", 7 * 3600, 1500));
  const forecast = forecastHikeReadiness(hikes, hr, asOf, day(56));
  assert.equal(forecast.points.length, 9);
  assert.equal(forecast.points[0].band.mean, 100);
  assert.ok(forecast.points.every(({ band }) => band.low >= 0 && band.high <= 100 && band.low <= band.mean && band.mean <= band.high));
  assert.match(forecast.reason, /1500 m/);
});

test("readiness is 0 with no hikes", () => {
  const empty = forecastHikeReadiness([], hr, asOf, day(56));
  assert.equal(empty.points[0].band.mean, 0);
  assert.ok(empty.points.every(({ band }) => band.low >= 0 && band.high <= 100));
  assert.match(empty.reason, /no hikes/i);
  // Flat runs add no climbing and are not hikes.
  const runs = Array.from({ length: 6 }, (_, i) => activity(day(-40 + i * 7), "run", 3600, 0));
  assert.equal(forecastHikeReadiness(runs, hr, asOf, day(56)).points[0].band.mean, 0);
});

test("a hike older than 8 weeks gives 0 at asOf", () => {
  const forecast = forecastHikeReadiness([activity(day(-180), "hike", 6 * 3600, 1400)], hr, asOf, day(28));
  assert.equal(forecast.points[0].band.mean, 0);
  assert.match(forecast.reason, /no hikes in 8 weeks/);
});

test("a 1500 m / 7 h hike every 4 weeks gives about 79", () => {
  // Weekly climbing 1500 / 4 = 375 m of 1000 m; both hike demands met: (0.375 + 1 + 1) / 3.
  const hikes = Array.from({ length: 7 }, (_, i) => activity(day(-2 - 28 * i), "hike", 7 * 3600, 1500));
  const forecast = forecastHikeReadiness(hikes, hr, asOf, day(28));
  assert.ok(Math.abs(forecast.points[0].band.mean - 79) <= 3, String(forecast.points[0].band.mean));
  assert.match(forecast.reason, /375 m of climbing/);
});

test("a long hike history that stopped more than 8 weeks ago gives 0 at asOf", () => {
  const hikes = Array.from({ length: 17 }, (_, i) => activity(day(-63 - 7 * i), "hike", 7 * 3600, 1500));
  const forecast = forecastHikeReadiness(hikes, hr, asOf, day(28));
  assert.equal(forecast.points[0].band.mean, 0);
  assert.match(forecast.reason, /^Readiness 0 of 100/);
});

test("a hike yesterday after flat runs gives about 79 at asOf", () => {
  const runs = Array.from({ length: 26 }, (_, i) => activity(day(-3 - 7 * i), "run", 3600, 0));
  const forecast = forecastHikeReadiness([...runs, activity(day(-1), "hike", 7 * 3600, 1500)], hr, asOf, day(28));
  // (1500 / 4 / 1000 + 1 + 1) / 3 = 79.2.
  assert.ok(Math.abs(forecast.points[0].band.mean - 79.2) <= 1, String(forecast.points[0].band.mean));
  assert.match(forecast.reason, /^Readiness 79 of 100/);
  assert.ok(forecast.points.every(({ band }) => band.low >= 0 && band.high <= 100 && band.low <= band.mean && band.mean <= band.high));
});

test("reason reports an unknown climb when every gain is missing", () => {
  const forecast = forecastHikeReadiness([activity(day(-3), "hike", 5 * 3600, null)], hr, asOf, day(28));
  assert.match(forecast.reason, /biggest hike climb in 8 weeks was an unknown m/);
  assert.match(forecast.reason, /longest hike 5\.0 h/);
});

test("the summit hike default target is readiness 80, since readiness is capped at 100", () => {
  const hike = TEMPLATES.summit_hike({ label: "Fuji", date: null });
  assert.equal(hike.target, 80);
  assert.equal(hike.targetIsDefault, true);
});

test("objectives are read only from user-confirmed facts that are not AI-sourced", () => {
  const o = TEMPLATES.max_reps({ label: "10 pull-ups", date: null });
  const fact = { ...objectiveFact(o, day(0)), createdAt: day(0) };
  assert.deepEqual(readObjectives([{ ...fact, verification: "unverified" }]), []);
  assert.deepEqual(readObjectives([{ ...fact, provenance: { ...fact.provenance, source: "ai" } }]), []);
  assert.deepEqual(readObjectives([{ ...fact, provenance: { ...fact.provenance, kind: "ai_inferred" } }]), []);
  assert.deepEqual(readObjectives([fact]), [o]);
});

/** The engine's forecast for `o` set yesterday, with nothing logged. */
const forecastOf = (o: Objective) => runEngine({
  ownerScope: "test", plans: [], proposals: [], sessions: [], symptoms: [], profileFacts: [{ ...objectiveFact(o, day(-1)), createdAt: day(-1) }],
}, asOf).forecasts[0];

test("undated pull-up goal gets a likely week where the chance first reaches 50%", () => {
  const f = forecastOf(TEMPLATES.max_reps({ label: "Pull-ups", date: null }));
  assert.ok(f.prior);
  assert.ok(f.likelyWeek !== null && Math.abs(f.likelyWeek - 29) <= 1, `${f.likelyWeek}`);
  assert.ok(f.chanceCurve[f.likelyWeek].p >= 0.5 && f.chanceCurve[f.likelyWeek - 1].p < 0.5);
  // The forecast runs 10% past the likely week.
  const horizon = Math.ceil(f.likelyWeek * 1.1);
  assert.equal(f.points.length, horizon + 1);
  assert.equal(f.chanceCurve.at(-1)!.week, horizon);
  // A dated goal has no likely week.
  assert.equal(forecastOf(TEMPLATES.max_reps({ label: "Pull-ups", date: day(84) })).likelyWeek, null);
});

test("a goal never reached within 52 weeks has likelyWeek null", () => {
  const f = forecastOf(TEMPLATES.max_reps({ label: "Pull-ups", date: null, target: 100 }));
  assert.equal(f.likelyWeek, null);
  // With no likely week the forecast runs 10% past 26 weeks.
  assert.equal(f.points.length, 30);
});

test("band goals quote the same chance as their curve's last point, and a goal already likely still gets a week of forecast", () => {
  const dated = forecastOf(TEMPLATES.max_reps({ label: "Pull-ups", date: day(84) }));
  assert.equal(dated.probabilityByDate, dated.chanceCurve.at(-1)!.p);
  const easy = forecastOf({ ...TEMPLATES.max_reps({ label: "Pull-ups", date: null }), target: 1 });
  assert.equal(easy.likelyWeek, 0);
  assert.ok(easy.points.length >= 2, `${easy.points.length}`);
});

test("max_reps and hold_seconds goals for an unmodelled exercise get no forecast, not a pull-up or handstand one", () => {
  for (const [o, exercise] of [
    [{ ...TEMPLATES.max_reps({ label: "20 dips", date: day(84), target: 20, exercise: "dip" }), source: "ai" as const }, "dip"],
    [{ ...TEMPLATES.skill_hold({ label: "L-sit", date: null, exercise: "l-sit" }), source: "ai" as const }, "l-sit"],
  ] as const) {
    const f = forecastOf(o);
    assert.equal(f.probabilityKind, "none");
    assert.equal(f.probabilityByDate, null);
    assert.deepEqual([f.points, f.history, f.chanceCurve, f.likelyWeek, f.prior], [[], [], [], null, false]);
    assert.equal(f.reason, `No forecast model for ${exercise} yet.`);
  }
  assert.equal(forecastOf(TEMPLATES.max_reps({ label: "Strict", date: day(84), exercise: "strict pull-up" })).probabilityKind, "performance_at_date");
});

test("the exercise gate ignores case, so an edited Pull-Up or Handstand goal keeps its forecast", () => {
  assert.equal(forecastOf(TEMPLATES.max_reps({ label: "Pull-ups", date: day(84), exercise: "Strict Pull-Up" })).probabilityKind, "performance_at_date");
  assert.notEqual(forecastOf(TEMPLATES.skill_hold({ label: "Handstand", date: null, exercise: "Handstand" })).probabilityKind, "none");
});
