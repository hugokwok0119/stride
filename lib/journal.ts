export type Id = string;
export type IsoDateTime = string;
export type Verification = "unverified" | "user_confirmed" | "ai_inferred";
export type SourceKind = "user" | "import" | "ai";
export type EpistemicKind = "measured" | "user_reported" | "calculated" | "ai_inferred" | "clinician_confirmed";
export type WeightUnit = "kg" | "lb";

export interface Provenance {
  source: SourceKind;
  kind: EpistemicKind;
  sourceName: string | null;
  externalId: string | null;
  recordedAt: IsoDateTime;
}

export interface ProfileFact {
  id: Id;
  field: string;
  value: string | number | boolean | null;
  originalValue: string | number | boolean | null;
  normalizedValue: string | number | boolean | null;
  originalUnit: string | null;
  normalizedUnit: string | null;
  occurredAt: IsoDateTime;
  timezone: string;
  provenance: Provenance;
  verification: Verification;
  supersedesId: Id | null;
  createdAt: IsoDateTime;
}

export interface PrescriptionSet {
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  restSeconds: number | null;
}

export interface PrescriptionExercise {
  id: Id;
  name: string;
  notes: string | null;
  sets: PrescriptionSet[];
}

export interface PrescriptionInterval {
  id: Id;
  label: string;
  rounds: number;
  workSeconds: number | null;
  restSeconds: number | null;
  distanceMeters: number | null;
}

export interface PrescriptionSnapshot {
  exercises: PrescriptionExercise[];
  intervals: PrescriptionInterval[];
}

export interface PlanVersion {
  id: Id;
  planId: Id;
  version: number;
  name: string;
  prescription: PrescriptionSnapshot;
  createdAt: IsoDateTime;
}

export interface SessionRevision {
  id: Id;
  sessionId: Id;
  version: number;
  reason: string | null;
  prescription: PrescriptionSnapshot;
  createdAt: IsoDateTime;
}

export interface ActualSet {
  id: Id;
  sessionId: Id;
  exerciseId: Id;
  setNumber: number;
  reps: number | null;
  weight: number | null;
  weightUnit: WeightUnit | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  rpe: number | null;
  notes: string | null;
  occurredAt: IsoDateTime;
  timezone?: string;
  provenance?: Provenance;
  equipment?: string | null;
  loadBasis?: "per_hand" | "total" | null;
  heartRateBpm?: number | null;
  heartRateZoneVersion?: string | null;
  rpeScale?: "0-10" | "6-20" | null;
  supersedesId?: Id | null;
}

export interface ActualInterval {
  id: Id;
  sessionId: Id;
  intervalId: Id;
  round: number;
  durationSeconds: number | null;
  distanceMeters: number | null;
  completed: boolean;
  notes: string | null;
  occurredAt: IsoDateTime;
  timezone?: string;
  provenance?: Provenance;
  equipment?: string | null;
  movingSeconds?: number | null;
  elapsedSeconds?: number | null;
  device?: "treadmill" | "watch" | "manual" | null;
  heartRateBpm?: number | null;
  heartRateZoneVersion?: string | null;
  maxHeartRateBpm?: number | null;
  elevationGainMeters?: number | null;
  supersedesId?: Id | null;
}

export interface WorkoutSession {
  id: Id;
  title: string;
  status: "planned" | "in_progress" | "completed";
  version: number;
  planVersionId: Id | null;
  scheduledAt: IsoDateTime | null;
  startedAt: IsoDateTime | null;
  completedAt: IsoDateTime | null;
  timezone: string;
  provenance: Provenance;
  originalPrescription: PrescriptionSnapshot;
  revisions: SessionRevision[];
  actualSets: ActualSet[];
  actualIntervals: ActualInterval[];
  createdAt: IsoDateTime;
}

export interface SymptomEvent {
  id: Id;
  symptomId: Id;
  kind: "opened" | "updated" | "resolved" | "reopened";
  severity: number | null;
  notes: string | null;
  occurredAt: IsoDateTime;
  timezone: string;
}

export interface Symptom {
  id: Id;
  name: string;
  status: "open" | "resolved";
  openedAt: IsoDateTime;
  resolvedAt: IsoDateTime | null;
  provenance: Provenance;
  events: SymptomEvent[];
}

export interface CoachProposal {
  id: Id;
  planVersionId: Id;
  expectedVersion: number;
  status: "pending" | "approved" | "rejected";
  before: PrescriptionSnapshot;
  after: PrescriptionSnapshot;
  rationale: string;
  createdAt: IsoDateTime;
  decidedAt: IsoDateTime | null;
}

export interface CoachResponseRecord {
  id: Id;
  prompt: string;
  response: string;
  citations: Id[];
  context: unknown | null;
  createdAt: IsoDateTime;
}

export interface JournalBootstrap {
  ownerScope: string;
  profileFacts: ProfileFact[];
  plans: PlanVersion[];
  sessions: WorkoutSession[];
  symptoms: Symptom[];
  proposals: CoachProposal[];
}

export interface ImportIssue {
  path: string;
  message: string;
}

export interface ImportPreview {
  previewId: Id;
  kind: "import" | "restore";
  counts: { profileFacts: number; plans: number; sessions: number; symptoms: number; coachResponses: number };
  duplicateExternalIds: string[];
  issues: ImportIssue[];
  expiresAt: IsoDateTime;
}

export interface JournalArchive extends Omit<JournalBootstrap, "ownerScope"> {
  schemaVersion: 1;
  exportedAt: IsoDateTime;
  coachResponses?: CoachResponseRecord[];
}

export type JournalAction =
  | { action: "saveProfileFact"; mutationId: Id; fact: Omit<ProfileFact, "createdAt"> }
  | { action: "savePlanVersion"; mutationId: Id; plan: Omit<PlanVersion, "createdAt"> }
  | { action: "createSession"; mutationId: Id; session: Omit<WorkoutSession, "revisions" | "actualSets" | "actualIntervals" | "createdAt"> }
  | { action: "reviseSession"; mutationId: Id; sessionId: Id; expectedVersion: number; reason: string | null; prescription: PrescriptionSnapshot }
  | { action: "logSet"; mutationId: Id; set: ActualSet }
  | { action: "logInterval"; mutationId: Id; interval: ActualInterval }
  | { action: "completeSession"; mutationId: Id; sessionId: Id; expectedVersion: number; completedAt: IsoDateTime }
  | { action: "recordSymptom"; mutationId: Id; symptomId: Id; name: string; provenance: Provenance; event: SymptomEvent }
  | { action: "previewImport" | "previewRestore"; mutationId: Id; archive: unknown }
  | { action: "commitImport" | "commitRestore"; mutationId: Id; previewId: Id }
  | { action: "approveProposal"; mutationId: Id; proposalId: Id; expectedVersion: number }
  | { action: "deleteProfileFact"; mutationId: Id; factId: Id }
  | { action: "deleteSet"; mutationId: Id; sessionId: Id; setId: Id }
  | { action: "deleteInterval"; mutationId: Id; sessionId: Id; intervalId: Id }
  | { action: "deleteExerciseLogs"; mutationId: Id; sessionId: Id; exerciseId: Id }
  | { action: "deleteSession"; mutationId: Id; sessionId: Id }
  | { action: "deleteAll"; mutationId: Id; confirmation: "DELETE MY JOURNAL" };

export type JournalMutationResponse =
  | { ok: true; mutationId: Id; result: unknown }
  | { ok: false; error: { code: string; message: string; details?: unknown } };
