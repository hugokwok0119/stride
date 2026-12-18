import type { WeightUnit, WorkoutSession } from "../journal.ts";
import type { Activity, ActivityKind, CalisthenicsSet, MuscleGroup } from "./types.ts";

const kinds: [RegExp, ActivityKind][] = [
  [/run/, "run"], [/hik(e|ing)/, "hike"], [/walk/, "walk"], [/weight|strength|calisthenics/, "strength"], [/rid(e|ing)/, "ride"],
];

const muscleGroups: [string, MuscleGroup][] = [
  ["pull-up", "pull"], ["chin-up", "pull"], ["row", "pull"],
  ["push-up", "push"], ["dip", "push"], ["handstand", "push"], ["pike", "push"],
  ["squat", "legs"], ["lunge", "legs"], ["step-up", "legs"], ["pistol", "legs"], ["deadlift", "legs"],
  ["plank", "core"], ["hollow", "core"], ["l-sit", "core"], ["leg raise", "core"],
];

// Checked in order: "chest-to-wall" must match before "wall".
const handstandStages: [string, number][] = [["chest-to-wall", 2], ["wall", 1], ["kick-up", 3], ["free", 4]];

/** Corrections carry supersedesId; only the latest entry in each chain counts. */
function current<T extends { id: string; supersedesId?: string | null }>(entries: T[]): T[] {
  const superseded = new Set(entries.map((entry) => entry.supersedesId));
  return entries.filter((entry) => !superseded.has(entry.id));
}

function sum(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value) => value != null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

/** Muscle groups a lower-case exercise name works, as fatigue counts them. */
export const muscleGroupsOf = (exercise: string): MuscleGroup[] =>
  // Keys match at a word start so "narrow" does not count as "row".
  [...new Set(muscleGroups.filter(([key]) => new RegExp(`\\b${key}`).test(exercise)).map(([, group]) => group))];

export const toLb = (weight: number | null, unit: WeightUnit | null) =>
  weight === null || unit === null ? null : unit === "lb" ? weight : Math.round(weight * 2.20462 * 2) / 2;

function toSet(exercise: string, reps: number | null, holdSeconds: number | null, loadLb: number | null): CalisthenicsSet {
  const stage = exercise.includes("handstand") ? handstandStages.find(([key]) => exercise.includes(key))?.[1] ?? null : null;
  return { exercise, reps, holdSeconds, stage, groups: muscleGroupsOf(exercise), loadLb };
}

function toActivity(session: WorkoutSession): Activity {
  const names = new Map([session.originalPrescription, ...session.revisions.map((revision) => revision.prescription)]
    .flatMap((prescription) => prescription.exercises.map((exercise) => [exercise.id, exercise.name.trim().toLowerCase()] as const)));
  const sets = current(session.actualSets).map((set) => toSet(names.get(set.exerciseId) ?? set.exerciseId.trim().toLowerCase(), set.reps, set.durationSeconds, toLb(set.weight, set.weightUnit)));
  const intervals = current(session.actualIntervals);
  const heartRates = intervals.map((interval) => interval.heartRateBpm).filter((value) => value != null);
  const maxHeartRates = intervals.map((interval) => interval.maxHeartRateBpm).filter((value) => value != null);
  const distanceMeters = sum(intervals.map((interval) => interval.distanceMeters));
  const title = session.title.toLowerCase();
  const kind = sets.length && distanceMeters === null ? "strength" : kinds.find(([pattern]) => pattern.test(title))?.[1] ?? "other";
  return {
    id: session.id, date: session.startedAt ?? session.completedAt ?? session.createdAt, kind,
    durationSeconds: sum(intervals.map((interval) => interval.durationSeconds)), distanceMeters,
    elevationGainMeters: sum(intervals.map((interval) => interval.elevationGainMeters)),
    // shortcut: unweighted mean of interval averages, fine for single-summary imports; weight by duration if multi-interval HR logging appears.
    avgHeartRate: heartRates.length ? heartRates.reduce((total, value) => total + value, 0) / heartRates.length : null,
    maxHeartRate: maxHeartRates.length ? Math.max(...maxHeartRates) : null,
    sets,
  };
}

export function toActivities(sessions: WorkoutSession[]): Activity[] {
  return sessions.filter((session) => session.status === "completed").map(toActivity)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}
