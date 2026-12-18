import assert from "node:assert/strict";
import test from "node:test";

import { TEMPLATES_BY_KIND } from "../lib/engine/prescribe.ts";
import { forecastLift, liftHistory, strengthGroupOf, unitOf, weeklySetsByGroup } from "../lib/engine/strength.ts";
import type { Activity, CalisthenicsSet } from "../lib/engine/types.ts";

const asOf = "2026-10-19T00:00:00.000Z";

function strength(date: string, sets: Partial<CalisthenicsSet>[]): Activity {
  return {
    id: date, date, kind: "strength", durationSeconds: 1800, distanceMeters: null,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null,
    sets: sets.map((s) => ({ exercise: "incline dumbbell press", reps: 10, holdSeconds: null, stage: null, groups: [], loadLb: 45, ...s })),
  };
}

test("narrow push-up is chest", () => {
  assert.equal(strengthGroupOf("narrow push-up"), "chest");
});

test("plank is core", () => {
  assert.equal(strengthGroupOf("Plank"), "core");
});

test("overhead press and pike push-up are shoulders, unknown exercises have no group", () => {
  assert.equal(strengthGroupOf("overhead press"), "shoulders");
  assert.equal(strengthGroupOf("pike push-up"), "shoulders");
  assert.equal(strengthGroupOf("jumping jacks"), null);
});

test("prescription templates agree with strengthGroupOf", () => {
  for (const t of Object.values(TEMPLATES_BY_KIND).flat()) assert.equal(strengthGroupOf(t.name), t.group, t.name);
});

test("sets this week count by group with half credit", () => {
  const press = { exercise: "incline dumbbell press" };
  const pullUp = { exercise: "assisted pull-up", reps: 5, loadLb: 20 };
  const activities = [
    strength("2026-10-01T07:00:00.000Z", [press]),
    strength("2026-10-16T07:00:00.000Z", [press, press, press, pullUp, pullUp, { exercise: "squat" }, { exercise: "jumping jacks" }]),
    strength("2026-10-20T07:00:00.000Z", [press]),
  ];
  assert.deepEqual(weeklySetsByGroup(activities, asOf), { chest: 3, shoulders: 1.5, arms: 2.5, back: 2, core: 0, legs: 1 });
});

test("Epley estimate for 3 × 10 at 45 lb is 60", () => {
  const activities = [strength("2026-10-16T07:00:00.000Z", [{}, {}, {}])];
  assert.deepEqual(liftHistory(activities, "Incline dumbbell press", asOf), [{ week: 0, value: 60 }]);
});

test("lift history is weekly best, newest week last", () => {
  const activities = [
    strength("2026-10-06T07:00:00.000Z", [{ reps: 6, loadLb: 60 }]),
    strength("2026-10-14T07:00:00.000Z", [{ reps: 12, loadLb: 50 }, { exercise: "squat", reps: 15, loadLb: 100 }]),
    strength("2026-10-16T07:00:00.000Z", [{ reps: 15, loadLb: 40 }]),
    strength("2026-10-20T07:00:00.000Z", [{ reps: 12, loadLb: 80 }]),
  ];
  assert.deepEqual(liftHistory(activities, "Incline dumbbell press", asOf), [{ week: -1, value: 72 }, { week: 0, value: 70 }]);
});

test("assisted lift history plots less assistance higher", () => {
  const activities = [
    strength("2026-10-06T07:00:00.000Z", [{ exercise: "assisted pull-up", reps: 8, loadLb: 20 }]),
    strength("2026-10-16T07:00:00.000Z", [{ exercise: "assisted pull-up", reps: 5, loadLb: 15 }, { exercise: "assisted pull-up", reps: 5, loadLb: 0 }]),
  ];
  assert.deepEqual(liftHistory(activities, "Assisted pull-up", asOf), [{ week: -1, value: -20 }, { week: 0, value: 0 }]);
});

test("hold history is the longest hold and unloaded reps count as reps", () => {
  const activities = [strength("2026-10-16T07:00:00.000Z", [
    { exercise: "plank", reps: null, holdSeconds: 40, loadLb: null }, { exercise: "plank", reps: null, holdSeconds: 55, loadLb: null },
    { exercise: "push-up", reps: 12, loadLb: null },
  ])];
  assert.deepEqual(liftHistory(activities, "Plank", asOf), [{ week: 0, value: 55 }]);
  assert.deepEqual(liftHistory(activities, "Push-up", asOf), [{ week: 0, value: 12 }]);
});

test("specific names win over generic press and curl", () => {
  assert.deepEqual(["leg press", "leg curl", "shoulder press"].map(strengthGroupOf), ["legs", "legs", "shoulders"]);
});

test("common name variants map to their groups", () => {
  assert.deepEqual(["pushup", "chinup", "lat pulldown", "military press"].map(strengthGroupOf), ["chest", "back", "back", "shoulders"]);
});

test("lift forecast follows a rising trend and its band widens", () => {
  const f = forecastLift([{ week: -3, value: 100 }, { week: -2, value: 105 }, { week: -1, value: 110 }, { week: 0, value: 115 }], 12);
  assert.equal(f.length, 13);
  assert.deepEqual([f[0].week, f[12].week], [0, 12]);
  assert.ok(f[12].band.mean > 140, `mean ${f[12].band.mean}`);
  assert.ok(f[12].band.high - f[12].band.low > f[0].band.high - f[0].band.low);
});

test("lift forecast from one session assumes no gain", () => {
  const f = forecastLift([{ week: 0, value: 8 }], 12);
  assert.ok(Math.abs(f[12].band.mean - 8) < 1e-9);
});

test("any name containing assist plots as assistance, but unassisted does not", () => {
  const set = (exercise: string) => ({ exercise, reps: 5, holdSeconds: null, stage: null, groups: [], loadLb: 10 });
  assert.deepEqual(["assisted pull-up", "band-assisted pull-up", "unassisted pull-up"].map((n) => unitOf(set(n))), ["assist", "assist", "lb"]);
});
