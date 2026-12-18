import type { PlanVersion, PrescriptionSnapshot, WorkoutSession } from "./journal.ts";
import type { PlannedSession } from "./engine/planner.ts";

export const KIND_LABELS: Record<PlannedSession["kind"], string> = {
  easy_run: "Easy run", long_run: "Long run", intervals: "Interval run", hike: "Hike",
  calisthenics_upper: "Upper body", calisthenics_full: "Full body", calisthenics_legs: "Leg day", rest: "Rest",
};
export const STRENGTH_KINDS = new Set<PlannedSession["kind"]>(["calisthenics_upper", "calisthenics_full", "calisthenics_legs"]);

const DAY_MS = 86_400_000;
/** Calendar days are "YYYY-MM-DD" strings, shifted in UTC so no time zone moves them. */
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);

/** The device's calendar date of `iso`, "YYYY-MM-DD"; the engine plans on these days (ruling U9). */
export const localDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Planned sessions not yet started: Start stores the planned date in scheduledAt and the kind's label as the title. */
export function notStarted(plan: PlannedSession[], sessions: WorkoutSession[]): PlannedSession[] {
  const started = new Set(sessions.map((s) => `${s.title}|${s.scheduledAt}`));
  return plan.filter((s) => !started.has(`${KIND_LABELS[s.kind]}|${s.date}`));
}

/** Ruling U2: a planned session becomes a journal session: sets × reps at the load in lb with rest, or a run as one interval. */
export function prescriptionFor(s: PlannedSession): PrescriptionSnapshot {
  if (!STRENGTH_KINDS.has(s.kind)) return { exercises: [], intervals: [{ id: crypto.randomUUID(), label: KIND_LABELS[s.kind], rounds: 1, workSeconds: s.minutes * 60, restSeconds: null, distanceMeters: s.distanceKm === null ? null : s.distanceKm * 1000 }] };
  return {
    exercises: s.exercises.map((e) => ({
      id: crypto.randomUUID(), name: e.name,
      notes: [e.loadNote === "each" ? "Load per dumbbell or leg" : e.loadNote === "assist" ? "Load is assistance" : "", e.note].filter(Boolean).join(" · ") || null,
      sets: Array.from({ length: e.sets }, () => ({ reps: e.reps, weight: e.loadLb, weightUnit: e.loadLb === null ? null : "lb" as const, durationSeconds: e.holdSeconds, distanceMeters: null, restSeconds: e.restSeconds })),
    })),
    intervals: [],
  };
}

/** What Start logs: a pinned session starts the approved program as saved, like the Today program start; others are rebuilt. */
export function sessionStart(s: PlannedSession, plans: PlanVersion[]): { planVersionId: string | null; originalPrescription: PrescriptionSnapshot } {
  const approved = s.pinned ? plans.find((p) => p.id === s.planVersionId) : undefined;
  return approved ? { planVersionId: approved.id, originalPrescription: approved.prescription } : { planVersionId: null, originalPrescription: prescriptionFor(s) };
}
