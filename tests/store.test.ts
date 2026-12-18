import assert from "node:assert/strict";
import test from "node:test";

import type { JournalAction, JournalArchive, PrescriptionSnapshot } from "../lib/journal.ts";
import { applyJournalAction, bootstrapJournal, exportJournal, getRecentCoachHistory, saveCoachResponse } from "../lib/store.ts";
import { normalizeStravaCsv } from "../lib/strava-import.ts";
import { TestD1 } from "./test-d1.ts";

const emptyPrescription: PrescriptionSnapshot = { exercises: [], intervals: [] };
const now = "2026-09-16T15:00:00Z";

function factAction(id: string, mutationId: string, overrides: Record<string, unknown> = {}): Extract<JournalAction, { action: "saveProfileFact" }> {
  return {
    action: "saveProfileFact",
    mutationId,
    fact: {
      id,
      field: "bodyWeight",
      value: 100,
      originalValue: 100,
      normalizedValue: 45.359237,
      originalUnit: "lb",
      normalizedUnit: "kg",
      occurredAt: now,
      timezone: "America/Vancouver",
      provenance: { source: "user", kind: "measured", sourceName: null, externalId: null, recordedAt: now },
      verification: "user_confirmed",
      supersedesId: null,
      ...overrides,
    },
  } as Extract<JournalAction, { action: "saveProfileFact" }>;
}

test("all reads and correction lineage stay inside owner scope", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner-a", factAction("fact-a", "m-a"));
  await applyJournalAction(db as unknown as D1Database, "owner-b", factAction("fact-b", "m-b"));
  await applyJournalAction(db as unknown as D1Database, "owner-a", factAction("fact-a2", "m-a2", { supersedesId: "fact-a", value: 101 }));

  const ownerA = await bootstrapJournal(db as unknown as D1Database, "owner-a");
  const ownerB = await bootstrapJournal(db as unknown as D1Database, "owner-b");
  assert.deepEqual(ownerA.profileFacts.map((fact) => fact.id), ["fact-a", "fact-a2"]);
  assert.deepEqual(ownerB.profileFacts.map((fact) => fact.id), ["fact-b"]);
  await assert.rejects(
    applyJournalAction(db as unknown as D1Database, "owner-b", factAction("fact-b2", "m-b2", { supersedesId: "fact-a" })),
    /superseded fact was not found/,
  );
});

test("store never upgrades AI-inferred facts through user-attributed source metadata", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner", factAction("inferred", "inferred-write", {
    provenance: { source: "user", kind: "ai_inferred", sourceName: "copied coach note", externalId: null, recordedAt: now },
    verification: "user_confirmed",
  }));
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts[0].verification, "ai_inferred");
});

test("mutation IDs replay identical writes and reject changed payloads", async () => {
  const db = new TestD1();
  const first = factAction("fact-1", "same-id");
  assert.deepEqual(await applyJournalAction(db as unknown as D1Database, "owner", first), await applyJournalAction(db as unknown as D1Database, "owner", first));
  await assert.rejects(
    applyJournalAction(db as unknown as D1Database, "owner", factAction("fact-2", "same-id")),
    /mutation ID was already used with different data/,
  );
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts.length, 1);
});

test("mutation receipt rolls back with a failed domain write and races replay", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner", factAction("fact", "seed"));
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", factAction("fact", "retryable")));
  await applyJournalAction(db as unknown as D1Database, "owner", factAction("fact-2", "retryable"));

  const raced = factAction("fact-race", "race");
  const [one, two] = await Promise.all([
    applyJournalAction(db as unknown as D1Database, "owner", raced),
    applyJournalAction(db as unknown as D1Database, "owner", raced),
  ]);
  assert.deepEqual(one, two);
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts.length, 3);
});

test("database constraints reject cross-owner child records", () => {
  const db = new TestD1();
  db.database.prepare("INSERT INTO sessions (owner_id,id,title,status,version,timezone,provenance_json,source_kind,original_prescription_json) VALUES (?,?,?,?,?,?,?,?,?)").run("owner-a", "session", "A", "planned", 1, "UTC", "{}", "user", JSON.stringify(emptyPrescription));
  assert.throws(() => db.database.prepare("INSERT INTO actual_sets (owner_id,id,session_id,exercise_id,set_number,payload_json,occurred_at) VALUES (?,?,?,?,?,?,?)").run("owner-b", "set", "session", "squat", 1, "{}", now), /FOREIGN KEY constraint failed/);
});

test("session originals remain immutable while revisions and missing actuals append", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner", {
    action: "createSession", mutationId: "m-session", session: {
      id: "session-1", title: "Strength", status: "planned", version: 1, planVersionId: null,
      scheduledAt: null, startedAt: null, completedAt: null, timezone: "America/Vancouver",
      provenance: { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: now },
      originalPrescription: emptyPrescription,
    },
  });
  const changed = { exercises: [{ id: "squat", name: "Squat", notes: null, sets: [{ reps: 5, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, restSeconds: null }] }], intervals: [] };
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "reviseSession", mutationId: "m-revise", sessionId: "session-1", expectedVersion: 1, reason: "Add squat", prescription: changed });
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "m-set", set: { id: "set-1", sessionId: "session-1", exerciseId: "squat", setNumber: 1, reps: null, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: now } });

  const session = (await bootstrapJournal(db as unknown as D1Database, "owner")).sessions[0];
  assert.deepEqual(session.originalPrescription, emptyPrescription);
  assert.deepEqual(session.revisions[0].prescription, changed);
  assert.equal(session.actualSets[0].reps, null);
  assert.equal(session.version, 2);

  await applyJournalAction(db as unknown as D1Database, "owner", { action: "completeSession", mutationId: "m-complete", sessionId: "session-1", expectedVersion: 2, completedAt: now });
  const correction = { id: "set-2", sessionId: "session-1", exerciseId: "squat", setNumber: 1, reps: 5, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: now };
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "m-late", set: correction }), /completed sessions only accept explicit corrections/);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "m-correction", set: { ...correction, supersedesId: "set-1" } });
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).sessions[0].actualSets.length, 2);
});

test("actual slots reject duplicate base logs and correction branches", async () => {
  const db = new TestD1();
  const prescription: PrescriptionSnapshot = { exercises: [{ id: "squat", name: "Squat", notes: null, sets: [] }], intervals: [{ id: "run", label: "Run", rounds: 1, workSeconds: 60, restSeconds: null, distanceMeters: null }] };
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "createSession", mutationId: "slot-session", session: { id: "session", title: "Slots", status: "in_progress", version: 1, planVersionId: null, scheduledAt: null, startedAt: now, completedAt: null, timezone: "UTC", provenance: { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: now }, originalPrescription: prescription } });
  const baseSet = { id: "set-1", sessionId: "session", exerciseId: "squat", setNumber: 1, reps: 5, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: now };
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "slot-set-1", set: baseSet });
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "slot-set-duplicate", set: { ...baseSet, id: "set-2" } }), /UNIQUE constraint failed/);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "slot-set-correction", set: { ...baseSet, id: "set-3", reps: 6, supersedesId: "set-1" } });
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "slot-set-branch", set: { ...baseSet, id: "set-4", reps: 7, supersedesId: "set-1" } }), /UNIQUE constraint failed/);
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logSet", mutationId: "slot-set-moved", set: { ...baseSet, id: "set-5", setNumber: 2, supersedesId: "set-3" } }), /same actual slot/);

  const baseInterval = { id: "interval-1", sessionId: "session", intervalId: "run", round: 1, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: now };
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logInterval", mutationId: "slot-interval-1", interval: baseInterval });
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logInterval", mutationId: "slot-interval-duplicate", interval: { ...baseInterval, id: "interval-2" } }), /UNIQUE constraint failed/);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "logInterval", mutationId: "slot-interval-correction", interval: { ...baseInterval, id: "interval-3", durationSeconds: 62, supersedesId: "interval-1" } });
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "logInterval", mutationId: "slot-interval-branch", interval: { ...baseInterval, id: "interval-4", durationSeconds: 63, supersedesId: "interval-1" } }), /UNIQUE constraint failed/);
});

test("re-importing the same Strava CSV flags every session as a duplicate", async () => {
  const db = new TestD1();
  const csv = "Activity ID,Activity Date,Activity Type,Elapsed Time,Moving Time,Distance\n42,\"Jan 1, 2020, 6:00:00 AM\",Run,1800,1750,5000.0\n";
  const first = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewImport", mutationId: "strava-1", archive: normalizeStravaCsv(csv).archive }) as { previewId: string; duplicateExternalIds: string[] };
  assert.deepEqual(first.duplicateExternalIds, []);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "commitImport", mutationId: "strava-commit-1", previewId: first.previewId });
  const second = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewImport", mutationId: "strava-2", archive: normalizeStravaCsv(csv).archive }) as { previewId: string; duplicateExternalIds: string[] };
  assert.deepEqual(second.duplicateExternalIds, ["session:import:Strava export:42"]);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "commitImport", mutationId: "strava-commit-2", previewId: second.previewId });
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).sessions.length, 1);
});

test("import preview detects external duplicates and commit skips them", async () => {
  const db = new TestD1();
  const importedFact = factAction("fact-existing", "seed", { provenance: { source: "import", kind: "measured", sourceName: "watch", externalId: "watch-1", recordedAt: now } });
  await applyJournalAction(db as unknown as D1Database, "owner", importedFact);
  const existing = (await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts[0];
  const archive: JournalArchive = { schemaVersion: 1, exportedAt: now, profileFacts: [{ ...existing, id: "fact-copy" }], plans: [], sessions: [], symptoms: [], proposals: [], coachResponses: [] };

  const preview = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewImport", mutationId: "preview", archive }) as { previewId: string; duplicateExternalIds: string[] };
  assert.deepEqual(preview.duplicateExternalIds, ["profile:import:watch:watch-1"]);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "commitImport", mutationId: "commit", previewId: preview.previewId });
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts.length, 1);

  const otherSource: JournalArchive = { ...archive, profileFacts: [{ ...archive.profileFacts[0], id: "fact-other-source", provenance: { ...archive.profileFacts[0].provenance, sourceName: "treadmill" } }] };
  const otherPreview = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewImport", mutationId: "preview-other-source", archive: otherSource }) as { previewId: string; duplicateExternalIds: string[] };
  assert.deepEqual(otherPreview.duplicateExternalIds, []);
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "commitImport", mutationId: "commit-other-source", previewId: otherPreview.previewId });
  assert.equal((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts.length, 2);
});

test("proposal approval rejects stale plan versions", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "savePlanVersion", mutationId: "plan-1", plan: { id: "pv-1", planId: "plan", version: 1, name: "Plan", prescription: emptyPrescription } });
  await saveCoachResponse(db as unknown as D1Database, "owner", { id: "response-1", prompt: "Adjust", response: "Proposal", citations: [], proposals: [{ id: "proposal-1", planVersionId: "pv-1", expectedVersion: 1, before: emptyPrescription, after: emptyPrescription, rationale: "More rest" }] });
  await applyJournalAction(db as unknown as D1Database, "owner", { action: "savePlanVersion", mutationId: "plan-2", plan: { id: "pv-2", planId: "plan", version: 2, name: "Plan", prescription: emptyPrescription } });

  await assert.rejects(
    applyJournalAction(db as unknown as D1Database, "owner", { action: "approveProposal", mutationId: "approve", proposalId: "proposal-1", expectedVersion: 1 }),
    /plan changed since this proposal was created/,
  );
});

test("JSON restore round-trips nested journal records into an empty owner", async () => {
  const source = new TestD1();
  const prescription: PrescriptionSnapshot = {
    exercises: [{ id: "row", name: "Row", notes: null, sets: [{ reps: 8, weight: 20, weightUnit: "kg", durationSeconds: null, distanceMeters: null, restSeconds: 60 }] }],
    intervals: [{ id: "run", label: "Run", rounds: 2, workSeconds: 60, restSeconds: 30, distanceMeters: null }],
  };
  const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: now };
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "savePlanVersion", mutationId: "r-plan", plan: { id: "pv", planId: "plan", version: 1, name: "Mixed", prescription } });
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "createSession", mutationId: "r-session", session: { id: "session", title: "Mixed", status: "in_progress", version: 1, planVersionId: "pv", scheduledAt: null, startedAt: now, completedAt: null, timezone: "America/Vancouver", provenance, originalPrescription: prescription } });
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "reviseSession", mutationId: "r-revision", sessionId: "session", expectedVersion: 1, reason: "same snapshot", prescription });
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "logSet", mutationId: "r-set", set: { id: "set", sessionId: "session", exerciseId: "row", setNumber: 1, reps: 8, weight: 20, weightUnit: "kg", durationSeconds: null, distanceMeters: null, rpe: 7, notes: null, occurredAt: now } });
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "logInterval", mutationId: "r-interval", interval: { id: "interval", sessionId: "session", intervalId: "run", round: 1, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: now } });
  await applyJournalAction(source as unknown as D1Database, "owner", { action: "recordSymptom", mutationId: "r-symptom", symptomId: "symptom", name: "Knee soreness", provenance, event: { id: "event", symptomId: "symptom", kind: "opened", severity: 3, notes: null, occurredAt: now, timezone: "America/Vancouver" } });
  await saveCoachResponse(source as unknown as D1Database, "owner", { id: "coach", prompt: "Adjust", response: "Proposal", citations: ["session"], proposals: [{ id: "proposal", planVersionId: "pv", expectedVersion: 1, before: prescription, after: prescription, rationale: "Recover" }] });
  const archive = await exportJournal(source as unknown as D1Database, "owner");
  assert.equal(archive.coachResponses?.length, 1);

  const target = new TestD1();
  const preview = await applyJournalAction(target as unknown as D1Database, "owner", { action: "previewRestore", mutationId: "restore-preview", archive }) as { previewId: string; issues: unknown[] };
  assert.deepEqual(preview.issues, []);
  await applyJournalAction(target as unknown as D1Database, "owner", { action: "commitRestore", mutationId: "restore-commit", previewId: preview.previewId });
  const restored = await exportJournal(target as unknown as D1Database, "owner");
  assert.deepEqual({ ...restored, exportedAt: archive.exportedAt }, archive);
  assert.deepEqual(await getRecentCoachHistory(target as unknown as D1Database, "owner"), await getRecentCoachHistory(source as unknown as D1Database, "owner"));
});

test("restore commit rejects a preview that reported a non-empty journal", async () => {
  const db = new TestD1();
  await applyJournalAction(db as unknown as D1Database, "owner", factAction("existing", "existing-write"));
  const archive: JournalArchive = { schemaVersion: 1, exportedAt: now, profileFacts: [], plans: [], sessions: [], symptoms: [], proposals: [], coachResponses: [] };
  const preview = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewRestore", mutationId: "bad-preview", archive }) as { previewId: string; issues: unknown[] };
  assert.equal(preview.issues.length, 1);

  await assert.rejects(
    applyJournalAction(db as unknown as D1Database, "owner", { action: "commitRestore", mutationId: "bad-commit", previewId: preview.previewId }),
    /restore requires an empty journal/,
  );
  assert.deepEqual((await bootstrapJournal(db as unknown as D1Database, "owner")).profileFacts.map((fact) => fact.id), ["existing"]);
});

test("restore treats coach-only history as existing journal data", async () => {
  const db = new TestD1();
  await saveCoachResponse(db as unknown as D1Database, "owner", { id: "coach-only", prompt: "Question", response: "Answer", citations: [], proposals: [] });
  const archive: JournalArchive = { schemaVersion: 1, exportedAt: now, profileFacts: [], plans: [], sessions: [], symptoms: [], proposals: [], coachResponses: [] };
  const preview = await applyJournalAction(db as unknown as D1Database, "owner", { action: "previewRestore", mutationId: "coach-preview", archive }) as { previewId: string; issues: unknown[] };
  assert.equal(preview.issues.length, 1);
  await assert.rejects(applyJournalAction(db as unknown as D1Database, "owner", { action: "commitRestore", mutationId: "coach-commit", previewId: preview.previewId }), /restore requires an empty journal/);
});

test("restore commit atomically rejects data added after an empty preview", async () => {
  const source = new TestD1();
  await applyJournalAction(source as unknown as D1Database, "owner", factAction("from-archive", "source-write"));
  const archive = await exportJournal(source as unknown as D1Database, "owner");
  const target = new TestD1();
  const preview = await applyJournalAction(target as unknown as D1Database, "owner", { action: "previewRestore", mutationId: "clean-preview", archive }) as { previewId: string; issues: unknown[] };
  assert.deepEqual(preview.issues, []);
  target.beforeBatch = () => {
    const fact = factAction("concurrent", "unused").fact;
    target.database.prepare("INSERT INTO profile_facts (owner_id,id,field,value_json,original_value_json,normalized_value_json,original_unit,normalized_unit,occurred_at,timezone,provenance_json,source_kind,external_id,verification,supersedes_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("owner", fact.id, fact.field, JSON.stringify(fact.value), JSON.stringify(fact.originalValue), JSON.stringify(fact.normalizedValue), fact.originalUnit, fact.normalizedUnit, fact.occurredAt, fact.timezone, JSON.stringify(fact.provenance), fact.provenance.source, fact.provenance.externalId, fact.verification, fact.supersedesId, now);
  };

  await assert.rejects(
    applyJournalAction(target as unknown as D1Database, "owner", { action: "commitRestore", mutationId: "raced-commit", previewId: preview.previewId }),
    /restore requires an empty journal/,
  );
  assert.deepEqual((await bootstrapJournal(target as unknown as D1Database, "owner")).profileFacts.map((fact) => fact.id), ["concurrent"]);
});


async function deletionFixture() {
  const db = new TestD1();
  const database = db as unknown as D1Database;
  const prescription: PrescriptionSnapshot = {
    exercises: ["row", "squat"].map((id) => ({ id, name: id, notes: null, sets: [] })),
    intervals: [{ id: "run", label: "Run", rounds: 2, workSeconds: 60, restSeconds: null, distanceMeters: null }],
  };
  const write = (owner: string, action: JournalAction) => applyJournalAction(database, owner, action);
  for (const owner of ["owner", "other"]) {
    await write(owner, { action: "savePlanVersion", mutationId: "plan", plan: { id: "plan", planId: "plan", version: 1, name: "Plan", prescription } });
    for (const sessionId of ["session", "sibling"]) {
      await write(owner, { action: "createSession", mutationId: sessionId, session: { id: sessionId, title: sessionId, status: "in_progress", version: 1, planVersionId: "plan", scheduledAt: null, startedAt: now, completedAt: null, timezone: "UTC", provenance: { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: now }, originalPrescription: prescription } });
    }
    for (const [id, parent] of [["fact", null], ["fact-edit", "fact"], ["fact-final", "fact-edit"], ["unrelated", null]] as const) {
      await write(owner, factAction(id, id, { supersedesId: parent }));
    }
    for (const [id, exerciseId, setNumber, parent] of [["set", "row", 1, null], ["set-edit", "row", 1, "set"], ["set-final", "row", 1, "set-edit"], ["set-two", "row", 2, null], ["squat", "squat", 1, null]] as const) {
      await write(owner, { action: "logSet", mutationId: id, set: { id, sessionId: "session", exerciseId, setNumber, reps: 8, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, rpe: null, notes: null, occurredAt: now, supersedesId: parent } });
    }
    for (const [id, round, parent] of [["interval", 1, null], ["interval-edit", 1, "interval"], ["interval-final", 1, "interval-edit"], ["interval-two", 2, null]] as const) {
      await write(owner, { action: "logInterval", mutationId: id, interval: { id, sessionId: "session", intervalId: "run", round, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: now, supersedesId: parent } });
    }
    await write(owner, { action: "reviseSession", mutationId: "revision", sessionId: "session", expectedVersion: 1, reason: "Keep snapshot", prescription });
  }
  return { db, database, write };
}

for (const [action, target, expected] of [
  ["deleteProfileFact", { factId: "fact-edit" }, ["unrelated"]],
  ["deleteSet", { sessionId: "session", setId: "set-edit" }, ["set-two", "squat"]],
  ["deleteInterval", { sessionId: "session", intervalId: "interval-edit" }, ["interval-two"]],
] as const) {
  test(`${action} removes ancestors and descendants, replays safely, and preserves siblings and owners`, async () => {
    const { database, write } = await deletionFixture();
    const beforeOther = await bootstrapJournal(database, "other");
    const deletion = { action, mutationId: "deletion", ...target } as JournalAction;
    const result = await write("owner", deletion);
    assert.deepEqual(await write("owner", deletion), result);
    const after = await bootstrapJournal(database, "owner");
    const session = after.sessions.find(({ id }) => id === "session")!;
    const remaining = action === "deleteProfileFact" ? after.profileFacts : action === "deleteSet" ? session.actualSets : session.actualIntervals;
    assert.deepEqual(remaining.map(({ id }) => id).sort(), [...expected].sort());
    assert.deepEqual(await bootstrapJournal(database, "other"), beforeOther);
    assert.equal(after.sessions.length, 2);
    assert.equal(after.plans.length, 1);
    await assert.rejects(write("owner", { ...deletion, mutationId: "missing" }), /not found/);
    await assert.rejects(write("owner", { ...deletion, ...(action === "deleteProfileFact" ? { factId: "unrelated" } : action === "deleteSet" ? { setId: "set-two" } : { intervalId: "interval-two" }) } as JournalAction), /mutation ID/);
  });
}

test("actual deletion rejects another session, missing IDs, and another owner's records", async () => {
  const { database, write } = await deletionFixture();
  const before = await bootstrapJournal(database, "owner");
  for (const action of [
    { action: "deleteSet", sessionId: "sibling", setId: "set" },
    { action: "deleteInterval", sessionId: "sibling", intervalId: "interval" },
    { action: "deleteExerciseLogs", sessionId: "sibling", exerciseId: "row" },
    { action: "deleteProfileFact", factId: "missing" },
    { action: "deleteSession", sessionId: "missing" },
    { action: "deleteExerciseLogs", sessionId: "session", exerciseId: "missing" },
  ]) await assert.rejects(write("owner", { ...action, mutationId: crypto.randomUUID() } as JournalAction), /not found/);
  for (const action of [
    { action: "deleteSet", sessionId: "session", setId: "set" },
    { action: "deleteInterval", sessionId: "session", intervalId: "interval" },
    { action: "deleteExerciseLogs", sessionId: "session", exerciseId: "row" },
    { action: "deleteProfileFact", factId: "fact" },
    { action: "deleteSession", sessionId: "session" },
  ]) await assert.rejects(write("stranger", { ...action, mutationId: crypto.randomUUID() } as JournalAction), /not found/);
  assert.deepEqual(await bootstrapJournal(database, "owner"), before);
});

test("exercise deletion clears every logged set and edit while retaining prescription and other logs", async () => {
  const { database, write } = await deletionFixture();
  const before = await bootstrapJournal(database, "owner");
  const deletion = { action: "deleteExerciseLogs", mutationId: "delete-row", sessionId: "session", exerciseId: "row" } as const;
  const result = await write("owner", deletion);
  assert.deepEqual(await write("owner", deletion), result);
  const after = await bootstrapJournal(database, "owner");
  const session = after.sessions.find(({ id }) => id === "session")!;
  assert.deepEqual(session.actualSets.map(({ id }) => id), ["squat"]);
  const original = before.sessions.find(({ id }) => id === "session")!;
  assert.deepEqual(session.originalPrescription, original.originalPrescription);
  assert.deepEqual(session.revisions, original.revisions);
  assert.deepEqual(session.actualIntervals, original.actualIntervals);
  assert.deepEqual(after.profileFacts, before.profileFacts);
  assert.equal((await bootstrapJournal(database, "other")).sessions.find(({ id }) => id === "session")!.actualSets.length, 5);
});

test("session deletion cascades logs and revisions but preserves the saved program and other sessions", async () => {
  const { db, database, write } = await deletionFixture();
  const beforeOther = await bootstrapJournal(database, "other");
  const deletion = { action: "deleteSession", mutationId: "delete-session", sessionId: "session" } as const;
  const result = await write("owner", deletion);
  assert.deepEqual(await write("owner", deletion), result);
  const after = await bootstrapJournal(database, "owner");
  assert.deepEqual(after.sessions.map(({ id }) => id), ["sibling"]);
  assert.equal(after.plans.length, 1);
  for (const table of ["actual_sets", "actual_intervals", "session_revisions"]) assert.equal(db.database.prepare(`SELECT count(*) n FROM ${table} WHERE owner_id = ? AND session_id = ?`).get("owner", "session")!.n, 0);
  assert.equal(db.database.prepare("SELECT count(*) n FROM version_claims WHERE owner_id = ? AND entity = 'session' AND id = ?").get("owner", "session")!.n, 0);
  assert.deepEqual(await bootstrapJournal(database, "other"), beforeOther);
});


test("lineage deletion includes an edit arriving between preparation and atomic batch", async () => {
  const { db, database, write } = await deletionFixture();
  db.beforeBatch = () => {
    db.database.prepare("INSERT INTO profile_facts SELECT owner_id,'raced-edit',field,value_json,original_value_json,normalized_value_json,original_unit,normalized_unit,occurred_at,timezone,provenance_json,source_kind,NULL,verification,'fact-final',created_at,source_name FROM profile_facts WHERE owner_id='owner' AND id='fact-final'").run();
  };
  await write("owner", { action: "deleteProfileFact", mutationId: "race-delete", factId: "fact" });
  assert.deepEqual((await bootstrapJournal(database, "owner")).profileFacts.map(({ id }) => id), ["unrelated"]);
});


for (const kind of ["fact", "set", "interval"] as const) {
  test(`${kind} edit cannot recreate a lineage deleted after its initial lookup`, async () => {
    const { db, database, write } = await deletionFixture();
    const before = await bootstrapJournal(database, "owner");
    const session = before.sessions.find(({ id }) => id === "session")!;
    const action: JournalAction = kind === "fact" ? factAction("late-fact", "late-edit", { supersedesId: "fact-final" })
      : kind === "set" ? { action: "logSet", mutationId: "late-edit", set: { ...session.actualSets.find(({ id }) => id === "set-final")!, id: "late-set", supersedesId: "set-final" } }
      : { action: "logInterval", mutationId: "late-edit", interval: { ...session.actualIntervals.find(({ id }) => id === "interval-final")!, id: "late-interval", supersedesId: "interval-final" } };
    const table = kind === "fact" ? "profile_facts" : kind === "set" ? "actual_sets" : "actual_intervals";
    db.beforeBatch = () => { db.database.prepare(`DELETE FROM ${table} WHERE owner_id = ?`).run("owner"); };
    await assert.rejects(write("owner", action), /edited entry.*deleted/);
    assert.equal(db.database.prepare(`SELECT count(*) n FROM ${table} WHERE owner_id = ?`).get("owner")!.n, 0);
    assert.equal(db.database.prepare("SELECT count(*) n FROM mutations WHERE owner_id = ? AND id = ?").get("owner", "late-edit")!.n, 0);
  });
}


test("a changed profile retry cannot duplicate a fact already saved before its response was lost", async () => {
  const db = new TestD1();
  const database = db as unknown as D1Database;
  await applyJournalAction(database, "owner", factAction("same-fact", "lost-response"));
  await assert.rejects(applyJournalAction(database, "owner", factAction("same-fact", "changed-retry", { value: 105 })), /may already be saved.*Reload/);
  assert.equal((await bootstrapJournal(database, "owner")).profileFacts.length, 1);
});


for (const raced of [false, true]) {
  test(`profile edits reject a superseded target${raced ? " when its child arrives before the batch" : ""}`, async () => {
    const db = new TestD1();
    const database = db as unknown as D1Database;
    await applyJournalAction(database, "owner", factAction("base", "base"));
    if (raced) db.beforeBatch = () => {
      db.database.prepare("INSERT INTO profile_facts SELECT owner_id,'first-edit',field,value_json,original_value_json,normalized_value_json,original_unit,normalized_unit,occurred_at,timezone,provenance_json,source_kind,NULL,verification,'base',created_at,source_name FROM profile_facts WHERE owner_id='owner' AND id='base'").run();
    };
    else await applyJournalAction(database, "owner", factAction("first-edit", "first-edit", { supersedesId: "base" }));
    await assert.rejects(applyJournalAction(database, "owner", factAction("stale-edit", "stale-edit", { supersedesId: "base" })), /edited entry changed or was deleted.*reload/);
    assert.equal((await bootstrapJournal(database, "owner")).profileFacts.length, 2);
  });
}

test("delete-all clears cached Gemini answers and unlinks AI call rows without resetting the daily count", async () => {
  const db = new TestD1();
  const d1 = db as unknown as D1Database;
  const at = "2026-11-01T12:00:00.000Z";
  await d1.prepare("INSERT INTO ai_cache (key, purpose, response_json, created_at) VALUES (?, 'coach', ?, ?)").bind("cache-key", JSON.stringify({ answer: "Knee discomfort noted" }), at).run();
  for (const [id, owner] of [["call-a", "owner"], ["call-b", "other-owner"]]) {
    await d1.prepare("INSERT INTO ai_calls (id, day, owner_id, purpose, model, outcome, created_at) VALUES (?, '2026-11-01', ?, 'coach', 'm', 'ok', ?)").bind(id, owner, at).run();
  }

  await applyJournalAction(d1, "owner", { action: "deleteAll", mutationId: "delete-all", confirmation: "DELETE MY JOURNAL" });

  assert.equal(db.database.prepare("SELECT count(*) AS n FROM ai_cache").get()?.n, 0);
  assert.deepEqual(db.database.prepare("SELECT id, owner_id FROM ai_calls ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "call-a", owner_id: null },
    { id: "call-b", owner_id: "other-owner" },
  ]);
});
