import type {
  ActualInterval,
  ActualSet,
  CoachProposal,
  CoachResponseRecord,
  JournalAction,
  JournalArchive,
  JournalBootstrap,
  PlanVersion,
  ProfileFact,
  Symptom,
  WorkoutSession,
} from "./journal.ts";
import { normalizeWeight, parseJournalArchive } from "./validation.ts";
import { journalToCsv } from "./export.ts";

type Row = Record<string, unknown>;

export class JournalConflictError extends Error {}
export class JournalNotFoundError extends Error {}

function json(value: unknown): string { return JSON.stringify(value); }
function parse<T>(value: unknown): T { return JSON.parse(String(value)) as T; }
function nowIso(): string { return new Date().toISOString(); }

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rows<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...values).all<T>()).results;
}

async function first<T>(db: D1Database, sql: string, ...values: unknown[]): Promise<T | null> {
  return db.prepare(sql).bind(...values).first<T>();
}

const JOURNAL_CONTENT_TABLES = ["profile_facts", "plan_versions", "sessions", "symptoms", "coach_proposals", "coach_responses"] as const;
const ownerContentQuery = JOURNAL_CONTENT_TABLES.map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE owner_id = ?)`).join(" OR ");

async function hasJournalContent(db: D1Database, ownerId: string): Promise<boolean> {
  return Boolean(await first(db, `SELECT 1 present WHERE ${ownerContentQuery}`, ...JOURNAL_CONTENT_TABLES.map(() => ownerId)));
}

function ownerScope(ownerId: string): Promise<string> {
  return digest(`stride-owner:${ownerId}`).then((hash) => hash.slice(0, 24));
}

export async function bootstrapJournal(db: D1Database, ownerId: string): Promise<JournalBootstrap> {
  const [factRows, planRows, sessionRows, revisionRows, setRows, intervalRows, symptomRows, eventRows, proposalRows, scope] = await Promise.all([
    rows<Row>(db, "SELECT * FROM profile_facts WHERE owner_id = ? ORDER BY created_at,id", ownerId),
    rows<Row>(db, "SELECT * FROM plan_versions WHERE owner_id = ? ORDER BY plan_id,version", ownerId),
    rows<Row>(db, "SELECT * FROM sessions WHERE owner_id = ? ORDER BY created_at DESC,id", ownerId),
    rows<Row>(db, "SELECT * FROM session_revisions WHERE owner_id = ? ORDER BY session_id,version", ownerId),
    rows<Row>(db, "SELECT * FROM actual_sets WHERE owner_id = ? ORDER BY session_id,occurred_at,id", ownerId),
    rows<Row>(db, "SELECT * FROM actual_intervals WHERE owner_id = ? ORDER BY session_id,occurred_at,id", ownerId),
    rows<Row>(db, "SELECT * FROM symptoms WHERE owner_id = ? ORDER BY opened_at DESC,id", ownerId),
    rows<Row>(db, "SELECT * FROM symptom_events WHERE owner_id = ? ORDER BY symptom_id,occurred_at,id", ownerId),
    rows<Row>(db, "SELECT * FROM coach_proposals WHERE owner_id = ? ORDER BY created_at DESC,id", ownerId),
    ownerScope(ownerId),
  ]);

  const profileFacts: ProfileFact[] = factRows.map((row) => ({
    id: String(row.id), field: String(row.field), value: parse(row.value_json), originalValue: parse(row.original_value_json),
    normalizedValue: parse(row.normalized_value_json), originalUnit: row.original_unit === null ? null : String(row.original_unit),
    normalizedUnit: row.normalized_unit === null ? null : String(row.normalized_unit), occurredAt: String(row.occurred_at), timezone: String(row.timezone),
    provenance: parse(row.provenance_json), verification: row.verification as ProfileFact["verification"],
    supersedesId: row.supersedes_id === null ? null : String(row.supersedes_id), createdAt: String(row.created_at),
  }));
  const plans: PlanVersion[] = planRows.map((row) => ({ id: String(row.id), planId: String(row.plan_id), version: Number(row.version), name: String(row.name), prescription: parse(row.prescription_json), createdAt: String(row.created_at) }));
  const sessions: WorkoutSession[] = sessionRows.map((row) => ({
    id: String(row.id), title: String(row.title), status: row.status as WorkoutSession["status"], version: Number(row.version),
    planVersionId: row.plan_version_id === null ? null : String(row.plan_version_id), scheduledAt: row.scheduled_at === null ? null : String(row.scheduled_at),
    startedAt: row.started_at === null ? null : String(row.started_at), completedAt: row.completed_at === null ? null : String(row.completed_at), timezone: String(row.timezone),
    provenance: parse(row.provenance_json), originalPrescription: parse(row.original_prescription_json), createdAt: String(row.created_at),
    revisions: revisionRows.filter((revision) => revision.session_id === row.id).map((revision) => ({ id: String(revision.id), sessionId: String(revision.session_id), version: Number(revision.version), reason: revision.reason === null ? null : String(revision.reason), prescription: parse(revision.prescription_json), createdAt: String(revision.created_at) })),
    actualSets: setRows.filter((set) => set.session_id === row.id).map((set) => parse<ActualSet>(set.payload_json)),
    actualIntervals: intervalRows.filter((interval) => interval.session_id === row.id).map((interval) => parse<ActualInterval>(interval.payload_json)),
  }));
  const symptoms: Symptom[] = symptomRows.map((row) => ({ id: String(row.id), name: String(row.name), status: row.status as Symptom["status"], openedAt: String(row.opened_at), resolvedAt: row.resolved_at === null ? null : String(row.resolved_at), provenance: parse(row.provenance_json), events: eventRows.filter((event) => event.symptom_id === row.id).map((event) => ({ id: String(event.id), symptomId: String(event.symptom_id), kind: event.kind as Symptom["events"][number]["kind"], severity: event.severity === null ? null : Number(event.severity), notes: event.notes === null ? null : String(event.notes), occurredAt: String(event.occurred_at), timezone: String(event.timezone) })) }));
  const proposals: CoachProposal[] = proposalRows.map((row) => ({ id: String(row.id), planVersionId: String(row.plan_version_id), expectedVersion: Number(row.expected_version), status: row.status as CoachProposal["status"], before: parse(row.before_json), after: parse(row.after_json), rationale: String(row.rationale), createdAt: String(row.created_at), decidedAt: row.decided_at === null ? null : String(row.decided_at) }));
  return { ownerScope: scope, profileFacts, plans, sessions, symptoms, proposals };
}

export async function getContextSource(db: D1Database, ownerId: string): Promise<JournalBootstrap> {
  return bootstrapJournal(db, ownerId);
}

async function existingMutation(db: D1Database, ownerId: string, action: JournalAction, requestHash: string): Promise<unknown | undefined> {
  const existing = await first<{ request_hash: string; response_json: string }>(db, "SELECT request_hash,response_json FROM mutations WHERE owner_id = ? AND id = ?", ownerId, action.mutationId);
  if (!existing) return undefined;
  if (existing.request_hash !== requestHash) throw new JournalConflictError("mutation ID was already used with different data");
  return parse(existing.response_json);
}

interface PreparedAction { result: unknown; statements: D1PreparedStatement[] }

export async function applyJournalAction(db: D1Database, ownerId: string, action: JournalAction): Promise<unknown> {
  const requestHash = await digest(stableJson(action));
  const existing = await existingMutation(db, ownerId, action, requestHash);
  if (existing !== undefined) return existing;
  const prepared = await prepareAction(db, ownerId, action);
  const receipt = db.prepare("INSERT INTO mutations (owner_id,id,request_hash,response_json,created_at) VALUES (?,?,?,?,?)").bind(ownerId, action.mutationId, requestHash, json(prepared.result), nowIso());
  try {
    await db.batch([...prepared.statements, receipt]);
    return prepared.result;
  } catch (error) {
    const raced = await existingMutation(db, ownerId, action, requestHash);
    if (raced !== undefined) return raced;
    if ((action.action === "saveProfileFact" && action.fact.supersedesId || action.action === "logSet" && action.set.supersedesId || action.action === "logInterval" && action.interval.supersedesId) && String(error).includes("version_claims.expected_version")) throw new JournalConflictError("the edited entry changed or was deleted; reload your journal");
    if (action.action === "saveProfileFact" && String(error).includes("UNIQUE constraint failed: profile_facts.owner_id, profile_facts.id")) throw new JournalConflictError("This profile detail may already be saved. Reload your journal before editing it again.");
    if (action.action === "commitRestore" && String(error).includes("version_claims.expected_version")) throw new JournalConflictError("restore requires an empty journal");
    throw error;
  }
}

async function prepareAction(db: D1Database, ownerId: string, action: JournalAction): Promise<PreparedAction> {
  const createdAt = nowIso();
  switch (action.action) {
    case "saveProfileFact": {
      const fact = action.fact;
      if (fact.supersedesId) {
        const old = await first<{ field: string }>(db, "SELECT field FROM profile_facts WHERE owner_id = ? AND id = ?", ownerId, fact.supersedesId);
        if (!old || old.field !== fact.field) throw new JournalNotFoundError("superseded fact was not found for this owner and field");
      }
      const verification = fact.provenance.source === "ai" || fact.provenance.kind === "ai_inferred" ? "ai_inferred" : fact.verification;
      const normalizedValue = typeof fact.originalValue === "number" && fact.normalizedUnit === "kg" ? normalizeWeight(fact.originalValue, fact.originalUnit === "lb" || fact.originalUnit === "kg" ? fact.originalUnit : null) : fact.normalizedValue;
      const saved = { ...fact, normalizedValue, verification, createdAt };
      return { result: saved, statements: [...editGuard(db, ownerId, "profile_facts", fact.supersedesId), db.prepare("INSERT INTO profile_facts (owner_id,id,field,value_json,original_value_json,normalized_value_json,original_unit,normalized_unit,occurred_at,timezone,provenance_json,source_kind,source_name,external_id,verification,supersedes_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(ownerId, fact.id, fact.field, json(fact.value), json(fact.originalValue), json(normalizedValue), fact.originalUnit, fact.normalizedUnit, fact.occurredAt, fact.timezone, json(fact.provenance), fact.provenance.source, fact.provenance.sourceName ?? "", fact.provenance.externalId, verification, fact.supersedesId, createdAt)] };
    }
    case "savePlanVersion": {
      const plan = { ...action.plan, createdAt };
      return { result: plan, statements: [db.prepare("INSERT INTO plan_versions (owner_id,id,plan_id,version,name,prescription_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, plan.id, plan.planId, plan.version, plan.name, json(plan.prescription), createdAt)] };
    }
    case "createSession": {
      const session = action.session;
      if (session.planVersionId && !(await first(db, "SELECT 1 ok FROM plan_versions WHERE owner_id = ? AND id = ?", ownerId, session.planVersionId))) throw new JournalNotFoundError("plan version was not found");
      const result = { ...session, revisions: [], actualSets: [], actualIntervals: [], createdAt };
      return { result, statements: [db.prepare("INSERT INTO sessions (owner_id,id,title,status,version,plan_version_id,scheduled_at,started_at,completed_at,timezone,provenance_json,source_kind,source_name,external_id,original_prescription_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(ownerId, session.id, session.title, session.status, session.version, session.planVersionId, session.scheduledAt, session.startedAt, session.completedAt, session.timezone, json(session.provenance), session.provenance.source, session.provenance.sourceName ?? "", session.provenance.externalId, json(session.originalPrescription), createdAt)] };
    }
    case "reviseSession": {
      const session = await first<{ version: number }>(db, "SELECT version FROM sessions WHERE owner_id = ? AND id = ?", ownerId, action.sessionId);
      if (!session) throw new JournalNotFoundError("session was not found");
      if (Number(session.version) !== action.expectedVersion) throw new JournalConflictError("session changed since it was loaded");
      const version = action.expectedVersion + 1;
      const revision = { id: `${action.sessionId}:revision:${version}`, sessionId: action.sessionId, version, reason: action.reason, prescription: action.prescription, createdAt };
      return { result: revision, statements: [
        db.prepare("INSERT INTO version_claims (owner_id,entity,id,expected_version) VALUES (?,?,?,?)").bind(ownerId, "session", action.sessionId, action.expectedVersion),
        db.prepare("INSERT INTO session_revisions (owner_id,id,session_id,version,reason,prescription_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, revision.id, revision.sessionId, version, revision.reason, json(revision.prescription), createdAt),
        db.prepare("UPDATE sessions SET version = ? WHERE owner_id = ? AND id = ? AND version = ?").bind(version, ownerId, action.sessionId, action.expectedVersion),
      ] };
    }
    case "logSet": {
      const set = withSetDefaults(action.set);
      await assertActualAllowed(db, ownerId, set.sessionId, set.exerciseId, "exercise", Boolean(set.supersedesId));
      if (set.supersedesId) await assertOwnedActual(db, ownerId, "actual_sets", set.supersedesId, set.sessionId, set.exerciseId, set.setNumber);
      return { result: set, statements: [...editGuard(db, ownerId, "actual_sets", set.supersedesId), db.prepare("INSERT INTO actual_sets (owner_id,id,session_id,exercise_id,set_number,supersedes_id,payload_json,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, set.id, set.sessionId, set.exerciseId, set.setNumber, set.supersedesId ?? null, json(set), set.occurredAt, createdAt)] };
    }
    case "logInterval": {
      const interval = withIntervalDefaults(action.interval);
      await assertActualAllowed(db, ownerId, interval.sessionId, interval.intervalId, "interval", Boolean(interval.supersedesId));
      if (interval.supersedesId) await assertOwnedActual(db, ownerId, "actual_intervals", interval.supersedesId, interval.sessionId, interval.intervalId, interval.round);
      return { result: interval, statements: [...editGuard(db, ownerId, "actual_intervals", interval.supersedesId), db.prepare("INSERT INTO actual_intervals (owner_id,id,session_id,interval_id,round,supersedes_id,payload_json,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, interval.id, interval.sessionId, interval.intervalId, interval.round, interval.supersedesId ?? null, json(interval), interval.occurredAt, createdAt)] };
    }
    case "completeSession": {
      const session = await first<{ version: number; status: string }>(db, "SELECT version,status FROM sessions WHERE owner_id=? AND id=?", ownerId, action.sessionId);
      if (!session || Number(session.version) !== action.expectedVersion || session.status === "completed") throw new JournalConflictError("session changed since it was loaded");
      const result = { sessionId: action.sessionId, version: action.expectedVersion + 1, completedAt: action.completedAt };
      return { result, statements: [
        db.prepare("INSERT INTO version_claims (owner_id,entity,id,expected_version) VALUES (?,?,?,?)").bind(ownerId, "session", action.sessionId, action.expectedVersion),
        db.prepare("UPDATE sessions SET status = 'completed', completed_at = ?, version = version + 1 WHERE owner_id = ? AND id = ? AND version = ? AND status != 'completed'").bind(action.completedAt, ownerId, action.sessionId, action.expectedVersion),
      ] };
    }
    case "recordSymptom": {
      const current = await first<{ status: string }>(db, "SELECT status FROM symptoms WHERE owner_id = ? AND id = ?", ownerId, action.symptomId);
      if (!current && action.event.kind !== "opened") throw new JournalNotFoundError("symptom was not found");
      const status = action.event.kind === "resolved" ? "resolved" : "open";
      const statements = current ? [db.prepare("UPDATE symptoms SET name = ?, status = ?, resolved_at = ? WHERE owner_id = ? AND id = ?").bind(action.name, status, status === "resolved" ? action.event.occurredAt : null, ownerId, action.symptomId)] : [db.prepare("INSERT INTO symptoms (owner_id,id,name,status,opened_at,resolved_at,provenance_json,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(ownerId, action.symptomId, action.name, status, action.event.occurredAt, null, json(action.provenance), createdAt)];
      statements.push(db.prepare("INSERT INTO symptom_events (owner_id,id,symptom_id,kind,severity,notes,occurred_at,timezone,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, action.event.id, action.symptomId, action.event.kind, action.event.severity, action.event.notes, action.event.occurredAt, action.event.timezone, createdAt));
      return { result: { symptomId: action.symptomId, status }, statements };
    }
    case "previewImport":
    case "previewRestore":
      return prepareImportPreview(db, ownerId, action.mutationId, action.action === "previewImport" ? "import" : "restore", action.archive);
    case "commitImport":
    case "commitRestore":
      return prepareCommitPreview(db, ownerId, action.previewId, action.action === "commitRestore");
    case "approveProposal":
      return prepareApproveProposal(db, ownerId, action.proposalId, action.expectedVersion);
    case "deleteProfileFact":
      return prepareDeleteLineage(db, ownerId, "profile_facts", action.factId);
    case "deleteSet":
      return prepareDeleteLineage(db, ownerId, "actual_sets", action.setId, action.sessionId);
    case "deleteInterval":
      return prepareDeleteLineage(db, ownerId, "actual_intervals", action.intervalId, action.sessionId);
    case "deleteExerciseLogs": {
      if (!(await first(db, "SELECT 1 present FROM actual_sets WHERE owner_id = ? AND session_id = ? AND exercise_id = ?", ownerId, action.sessionId, action.exerciseId))) throw new JournalNotFoundError("logged exercise was not found");
      return { result: { deleted: true }, statements: [db.prepare("DELETE FROM actual_sets WHERE owner_id = ? AND session_id = ? AND exercise_id = ?").bind(ownerId, action.sessionId, action.exerciseId)] };
    }
    case "deleteSession": {
      if (!(await first(db, "SELECT 1 present FROM sessions WHERE owner_id = ? AND id = ?", ownerId, action.sessionId))) throw new JournalNotFoundError("session was not found");
      return { result: { deleted: true }, statements: [
        db.prepare("DELETE FROM sessions WHERE owner_id = ? AND id = ?").bind(ownerId, action.sessionId),
        db.prepare("DELETE FROM version_claims WHERE owner_id = ? AND entity = 'session' AND id = ?").bind(ownerId, action.sessionId),
      ] };
    }
    case "deleteAll":
      return prepareDeleteAll(db, ownerId);
  }
}

function editGuard(db: D1Database, ownerId: string, table: "profile_facts" | "actual_sets" | "actual_intervals", supersedesId?: string | null): D1PreparedStatement[] {
  if (!supersedesId) return [];
  // The existing NOT NULL guard makes a vanished edit target roll back the write and its receipt together.
  const leaf = table === "profile_facts" ? " AND NOT EXISTS (SELECT 1 FROM profile_facts child WHERE child.owner_id = ? AND child.supersedes_id = ?)" : "";
  return [db.prepare(`INSERT INTO version_claims (owner_id,entity,id,expected_version)
    SELECT ?, 'edit_guard', ?, NULL WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE owner_id = ? AND id = ?${leaf})`)
    .bind(ownerId, supersedesId, ownerId, supersedesId, ...(leaf ? [ownerId, supersedesId] : []))];
}

async function prepareDeleteLineage(db: D1Database, ownerId: string, table: "profile_facts" | "actual_sets" | "actual_intervals", id: string, sessionId?: string): Promise<PreparedAction> {
  const scope = `owner_id = ?${sessionId === undefined ? "" : " AND session_id = ?"}`;
  const values = sessionId === undefined ? [ownerId] : [ownerId, sessionId];
  if (!(await first(db, `SELECT 1 present FROM ${table} WHERE ${scope} AND id = ?`, ...values, id))) throw new JournalNotFoundError("entry was not found");
  // Resolve both directions inside the batch so a just-arrived edit cannot survive its deleted ancestor.
  const statement = db.prepare(`WITH RECURSIVE scoped AS (
    SELECT id,supersedes_id FROM ${table} WHERE ${scope}
  ), lineage(id) AS (
    SELECT id FROM scoped WHERE id = ?
    UNION
    SELECT entry.id FROM scoped entry JOIN lineage ON entry.supersedes_id = lineage.id
    UNION
    SELECT entry.supersedes_id FROM scoped entry JOIN lineage ON entry.id = lineage.id WHERE entry.supersedes_id IS NOT NULL
  ) DELETE FROM ${table} WHERE ${scope} AND id IN (SELECT id FROM lineage)`).bind(...values, id, ...values);
  return { result: { deleted: true }, statements: [statement] };
}

function withSetDefaults(set: ActualSet): ActualSet & { supersedesId?: string | null } {
  if (set.rpe !== null && set.rpeScale === "6-20" && (set.rpe < 6 || set.rpe > 20)) throw new Error("RPE must match its declared scale");
  return { ...set, timezone: set.timezone ?? "UTC", provenance: set.provenance ?? { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: set.occurredAt }, equipment: set.equipment ?? null, loadBasis: set.loadBasis ?? null, heartRateBpm: set.heartRateBpm ?? null, heartRateZoneVersion: set.heartRateZoneVersion ?? null, rpeScale: set.rpeScale ?? (set.rpe === null ? null : "0-10") };
}

function withIntervalDefaults(interval: ActualInterval): ActualInterval & { supersedesId?: string | null } {
  return { ...interval, timezone: interval.timezone ?? "UTC", provenance: interval.provenance ?? { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: interval.occurredAt }, equipment: interval.equipment ?? null, movingSeconds: interval.movingSeconds ?? null, elapsedSeconds: interval.elapsedSeconds ?? null, device: interval.device ?? "manual", heartRateBpm: interval.heartRateBpm ?? null, heartRateZoneVersion: interval.heartRateZoneVersion ?? null };
}

async function assertActualAllowed(db: D1Database, ownerId: string, sessionId: string, itemId: string, kind: "exercise" | "interval", correction: boolean): Promise<void> {
  const session = await first<{ status: string; original_prescription_json: string }>(db, "SELECT status,original_prescription_json FROM sessions WHERE owner_id = ? AND id = ?", ownerId, sessionId);
  if (!session) throw new JournalNotFoundError("session was not found");
  if (session.status === "completed" && !correction) throw new JournalConflictError("completed sessions only accept explicit corrections");
  const latest = await first<{ prescription_json: string }>(db, "SELECT prescription_json FROM session_revisions WHERE owner_id=? AND session_id=? ORDER BY version DESC LIMIT 1", ownerId, sessionId);
  const prescription = parse<{ exercises: Array<{ id: string }>; intervals: Array<{ id: string }> }>(latest?.prescription_json ?? session.original_prescription_json);
  const found = kind === "exercise" ? prescription.exercises.some((item) => item.id === itemId) : prescription.intervals.some((item) => item.id === itemId);
  if (!found) throw new JournalNotFoundError(`${kind} was not found in the current prescription`);
}

async function assertOwnedActual(db: D1Database, ownerId: string, table: "actual_sets" | "actual_intervals", id: string, sessionId: string, itemId: string, slot: number): Promise<void> {
  const row = await first<{ payload_json: string }>(db, `SELECT payload_json FROM ${table} WHERE owner_id = ? AND id = ? AND session_id = ?`, ownerId, id, sessionId);
  if (!row) throw new JournalNotFoundError("superseded actual was not found");
  const actual = parse<ActualSet | ActualInterval>(row.payload_json);
  const sameSlot = table === "actual_sets" ? "exerciseId" in actual && actual.exerciseId === itemId && actual.setNumber === slot : "intervalId" in actual && actual.intervalId === itemId && actual.round === slot;
  if (!sameSlot) throw new JournalConflictError("corrections must stay in the same actual slot");
}

async function prepareImportPreview(db: D1Database, ownerId: string, mutationId: string, kind: "import" | "restore", input: unknown): Promise<PreparedAction> {
  const archive = parseJournalArchive(input);
  if (json(archive).length > 2_000_000) throw new Error("archive exceeds 2 MB limit");
  const externalKeys = [
    ...archive.profileFacts.filter((record) => record.provenance.externalId).map((record) => `profile:${record.provenance.source}:${record.provenance.sourceName ?? ""}:${record.provenance.externalId}`),
    ...archive.sessions.filter((record) => record.provenance.externalId).map((record) => `session:${record.provenance.source}:${record.provenance.sourceName ?? ""}:${record.provenance.externalId}`),
  ];
  const existingFacts = await rows<{ source_kind: string; source_name: string | null; external_id: string }>(db, "SELECT source_kind,json_extract(provenance_json,'$.sourceName') source_name,external_id FROM profile_facts WHERE owner_id = ? AND external_id IS NOT NULL", ownerId);
  const existingSessions = await rows<{ source_kind: string; source_name: string | null; external_id: string }>(db, "SELECT source_kind,json_extract(provenance_json,'$.sourceName') source_name,external_id FROM sessions WHERE owner_id = ? AND external_id IS NOT NULL", ownerId);
  const existing = new Set([
    ...existingFacts.map((row) => `profile:${row.source_kind}:${row.source_name ?? ""}:${row.external_id}`),
    ...existingSessions.map((row) => `session:${row.source_kind}:${row.source_name ?? ""}:${row.external_id}`),
  ]);
  const duplicateExternalIds = [...new Set(externalKeys.filter((key) => existing.has(key)))].sort();
  const issues: Array<{ path: string; message: string }> = [];
  if (kind === "restore") {
    if (await hasJournalContent(db, ownerId)) issues.push({ path: "", message: "restore requires an empty journal" });
  }
  const previewId = `preview:${mutationId}`;
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const result = { previewId, kind, counts: { profileFacts: archive.profileFacts.length, plans: archive.plans.length, sessions: archive.sessions.length, symptoms: archive.symptoms.length, coachResponses: archive.coachResponses?.length ?? 0 }, duplicateExternalIds, issues, expiresAt };
  return { result, statements: [db.prepare("INSERT INTO import_previews (owner_id,id,kind,archive_json,duplicate_external_ids_json,expires_at,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, previewId, kind, json(archive), json(duplicateExternalIds), expiresAt, nowIso())] };
}

async function prepareCommitPreview(db: D1Database, ownerId: string, previewId: string, restore: boolean): Promise<PreparedAction> {
  const row = await first<{ kind: string; archive_json: string; duplicate_external_ids_json: string; expires_at: string }>(db, "SELECT kind,archive_json,duplicate_external_ids_json,expires_at FROM import_previews WHERE owner_id = ? AND id = ?", ownerId, previewId);
  if (!row || (restore ? row.kind !== "restore" : row.kind !== "import")) throw new JournalNotFoundError("import preview was not found");
  if (new Date(row.expires_at).getTime() < Date.now()) throw new JournalConflictError("import preview expired");
  if (restore && await hasJournalContent(db, ownerId)) throw new JournalConflictError("restore requires an empty journal");
  const archive = parseJournalArchive(parse(row.archive_json));
  const duplicates = new Set<string>(parse(row.duplicate_external_ids_json));
  const statements: D1PreparedStatement[] = [];
  if (restore) statements.push(db.prepare(`INSERT INTO version_claims (owner_id,entity,id,expected_version) SELECT ?, 'restore_guard', ?, NULL WHERE ${ownerContentQuery}`).bind(ownerId, previewId, ...JOURNAL_CONTENT_TABLES.map(() => ownerId)));
  for (const fact of archive.profileFacts) {
    if (!restore && fact.provenance.externalId && duplicates.has(`profile:${fact.provenance.source}:${fact.provenance.sourceName ?? ""}:${fact.provenance.externalId}`)) continue;
    statements.push(db.prepare("INSERT INTO profile_facts (owner_id,id,field,value_json,original_value_json,normalized_value_json,original_unit,normalized_unit,occurred_at,timezone,provenance_json,source_kind,source_name,external_id,verification,supersedes_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(ownerId, fact.id, fact.field, json(fact.value), json(fact.originalValue), json(fact.normalizedValue), fact.originalUnit, fact.normalizedUnit, fact.occurredAt, fact.timezone, json(fact.provenance), fact.provenance.source, fact.provenance.sourceName ?? "", fact.provenance.externalId, fact.provenance.source === "ai" || fact.provenance.kind === "ai_inferred" ? "ai_inferred" : fact.verification, fact.supersedesId, fact.createdAt));
  }
  for (const plan of archive.plans) statements.push(db.prepare("INSERT INTO plan_versions (owner_id,id,plan_id,version,name,prescription_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, plan.id, plan.planId, plan.version, plan.name, json(plan.prescription), plan.createdAt));
  for (const session of archive.sessions) {
    if (!restore && session.provenance.externalId && duplicates.has(`session:${session.provenance.source}:${session.provenance.sourceName ?? ""}:${session.provenance.externalId}`)) continue;
    statements.push(db.prepare("INSERT INTO sessions (owner_id,id,title,status,version,plan_version_id,scheduled_at,started_at,completed_at,timezone,provenance_json,source_kind,source_name,external_id,original_prescription_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(ownerId, session.id, session.title, session.status, session.version, session.planVersionId, session.scheduledAt, session.startedAt, session.completedAt, session.timezone, json(session.provenance), session.provenance.source, session.provenance.sourceName ?? "", session.provenance.externalId, json(session.originalPrescription), session.createdAt));
    for (const revision of session.revisions) statements.push(db.prepare("INSERT INTO session_revisions (owner_id,id,session_id,version,reason,prescription_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, revision.id, revision.sessionId, revision.version, revision.reason, json(revision.prescription), revision.createdAt));
    for (const set of session.actualSets) statements.push(db.prepare("INSERT INTO actual_sets (owner_id,id,session_id,exercise_id,set_number,supersedes_id,payload_json,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, set.id, set.sessionId, set.exerciseId, set.setNumber, set.supersedesId ?? null, json(set), set.occurredAt, set.occurredAt));
    for (const interval of session.actualIntervals) statements.push(db.prepare("INSERT INTO actual_intervals (owner_id,id,session_id,interval_id,round,supersedes_id,payload_json,occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, interval.id, interval.sessionId, interval.intervalId, interval.round, interval.supersedesId ?? null, json(interval), interval.occurredAt, interval.occurredAt));
  }
  for (const symptom of archive.symptoms) {
    statements.push(db.prepare("INSERT INTO symptoms (owner_id,id,name,status,opened_at,resolved_at,provenance_json,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(ownerId, symptom.id, symptom.name, symptom.status, symptom.openedAt, symptom.resolvedAt, json(symptom.provenance), symptom.openedAt));
    for (const event of symptom.events) statements.push(db.prepare("INSERT INTO symptom_events (owner_id,id,symptom_id,kind,severity,notes,occurred_at,timezone,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(ownerId, event.id, event.symptomId, event.kind, event.severity, event.notes, event.occurredAt, event.timezone, event.occurredAt));
  }
  for (const proposal of archive.proposals) statements.push(db.prepare("INSERT INTO coach_proposals (owner_id,id,plan_version_id,expected_version,status,before_json,after_json,rationale,created_at,decided_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(ownerId, proposal.id, proposal.planVersionId, proposal.expectedVersion, proposal.status, json(proposal.before), json(proposal.after), proposal.rationale, proposal.createdAt, proposal.decidedAt));
  for (const response of archive.coachResponses ?? []) statements.push(db.prepare("INSERT INTO coach_responses (owner_id,id,prompt,response,citations_json,context_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, response.id, response.prompt, response.response, json(response.citations), response.context === null ? null : json(response.context), response.createdAt));
  return { result: { imported: statements.length }, statements };
}

async function prepareApproveProposal(db: D1Database, ownerId: string, proposalId: string, expectedVersion: number): Promise<PreparedAction> {
  const proposal = await first<Row>(db, "SELECT p.*,v.plan_id,v.name FROM coach_proposals p JOIN plan_versions v ON v.owner_id=p.owner_id AND v.id=p.plan_version_id WHERE p.owner_id=? AND p.id=? AND p.status='pending'", ownerId, proposalId);
  if (!proposal) throw new JournalNotFoundError("proposal was not found");
  const latest = await first<{ version: number }>(db, "SELECT max(version) version FROM plan_versions WHERE owner_id = ? AND plan_id = ?", ownerId, proposal.plan_id);
  if (Number(proposal.expected_version) !== expectedVersion || Number(latest?.version) !== expectedVersion) throw new JournalConflictError("plan changed since this proposal was created");
  const version = expectedVersion + 1;
  const plan = { id: `${String(proposal.plan_id)}:v${version}:${proposalId}`, planId: String(proposal.plan_id), version, name: String(proposal.name), prescription: parse(proposal.after_json), createdAt: nowIso() };
  return { result: plan, statements: [
    db.prepare("INSERT INTO plan_versions (owner_id,id,plan_id,version,name,prescription_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, plan.id, plan.planId, plan.version, plan.name, json(plan.prescription), plan.createdAt),
    db.prepare("UPDATE coach_proposals SET status='approved',decided_at=? WHERE owner_id=? AND id=? AND status='pending'").bind(plan.createdAt, ownerId, proposalId),
  ] };
}

function prepareDeleteAll(db: D1Database, ownerId: string): PreparedAction {
  const tables = ["symptom_events", "symptoms", "actual_sets", "actual_intervals", "session_revisions", "sessions", "coach_proposals", "coach_responses", "plan_versions", "profile_facts", "import_previews", "version_claims", "mutations"];
  return { result: { deleted: true }, statements: [
    ...tables.map((table) => db.prepare(`DELETE FROM ${table} WHERE owner_id = ?`).bind(ownerId)),
    // Cached Gemini answers can restate symptoms and have no owner column, so the whole cache goes.
    db.prepare("DELETE FROM ai_cache"),
    // Rows stay so the global daily cap count is not reset; only the link to this owner goes.
    db.prepare("UPDATE ai_calls SET owner_id = NULL WHERE owner_id = ?").bind(ownerId),
  ] };
}

export async function exportJournal(db: D1Database, ownerId: string): Promise<JournalArchive> {
  const [{ profileFacts, plans, sessions, symptoms, proposals }, coachResponses] = await Promise.all([bootstrapJournal(db, ownerId), getCoachResponses(db, ownerId)]);
  return { schemaVersion: 1, exportedAt: nowIso(), profileFacts, plans, sessions, symptoms, proposals, coachResponses };
}

async function getCoachResponses(db: D1Database, ownerId: string): Promise<CoachResponseRecord[]> {
  const responseRows = await rows<{ id: string; prompt: string; response: string; citations_json: string; context_json: string | null; created_at: string }>(db, "SELECT id,prompt,response,citations_json,context_json,created_at FROM coach_responses WHERE owner_id = ? ORDER BY created_at,id", ownerId);
  return responseRows.map((row) => ({ id: row.id, prompt: row.prompt, response: row.response, citations: parse(row.citations_json), context: row.context_json === null ? null : parse(row.context_json), createdAt: row.created_at }));
}

export async function exportJournalCsv(db: D1Database, ownerId: string): Promise<string> {
  return journalToCsv(await bootstrapJournal(db, ownerId));
}

export interface CoachResponseInput {
  id: string;
  prompt: string;
  response: string;
  citations: string[];
  context?: unknown;
  proposals: Array<{ id: string; planVersionId: string; expectedVersion: number; before: CoachProposal["before"]; after: CoachProposal["after"]; rationale: string }>;
}

export async function saveCoachResponse(db: D1Database, ownerId: string, input: CoachResponseInput): Promise<void> {
  const createdAt = nowIso();
  const statements: D1PreparedStatement[] = [db.prepare("INSERT INTO coach_responses (owner_id,id,prompt,response,citations_json,context_json,created_at) VALUES (?,?,?,?,?,?,?)").bind(ownerId, input.id, input.prompt, input.response, json(input.citations), input.context === undefined ? null : json(input.context), createdAt)];
  for (const proposal of input.proposals) {
    if (!(await first(db, "SELECT 1 ok FROM plan_versions WHERE owner_id = ? AND id = ? AND version = ?", ownerId, proposal.planVersionId, proposal.expectedVersion))) throw new JournalConflictError("proposal plan version was not found");
    statements.push(db.prepare("INSERT INTO coach_proposals (owner_id,id,plan_version_id,expected_version,status,before_json,after_json,rationale,created_at,decided_at) VALUES (?,?,?,?,?,?,?,?,?,NULL)").bind(ownerId, proposal.id, proposal.planVersionId, proposal.expectedVersion, "pending", json(proposal.before), json(proposal.after), proposal.rationale, createdAt));
  }
  await db.batch(statements);
}

export async function getRecentCoachHistory(db: D1Database, ownerId: string, limit = 4): Promise<Array<{ id: string; prompt: string; response: string; createdAt: string }>> {
  const safeLimit = Math.max(1, Math.min(20, Math.trunc(limit)));
  const history = await rows<{ id: string; prompt: string; response: string; created_at: string }>(db, "SELECT id,prompt,response,created_at FROM coach_responses WHERE owner_id = ? ORDER BY created_at DESC,id DESC LIMIT ?", ownerId, safeLimit);
  return history.reverse().map((item) => ({ id: item.id, prompt: item.prompt, response: item.response, createdAt: item.created_at }));
}
