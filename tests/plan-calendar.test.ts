import assert from "node:assert/strict";
import test from "node:test";

import type { PlannedSession } from "../lib/engine/planner.ts";
import { prescribe } from "../lib/engine/prescribe.ts";
import { KIND_LABELS, notStarted, prescriptionFor, sessionStart, STRENGTH_KINDS } from "../lib/plan-calendar.ts";

const date = "2026-10-21T00:00:00.000Z";
const planned = (kind: PlannedSession["kind"], extra: Partial<PlannedSession> = {}): PlannedSession =>
  ({ id: `${date}:${kind}`, date, kind, minutes: 30, distanceKm: null, groups: [], reason: "", exercises: [], ...extra });

test("strength prescription keeps sets, reps, load in lb and what the load means", () => {
  const { exercises, intervals } = prescriptionFor(planned("calisthenics_full", { exercises: prescribe("calisthenics_full", [], date) }));
  assert.equal(intervals.length, 0);
  const press = exercises.find((e) => e.name === "Incline dumbbell press")!;
  assert.equal(press.sets.length, 3);
  assert.deepEqual(press.sets[0], { reps: 10, weight: 45, weightUnit: "lb", durationSeconds: null, distanceMeters: null, restSeconds: 90 });
  assert.equal(press.notes, "Load per dumbbell or leg · Starting suggestion");
  const pullUp = exercises.find((e) => e.name === "Assisted pull-up")!;
  assert.equal(pullUp.sets.length, 5);
  assert.deepEqual(pullUp.sets[0], { reps: 5, weight: 20, weightUnit: "lb", durationSeconds: null, distanceMeters: null, restSeconds: 120 });
  assert.equal(pullUp.notes, "Load is assistance · Starting suggestion");
  const plank = exercises.find((e) => e.name === "Plank")!;
  assert.deepEqual(plank.sets[0], { reps: null, weight: null, weightUnit: null, durationSeconds: 40, distanceMeters: null, restSeconds: 45 });
});

test("a run becomes one interval with its distance and minutes", () => {
  const { exercises, intervals } = prescriptionFor(planned("easy_run", { minutes: 26, distanceKm: 4.2 }));
  assert.equal(exercises.length, 0);
  assert.deepEqual({ ...intervals[0], id: "x" }, { id: "x", label: "Easy run", rounds: 1, workSeconds: 1560, restSeconds: null, distanceMeters: 4200 });
});

test("a session started from today's plan item is not counted as planned again", async () => {
  const { runEngine } = await import("../lib/engine/index.ts");
  const { objectiveFact, TEMPLATES } = await import("../lib/engine/objectives.ts");
  const asOf = "2026-10-19T08:00:00.000Z";
  const goal = TEMPLATES.half_marathon({ label: "Half", date: "2027-02-01" });
  const data = (sessions: import("../lib/journal.ts").WorkoutSession[]) => ({ ownerScope: "test", plans: [], proposals: [], symptoms: [], sessions,
    profileFacts: [{ ...objectiveFact(goal, "2026-09-01T00:00:00.000Z"), createdAt: "2026-09-01T00:00:00.000Z" }] });
  const first = runEngine(data([]), asOf).plan.find((s) => STRENGTH_KINDS.has(s.kind))!;
  const day = first.date.slice(0, 10), at = `${day}T18:00:00.000Z`;
  const prescription = prescriptionFor(first);
  const ex = prescription.exercises[0];
  const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: at };
  const done = { id: "done-today", title: KIND_LABELS[first.kind], status: "completed" as const, version: 1, planVersionId: null, scheduledAt: first.date, startedAt: at, completedAt: at,
    timezone: "UTC", provenance, originalPrescription: prescription, revisions: [], actualIntervals: [], createdAt: at,
    actualSets: [1, 2, 3].map((n) => ({ id: `s${n}`, sessionId: "done-today", exerciseId: ex.id, setNumber: n, reps: 10, weight: 45, weightUnit: "lb" as const, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: at })) };
  const after = runEngine(data([done]), `${day}T19:00:00.000Z`, day);
  // The planner plans from today on whatever was done today, so the finished session is still in the plan.
  assert.ok(after.plan.some((s) => s.date === first.date && s.kind === first.kind));
  assert.equal(notStarted(after.plan, [done]).some((s) => s.date === first.date && s.kind === first.kind), false);
});

test("a pinned session starts with the approved prescription and its plan version", async () => {
  const { runEngine } = await import("../lib/engine/index.ts");
  const set = (reps: number | null, weight: number | null, durationSeconds: number | null) => ({ reps, weight, weightUnit: weight === null ? null : "kg" as const, durationSeconds, distanceMeters: null, restSeconds: 90 });
  const program: import("../lib/journal.ts").PlanVersion = {
    id: "p1:v2", planId: "p1", version: 2, name: "Hugo's program", createdAt: "2026-10-10T00:00:00.000Z",
    prescription: { intervals: [], exercises: [
      { id: "squat", name: "Squat", notes: "Pyramid", sets: [set(10, 40, null), set(8, 50, null), set(6, 60, 45)] },
      { id: "plank", name: "Plank", notes: null, sets: [set(null, null, 40), set(null, null, 60)] },
    ] },
  };
  const data = { ownerScope: "test", plans: [program], proposals: [], symptoms: [], sessions: [], profileFacts: [] };
  const pinned = runEngine(data, "2026-10-19T08:00:00.000Z").plan.find((s) => s.pinned)!;
  assert.deepEqual(sessionStart(pinned, data.plans), { planVersionId: "p1:v2", originalPrescription: program.prescription });
  // An engine session has no plan version and keeps the rebuilt prescription.
  const run = planned("easy_run", { minutes: 26, distanceKm: 4.2 });
  assert.equal(sessionStart(run, data.plans).planVersionId, null);
});
