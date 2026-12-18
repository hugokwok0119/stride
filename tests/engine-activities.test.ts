import assert from "node:assert/strict";
import test from "node:test";

import { toActivities } from "../lib/engine/activities.ts";
import type { ActualInterval, ActualSet, WorkoutSession } from "../lib/journal.ts";

const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: "2026-10-01T08:00:00.000Z" };

function session(overrides: Partial<WorkoutSession>): WorkoutSession {
  return {
    id: "s1", title: "Run", status: "completed", version: 1, planVersionId: null, scheduledAt: null,
    startedAt: "2026-10-01T07:00:00.000Z", completedAt: "2026-10-01T08:00:00.000Z", timezone: "UTC", provenance,
    originalPrescription: { exercises: [], intervals: [] }, revisions: [], actualSets: [], actualIntervals: [],
    createdAt: "2026-10-01T07:00:00.000Z", ...overrides,
  };
}

function interval(overrides: Partial<ActualInterval>): ActualInterval {
  return {
    id: "i1", sessionId: "s1", intervalId: "summary", round: 1, durationSeconds: null, distanceMeters: null,
    completed: true, notes: null, occurredAt: "2026-10-01T07:00:00.000Z", ...overrides,
  };
}

function set(overrides: Partial<ActualSet>): ActualSet {
  return {
    id: "set1", sessionId: "s1", exerciseId: "e1", setNumber: 1, reps: null, weight: null, weightUnit: null,
    durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: "2026-10-01T07:00:00.000Z", ...overrides,
  };
}

test("maps an imported run summary to a run activity", () => {
  const [activity] = toActivities([session({ actualIntervals: [interval({ durationSeconds: 1750, distanceMeters: 5000, heartRateBpm: 140, elevationGainMeters: 30 })] })]);
  assert.equal(activity.kind, "run");
  assert.equal(activity.durationSeconds, 1750);
  assert.equal(activity.distanceMeters, 5000);
  assert.equal(activity.avgHeartRate, 140);
  assert.equal(activity.elevationGainMeters, 30);
  assert.equal(activity.date, "2026-10-01T07:00:00.000Z");
});

test("keeps missing heart rate as null", () => {
  const [activity] = toActivities([session({ title: "Hiking", actualIntervals: [interval({ durationSeconds: 3600, distanceMeters: 8000 })] })]);
  assert.equal(activity.kind, "hike");
  assert.equal(activity.avgHeartRate, null);
  assert.equal(activity.maxHeartRate, null);
  assert.equal(activity.elevationGainMeters, null);
});

test("ignores planned and in-progress sessions", () => {
  const activities = toActivities([
    session({ id: "late", startedAt: "2026-10-03T07:00:00.000Z" }),
    session({ id: "planned", status: "planned", startedAt: null }),
    session({ id: "active", status: "in_progress" }),
    session({ id: "early", startedAt: "2026-10-02T07:00:00.000Z" }),
  ]);
  assert.deepEqual(activities.map((activity) => activity.id), ["early", "late"]);
});

test("maps logged sets to calisthenics sets with muscle groups", () => {
  const [activity] = toActivities([session({
    title: "Evening session",
    originalPrescription: { exercises: [
      { id: "e1", name: "Pull-up", notes: null, sets: [] },
      { id: "e2", name: "Chest-to-wall handstand", notes: null, sets: [] },
    ], intervals: [] },
    actualSets: [
      set({ reps: 5 }),
      set({ id: "set1b", reps: 6, supersedesId: "set1" }),
      set({ id: "set2", exerciseId: "e2", durationSeconds: 30 }),
    ],
  })]);
  assert.equal(activity.kind, "strength");
  assert.deepEqual(activity.sets, [
    { exercise: "pull-up", reps: 6, holdSeconds: null, stage: null, groups: ["pull"], loadLb: null },
    { exercise: "chest-to-wall handstand", reps: null, holdSeconds: 30, stage: 2, groups: ["push"], loadLb: null },
  ]);
});

test("reads max heart rate from intervals", () => {
  const [activity] = toActivities([session({ actualIntervals: [
    interval({ maxHeartRateBpm: 171 }),
    interval({ id: "i2", round: 2, maxHeartRateBpm: 182 }),
    interval({ id: "i3", round: 3 }),
  ] })]);
  assert.equal(activity.maxHeartRate, 182);
});

test("narrow push-up is push, not pull", () => {
  const [activity] = toActivities([session({ title: "Evening session", actualSets: [set({ exerciseId: " Narrow Push-up ", reps: 10 })] })]);
  assert.deepEqual(activity.sets, [{ exercise: "narrow push-up", reps: 10, holdSeconds: null, stage: null, groups: ["push"], loadLb: null }]);
});

test("maps set weight to pounds, rounded to 0.5", () => {
  const [activity] = toActivities([session({ title: "Evening session", actualSets: [
    set({ reps: 10, weight: 20, weightUnit: "kg" }),
    set({ id: "set2", reps: 10, weight: 45, weightUnit: "lb" }),
    set({ id: "set3", reps: 10 }),
    set({ id: "set4", reps: 10, weight: 20 }),
  ] })]);
  assert.deepEqual(activity.sets.map((s) => s.loadLb), [44, 45, null, null]);
});
