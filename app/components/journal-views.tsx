"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, ArrowDownToLine, ArrowRight, BookOpen, Bot, Check, CheckCircle2, Clock3, CopyPlus, Dumbbell, FileJson, LoaderCircle, Plus, RefreshCw, RotateCcw, ShieldAlert, Trash2, Upload } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { normalizeWorkoutImport } from "@/lib/health-import";
import { normalizeStravaCsv } from "@/lib/strava-import";
import { latestProgram } from "@/lib/program";
import { numberFactError } from "@/lib/engine/index";
import { latestNumber } from "@/lib/engine/load";
import { readObjectives } from "@/lib/engine/objectives";
import { OpsPanel } from "./ops-panel";
import { ownerSignOutPath } from "@/lib/owner";
import type { JournalDraft } from "@/lib/drafts";
import type { ActualInterval, ActualSet, CoachProposal, EpistemicKind, ImportPreview, JournalAction, JournalBootstrap, PlanVersion, PrescriptionExercise, PrescriptionInterval, PrescriptionSet, PrescriptionSnapshot, Provenance, Symptom, WeightUnit, WorkoutSession } from "@/lib/journal";

export type Mutate = (action: JournalAction, options?: { refresh?: boolean }) => Promise<unknown>;
// Reuse the whole request after a lost response so the server can replay its mutation receipt.
function useRetryableMutation(mutate: Mutate) {
  const pending = useRef<{ key: string; action: JournalAction } | null>(null);
  const retry = async (key: string, create: () => JournalAction) => {
    if (pending.current?.key !== key) {
      const action = create();
      const previous = pending.current?.action;
      // A changed retry keeps the fact ID: a lost successful reply must not create a second current fact.
      if (action.action === "saveProfileFact" && previous?.action === "saveProfileFact" && action.fact.field === previous.fact.field && action.fact.supersedesId === previous.fact.supersedesId) action.fact.id = previous.fact.id;
      pending.current = { key, action };
    }
    const result = await mutate(pending.current.action);
    if (result !== undefined) pending.current = null;
    return result;
  };
  return [retry, () => { pending.current = null; }] as const;
}

export type QueueDraft = (action: "logSet" | "logInterval", payload: object, mutationId?: string) => Promise<void>;
export type SaveEntryDraft = (action: "edit-set" | "edit-interval", entryKey: string, payload: object, mutationId?: string) => JournalDraft | undefined;
export type DiscardDraft = (mutationId: string) => void;

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const provenance = (): Provenance => ({ source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: new Date().toISOString() });
const numberOrNull = (value: string) => value.trim() === "" ? null : Number(value);
const currentPrescription = (session: WorkoutSession) => session.revisions.at(-1)?.prescription ?? session.originalPrescription;
const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(value)) : "Not recorded";
const subscribeToClient = () => () => {};
const leafRecords = <T extends { id: string }>(records: T[]) => {
  const superseded = new Set(records.map((record) => (record as T & { supersedesId?: string | null }).supersedesId).filter(Boolean));
  return records.filter(({ id }) => !superseded.has(id));
};
const PROFILE_FIELDS = [
  ["name", "Name"],
  ["goals", "Goals"],
  ["training_background", "Training background"],
  ["equipment", "Available equipment"],
  ["constraints", "Constraints"],
  ["preferred_weight_unit", "Preferred weight unit"],
  ["planner_daysPerWeek", "Training days a week"],
  ["planner_longRunDay", "Long-run day"],
  ["planner_weekdayMaxMinutes", "Weekday session limit"],
  ["planner_weekendMaxMinutes", "Weekend session limit"],
  ["planner_hillsPerMonth", "Hill sessions a month"],
  ["hr_rest", "Resting heart rate"],
  ["hr_max", "Max heart rate"],
] as const;
const PROFILE_NUMBERS: Record<string, { min: number; max: number; unit?: string; step: number }> = {
  planner_daysPerWeek: { min: 2, max: 5, step: 1 },
  planner_weekdayMaxMinutes: { min: 1, max: 300, unit: "minutes", step: 1 },
  planner_weekendMaxMinutes: { min: 1, max: 300, unit: "minutes", step: 1 },
  planner_hillsPerMonth: { min: 0, max: 8, step: 1 },
  hr_rest: { min: 30, max: 100, unit: "bpm", step: 1 },
  hr_max: { min: 31, max: 230, unit: "bpm", step: 1 },
};
const profileLabel = (field: string) => PROFILE_FIELDS.find(([key]) => key === field)?.[1] ?? field;
function scalarFact(fact: JournalBootstrap["profileFacts"][number]) {
  if (fact.field === "objective") return false;
  return [fact.value, fact.originalValue, fact.normalizedValue].every(value => {
    if (value !== null && typeof value === "object") return false;
    if (typeof value === "string" && !PROFILE_FIELDS.some(([key]) => key === fact.field)) {
      try { const parsed = JSON.parse(value); return parsed === null || typeof parsed !== "object"; } catch { /* Imported prose is still a scalar. */ }
    }
    return true;
  });
}
// planner_longRunDay counts from Sunday as 0.
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function TodayView({ data, session, sample, drafts, unsaved, mutate, queueDraft, saveEntryDraft, discardDraft, retryDraft, onCoach }: { onCoach: () => Promise<void>; data: JournalBootstrap | null; session: WorkoutSession | null; sample: PrescriptionSnapshot; drafts: JournalDraft[]; unsaved: boolean; mutate: Mutate; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft; retryDraft: (draft: JournalDraft) => Promise<void> }) {
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const isClient = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const date = isClient
    ? new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date())
    : "Your local date";

  async function createWorkout(title: string, prescription: PrescriptionSnapshot, planVersionId: string | null = null) {
    setCreating(true);
    const now = new Date().toISOString();
    try {
      await mutate({ action: "createSession", mutationId: crypto.randomUUID(), session: { id: crypto.randomUUID(), title, status: "in_progress", version: 1, planVersionId, scheduledAt: now, startedAt: now, completedAt: null, timezone: timezone(), provenance: provenance(), originalPrescription: prescription } });
      setNewTitle("");
    } finally { setCreating(false); }
  }

  return <section aria-labelledby="today-title" className="screen">
    <p className="eyebrow">{date}</p>
    <header className="screen-header"><h1 id="today-title">Today</h1>{session && <span className="live-badge"><span /> LIVE</span>}</header>
    {!data ? <div className="loading-state"><LoaderCircle className="animate-spin" aria-hidden="true" /> Loading your journal</div> : session ? <WorkoutCard session={session} plans={data.plans} drafts={drafts} unsaved={unsaved} mutate={mutate} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} retryDraft={retryDraft} /> : <>
      <ProgramStart key={latestProgram(data.plans, true)?.id ?? "first-program"} plan={latestProgram(data.plans, true)} creating={creating} onStart={createWorkout} onCoach={onCoach} />
      <details className="other-starts"><summary>Other ways to start</summary><p>Use these only when you want to build your own workout.</p><div className="empty-actions">
        <Dialog><DialogTrigger asChild><Button variant="outline"><Plus /> Create blank workout</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Create a workout</DialogTitle><DialogDescription>Name today’s session. Add exercises after it is created.</DialogDescription></DialogHeader><div className="grid gap-2"><Label htmlFor="workout-title">Workout name</Label><Input id="workout-title" value={newTitle} onChange={(event) => setNewTitle(event.target.value)} /></div><DialogFooter><Button disabled={!newTitle.trim() || creating} onClick={() => void createWorkout(newTitle.trim(), { exercises: [], intervals: [] })}>Create</Button></DialogFooter></DialogContent></Dialog>
        <Select onValueChange={(id) => { const plan = data.plans.find(item => item.id === id); if (plan) void createWorkout(plan.name, plan.prescription, plan.id); }}><SelectTrigger className="min-h-11 w-full"><CopyPlus /><SelectValue placeholder="Reuse a saved plan" /></SelectTrigger><SelectContent>{data.plans.filter(plan => !data.plans.some(other => other.planId === plan.planId && other.version > plan.version)).map(plan => <SelectItem key={plan.id} value={plan.id}>{plan.name} · v{plan.version}</SelectItem>)}</SelectContent></Select>
        <Button variant="outline" disabled={creating} onClick={() => void createWorkout("Sample full-body workout", sample)}><BookOpen /> Load labeled sample</Button>
      </div><p>Samples are examples, not personalized coach prescriptions.</p></details>
    </>}

    {data && <SymptomsPanel symptoms={data.symptoms} mutate={mutate} />}
  </section>;
}

function ProgramStart({ plan, creating, onStart, onCoach }: { plan: PlanVersion | null; creating: boolean; onStart: (title: string, prescription: PrescriptionSnapshot, planVersionId: string | null) => Promise<void>; onCoach: () => Promise<void> }) {
  const [prescription, setPrescription] = useState<PrescriptionSnapshot>(plan?.prescription ?? { exercises: [], intervals: [] });
  const [reviewing, setReviewing] = useState(false);
  const [edited, setEdited] = useState(false);
  const ready = prescription.exercises.some(exercise => exercise.sets.length > 0);
  async function review() { setReviewing(true); try { await onCoach(); } finally { setReviewing(false); } }
  return <article className="program-preview">
    <div className="program-top"><div><p className="eyebrow">COACH-LED STRENGTH</p><h2>{ready ? plan!.name : "Prepare your next session"}</h2><p>{ready ? `Latest saved program · version ${plan!.version}. Review it before you train.` : "Ask Stride Coach to prepare a program from your goals, equipment and recorded training. Approve its proposal before starting."}</p></div><Bot aria-hidden="true" /></div>
    <ol className="program-steps"><li><span>1</span> Review with coach</li><li><span>2</span> Approve changes</li><li><span>3</span> Start & log</li></ol>
    {ready ? <div className="program-exercises">{prescription.exercises.map((exercise, index) => <div className="program-exercise" key={exercise.id}><div className="program-exercise-title"><span className="exercise-index">{String(index + 1).padStart(2, "0")}</span><h3>{exercise.name}</h3><EditExerciseDialog exercise={exercise} onSave={async next => { setPrescription({ ...prescription, exercises: prescription.exercises.map(item => item.id === next.id ? next : item) }); setEdited(true); }} /></div><div className="program-sets">{exercise.sets.map((set, i) => <div key={i}><small>SET {i + 1}</small><strong>{set.reps !== null ? `${set.reps} reps` : set.durationSeconds !== null ? `${set.durationSeconds}s` : "Open target"}</strong><span>{set.weight !== null ? `${set.weight} ${set.weightUnit ?? ""}` : "Load not prescribed"}</span>{set.restSeconds !== null && <span>Rest {set.restSeconds}s</span>}</div>)}</div>{exercise.notes && <p>{exercise.notes}</p>}</div>)}{prescription.intervals.length > 0 && <PrescriptionReadOnly prescription={{ exercises: [], intervals: prescription.intervals }} empty="" />}</div> : <div className="program-awaiting"><Dumbbell aria-hidden="true" /><strong>No strength prescription approved yet</strong><span>No sample or invented workout will be substituted. Complete your Profile, then request a coach program.</span></div>}
    <div className="program-bottom"><p>{edited ? "Your edits apply to this session. The saved program stays unchanged." : "Proposed changes never replace your program until you approve. Targets are not logged performance."}</p><div className="empty-actions"><Button variant={ready ? "outline" : "default"} className={!ready ? "lime-button" : "min-h-11"} disabled={reviewing || creating} onClick={() => void review()}>{reviewing ? <LoaderCircle className="animate-spin" /> : <Bot />} {ready ? "Review with coach" : "Prepare with coach"}</Button>{ready && <Button className="lime-button" disabled={creating || reviewing} onClick={() => void onStart(plan!.name, prescription, plan!.id)}><ArrowRight /> Start this workout</Button>}</div></div>
  </article>;
}

function WorkoutCard({ session, plans, drafts, unsaved, mutate, queueDraft, saveEntryDraft, discardDraft, retryDraft }: { session: WorkoutSession; plans: PlanVersion[]; drafts: JournalDraft[]; unsaved: boolean; mutate: Mutate; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft; retryDraft: (draft: JournalDraft) => Promise<void> }) {
  const prescription = currentPrescription(session);
  const total = prescription.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) + prescription.intervals.reduce((sum, interval) => sum + interval.rounds, 0);
  const completed = leafRecords(session.actualSets).length + leafRecords(session.actualIntervals).filter(({ completed: done }) => done).length;
  const progress = total ? Math.min(100, (completed / total) * 100) : 0;
  const [completing, setCompleting] = useState(false);

  async function revise(next: PrescriptionSnapshot, reason: string) {
    await mutate({ action: "reviseSession", mutationId: crypto.randomUUID(), sessionId: session.id, expectedVersion: session.version, reason, prescription: next });
  }

  async function complete() {
    setCompleting(true);
    try { await mutate({ action: "completeSession", mutationId: crypto.randomUUID(), sessionId: session.id, expectedVersion: session.version, completedAt: new Date().toISOString() }); }
    finally { setCompleting(false); }
  }

  return <article className="workout-card">
    <div className="workout-summary"><div><p className="eyebrow">IN PROGRESS · VERSION {session.version}</p><h2>{session.title}</h2></div><div className="progress-label"><strong>{completed}</strong><span>/ {total || "—"} logged</span></div></div>
    <Progress value={progress} aria-label={`${Math.round(progress)} percent logged`} className="stride-progress" />
    <Tabs defaultValue="live" className="workout-tabs">
      <TabsList variant="line" aria-label="Workout versions"><TabsTrigger value="original">Original</TabsTrigger><TabsTrigger value="live">Live plan</TabsTrigger><TabsTrigger value="actual">Actual</TabsTrigger></TabsList>
      <TabsContent value="original"><PrescriptionReadOnly prescription={session.originalPrescription} empty="The original workout started blank." /></TabsContent>
      <TabsContent value="live">
        <div className="exercise-list">
          {prescription.exercises.map((exercise, index) => <ExerciseRow mutate={mutate} key={exercise.id} exercise={exercise} index={index} actual={session.actualSets.filter(({ exerciseId }) => exerciseId === exercise.id)} session={session} drafts={drafts} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} onEdit={(next) => revise({ ...prescription, exercises: prescription.exercises.map((item) => item.id === exercise.id ? next : item) }, `Revised ${exercise.name}`)} />)}
          {prescription.intervals.map((interval, index) => <IntervalRow key={interval.id} interval={interval} index={index} actual={session.actualIntervals.filter(({ intervalId }) => intervalId === interval.id)} session={session} drafts={drafts} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} onEdit={(next) => revise({ ...prescription, intervals: prescription.intervals.map((item) => item.id === interval.id ? next : item) }, `Revised ${interval.label}`)} />)}
          {prescription.exercises.length === 0 && prescription.intervals.length === 0 && <div className="blank-builder"><Plus aria-hidden="true" /><p><strong>Add your first block</strong><span>This workout is blank and editable.</span></p></div>}
        </div>
        <div className="builder-actions"><AddExerciseDialog onAdd={(exercise) => revise({ ...prescription, exercises: [...prescription.exercises, exercise] }, "Added exercise")} /><AddIntervalDialog onAdd={(interval) => revise({ ...prescription, intervals: [...prescription.intervals, interval] }, "Added interval")} /><SavePlanDialog prescription={prescription} plans={plans} mutate={mutate} /></div>
      </TabsContent>
      <TabsContent value="actual"><Actuals session={session} mutate={mutate} unsaved={unsaved} /></TabsContent>
    </Tabs>
    {session.revisions.length > 0 && <details className="revision-list"><summary>Revision history · {session.revisions.length}</summary>{session.revisions.map((revision) => <p key={revision.id}><strong>v{revision.version}</strong> {revision.reason || "Plan updated"} <span>{formatDate(revision.createdAt)}</span></p>)}</details>}
    {drafts.length > 0 && <div className="draft-list" aria-live="polite"><p className="eyebrow">RECOVERABLE ENTRIES</p>{drafts.map((draft) => <div key={draft.mutationId}><span className={`save-dot ${draft.status}`} /> <strong>{draft.action.startsWith("edit-") ? "Unsubmitted entry" : draft.action === "logSet" ? "Set" : "Interval"}</strong><span>{draft.action.startsWith("edit-") ? "Unsubmitted changes" : draft.status === "saving" ? "Saving…" : draft.status === "error" ? draft.error : "Pending"}</span>{draft.status === "error" && !draft.action.startsWith("edit-") && <Button variant="outline" className="min-h-11" onClick={() => void retryDraft(draft)}><RefreshCw /> Retry</Button>}</div>)}</div>}
    <div className="workout-delete"><DeleteEntryDialog label="Delete workout" title={`Delete ${session.title}?`} description="This removes this workout, its logged entries, edit history and drafts from this browser. Saved programs stay available." action={{ action: "deleteSession", sessionId: session.id }} mutate={mutate} /></div>
    <div className="workout-footer"><span>{unsaved ? <><AlertCircle /> Save pending entries before completion</> : <><CheckCircle2 /> All entries saved</>}</span><Button className="lime-button" disabled={unsaved || completing} onClick={() => void complete()}>{completing ? <LoaderCircle className="animate-spin" /> : <Check />} Complete workout</Button></div>
  </article>;
}

function ExerciseRow({ exercise, index, actual, session, drafts, queueDraft, saveEntryDraft, discardDraft, onEdit, mutate }: { mutate: Mutate; exercise: PrescriptionExercise; index: number; actual: ActualSet[]; session: WorkoutSession; drafts: JournalDraft[]; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft; onEdit: (exercise: PrescriptionExercise) => Promise<void> }) {
  return <div className="exercise-row"><span className="exercise-index">{String(index + 1).padStart(2, "0")}</span><div><h3>{exercise.name}</h3><p>{exercise.sets.length} {exercise.sets.length === 1 ? "set" : "sets"} · {leafRecords(actual).length} logged{exercise.notes ? ` · ${exercise.notes}` : ""}</p></div><div className="row-actions"><EditExerciseDialog exercise={exercise} onSave={onEdit} />{actual.length > 0 && <DeleteEntryDialog label="Delete logged sets" title={`Delete logged sets for ${exercise.name}?`} description="This removes every logged set for this exercise and its edit history. The planned exercise stays in your workout." disabled={drafts.some(draft => draft.status !== "saved")} action={{ action: "deleteExerciseLogs", sessionId: session.id, exerciseId: exercise.id }} mutate={mutate} />}<LogSetDialog exercise={exercise} session={session} nextSet={Math.max(0, ...actual.map(set => set.setNumber)) + 1} drafts={drafts} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} /></div></div>;
}

function IntervalRow({ interval, index, actual, session, drafts, queueDraft, saveEntryDraft, discardDraft, onEdit }: { interval: PrescriptionInterval; index: number; actual: ActualInterval[]; session: WorkoutSession; drafts: JournalDraft[]; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft; onEdit: (interval: PrescriptionInterval) => Promise<void> }) {
  return <div className="exercise-row"><span className="exercise-index">I{String(index + 1).padStart(2, "0")}</span><div><h3>{interval.label}</h3><p>{interval.rounds} rounds · {interval.workSeconds ? `${interval.workSeconds}s work` : "open duration"} · {actual.filter(({ completed }) => completed).length} logged</p></div><div className="row-actions"><EditIntervalDialog interval={interval} onSave={onEdit} /><LogIntervalDialog interval={interval} session={session} nextRound={Math.max(0, ...actual.map(interval => interval.round)) + 1} drafts={drafts} queueDraft={queueDraft} saveEntryDraft={saveEntryDraft} discardDraft={discardDraft} /></div></div>;
}

function PrescriptionReadOnly({ prescription, empty }: { prescription: PrescriptionSnapshot; empty: string }) {
  if (prescription.exercises.length === 0 && prescription.intervals.length === 0) return <p className="empty-inline">{empty}</p>;
  return <div className="comparison-grid">{prescription.exercises.map((exercise) => { const first = exercise.sets[0]; return <div key={exercise.id}><Dumbbell /><strong>{exercise.name}</strong><span>{exercise.sets.length} sets{first?.reps !== null && first?.reps !== undefined ? ` · ${first.reps} reps` : ""}{first?.weight !== null && first?.weight !== undefined ? ` · ${first.weight} ${first.weightUnit}` : ""}</span></div>; })}{prescription.intervals.map((interval) => <div key={interval.id}><Clock3 /><strong>{interval.label}</strong><span>{interval.rounds} rounds{interval.workSeconds !== null ? ` · ${interval.workSeconds}s work` : ""}{interval.restSeconds !== null ? ` · ${interval.restSeconds}s rest` : ""}</span></div>)}</div>;
}

type DeleteAction = Extract<JournalAction, { action: "deleteProfileFact" | "deleteSet" | "deleteInterval" | "deleteExerciseLogs" | "deleteSession" }>;
type DeleteTarget = DeleteAction extends infer Action ? Action extends DeleteAction ? Omit<Action, "mutationId"> : never : never;

export function DeleteEntryDialog({ label = "Delete", title, description, action, mutate, disabled = false, onDeleted }: { label?: string; title: string; description: string; action: DeleteTarget; mutate: Mutate; disabled?: boolean; onDeleted?: () => void }) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(false);
  const [retryMutation] = useRetryableMutation(mutate);
  async function remove() {
    setDeleting(true); setError(false);
    const result = await retryMutation(JSON.stringify(action), () => ({ ...action, mutationId: crypto.randomUUID() } as DeleteAction));
    setDeleting(false);
    if (result === undefined) setError(true);
    else { setOpen(false); onDeleted?.(); }
  }
  return <AlertDialog open={open} onOpenChange={(next) => { if (!deleting) { setOpen(next); setError(false); } }}><AlertDialogTrigger asChild><Button variant="ghost" className="min-h-11" disabled={disabled}>{label}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription>{description} This cannot be undone.</AlertDialogDescription></AlertDialogHeader>{error && <p className="inline-error" role="alert">The entry could not be deleted. Try again.</p>}<AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><Button variant="destructive" className="min-h-11" disabled={deleting} onClick={() => void remove()}>{deleting ? "Deleting…" : "Delete"}</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>;
}

export function Actuals({ session, mutate, unsaved = false }: { session: WorkoutSession; mutate: Mutate; unsaved?: boolean }) {
  const sets = leafRecords(session.actualSets);
  const intervals = leafRecords(session.actualIntervals);
  const prescription = currentPrescription(session);
  if (sets.length === 0 && intervals.length === 0) return <p className="empty-inline">No completed work logged yet.</p>;
  return <><div className="actual-list">{sets.map((set) => <p key={set.id}><span>SET {set.setNumber}</span><strong>{prescription.exercises.find(exercise => exercise.id === set.exerciseId)?.name ?? "Exercise"} · {set.reps ?? "—"} reps {set.weight !== null ? `· ${set.weight} ${set.weightUnit}` : ""}</strong><small>{set.rpe !== null ? `RPE ${set.rpe} · ` : ""}{formatDate(set.occurredAt)}</small><span className="row-actions"><EditSetDialog actual={set} mutate={mutate} /><DeleteEntryDialog title={`Delete set ${set.setNumber}?`} description="This removes the logged set and all its edit history." action={{ action: "deleteSet", sessionId: session.id, setId: set.id }} mutate={mutate} /></span></p>)}{intervals.map((interval) => <p key={interval.id}><span>ROUND {interval.round}</span><strong>{prescription.intervals.find(item => item.id === interval.intervalId)?.label ?? "Interval"} · {interval.durationSeconds !== null ? `${interval.durationSeconds}s` : "Duration missing"}{interval.distanceMeters !== null ? ` · ${interval.distanceMeters}m` : ""}</strong><small>{interval.completed ? "Completed" : "Not completed"} · {formatDate(interval.occurredAt)}</small><span className="row-actions"><EditIntervalLogDialog actual={interval} mutate={mutate} /><DeleteEntryDialog title={`Delete interval round ${interval.round}?`} description="This removes the logged interval round and all its edit history." action={{ action: "deleteInterval", sessionId: session.id, intervalId: interval.id }} mutate={mutate} /></span></p>)}</div><div className="logged-exercise-actions">{[...new Set(sets.map(set => set.exerciseId))].map(exerciseId => {
    const name = prescription.exercises.find(exercise => exercise.id === exerciseId)?.name ?? "exercise";
    return <DeleteEntryDialog disabled={unsaved} key={exerciseId} label={`Delete ${name} logs`} title={`Delete logged sets for ${name}?`} description="This removes every logged set for this exercise and its edit history. The planned exercise stays in your workout." action={{ action: "deleteExerciseLogs", sessionId: session.id, exerciseId }} mutate={mutate} />;
  })}</div></>;
}

function EditSetDialog({ actual, mutate }: { actual: ActualSet; mutate: Mutate }) {
  const [retryMutation] = useRetryableMutation(mutate);
  const [open, setOpen] = useState(false); const [saving, setSaving] = useState(false); const [reps, setReps] = useState(actual.reps?.toString() ?? ""); const [weight, setWeight] = useState(actual.weight?.toString() ?? ""); const [unit, setUnit] = useState<WeightUnit>(actual.weightUnit ?? "kg"); const [rpe, setRpe] = useState(actual.rpe?.toString() ?? ""); const [notes, setNotes] = useState(actual.notes ?? "");
  async function save() { setSaving(true); const result = await retryMutation(JSON.stringify([actual.id, reps, weight, unit, rpe, notes]), () => ({ action: "logSet", mutationId: crypto.randomUUID(), set: { ...actual, id: crypto.randomUUID(), reps: numberOrNull(reps), weight: numberOrNull(weight), weightUnit: weight ? unit : null, rpe: numberOrNull(rpe), notes: notes.trim() || null, occurredAt: new Date().toISOString(), provenance: provenance(), timezone: timezone(), supersedesId: actual.id } })); setSaving(false); if (result !== undefined) setOpen(false); }
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="ghost" size="sm" className="min-h-11">Edit</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Edit set {actual.setNumber}</DialogTitle><DialogDescription>The original log remains in correction history.</DialogDescription></DialogHeader><div className="form-grid"><Field label="Reps"><Input type="number" min="0" value={reps} onChange={(event) => setReps(event.target.value)} /></Field><Field label="Weight"><Input type="number" min="0" step="0.1" value={weight} onChange={(event) => setWeight(event.target.value)} /></Field><Field label="Unit"><Select value={unit} onValueChange={(value) => setUnit(value as WeightUnit)}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kg">kg</SelectItem><SelectItem value="lb">lb</SelectItem></SelectContent></Select></Field><Field label="RPE"><Input type="number" min="0" max="10" value={rpe} onChange={(event) => setRpe(event.target.value)} /></Field></div><Field label="Notes"><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><DialogFooter><Button className="lime-button" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="animate-spin" /> : <Check />} Save changes</Button></DialogFooter></DialogContent></Dialog>;
}

function EditIntervalLogDialog({ actual, mutate }: { actual: ActualInterval; mutate: Mutate }) {
  const [retryMutation] = useRetryableMutation(mutate);
  const [open, setOpen] = useState(false); const [saving, setSaving] = useState(false); const [elapsed, setElapsed] = useState(actual.elapsedSeconds?.toString() ?? actual.durationSeconds?.toString() ?? ""); const [moving, setMoving] = useState(actual.movingSeconds?.toString() ?? ""); const [distance, setDistance] = useState(actual.distanceMeters?.toString() ?? ""); const [completed, setCompleted] = useState(actual.completed); const [notes, setNotes] = useState(actual.notes ?? "");
  async function save() { setSaving(true); const result = await retryMutation(JSON.stringify([actual.id, elapsed, moving, distance, completed, notes]), () => ({ action: "logInterval", mutationId: crypto.randomUUID(), interval: { ...actual, id: crypto.randomUUID(), durationSeconds: numberOrNull(elapsed), elapsedSeconds: numberOrNull(elapsed), movingSeconds: numberOrNull(moving), distanceMeters: numberOrNull(distance), completed, notes: notes.trim() || null, occurredAt: new Date().toISOString(), provenance: provenance(), timezone: timezone(), supersedesId: actual.id } })); setSaving(false); if (result !== undefined) setOpen(false); }
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="ghost" size="sm" className="min-h-11">Edit</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Edit interval round {actual.round}</DialogTitle><DialogDescription>The original log remains in correction history.</DialogDescription></DialogHeader><div className="form-grid"><Field label="Elapsed seconds"><Input type="number" min="0" value={elapsed} onChange={(event) => setElapsed(event.target.value)} /></Field><Field label="Moving seconds"><Input type="number" min="0" value={moving} onChange={(event) => setMoving(event.target.value)} /></Field><Field label="Distance meters"><Input type="number" min="0" value={distance} onChange={(event) => setDistance(event.target.value)} /></Field></div><label className="check-row"><Checkbox checked={completed} onCheckedChange={(value) => setCompleted(value === true)} /> Mark complete</label><Field label="Notes"><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><DialogFooter><Button className="lime-button" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="animate-spin" /> : <Check />} Save changes</Button></DialogFooter></DialogContent></Dialog>;
}

function AddExerciseDialog({ onAdd }: { onAdd: (exercise: PrescriptionExercise) => Promise<void> }) {
  const [open, setOpen] = useState(false); const [name, setName] = useState(""); const [sets, setSets] = useState("3"); const [reps, setReps] = useState(""); const [weight, setWeight] = useState(""); const [unit, setUnit] = useState<WeightUnit>("kg"); const [saving, setSaving] = useState(false);
  async function submit() { setSaving(true); try { const template: PrescriptionSet = { reps: numberOrNull(reps), weight: numberOrNull(weight), weightUnit: weight ? unit : null, durationSeconds: null, distanceMeters: null, restSeconds: null }; await onAdd({ id: crypto.randomUUID(), name: name.trim(), notes: null, sets: Array.from({ length: Number(sets) }, () => ({ ...template })) }); setOpen(false); setName(""); } finally { setSaving(false); } }
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="outline" className="min-h-11"><Plus /> Add exercise</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Add exercise</DialogTitle><DialogDescription>This creates a new live revision while preserving the original.</DialogDescription></DialogHeader><Field label="Exercise name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><div className="form-grid"><Field label="Sets"><Input type="number" min="1" max="20" value={sets} onChange={(e) => setSets(e.target.value)} /></Field><Field label="Reps"><Input type="number" min="0" value={reps} onChange={(e) => setReps(e.target.value)} placeholder="Optional" /></Field><Field label="Weight"><Input type="number" min="0" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="Optional" /></Field><Field label="Unit"><Select value={unit} onValueChange={(value) => setUnit(value as WeightUnit)}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kg">kg</SelectItem><SelectItem value="lb">lb</SelectItem></SelectContent></Select></Field></div><DialogFooter><Button className="lime-button" disabled={!name.trim() || !Number(sets) || saving} onClick={() => void submit()}>{saving ? <LoaderCircle className="animate-spin" /> : <Plus />} Add</Button></DialogFooter></DialogContent></Dialog>;
}

function AddIntervalDialog({ onAdd }: { onAdd: (interval: PrescriptionInterval) => Promise<void> }) {
  const [open, setOpen] = useState(false); const [label, setLabel] = useState(""); const [rounds, setRounds] = useState("5"); const [work, setWork] = useState(""); const [rest, setRest] = useState(""); const [saving, setSaving] = useState(false);
  async function submit() { setSaving(true); try { await onAdd({ id: crypto.randomUUID(), label: label.trim(), rounds: Number(rounds), workSeconds: numberOrNull(work), restSeconds: numberOrNull(rest), distanceMeters: null }); setOpen(false); setLabel(""); } finally { setSaving(false); } }
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="outline" className="min-h-11"><Clock3 /> Add interval</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Add interval block</DialogTitle><DialogDescription>Elapsed time and moving time stay separate when you log each round.</DialogDescription></DialogHeader><Field label="Interval name"><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field><div className="form-grid"><Field label="Rounds"><Input type="number" min="1" value={rounds} onChange={(e) => setRounds(e.target.value)} /></Field><Field label="Work seconds"><Input type="number" min="0" value={work} onChange={(e) => setWork(e.target.value)} placeholder="Optional" /></Field><Field label="Rest seconds"><Input type="number" min="0" value={rest} onChange={(e) => setRest(e.target.value)} placeholder="Optional" /></Field></div><DialogFooter><Button className="lime-button" disabled={!label.trim() || !Number(rounds) || saving} onClick={() => void submit()}>{saving ? <LoaderCircle className="animate-spin" /> : <Plus />} Add</Button></DialogFooter></DialogContent></Dialog>;
}

function EditExerciseDialog({ exercise, onSave }: { exercise: PrescriptionExercise; onSave: (exercise: PrescriptionExercise) => Promise<void> }) {
  const first = exercise.sets[0];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(exercise.name);
  const [sets, setSets] = useState(String(exercise.sets.length));
  const [reps, setReps] = useState(first?.reps?.toString() ?? "");
  const [weight, setWeight] = useState(first?.weight?.toString() ?? "");
  const [unit, setUnit] = useState<WeightUnit>(first?.weightUnit ?? "kg");

  async function save() {
    const template: PrescriptionSet = { ...first, reps: numberOrNull(reps), weight: numberOrNull(weight), weightUnit: weight ? unit : null, durationSeconds: first?.durationSeconds ?? null, distanceMeters: first?.distanceMeters ?? null, restSeconds: first?.restSeconds ?? null };
    await onSave({ ...exercise, name: name.trim(), sets: Array.from({ length: Number(sets) }, () => ({ ...template })) });
    setOpen(false);
  }

  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="ghost" className="min-h-11">Edit</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Edit live exercise</DialogTitle><DialogDescription>The original prescription stays unchanged.</DialogDescription></DialogHeader><Field label="Exercise name"><Input value={name} onChange={(event) => setName(event.target.value)} /></Field><div className="form-grid"><Field label="Sets"><Input type="number" min="1" value={sets} onChange={(event) => setSets(event.target.value)} /></Field><Field label="Reps"><Input type="number" min="0" value={reps} onChange={(event) => setReps(event.target.value)} /></Field><Field label="Weight"><Input type="number" min="0" step="0.1" value={weight} onChange={(event) => setWeight(event.target.value)} /></Field><Field label="Unit"><Select value={unit} onValueChange={(value) => setUnit(value as WeightUnit)}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kg">kg</SelectItem><SelectItem value="lb">lb</SelectItem></SelectContent></Select></Field></div><DialogFooter><Button className="lime-button" disabled={!name.trim() || !Number(sets)} onClick={() => void save()}><Check /> Save revision</Button></DialogFooter></DialogContent></Dialog>;
}

function EditIntervalDialog({ interval, onSave }: { interval: PrescriptionInterval; onSave: (interval: PrescriptionInterval) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(interval.label);
  const [rounds, setRounds] = useState(String(interval.rounds));
  const [work, setWork] = useState(interval.workSeconds?.toString() ?? "");
  const [rest, setRest] = useState(interval.restSeconds?.toString() ?? "");

  async function save() {
    await onSave({ ...interval, label: label.trim(), rounds: Number(rounds), workSeconds: numberOrNull(work), restSeconds: numberOrNull(rest) });
    setOpen(false);
  }

  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="ghost" className="min-h-11">Edit</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Edit live interval</DialogTitle><DialogDescription>The original prescription stays unchanged.</DialogDescription></DialogHeader><Field label="Interval name"><Input value={label} onChange={(event) => setLabel(event.target.value)} /></Field><div className="form-grid"><Field label="Rounds"><Input type="number" min="1" value={rounds} onChange={(event) => setRounds(event.target.value)} /></Field><Field label="Work seconds"><Input type="number" min="0" value={work} onChange={(event) => setWork(event.target.value)} /></Field><Field label="Rest seconds"><Input type="number" min="0" value={rest} onChange={(event) => setRest(event.target.value)} /></Field></div><DialogFooter><Button className="lime-button" disabled={!label.trim() || !Number(rounds)} onClick={() => void save()}><Check /> Save revision</Button></DialogFooter></DialogContent></Dialog>;
}

function SavePlanDialog({ prescription, plans, mutate }: { prescription: PrescriptionSnapshot; plans: PlanVersion[]; mutate: Mutate }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [planId, setPlanId] = useState("new");

  async function save() {
    const existing = planId === "new" ? [] : plans.filter((plan) => plan.planId === planId);
    const nextPlanId = planId === "new" ? crypto.randomUUID() : planId;
    const nextVersion = existing.length ? Math.max(...existing.map(({ version }) => version)) + 1 : 1;
    const result = await mutate({
      action: "savePlanVersion",
      mutationId: crypto.randomUUID(),
      plan: { id: crypto.randomUUID(), planId: nextPlanId, version: nextVersion, name: name.trim(), prescription },
    });
    if (result !== undefined) setOpen(false);
  }

  const latestPlans = [...new Map(plans.map((plan) => [plan.planId, plan])).values()];
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline" className="min-h-11"><CopyPlus /> Save as plan</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Save reusable plan</DialogTitle><DialogDescription>Save a new immutable plan or create the next version. Existing workouts will not change.</DialogDescription></DialogHeader>
      <Field label="Plan name"><Input value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Version path"><Select value={planId} onValueChange={setPlanId}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">New plan · version 1</SelectItem>{latestPlans.map((plan) => <SelectItem key={plan.planId} value={plan.planId}>New version of {plan.name}</SelectItem>)}</SelectContent></Select></Field>
      <DialogFooter><Button className="lime-button" disabled={!name.trim()} onClick={() => void save()}><Check /> Save plan</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function LogSetDialog({ exercise, session, nextSet, drafts, queueDraft, saveEntryDraft, discardDraft }: { exercise: PrescriptionExercise; session: WorkoutSession; nextSet: number; drafts: JournalDraft[]; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft }) {
  const prescription = exercise.sets[Math.min(nextSet - 1, exercise.sets.length - 1)]; const entryKey = `set:${exercise.id}:${nextSet}`; const recovered = drafts.find((draft) => draft.action === "edit-set" && (draft.payload as { entryKey?: string }).entryKey === entryKey); const queued = drafts.find((draft) => { const set = (draft.payload as { set?: ActualSet }).set; return draft.action === "logSet" && set?.exerciseId === exercise.id && set.setNumber === nextSet; }); const fields = (recovered?.payload as { fields?: Record<string, string> } | undefined)?.fields; const [open, setOpen] = useState(false); const [reps, setReps] = useState(fields?.reps ?? prescription?.reps?.toString() ?? ""); const [weight, setWeight] = useState(fields?.weight ?? prescription?.weight?.toString() ?? ""); const [unit, setUnit] = useState<WeightUnit>((fields?.unit as WeightUnit) ?? prescription?.weightUnit ?? "kg"); const [rpe, setRpe] = useState(fields?.rpe ?? ""); const [equipment, setEquipment] = useState(fields?.equipment ?? ""); const [loadBasis, setLoadBasis] = useState<"" | "per_hand" | "total">((fields?.loadBasis as "" | "per_hand" | "total") ?? ""); const [notes, setNotes] = useState(fields?.notes ?? "");
  function persist(next: Partial<Record<string, string>>) { saveEntryDraft("edit-set", entryKey, { fields: { reps, weight, unit, rpe, equipment, loadBasis, notes, ...next } }, recovered?.mutationId); }
  async function submit() { const set: ActualSet = { id: crypto.randomUUID(), sessionId: session.id, exerciseId: exercise.id, setNumber: nextSet, reps: numberOrNull(reps), weight: numberOrNull(weight), weightUnit: weight ? unit : null, durationSeconds: null, distanceMeters: null, rpe: numberOrNull(rpe), notes: notes.trim() || null, occurredAt: new Date().toISOString(), timezone: timezone(), provenance: provenance(), equipment: equipment.trim() || null, loadBasis: loadBasis || null, rpeScale: rpe ? "0-10" : null }; setOpen(false); await queueDraft("logSet", { set }, recovered?.mutationId); }
  function handleOpen(next: boolean) { if (next && fields) { setReps(fields.reps ?? ""); setWeight(fields.weight ?? ""); setUnit((fields.unit as WeightUnit) ?? "kg"); setRpe(fields.rpe ?? ""); setEquipment(fields.equipment ?? ""); setLoadBasis((fields.loadBasis as "" | "per_hand" | "total") ?? ""); setNotes(fields.notes ?? ""); } setOpen(next); }
  return <Dialog open={open} onOpenChange={handleOpen}><DialogTrigger asChild><Button variant="outline" className="min-h-11" disabled={Boolean(queued)}>{queued ? "Entry pending · retry below" : <>Log set <ArrowRight /></>}</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>{exercise.name} · set {nextSet}</DialogTitle><DialogDescription>Prescribed values are prefilled. Change them to record what you actually did. Unsubmitted changes recover after reload.</DialogDescription></DialogHeader><div className="form-grid"><Field label="Reps"><Input type="number" min="0" value={reps} onChange={(e) => { setReps(e.target.value); persist({ reps: e.target.value }); }} /></Field><Field label="Weight"><Input type="number" min="0" step="0.1" value={weight} onChange={(e) => { setWeight(e.target.value); persist({ weight: e.target.value }); }} /></Field><Field label="Unit"><Select value={unit} onValueChange={(value) => { setUnit(value as WeightUnit); persist({ unit: value }); }}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="kg">kg</SelectItem><SelectItem value="lb">lb</SelectItem></SelectContent></Select></Field><Field label="RPE (0–10)"><Input type="number" min="0" max="10" step="0.5" value={rpe} onChange={(e) => { setRpe(e.target.value); persist({ rpe: e.target.value }); }} /></Field><Field label="Equipment"><Input value={equipment} onChange={(event) => { setEquipment(event.target.value); persist({ equipment: event.target.value }); }} placeholder="Optional" /></Field><Field label="Load basis"><Select value={loadBasis || "unspecified"} onValueChange={(value) => { const next = value === "unspecified" ? "" : value as "per_hand" | "total"; setLoadBasis(next); persist({ loadBasis: next }); }}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="unspecified">Unspecified</SelectItem><SelectItem value="per_hand">Per hand</SelectItem><SelectItem value="total">Total load</SelectItem></SelectContent></Select></Field></div><Field label="Notes"><Textarea value={notes} onChange={(e) => { setNotes(e.target.value); persist({ notes: e.target.value }); }} /></Field><DialogFooter>{recovered && <Button variant="ghost" onClick={() => { discardDraft(recovered.mutationId); setOpen(false); }}>Discard entry</Button>}<Button className="lime-button" onClick={() => void submit()}><Check /> Save actual set</Button></DialogFooter></DialogContent></Dialog>;
}

function LogIntervalDialog({ interval, session, nextRound, drafts, queueDraft, saveEntryDraft, discardDraft }: { interval: PrescriptionInterval; session: WorkoutSession; nextRound: number; drafts: JournalDraft[]; queueDraft: QueueDraft; saveEntryDraft: SaveEntryDraft; discardDraft: DiscardDraft }) {
  const entryKey = `interval:${interval.id}:${nextRound}`; const recovered = drafts.find((draft) => draft.action === "edit-interval" && (draft.payload as { entryKey?: string }).entryKey === entryKey); const queued = drafts.find((draft) => { const actual = (draft.payload as { interval?: ActualInterval }).interval; return draft.action === "logInterval" && actual?.intervalId === interval.id && actual.round === nextRound; }); const fields = (recovered?.payload as { fields?: Record<string, string> } | undefined)?.fields; const [open, setOpen] = useState(false); const [elapsed, setElapsed] = useState(fields?.elapsed ?? interval.workSeconds?.toString() ?? ""); const [moving, setMoving] = useState(fields?.moving ?? ""); const [distance, setDistance] = useState(fields?.distance ?? interval.distanceMeters?.toString() ?? ""); const [completed, setCompleted] = useState(fields?.completed ? fields.completed === "true" : true); const [device, setDevice] = useState<"manual" | "watch" | "treadmill">((fields?.device as "manual" | "watch" | "treadmill") ?? "manual"); const [notes, setNotes] = useState(fields?.notes ?? "");
  function persist(next: Partial<Record<string, string>>) { saveEntryDraft("edit-interval", entryKey, { fields: { elapsed, moving, distance, completed: String(completed), device, notes, ...next } }, recovered?.mutationId); }
  async function submit() { const actual: ActualInterval = { id: crypto.randomUUID(), sessionId: session.id, intervalId: interval.id, round: nextRound, durationSeconds: numberOrNull(elapsed), elapsedSeconds: numberOrNull(elapsed), movingSeconds: numberOrNull(moving), distanceMeters: numberOrNull(distance), completed, notes: notes.trim() || null, occurredAt: new Date().toISOString(), timezone: timezone(), provenance: provenance(), device }; setOpen(false); await queueDraft("logInterval", { interval: actual }, recovered?.mutationId); }
  function handleOpen(next: boolean) { if (next && fields) { setElapsed(fields.elapsed ?? ""); setMoving(fields.moving ?? ""); setDistance(fields.distance ?? ""); setCompleted(fields.completed !== "false"); setDevice((fields.device as "manual" | "watch" | "treadmill") ?? "manual"); setNotes(fields.notes ?? ""); } setOpen(next); }
  return <Dialog open={open} onOpenChange={handleOpen}><DialogTrigger asChild><Button variant="outline" className="min-h-11" disabled={Boolean(queued)}>{queued ? "Entry pending · retry below" : <>Log round <ArrowRight /></>}</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>{interval.label} · round {nextRound}</DialogTitle><DialogDescription>Leave unknown values blank. Missing does not mean zero. Unsubmitted changes recover after reload.</DialogDescription></DialogHeader><div className="form-grid"><Field label="Elapsed seconds"><Input type="number" min="0" value={elapsed} onChange={(e) => { setElapsed(e.target.value); persist({ elapsed: e.target.value }); }} /></Field><Field label="Moving seconds"><Input type="number" min="0" value={moving} onChange={(e) => { setMoving(e.target.value); persist({ moving: e.target.value }); }} placeholder="Optional" /></Field><Field label="Distance meters"><Input type="number" min="0" value={distance} onChange={(e) => { setDistance(e.target.value); persist({ distance: e.target.value }); }} placeholder="Optional" /></Field><Field label="Device"><Select value={device} onValueChange={(value) => { const next = value as "manual" | "watch" | "treadmill"; setDevice(next); persist({ device: next }); }}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="manual">Manual</SelectItem><SelectItem value="watch">Watch</SelectItem><SelectItem value="treadmill">Treadmill</SelectItem></SelectContent></Select></Field></div><label className="check-row"><Checkbox checked={completed} onCheckedChange={(value) => { const checked = value === true; setCompleted(checked); persist({ completed: String(checked) }); }} /> Mark this round complete</label><Field label="Notes"><Textarea value={notes} onChange={(e) => { setNotes(e.target.value); persist({ notes: e.target.value }); }} /></Field><DialogFooter>{recovered && <Button variant="ghost" onClick={() => { discardDraft(recovered.mutationId); setOpen(false); }}>Discard entry</Button>}<Button className="lime-button" onClick={() => void submit()}><Check /> Save interval</Button></DialogFooter></DialogContent></Dialog>;
}

function SymptomsPanel({ symptoms, mutate }: { symptoms: Symptom[]; mutate: Mutate }) {
  const openSymptoms = symptoms.filter(({ status }) => status === "open"); const [name, setName] = useState(""); const [severity, setSeverity] = useState(""); const [notes, setNotes] = useState(""); const [dialog, setDialog] = useState(false);
  async function record(kind: "opened" | "resolved", symptom?: Symptom) { const symptomId = symptom?.id ?? crypto.randomUUID(); await mutate({ action: "recordSymptom", mutationId: crypto.randomUUID(), symptomId, name: symptom?.name ?? name.trim(), provenance: provenance(), event: { id: crypto.randomUUID(), symptomId, kind, severity: kind === "resolved" ? null : numberOrNull(severity), notes: kind === "resolved" ? "Marked resolved by user" : notes.trim() || null, occurredAt: new Date().toISOString(), timezone: timezone() } }); setName(""); setSeverity(""); setNotes(""); setDialog(false); }
  return <section className="support-card" aria-labelledby="symptoms-title"><div className="section-heading"><div><p className="eyebrow">CHECK-IN</p><h2 id="symptoms-title">Symptoms</h2></div><Dialog open={dialog} onOpenChange={setDialog}><DialogTrigger asChild><Button variant="outline" className="min-h-11"><Plus /> Record symptom</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Record a symptom</DialogTitle><DialogDescription>This is a journal entry, not a diagnosis or medical clearance.</DialogDescription></DialogHeader><Field label="Symptom"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Severity (0–10, optional)"><Input type="number" min="0" max="10" value={severity} onChange={(e) => setSeverity(e.target.value)} /></Field><Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field><DialogFooter><Button disabled={!name.trim()} className="lime-button" onClick={() => void record("opened")}><Plus /> Save event</Button></DialogFooter></DialogContent></Dialog></div>{openSymptoms.length === 0 ? <p className="empty-inline">No unresolved symptoms recorded. This is not medical clearance.</p> : <div className="symptom-list">{openSymptoms.map((symptom) => <div key={symptom.id}><span><strong>{symptom.name}</strong><small>Opened {formatDate(symptom.openedAt)} · user reported</small></span><Button variant="outline" className="min-h-11" onClick={() => void record("resolved", symptom)}>Mark resolved</Button></div>)}</div>}</section>;
}

export function ProfileView({ data, mutate, onGoals }: { data: JournalBootstrap | null; mutate: Mutate; onGoals: () => void }) {
  const [retryMutation, resetMutation] = useRetryableMutation(mutate);
  const [field, setField] = useState(""); const [value, setValue] = useState(""); const [unit, setUnit] = useState(""); const [kind, setKind] = useState<EpistemicKind>("user_reported"); const [sourceName, setSourceName] = useState(""); const [supersedes, setSupersedes] = useState<string | null>(null); const [preview, setPreview] = useState<ImportPreview | null>(null); const [previewKind, setPreviewKind] = useState<"import" | "restore">("import"); const [archive, setArchive] = useState(""); const [archiveError, setArchiveError] = useState<string | null>(null); const [confirmation, setConfirmation] = useState(""); const [skippedWorkouts, setSkippedWorkouts] = useState(0); const [archiveIsCsv, setArchiveIsCsv] = useState(false);
  const [savingFact, setSavingFact] = useState(false);
  const [factSaved, setFactSaved] = useState(false);
  const facts = data?.profileFacts ?? [];
  const supersededIds = new Set(facts.map(({ supersedesId }) => supersedesId).filter(Boolean));
  const currentFacts = facts.filter(({ id }) => !supersededIds.has(id));
  const factHistory = facts.filter(({ id }) => supersededIds.has(id));
  // 60 bpm is the engine's resting default when no resting heart rate is confirmed.
  const valueError = value.trim() ? numberFactError(field, value, latestNumber(facts, "hr_rest") ?? 60) : null;
  const editingFact = facts.find(fact => fact.id === supersedes);
  const knownField = PROFILE_FIELDS.some(([key]) => key === field);
  const numeric = PROFILE_NUMBERS[field];
  const numericValue = Boolean(numeric) || !knownField && typeof editingFact?.originalValue === "number";
  const booleanValue = !knownField && typeof editingFact?.originalValue === "boolean";
  const valueLabel = `${profileLabel(field) || "Value"}${numeric?.unit ? ` (${numeric.unit})` : ""}`;
  function resetFact(nextField = "") { resetMutation(); setField(nextField); setValue(""); setUnit(PROFILE_NUMBERS[nextField]?.unit ?? ""); setKind("user_reported"); setSourceName(""); setSupersedes(null); setFactSaved(false); }
  function editFact(fact: JournalBootstrap["profileFacts"][number]) {
    resetMutation(); setField(fact.field); setValue(String(fact.originalValue ?? fact.value ?? ""));
    setUnit(PROFILE_NUMBERS[fact.field]?.unit ?? (PROFILE_FIELDS.some(([key]) => key === fact.field) ? "" : fact.originalUnit ?? ""));
    setKind(fact.provenance.kind === "ai_inferred" ? "user_reported" : fact.provenance.kind);
    setSourceName(fact.provenance.sourceName ?? ""); setSupersedes(fact.id); setFactSaved(false);
  }
  async function saveFact() {
    setSavingFact(true); setFactSaved(false);
    const parsed = booleanValue ? value === "true" : numericValue || field === "planner_longRunDay" ? Number(value) : value.trim();
    const factProvenance = { ...provenance(), kind, sourceName: sourceName.trim() || null };
    const result = await retryMutation(JSON.stringify([field, value, unit, kind, sourceName, supersedes]), () => ({ action: "saveProfileFact", mutationId: crypto.randomUUID(), fact: { id: crypto.randomUUID(), field, value: parsed, originalValue: parsed, normalizedValue: parsed, originalUnit: unit.trim() || null, normalizedUnit: unit.trim() || null, occurredAt: new Date().toISOString(), timezone: timezone(), provenance: factProvenance, verification: "user_confirmed", supersedesId: supersedes } }));
    setSavingFact(false);
    if (result !== undefined) { resetFact(); setFactSaved(true); }
  }
  async function previewArchive(kind: "import" | "restore") {
    setPreview(null); setSkippedWorkouts(0); setArchiveError(null);
    try {
      const raw = archiveIsCsv ? null : JSON.parse(archive);
      if (kind === "restore" && raw?.schemaVersion !== 1) throw new Error("Restore accepts Stride backups only. Use Preview import for Apple Watch or Strava workouts.");
      const normalized = kind === "restore" ? { archive: raw, skipped: 0 } : archiveIsCsv ? normalizeStravaCsv(archive) : normalizeWorkoutImport(raw);
      const result = await mutate({ action: kind === "import" ? "previewImport" : "previewRestore", mutationId: crypto.randomUUID(), archive: normalized.archive }, { refresh: false });
      if (result) { setPreview(result as ImportPreview); setPreviewKind(kind); setSkippedWorkouts(normalized.skipped); }
    } catch (error) { setArchiveError(error instanceof Error ? error.message : "Choose a valid Strava CSV, JSON workout file or Stride backup."); }
  }
  async function commitPreview() {
    if (!preview) return;
    const result = await mutate({ action: previewKind === "import" ? "commitImport" : "commitRestore", mutationId: crypto.randomUUID(), previewId: preview.previewId });
    if (result !== undefined) { setPreview(null); setArchive(""); setSkippedWorkouts(0); }
  }
  async function readFile(file?: File) {
    setPreview(null); setArchive(""); setArchiveError(null); setSkippedWorkouts(0);
    if (!file) return;
    if (file.size > 2_000_000) { setArchiveError("File exceeds 2 MB. Export a shorter date range, or split the file, and choose it again."); return; }
    try { setArchive(await file.text()); setArchiveIsCsv(file.name.toLowerCase().endsWith(".csv")); } catch { setArchiveError("Could not read this file. Choose it again."); }
  }
  return <section aria-labelledby="profile-title" className="screen"><header className="screen-header"><h1 id="profile-title">Profile</h1><a className="pill-button" href={ownerSignOutPath()}>Sign out</a></header>
    <section className="support-card"><div className="section-heading"><div><p className="eyebrow">PROFILE DETAILS</p><h2>Your record</h2></div></div>{!data || currentFacts.length === 0 ? <p className="empty-inline">No profile details saved yet.</p> : <div className="fact-list">{currentFacts.map((fact) => <div key={fact.id}><span><strong>{profileLabel(fact.field)}</strong><FactValue fact={fact} /><small>{fact.verification.replace("_", " ")} · {fact.provenance.kind.replace("_", " ")}{fact.provenance.source !== "user" ? ` · ${fact.provenance.source}` : ""}</small></span><div className="row-actions">{scalarFact(fact) ? <Button variant="outline" className="min-h-11" disabled={savingFact} onClick={() => editFact(fact)}>Edit</Button> : fact.field === "objective" ? <Button variant="outline" className="min-h-11" onClick={onGoals}>Manage in Forecast</Button> : <small>Structured detail</small>}<DeleteEntryDialog title={`Delete ${profileLabel(fact.field)}?`} description="This removes this profile detail and all its edit history from your journal and future forecasts." action={{ action: "deleteProfileFact", factId: fact.id }} mutate={mutate} disabled={savingFact} onDeleted={() => { if (supersedes === fact.id) resetFact(); }} /></div></div>)}</div>}
      {factHistory.length > 0 && <details className="revision-list"><summary>Edit history · {factHistory.length}</summary>{factHistory.map((fact) => <p key={fact.id}><strong>{profileLabel(fact.field)}</strong> <FactValue fact={fact} /> <span>{formatDate(fact.createdAt)}</span></p>)}</details>}
      <div className="profile-form"><h3>{supersedes ? "Edit profile detail" : "Add profile detail"}</h3><p>Save details the coach and training plan can use. Choose a detail to see the right value and units.</p><Field label="Profile detail"><Select value={field} disabled={savingFact} onValueChange={resetFact}><SelectTrigger className="min-h-11 w-full"><SelectValue placeholder="Choose a profile detail" /></SelectTrigger><SelectContent>{PROFILE_FIELDS.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}{field && !knownField && <SelectItem value={field}>{field}</SelectItem>}</SelectContent></Select></Field>{field && <><div className="form-grid"><Field label={valueLabel}>{field === "planner_longRunDay" ? <Select value={value} disabled={savingFact} onValueChange={setValue}><SelectTrigger className="min-h-11 w-full"><SelectValue placeholder="Choose a day" /></SelectTrigger><SelectContent>{WEEKDAYS.map((day, i) => <SelectItem key={day} value={String(i)}>{day}</SelectItem>)}</SelectContent></Select> : field === "preferred_weight_unit" || booleanValue ? <Select value={value} disabled={savingFact} onValueChange={setValue}><SelectTrigger className="min-h-11 w-full"><SelectValue placeholder="Choose a value" /></SelectTrigger><SelectContent>{(booleanValue ? [["true", "Yes"], ["false", "No"]] : [["kg", "kg"], ["lb", "lb"]]).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select> : ["goals", "training_background", "equipment", "constraints"].includes(field) ? <Textarea aria-label={valueLabel} disabled={savingFact} value={value} onChange={(event) => setValue(event.target.value)} /> : <Input type={numericValue ? "number" : "text"} min={numeric?.min} max={numeric?.max} step={numeric?.step ?? (numericValue ? "any" : undefined)} disabled={savingFact} value={value} onChange={(event) => setValue(event.target.value)} />}</Field><Field label="How this is known"><Select value={kind} disabled={savingFact} onValueChange={(next) => setKind(next as EpistemicKind)}><SelectTrigger className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="user_reported">User reported</SelectItem><SelectItem value="measured">Measured</SelectItem><SelectItem value="calculated">Calculated</SelectItem><SelectItem value="clinician_confirmed">Attributed to clinician</SelectItem></SelectContent></Select></Field>{!knownField && editingFact?.originalUnit && <Field label="Unit (optional)"><Input value={unit} disabled={savingFact} onChange={(event) => setUnit(event.target.value)} /></Field>}<Field label={kind === "clinician_confirmed" ? "Clinician name (required)" : "Source name (optional)"}><Input value={sourceName} disabled={savingFact} onChange={(event) => setSourceName(event.target.value)} /></Field></div>{kind === "clinician_confirmed" && <p className="inline-error">This records your attribution to a clinician; Stride does not independently verify it.</p>}{valueError && <p className="inline-error" role="alert">{valueError}</p>}<div className="empty-actions"><Button className="lime-button" disabled={savingFact || !value.trim() || valueError !== null || (numericValue && !Number.isFinite(Number(value))) || (kind === "clinician_confirmed" && !sourceName.trim())} onClick={() => void saveFact()}>{savingFact ? <LoaderCircle className="animate-spin" /> : <Check />} {supersedes ? "Save changes" : "Save detail"}</Button>{supersedes && <Button variant="outline" className="min-h-11" disabled={savingFact} onClick={() => resetFact()}>Cancel edit</Button>}</div></>}{factSaved && <p role="status">Profile detail saved.</p>}</div>
    </section>

    <section className="support-card" aria-labelledby="portable-title"><div className="section-heading"><div><p className="eyebrow">PORTABLE DATA</p><h2 id="portable-title">Import & export</h2></div></div><AppleWatchGuide /><div className="download-row"><Button variant="outline" className="min-h-11" asChild><a href="/api/journal?export=json" download><FileJson /> Export JSON</a></Button><Button variant="outline" className="min-h-11" asChild><a href="/api/journal?export=csv" download><ArrowDownToLine /> Export CSV</a></Button></div><Field label="Choose a Strava activities.csv, Health Auto Export v2 JSON or a Stride backup (max 2 MB)"><Input type="file" accept="application/json,.json,.csv,text/csv" className="min-h-11 pt-2" onChange={(event) => void readFile(event.target.files?.[0])} /></Field><div className="download-row"><Button variant="outline" className="min-h-11" disabled={!archive} onClick={() => void previewArchive("import")}><Upload /> Preview import</Button><Button variant="outline" className="min-h-11" disabled={!archive} onClick={() => void previewArchive("restore")}><RotateCcw /> Preview restore</Button></div>{archiveError && <p className="inline-error" role="alert">{archiveError}</p>}{preview && <div className="preview-box"><p className="eyebrow">{preview.kind.toUpperCase()} PREVIEW</p><strong>{preview.counts.sessions} sessions · {preview.counts.profileFacts} facts · {preview.counts.symptoms} symptoms</strong><span>{preview.duplicateExternalIds.length} duplicates skipped · {skippedWorkouts} other workouts skipped · {preview.issues.length} issues</span>{preview.issues.map((issue) => <small key={`${issue.path}-${issue.message}`}>{issue.path}: {issue.message}</small>)}<Button className="lime-button" disabled={preview.issues.length > 0 || (preview.kind === "import" && Object.values(preview.counts).every(count => count === 0))} onClick={() => void commitPreview()}>Confirm {preview.kind}</Button></div>}</section>
    <OpsPanel />
    <section className="support-card danger-zone"><div className="section-heading"><div><p className="eyebrow">DANGER ZONE</p><h2>Delete journal</h2></div><ShieldAlert /></div><p>Export first if you need a copy. Deletion requires the exact confirmation phrase.</p><p>Unsubmitted drafts stay in this browser. Clear browser data when using a shared device.</p><Field label='Type "DELETE MY JOURNAL"'><Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></Field><Button variant="destructive" className="min-h-11" disabled={confirmation !== "DELETE MY JOURNAL"} onClick={() => void mutate({ action: "deleteAll", mutationId: crypto.randomUUID(), confirmation: "DELETE MY JOURNAL" })}><Trash2 /> Delete all journal data</Button></section>
  </section>;
}

function AppleWatchGuide() {
  return <details className="import-guide"><summary>Apple Watch: how to import runs & hikes</summary><p><strong>File import is available. Automatic sync is not connected.</strong> Strength training uses your program; log completed sets yourself.</p><ol>
    <li>Finish the workout on Apple Watch and check that it appears in Apple Health on your iPhone.</li>
    <li>Open Health Auto Export on your iPhone. Allow it to read Workouts and the relevant measurements in Apple Health.</li>
    <li>Open its sidebar → Manual Export. Select a short date range, then JSON and Export Version 2.</li>
    <li>Enable Export Workouts. Select Running and Hiking. Turn other data types, GPX Routes, Route Data and detailed Workout Metrics off. Summary values are imported when present.</li>
    <li>Tap Export and save the JSON to Files or AirDrop it to your computer. Extract it first if it arrives in a ZIP. Keep each file below 2 MB and at most 500 workouts.</li>
    <li>Choose that file below → Preview import. Check session and duplicate counts → Confirm import.</li>
    <li>Page back on the Plan calendar to the workout’s week and open it to check its summary. Import overlapping dates safely: existing workout IDs are skipped, not overwritten.</li>
  </ol><p>Missing measurements remain unknown. GPS routes and detailed heart-rate samples are not imported. Use Restore only for Stride backups.</p><p><a href="https://help.healthyapps.dev/en/health-auto-export/manual-export/" target="_blank" rel="noreferrer">Official export instructions ↗</a> · <a href="/guides/apple-watch-import.md" download>Download full Stride guide</a></p></details>;
}

function FactValue({ fact }: { fact: JournalBootstrap["profileFacts"][number] }) {
  // Objective facts hold JSON; show the goal by its label.
  if (fact.field === "objective") return <b>{readObjectives([fact])[0]?.label ?? "Unreadable goal"}</b>;
  if (fact.field === "planner_longRunDay" && typeof fact.value === "number" && WEEKDAYS[fact.value]) return <b>{WEEKDAYS[fact.value]}</b>;
  const original = `${String(fact.originalValue ?? "Missing")}${fact.originalUnit ? ` ${fact.originalUnit}` : ""}`;
  const normalized = `${String(fact.normalizedValue ?? "Missing")}${fact.normalizedUnit ? ` ${fact.normalizedUnit}` : ""}`;
  return <b>{original}{normalized !== original ? <small> · normalized {normalized}</small> : null}</b>;
}

type Budget = { remaining: number; limit: number } | null;
type CoachState = { context: unknown; configured: boolean; contextDigest: string; contextAsOf: string; budget: Budget };
type CoachAnswer = { answer: string; citations: string[]; proposal?: CoachProposal; safetyNote?: string; budget?: Budget };
type ApiErrorBody = { error?: string | { message?: string; budget?: Budget } };
const apiError = (body: ApiErrorBody, fallback: string) => typeof body.error === "string" ? body.error : body.error?.message ?? fallback;

export function CoachView({ data, session, mutate, initialMessage = "", onReady }: { initialMessage?: string; onReady?: () => void; data: JournalBootstrap | null; session: WorkoutSession | null; mutate: Mutate }) {
  const [state, setState] = useState<CoachState | null>(null); const [message, setMessage] = useState(initialMessage); const [consent, setConsent] = useState(false); const [answer, setAnswer] = useState<CoachAnswer | null>(null); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(false);
  async function loadContext() { setLoading(true); setError(null); setConsent(false); setAnswer(null); try { const response = await fetch(`/api/coach${session ? `?sessionId=${encodeURIComponent(session.id)}` : ""}`, { cache: "no-store" }); const body = await response.json() as CoachState & ApiErrorBody; if (!response.ok) throw new Error(apiError(body, "Coach context unavailable")); setState(body); } catch (cause) { setError(cause instanceof Error ? cause.message : "Coach context unavailable"); } finally { setLoading(false); } }
  async function send() { if (!consent || !state) return; setLoading(true); setError(null); setAnswer(null); try { const response = await fetch("/api/coach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, sessionId: session?.id, consent: true, contextDigest: state.contextDigest, contextAsOf: state.contextAsOf }) }); const body = await response.json() as CoachAnswer & ApiErrorBody; const budget = body.budget ?? (typeof body.error === "object" ? body.error.budget : undefined); if (budget) setState({ ...state, budget }); if (response.status === 429 && state.budget) setState({ ...state, budget: { ...state.budget, remaining: 0 } }); if (!response.ok) throw new Error(response.status === 409 ? "The journal changed after your preview. Rebuild the context preview and confirm consent again." : apiError(body, "AI coach unavailable")); setAnswer(body); } catch (cause) { setError(cause instanceof Error ? cause.message : "AI coach unavailable"); } finally { setConsent(false); setLoading(false); } }
  return <section aria-labelledby="coach-title" className="screen"><header className="screen-header"><h1 id="coach-title">Coach</h1><span className="status-chip">Read-only · approval gated</span></header><div className="safety-note"><ShieldAlert /> Coach output is AI inference, not diagnosis or medical clearance. Seek urgent or professional help for severe or worsening symptoms.</div><section className="support-card"><p className="eyebrow">1 · PREVIEW CONTEXT</p><h2>See what would be shared</h2><p>Context can include the current workout, recent workouts, comparable sessions, aggregate coverage, and a short chat window. Symptoms, profile details, workout names and notes are never sent, so mention pain to a professional, not the coach.</p><Button variant="outline" className="min-h-11" onClick={() => void loadContext()} disabled={loading}>{loading ? <LoaderCircle className="animate-spin" /> : <BookOpen />} Build context preview</Button>{state && <div className="context-preview"><span className={state.configured ? "available" : "unavailable"}>{state.configured ? "AI configured" : "AI is not configured"}</span><pre>{JSON.stringify(state.context, null, 2)}</pre></div>}{error && <p className="inline-error" role="alert">{error}</p>}</section><section className="support-card"><p className="eyebrow">2 · CONSENT & ASK</p><h2>Ask the coach</h2><Field label="Question"><Textarea aria-label="Question" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Ask about your recorded training. The coach cannot diagnose or clear you medically." /></Field><label className="check-row"><Checkbox checked={consent} onCheckedChange={(value) => setConsent(value === true)} /> I consent to send the selected health and training records shown above to Google Gemini for this request.</label><FreeTierNote /><Button className="lime-button" disabled={!state?.configured || !consent || !message.trim() || loading || state?.budget?.remaining === 0} onClick={() => void send()}>{loading ? <LoaderCircle className="animate-spin" /> : <Bot />} Send to AI coach</Button>{state?.budget && <p className="form-note">{state.budget.remaining === 1 ? "Call" : "Calls"} left today: {state.budget.remaining} of {state.budget.limit}, resets 00:00 UTC</p>}{state && !state.configured && <p className="inline-error">AI is unavailable because the server has no configured provider key. Workout logging still works.</p>}</section>
    {answer && <section className="support-card coach-answer"><div className="ai-label">AI-INFERRED</div><h2>Coach response</h2><p>{answer.answer}</p>{answer.safetyNote && <div className="safety-note"><ShieldAlert /> {answer.safetyNote}</div>}<div className="citations"><strong>Journal citations</strong>{answer.citations.length ? answer.citations.map((citation) => <CitationControl key={citation} citation={citation} context={state?.context} />) : <span>No record citations returned.</span>}</div>{answer.proposal && <ProposalCard proposal={answer.proposal} mutate={mutate} onApproved={onReady} />}</section>}
    {(data?.proposals.filter(({ status }) => status === "pending").length ?? 0) > 0 && <section className="support-card"><p className="eyebrow">PENDING PROPOSALS</p>{data!.proposals.filter(({ status }) => status === "pending").map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} mutate={mutate} onApproved={onReady} />)}</section>}
  </section>;
}

function ProposalCard({ proposal, mutate, onApproved }: { proposal: CoachProposal; mutate: Mutate; onApproved?: () => void }) {
  const [approved, setApproved] = useState(proposal.status === "approved");
  async function approve() { const result = await mutate({ action: "approveProposal", mutationId: crypto.randomUUID(), proposalId: proposal.id, expectedVersion: proposal.expectedVersion }); if (result !== undefined) { setApproved(true); onApproved?.(); } }
  return <div className="proposal-card"><div><span>BEFORE</span><PrescriptionReadOnly prescription={proposal.before} empty="Empty plan" /></div><ArrowRight /><div><span>AFTER</span><PrescriptionReadOnly prescription={proposal.after} empty="Empty plan" /></div><p>{proposal.rationale}</p><Button className="lime-button" disabled={proposal.status !== "pending" || approved} onClick={() => void approve()}><Check /> {approved ? "Approved" : `Approve against v${proposal.expectedVersion}`}</Button></div>;
}

function CitationControl({ citation, context }: { citation: string; context: unknown }) {
  const find = (value: unknown): unknown => {
    if (!value || typeof value !== "object") return undefined;
    if ((value as { id?: unknown }).id === citation) return value;
    for (const child of Array.isArray(value) ? value : Object.values(value)) { const match = find(child); if (match) return match; }
    return undefined;
  };
  const record = find(context);
  return <Dialog><DialogTrigger asChild><Button variant="outline" size="sm">{citation}</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Journal citation</DialogTitle><DialogDescription>Record supplied to the coach for this response.</DialogDescription></DialogHeader><pre className="citation-record">{record ? JSON.stringify(record, null, 2) : "This cited ID was not found in the current context preview."}</pre></DialogContent></Dialog>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="field-stack"><span>{label}</span>{children}</label>;
}

/** The free-tier terms under every Gemini consent checkbox: coach, plan explanations and goal suggestions. */
export function FreeTierNote() {
  return <p className="provider-note">Stride never sends your symptoms, profile details or notes to Gemini. On Gemini&apos;s free tier, Google may use what you send, including any health or training records, to improve its products, and human reviewers may read it (this does not apply in the EEA, Switzerland or the UK). <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">Read the Gemini API terms</a>.</p>;
}
