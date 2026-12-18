import assert from "node:assert/strict";
import test from "node:test";

import { runEngine } from "../lib/engine/index.ts";
import { prescribe } from "../lib/engine/prescribe.ts";
import type { Activity, CalisthenicsSet } from "../lib/engine/types.ts";

const asOf = "2026-10-19T00:00:00.000Z";

function strength(sets: Partial<CalisthenicsSet>[]): Activity {
  return {
    id: "a1", date: "2026-10-16T07:00:00.000Z", kind: "strength", durationSeconds: 1800, distanceMeters: null,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null,
    sets: sets.map((s) => ({ exercise: "incline dumbbell press", reps: 10, holdSeconds: null, stage: null, groups: ["push"], loadLb: 45, ...s })),
  };
}

const press = (activities: Activity[]) => prescribe("calisthenics_full", activities, asOf).find((e) => e.name === "Incline dumbbell press")!;

test("no history gives the template with suggested true", () => {
  const exercises = prescribe("calisthenics_full", [], asOf);
  assert.equal(exercises.length, 4);
  const { sets, reps, loadLb, loadNote, suggested, note } = exercises[0];
  assert.deepEqual({ sets, reps, loadLb, loadNote, suggested }, { sets: 3, reps: 10, loadLb: 45, loadNote: "each", suggested: true });
  assert.equal(note, "Starting suggestion");
});

test("top of range on all sets adds load and resets reps", () => {
  const { reps, loadLb, suggested } = press([strength([{ reps: 12 }, { reps: 12 }, { reps: 12 }])]);
  assert.deepEqual({ reps, loadLb, suggested }, { reps: 8, loadLb: 50, suggested: false });
});

test("short of the top adds one rep at the same load", () => {
  const { reps, loadLb } = press([strength([{ reps: 10 }, { reps: 10 }, { reps: 9 }])]);
  assert.deepEqual({ reps, loadLb }, { reps: 11, loadLb: 45 });
});

test("assisted pull-up progresses by reducing assistance", () => {
  const logged = strength(Array.from({ length: 5 }, () => ({ exercise: "assisted pull-up", reps: 8, loadLb: 20 })));
  const { reps, loadLb, loadNote } = prescribe("calisthenics_full", [logged], asOf).find((e) => e.name === "Assisted pull-up")!;
  assert.deepEqual({ reps, loadLb, loadNote }, { reps: 5, loadLb: 15, loadNote: "assist" });
});

test("runs carry no exercises", () => {
  const { plan } = runEngine({ ownerScope: "test", plans: [], proposals: [], sessions: [], symptoms: [], profileFacts: [] }, asOf);
  const run = plan.find((s) => s.kind === "easy_run");
  assert.ok(run);
  assert.deepEqual(run.exercises, []);
  assert.ok(plan.some((s) => s.kind.startsWith("calisthenics") && s.exercises.length));
});

test("holds add 5 s and the last assistance step reads unassisted", () => {
  const logged = strength([
    { exercise: "plank", reps: null, holdSeconds: 40, loadLb: null },
    ...Array.from({ length: 5 }, () => ({ exercise: "assisted pull-up", reps: 8, loadLb: 5 })),
  ]);
  const [, pullUp, , plank] = prescribe("calisthenics_full", [logged], asOf);
  assert.deepEqual({ holdSeconds: plank.holdSeconds, reps: plank.reps }, { holdSeconds: 45, reps: null });
  assert.deepEqual({ reps: pullUp.reps, loadLb: pullUp.loadLb, note: pullUp.note }, { reps: 5, loadLb: 0, note: "unassisted" });
});

test("stays unassisted at 0 lb and holds at the top when load cannot rise", () => {
  const logged = strength([
    ...Array.from({ length: 5 }, () => ({ exercise: "assisted pull-up", reps: 6, loadLb: 0 })),
    ...Array.from({ length: 3 }, () => ({ exercise: "plank", reps: null, holdSeconds: 60, loadLb: null })),
  ]);
  const [, pullUp, , plank] = prescribe("calisthenics_full", [logged], asOf);
  assert.deepEqual({ reps: pullUp.reps, loadLb: pullUp.loadLb, note: pullUp.note }, { reps: 7, loadLb: 0, note: "unassisted" });
  assert.deepEqual({ holdSeconds: plank.holdSeconds, note: plank.note }, { holdSeconds: 60, note: "Best last time 60 s; hold at the top" });
});
