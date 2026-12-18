import assert from "node:assert/strict";
import test from "node:test";

import type { JournalArchive } from "../lib/journal.ts";
import { normalizeWeight, parseJournalAction, parseJournalArchive } from "../lib/validation.ts";

test("weight normalization preserves missingness and converts pounds", () => {
  assert.equal(normalizeWeight(null, null), null);
  assert.equal(normalizeWeight(100, null), null);
  assert.equal(normalizeWeight(100, "lb"), 45.359237);
  assert.equal(normalizeWeight(50, "kg"), 50);
});

test("RPE validation follows its declared scale", () => {
  const set = { id: "set-1", sessionId: "session-1", exerciseId: "squat", setNumber: 1, reps: 5, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: 15, rpeScale: "6-20", notes: null, occurredAt: "2026-09-16T08:00:00Z" };
  assert.equal((parseJournalAction({ action: "logSet", mutationId: "m-rpe", set }) as { set: { rpe: number } }).set.rpe, 15);
  assert.throws(() => parseJournalAction({ action: "logSet", mutationId: "m-low", set: { ...set, rpe: 4 } }), /RPE must match/);
  assert.throws(() => parseJournalAction({ action: "logSet", mutationId: "m-high", set: { ...set, rpe: 15, rpeScale: "0-10" } }), /RPE must match/);
});

test("journal actions reject unknown fields and AI-verified profile claims", () => {
  const baseFact = {
    id: "fact-1",
    field: "bodyWeight",
    value: 100,
    originalValue: 100,
    normalizedValue: 45.359237,
    originalUnit: "lb",
    normalizedUnit: "kg",
    occurredAt: "2026-09-16T08:00:00-07:00",
    timezone: "America/Vancouver",
    provenance: {
      source: "ai",
      kind: "ai_inferred",
      sourceName: "coach",
      externalId: null,
      recordedAt: "2026-09-16T08:00:00-07:00",
    },
    verification: "user_confirmed",
    supersedesId: null,
  };

  assert.throws(
    () => parseJournalAction({ action: "saveProfileFact", mutationId: "m-1", fact: baseFact }),
    /AI-sourced facts cannot be user-confirmed/,
  );
  assert.throws(
    () => parseJournalAction({ action: "saveProfileFact", mutationId: "m-inferred", fact: { ...baseFact, provenance: { ...baseFact.provenance, source: "user" } } }),
    /AI-inferred facts cannot be user-confirmed/,
  );
  assert.throws(() => parseJournalArchive({ schemaVersion: 1, exportedAt: baseFact.occurredAt, plans: [], sessions: [], symptoms: [], proposals: [], profileFacts: [{ ...baseFact, provenance: { ...baseFact.provenance, source: "user" }, createdAt: baseFact.occurredAt }] }), /AI-inferred facts cannot be user-confirmed/);
  assert.throws(
    () => parseJournalAction({ action: "completeSession", mutationId: "m-2", sessionId: "s-1", expectedVersion: 1, completedAt: "2026-09-16T08:00:00Z", surprise: true }),
    /Unrecognized key/,
  );
});

test("archive validation preserves null values and rejects route data", () => {
  const archive = {
    schemaVersion: 1,
    exportedAt: "2026-09-16T08:00:00Z",
    profileFacts: [],
    plans: [],
    sessions: [],
    symptoms: [],
    proposals: [],
  };

  assert.deepEqual(parseJournalArchive(archive), { ...archive, coachResponses: [] });
  assert.throws(() => parseJournalArchive({ ...archive, routes: [{ coordinates: [1, 2] }] }), /Unrecognized key/);
});

test("archive validation rejects children nested under another session", () => {
  const provenance = { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: "2026-09-16T08:00:00Z" };
  const archive = {
    schemaVersion: 1,
    exportedAt: "2026-09-16T08:00:00Z",
    profileFacts: [],
    plans: [],
    symptoms: [],
    proposals: [],
    sessions: [{
      id: "session-1", title: "Workout", status: "planned", version: 1, planVersionId: null,
      scheduledAt: null, startedAt: null, completedAt: null, timezone: "UTC", provenance,
      originalPrescription: { exercises: [], intervals: [] }, createdAt: "2026-09-16T08:00:00Z",
      revisions: [{ id: "revision-1", sessionId: "session-2", version: 2, reason: null, prescription: { exercises: [], intervals: [] }, createdAt: "2026-09-16T08:00:00Z" }],
      actualSets: [], actualIntervals: [],
    }],
  };

  assert.throws(() => parseJournalArchive(archive), /nested sessionId must match its session/);
});

test("archive validation resolves nested parents, plans, and correction targets", () => {
  const timestamp = "2026-09-16T08:00:00Z";
  const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: timestamp };
  const prescription = {
    exercises: [{ id: "row", name: "Row", notes: null, sets: [] }],
    intervals: [{ id: "run", label: "Run", rounds: 1, workSeconds: 60, restSeconds: null, distanceMeters: null }],
  };
  const valid: JournalArchive = {
    schemaVersion: 1, exportedAt: timestamp, profileFacts: [], proposals: [], coachResponses: [],
    plans: [{ id: "plan-version", planId: "plan", version: 1, name: "Plan", prescription, createdAt: timestamp }],
    sessions: [{
      id: "session", title: "Workout", status: "completed", version: 1, planVersionId: "plan-version",
      scheduledAt: null, startedAt: timestamp, completedAt: timestamp, timezone: "UTC", provenance,
      originalPrescription: prescription, revisions: [], createdAt: timestamp,
      actualSets: [{ id: "set", sessionId: "session", exerciseId: "row", setNumber: 1, reps: 8, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: timestamp }],
      actualIntervals: [{ id: "interval", sessionId: "session", intervalId: "run", round: 1, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: timestamp }],
    }],
    symptoms: [{ id: "symptom", name: "Soreness", status: "open", openedAt: timestamp, resolvedAt: null, provenance, events: [{ id: "event", symptomId: "symptom", kind: "opened", severity: 2, notes: null, occurredAt: timestamp, timezone: "UTC" }] }],
  };

  const cases = [
    (archive: typeof valid) => { archive.sessions[0].actualSets[0].sessionId = "other"; },
    (archive: typeof valid) => { archive.sessions[0].actualIntervals[0].sessionId = "other"; },
    (archive: typeof valid) => { archive.sessions[0].planVersionId = "missing"; },
    (archive: typeof valid) => { archive.symptoms[0].events[0].symptomId = "other"; },
    (archive: typeof valid) => { archive.sessions[0].actualSets[0].supersedesId = "missing"; },
  ];

  for (const mutate of cases) {
    const archive = structuredClone(valid);
    mutate(archive);
    assert.throws(() => parseJournalArchive(archive), /archive relationship is invalid/);
  }
});

test("archive validation rejects duplicate database and dedupe keys before commit", () => {
  const timestamp = "2026-09-16T08:00:00Z";
  const provenance = { source: "import" as const, kind: "measured" as const, sourceName: "watch", externalId: "external-1", recordedAt: timestamp };
  const prescription = { exercises: [{ id: "row", name: "Row", notes: null, sets: [] }], intervals: [] };
  const base: JournalArchive = {
    schemaVersion: 1, exportedAt: timestamp, coachResponses: [], symptoms: [], proposals: [],
    profileFacts: [{ id: "fact", field: "weight", value: 70, originalValue: 70, normalizedValue: 70, originalUnit: "kg", normalizedUnit: "kg", occurredAt: timestamp, timezone: "UTC", provenance, verification: "unverified", supersedesId: null, createdAt: timestamp }],
    plans: [{ id: "plan-version", planId: "plan", version: 1, name: "Plan", prescription, createdAt: timestamp }],
    sessions: [{ id: "session", title: "Workout", status: "completed", version: 2, planVersionId: "plan-version", scheduledAt: null, startedAt: timestamp, completedAt: timestamp, timezone: "UTC", provenance: { ...provenance, externalId: "session-external" }, originalPrescription: prescription, createdAt: timestamp,
      revisions: [{ id: "revision", sessionId: "session", version: 2, reason: null, prescription, createdAt: timestamp }],
      actualSets: [{ id: "set", sessionId: "session", exerciseId: "row", setNumber: 1, reps: 8, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: timestamp }], actualIntervals: [] }],
  };
  const cases: Array<(archive: JournalArchive) => void> = [
    (archive) => archive.profileFacts.push({ ...archive.profileFacts[0] }),
    (archive) => archive.profileFacts.push({ ...archive.profileFacts[0], id: "fact-2" }),
    (archive) => archive.plans.push({ ...archive.plans[0], id: "plan-version-2" }),
    (archive) => archive.sessions[0].revisions.push({ ...archive.sessions[0].revisions[0], id: "revision-2" }),
    (archive) => archive.sessions[0].actualSets.push({ ...archive.sessions[0].actualSets[0], id: "set-2" }),
  ];
  for (const mutate of cases) {
    const archive = structuredClone(base);
    mutate(archive);
    assert.throws(() => parseJournalArchive(archive), /duplicate archive key/);
  }
});


test("targeted deletion actions require only their own nonempty identifiers", () => {
  const actions = [
    { action: "deleteProfileFact", factId: "fact" },
    { action: "deleteSet", sessionId: "session", setId: "set" },
    { action: "deleteInterval", sessionId: "session", intervalId: "interval" },
    { action: "deleteExerciseLogs", sessionId: "session", exerciseId: "row" },
    { action: "deleteSession", sessionId: "session" },
  ];
  for (const action of actions) {
    const input = { ...action, mutationId: "delete" };
    assert.deepEqual(parseJournalAction(input), input);
    assert.throws(() => parseJournalAction({ ...input, surprise: true }), /Unrecognized key/);
    for (const key of Object.keys(input).filter((key) => key !== "action")) {
      assert.throws(() => parseJournalAction({ ...input, [key]: " " }));
      const missing = { ...input } as Record<string, unknown>;
      delete missing[key];
      assert.throws(() => parseJournalAction(missing));
    }
  }
});
