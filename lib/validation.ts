import { z } from "zod";

import type { JournalAction, JournalArchive, WeightUnit } from "./journal.ts";

const id = z.string().trim().min(1).max(200);
const dateTime = z.string().datetime({ offset: true });
const nullableNumber = z.number().finite().nonnegative().nullable();
const timezone = z.string().min(1).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Invalid IANA timezone");

const provenance = z.object({
  source: z.enum(["user", "import", "ai"]),
  kind: z.enum(["measured", "user_reported", "calculated", "ai_inferred", "clinician_confirmed"]),
  sourceName: z.string().max(200).nullable(),
  externalId: z.string().max(500).nullable(),
  recordedAt: dateTime,
}).strict().superRefine((value, context) => {
  if (value.source === "ai" && value.kind !== "ai_inferred") context.addIssue({ code: z.ZodIssueCode.custom, message: "AI provenance must remain AI-inferred" });
  if (value.kind === "clinician_confirmed" && (value.source === "ai" || !value.sourceName?.trim())) context.addIssue({ code: z.ZodIssueCode.custom, message: "Clinician confirmation requires an attributed non-AI source" });
});

const profileFactBase = z.object({
  id,
  field: z.string().trim().min(1).max(100),
  value: z.union([z.string().max(2_000), z.number().finite(), z.boolean()]).nullable(),
  originalValue: z.union([z.string().max(2_000), z.number().finite(), z.boolean()]).nullable(),
  normalizedValue: z.union([z.string().max(2_000), z.number().finite(), z.boolean()]).nullable(),
  originalUnit: z.string().max(30).nullable(),
  normalizedUnit: z.string().max(30).nullable(),
  occurredAt: dateTime,
  timezone,
  provenance,
  verification: z.enum(["unverified", "user_confirmed", "ai_inferred"]),
  supersedesId: id.nullable(),
  createdAt: dateTime.optional(),
}).strict();

const profileFact = profileFactBase.superRefine((fact, context) => {
  if (fact.provenance.source === "ai" && fact.verification === "user_confirmed") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "AI-sourced facts cannot be user-confirmed" });
  }
  if (fact.provenance.kind === "ai_inferred" && fact.verification === "user_confirmed") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "AI-inferred facts cannot be user-confirmed" });
  }
  if (fact.provenance.source === "ai" && fact.provenance.kind !== "ai_inferred") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "AI provenance must remain AI-inferred" });
  }
  if (fact.supersedesId === fact.id) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "A fact cannot supersede itself" });
  }
});

const prescriptionSet = z.object({
  reps: z.number().int().nonnegative().nullable(),
  weight: nullableNumber,
  weightUnit: z.enum(["kg", "lb"]).nullable(),
  durationSeconds: nullableNumber,
  distanceMeters: nullableNumber,
  restSeconds: nullableNumber,
}).strict();

const prescriptionExercise = z.object({
  id,
  name: z.string().trim().min(1).max(200),
  notes: z.string().max(2_000).nullable(),
  sets: z.array(prescriptionSet).max(100),
}).strict();

const prescriptionInterval = z.object({
  id,
  label: z.string().trim().min(1).max(200),
  rounds: z.number().int().positive().max(1_000),
  workSeconds: nullableNumber,
  restSeconds: nullableNumber,
  distanceMeters: nullableNumber,
}).strict();

const prescription = z.object({
  exercises: z.array(prescriptionExercise).max(200),
  intervals: z.array(prescriptionInterval).max(200),
}).strict();

const planVersion = z.object({
  id,
  planId: id,
  version: z.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  prescription,
  createdAt: dateTime.optional(),
}).strict();

const sessionRevision = z.object({
  id,
  sessionId: id,
  version: z.number().int().positive(),
  reason: z.string().max(2_000).nullable(),
  prescription,
  createdAt: dateTime,
}).strict();

const actualSet = z.object({
  id,
  sessionId: id,
  exerciseId: id,
  setNumber: z.number().int().positive().max(1_000),
  reps: z.number().int().nonnegative().nullable(),
  weight: nullableNumber,
  weightUnit: z.enum(["kg", "lb"]).nullable(),
  durationSeconds: nullableNumber,
  distanceMeters: nullableNumber,
  rpe: z.number().min(0).max(20).nullable(),
  notes: z.string().max(2_000).nullable(),
  occurredAt: dateTime,
  timezone: timezone.optional(),
  provenance: provenance.optional(),
  equipment: z.string().max(200).nullable().optional(),
  loadBasis: z.enum(["per_hand", "total"]).nullable().optional(),
  heartRateBpm: z.number().int().positive().max(300).nullable().optional(),
  heartRateZoneVersion: z.string().max(100).nullable().optional(),
  rpeScale: z.enum(["0-10", "6-20"]).nullable().optional(),
  supersedesId: id.nullable().optional(),
}).strict().superRefine((set, context) => {
  if (set.rpe !== null && set.rpeScale === "6-20" && set.rpe < 6) context.addIssue({ code: z.ZodIssueCode.custom, message: "RPE must match its declared scale" });
  if (set.rpe !== null && set.rpeScale !== "6-20" && set.rpe > 10) context.addIssue({ code: z.ZodIssueCode.custom, message: "RPE must match its declared scale" });
});

const actualInterval = z.object({
  id,
  sessionId: id,
  intervalId: id,
  round: z.number().int().positive().max(1_000),
  durationSeconds: nullableNumber,
  distanceMeters: nullableNumber,
  completed: z.boolean(),
  notes: z.string().max(2_000).nullable(),
  occurredAt: dateTime,
  timezone: timezone.optional(),
  provenance: provenance.optional(),
  equipment: z.string().max(200).nullable().optional(),
  movingSeconds: nullableNumber.optional(),
  elapsedSeconds: nullableNumber.optional(),
  device: z.enum(["treadmill", "watch", "manual"]).nullable().optional(),
  heartRateBpm: z.number().int().positive().max(300).nullable().optional(),
  heartRateZoneVersion: z.string().max(100).nullable().optional(),
  maxHeartRateBpm: z.number().int().positive().max(300).nullable().optional(),
  elevationGainMeters: nullableNumber.optional(),
  supersedesId: id.nullable().optional(),
}).strict();

const workoutSession = z.object({
  id,
  title: z.string().trim().min(1).max(200),
  status: z.enum(["planned", "in_progress", "completed"]),
  version: z.number().int().positive(),
  planVersionId: id.nullable(),
  scheduledAt: dateTime.nullable(),
  startedAt: dateTime.nullable(),
  completedAt: dateTime.nullable(),
  timezone,
  provenance,
  originalPrescription: prescription,
  revisions: z.array(sessionRevision).optional(),
  actualSets: z.array(actualSet).optional(),
  actualIntervals: z.array(actualInterval).optional(),
  createdAt: dateTime.optional(),
}).strict();

const symptomEvent = z.object({
  id,
  symptomId: id,
  kind: z.enum(["opened", "updated", "resolved", "reopened"]),
  severity: z.number().int().min(0).max(10).nullable(),
  notes: z.string().max(2_000).nullable(),
  occurredAt: dateTime,
  timezone,
}).strict();

const symptom = z.object({
  id,
  name: z.string().trim().min(1).max(200),
  status: z.enum(["open", "resolved"]),
  openedAt: dateTime,
  resolvedAt: dateTime.nullable(),
  provenance,
  events: z.array(symptomEvent).max(10_000),
}).strict();

const proposal = z.object({
  id,
  planVersionId: id,
  expectedVersion: z.number().int().positive(),
  status: z.enum(["pending", "approved", "rejected"]),
  before: prescription,
  after: prescription,
  rationale: z.string().max(10_000),
  createdAt: dateTime,
  decidedAt: dateTime.nullable(),
}).strict();

const coachResponse = z.object({
  id,
  prompt: z.string().max(20_000),
  response: z.string().max(100_000),
  citations: z.array(id).max(1_000),
  context: z.unknown().nullable(),
  createdAt: dateTime,
}).strict();

export const journalArchiveSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: dateTime,
  profileFacts: z.array(profileFactBase.required({ createdAt: true })).max(100_000),
  plans: z.array(planVersion.required({ createdAt: true })).max(10_000),
  sessions: z.array(workoutSession.required({ revisions: true, actualSets: true, actualIntervals: true, createdAt: true })).max(100_000),
  symptoms: z.array(symptom).max(100_000),
  proposals: z.array(proposal).max(100_000),
  coachResponses: z.array(coachResponse).max(10_000).default([]),
}).strict().superRefine((archive, context) => {
  archive.profileFacts.forEach((fact, index) => {
    const parsed = profileFact.safeParse(fact);
    if (!parsed.success) parsed.error.issues.forEach((issue) => context.addIssue({ ...issue, path: ["profileFacts", index, ...issue.path] }));
  });
  const relationshipIssue = (path: Array<string | number>, message = "archive relationship is invalid") => context.addIssue({ code: z.ZodIssueCode.custom, path, message });
  const uniqueKeys = <T>(items: T[], key: (item: T) => string | null, path: string) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      const value = key(item);
      if (value !== null && seen.has(value)) relationshipIssue([path, index], "duplicate archive key");
      if (value !== null) seen.add(value);
    });
  };
  uniqueKeys(archive.profileFacts, (fact) => fact.id, "profileFacts");
  uniqueKeys(archive.profileFacts, (fact) => fact.provenance.externalId ? `${fact.provenance.source}:${fact.provenance.sourceName ?? ""}:${fact.provenance.externalId}` : null, "profileFacts");
  uniqueKeys(archive.plans, (plan) => plan.id, "plans");
  uniqueKeys(archive.plans, (plan) => `${plan.planId}:${plan.version}`, "plans");
  uniqueKeys(archive.sessions, (session) => session.id, "sessions");
  uniqueKeys(archive.sessions, (session) => session.provenance.externalId ? `${session.provenance.source}:${session.provenance.sourceName ?? ""}:${session.provenance.externalId}` : null, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.revisions), (revision) => revision.id, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.revisions), (revision) => `${revision.sessionId}:${revision.version}`, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualSets), (set) => set.id, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualSets), (set) => set.supersedesId ? null : `${set.sessionId}:${set.exerciseId}:${set.setNumber}`, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualSets), (set) => set.supersedesId ?? null, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualIntervals), (interval) => interval.id, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualIntervals), (interval) => interval.supersedesId ? null : `${interval.sessionId}:${interval.intervalId}:${interval.round}`, "sessions");
  uniqueKeys(archive.sessions.flatMap((session) => session.actualIntervals), (interval) => interval.supersedesId ?? null, "sessions");
  uniqueKeys(archive.symptoms, (item) => item.id, "symptoms");
  uniqueKeys(archive.symptoms.flatMap((item) => item.events), (event) => event.id, "symptoms");
  uniqueKeys(archive.proposals, (item) => item.id, "proposals");
  uniqueKeys(archive.coachResponses, (item) => item.id, "coachResponses");
  const planById = new Map(archive.plans.map((plan) => [plan.id, plan]));
  const factById = new Map(archive.profileFacts.map((fact) => [fact.id, fact]));
  archive.profileFacts.forEach((fact, index) => {
    if (fact.supersedesId) {
      const superseded = factById.get(fact.supersedesId);
      if (!superseded || superseded.field !== fact.field) relationshipIssue(["profileFacts", index, "supersedesId"]);
    }
  });
  archive.sessions.forEach((session, sessionIndex) => {
    if (session.planVersionId && !planById.has(session.planVersionId)) relationshipIssue(["sessions", sessionIndex, "planVersionId"]);
    session.revisions.forEach((revision, revisionIndex) => {
      if (revision.sessionId !== session.id) relationshipIssue(["sessions", sessionIndex, "revisions", revisionIndex, "sessionId"], "nested sessionId must match its session");
    });
    const currentPrescription = session.revisions.reduce((latest, revision) => revision.version > latest.version ? revision : latest, { version: 0, prescription: session.originalPrescription }).prescription;
    const exerciseIds = new Set(currentPrescription.exercises.map((exercise) => exercise.id));
    const intervalIds = new Set(currentPrescription.intervals.map((interval) => interval.id));
    const setsById = new Map(session.actualSets.map((set) => [set.id, set]));
    const intervalsById = new Map(session.actualIntervals.map((interval) => [interval.id, interval]));
    session.actualSets.forEach((set, setIndex) => {
      if (set.sessionId !== session.id || !exerciseIds.has(set.exerciseId)) relationshipIssue(["sessions", sessionIndex, "actualSets", setIndex]);
      if (set.supersedesId) {
        const superseded = setsById.get(set.supersedesId);
        if (!superseded || superseded.exerciseId !== set.exerciseId || superseded.setNumber !== set.setNumber) relationshipIssue(["sessions", sessionIndex, "actualSets", setIndex, "supersedesId"]);
      }
    });
    session.actualIntervals.forEach((interval, intervalIndex) => {
      if (interval.sessionId !== session.id || !intervalIds.has(interval.intervalId)) relationshipIssue(["sessions", sessionIndex, "actualIntervals", intervalIndex]);
      if (interval.supersedesId) {
        const superseded = intervalsById.get(interval.supersedesId);
        if (!superseded || superseded.intervalId !== interval.intervalId || superseded.round !== interval.round) relationshipIssue(["sessions", sessionIndex, "actualIntervals", intervalIndex, "supersedesId"]);
      }
    });
  });
  archive.symptoms.forEach((item, symptomIndex) => item.events.forEach((event, eventIndex) => {
    if (event.symptomId !== item.id) relationshipIssue(["symptoms", symptomIndex, "events", eventIndex, "symptomId"]);
  }));
  archive.proposals.forEach((item, proposalIndex) => {
    const plan = planById.get(item.planVersionId);
    if (!plan || plan.version !== item.expectedVersion) relationshipIssue(["proposals", proposalIndex, "planVersionId"]);
  });
});

const mutation = { mutationId: id };
const journalActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("saveProfileFact"), ...mutation, fact: profileFactBase.omit({ createdAt: true }) }).strict(),
  z.object({ action: z.literal("savePlanVersion"), ...mutation, plan: planVersion.omit({ createdAt: true }) }).strict(),
  z.object({ action: z.literal("createSession"), ...mutation, session: workoutSession.omit({ revisions: true, actualSets: true, actualIntervals: true, createdAt: true }) }).strict(),
  z.object({ action: z.literal("reviseSession"), ...mutation, sessionId: id, expectedVersion: z.number().int().positive(), reason: z.string().max(2_000).nullable(), prescription }).strict(),
  z.object({ action: z.literal("logSet"), ...mutation, set: actualSet }).strict(),
  z.object({ action: z.literal("logInterval"), ...mutation, interval: actualInterval }).strict(),
  z.object({ action: z.literal("completeSession"), ...mutation, sessionId: id, expectedVersion: z.number().int().positive(), completedAt: dateTime }).strict(),
  z.object({ action: z.literal("recordSymptom"), ...mutation, symptomId: id, name: z.string().trim().min(1).max(200), provenance, event: symptomEvent }).strict(),
  z.object({ action: z.literal("previewImport"), ...mutation, archive: z.unknown() }).strict(),
  z.object({ action: z.literal("previewRestore"), ...mutation, archive: z.unknown() }).strict(),
  z.object({ action: z.literal("commitImport"), ...mutation, previewId: id }).strict(),
  z.object({ action: z.literal("commitRestore"), ...mutation, previewId: id }).strict(),
  z.object({ action: z.literal("approveProposal"), ...mutation, proposalId: id, expectedVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("deleteProfileFact"), ...mutation, factId: id }).strict(),
  z.object({ action: z.literal("deleteSet"), ...mutation, sessionId: id, setId: id }).strict(),
  z.object({ action: z.literal("deleteInterval"), ...mutation, sessionId: id, intervalId: id }).strict(),
  z.object({ action: z.literal("deleteExerciseLogs"), ...mutation, sessionId: id, exerciseId: id }).strict(),
  z.object({ action: z.literal("deleteSession"), ...mutation, sessionId: id }).strict(),
  z.object({ action: z.literal("deleteAll"), ...mutation, confirmation: z.literal("DELETE MY JOURNAL") }).strict(),
]);

export function parseJournalAction(input: unknown): JournalAction {
  const action = journalActionSchema.parse(input);
  if (action.action === "saveProfileFact") profileFact.parse(action.fact);
  return action as JournalAction;
}

export function parseJournalArchive(input: unknown): JournalArchive {
  return journalArchiveSchema.parse(input) as JournalArchive;
}

export function normalizeWeight(value: number | null, unit: WeightUnit | null): number | null {
  if (value === null) return null;
  if (unit === null) return null;
  return unit === "lb" ? Math.round(value * 0.45359237 * 1_000_000) / 1_000_000 : value;
}
