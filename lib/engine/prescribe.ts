import type { IsoDateTime } from "../journal.ts";
import type { PlannedSession } from "./planner.ts";
import type { Activity, StrengthGroup } from "./types.ts";

export interface PrescribedExercise {
  name: string;
  sets: number;
  reps: number | null;
  holdSeconds: number | null;
  loadLb: number | null;
  /** "each" is per dumbbell or per leg, "assist" is machine or band assistance, "total" is the whole bar. */
  loadNote: "each" | "assist" | "total" | null;
  /** Null only in an approved program that gives no rest or uses an exercise outside the strength groups. */
  restSeconds: number | null;
  group: StrengthGroup | null;
  suggested: boolean;
  note: string;
}

/** `repRange` is in seconds for a hold; a negative `loadStepLb` progresses by removing assistance. */
type Template = Omit<PrescribedExercise, "suggested" | "note"> & { repRange: [number, number]; loadStepLb: number };

// A hold progresses by 5 s where a rep exercise adds one rep.
const HOLD_STEP_SECONDS = 5;

const press: Template = { name: "Incline dumbbell press", sets: 3, reps: 10, holdSeconds: null, loadLb: 45, loadNote: "each", restSeconds: 90, group: "chest", repRange: [8, 12], loadStepLb: 5 };
const pullUp: Template = { name: "Assisted pull-up", sets: 5, reps: 5, holdSeconds: null, loadLb: 20, loadNote: "assist", restSeconds: 120, group: "back", repRange: [5, 8], loadStepLb: -5 };
const squat: Template = { name: "Squat", sets: 3, reps: 15, holdSeconds: null, loadLb: 100, loadNote: "total", restSeconds: 90, group: "legs", repRange: [12, 15], loadStepLb: 10 };
const plank: Template = { name: "Plank", sets: 3, reps: null, holdSeconds: 40, loadLb: null, loadNote: null, restSeconds: 45, group: "core", repRange: [30, 60], loadStepLb: 0 };
const pushUp: Template = { name: "Push-up", sets: 3, reps: 12, holdSeconds: null, loadLb: null, loadNote: null, restSeconds: 60, group: "chest", repRange: [8, 15], loadStepLb: 0 };
const lunge: Template = { name: "Reverse lunge", sets: 3, reps: 10, holdSeconds: null, loadLb: 0, loadNote: "each", restSeconds: 90, group: "legs", repRange: [8, 12], loadStepLb: 5 };

export const TEMPLATES_BY_KIND: Record<"calisthenics_full" | "calisthenics_upper" | "calisthenics_legs", Template[]> = {
  calisthenics_full: [press, pullUp, squat, plank],
  calisthenics_upper: [press, pullUp, pushUp, plank],
  calisthenics_legs: [squat, lunge, plank],
};

/** Double progression from the most recent logged sets of each template exercise before `asOf`; runs and hikes get none. */
export function prescribe(kind: PlannedSession["kind"], activities: Activity[], asOf: IsoDateTime): PrescribedExercise[] {
  const templates = (TEMPLATES_BY_KIND as Partial<Record<PlannedSession["kind"], Template[]>>)[kind] ?? [];
  const past = activities.filter((a) => Date.parse(a.date) < Date.parse(asOf)).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return templates.map(({ repRange: [bottom, top], loadStepLb, ...t }) => {
    const hold = t.holdSeconds !== null;
    const amountOf = (set: Activity["sets"][number]) => (hold ? set.holdSeconds : set.reps);
    const logged = past.map((a) => a.sets.filter((s) => s.exercise.toLowerCase() === t.name.toLowerCase() && amountOf(s) !== null)).find((sets) => sets.length);
    if (!logged) return { ...t, suggested: true, note: "Starting suggestion" };

    const assist = t.loadNote === "assist";
    const loads = logged.map((s) => s.loadLb).filter((l) => l !== null);
    const load = loads.length ? (assist ? Math.min(...loads) : Math.max(...loads)) : t.loadLb;
    // Working sets are those at the heaviest load (least assistance); lighter sets were warm-ups.
    const working = logged.filter((s) => s.loadLb === null || s.loadLb === load).map((s) => amountOf(s)!);
    const next = load === null ? null : Math.max(0, load + loadStepLb);
    if (working.every((x) => x >= top) && next !== null && next !== load) {
      const note = assist && next === 0 ? "unassisted" : `Every set reached ${top} last time, so ${assist ? "less assistance" : "more load"} and back to ${bottom}`;
      return { ...t, reps: bottom, loadLb: next, suggested: false, note };
    }
    const best = Math.max(...working);
    const amount = Math.min(top, best + (hold ? HOLD_STEP_SECONDS : 1));
    const unit = hold ? " s" : " reps";
    const note = assist && load === 0 ? "unassisted" : amount === best ? `Best last time ${best}${unit}; hold at the top` : `Best last time ${best}${unit}; aim for ${amount}${unit}`;
    return { ...t, ...(hold ? { holdSeconds: amount } : { reps: amount }), loadLb: load, suggested: false, note };
  });
}
