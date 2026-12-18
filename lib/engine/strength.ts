import type { IsoDateTime } from "../journal.ts";
import { bayesTrend } from "./trend.ts";
import type { Activity, Band, CalisthenicsSet, StrengthGroup } from "./types.ts";

const WEEK_MS = 7 * 86_400_000;

// Checked in order: specific names ("leg press", "overhead press", "pike push-up") must match before "press", "curl" and "push-up".
const strengthGroups: [string, StrengthGroup][] = [
  ["leg press", "legs"], ["leg curl", "legs"], ["shoulder press", "shoulders"], ["military press", "shoulders"], ["arnold press", "shoulders"],
  ["overhead press", "shoulders"], ["pike", "shoulders"], ["handstand", "shoulders"],
  ["press", "chest"], ["push-up", "chest"], ["pushup", "chest"], ["dip", "chest"],
  ["curl", "arms"], ["tricep", "arms"],
  ["pull-up", "back"], ["chin-up", "back"], ["chinup", "back"], ["pulldown", "back"], ["row", "back"],
  ["plank", "core"], ["hollow", "core"], ["l-sit", "core"], ["leg raise", "core"],
  ["squat", "legs"], ["lunge", "legs"], ["deadlift", "legs"], ["step-up", "legs"],
];

// Pulls also work the arms; presses also work the shoulders and arms; overhead presses also work the arms.
export const halfCredit: Partial<Record<StrengthGroup, StrengthGroup[]>> = { back: ["arms"], chest: ["shoulders", "arms"], shoulders: ["arms"] };

export function strengthGroupOf(exercise: string): StrengthGroup | null {
  const name = exercise.toLowerCase();
  // Keys match at a word start so "narrow" does not count as "row".
  return strengthGroups.find(([key]) => new RegExp(`\\b${key}`).test(name))?.[1] ?? null;
}

/** Sets in the 7 days ending `asOf` by group; each set counts 1 for its group and 0.5 for its `halfCredit` groups. */
export function weeklySetsByGroup(activities: Activity[], asOf: IsoDateTime): Record<StrengthGroup, number> {
  const now = Date.parse(asOf);
  const sets: Record<StrengthGroup, number> = { chest: 0, shoulders: 0, arms: 0, back: 0, core: 0, legs: 0 };
  for (const activity of activities) {
    const ms = Date.parse(activity.date);
    if (ms > now || now - ms >= WEEK_MS) continue;
    for (const set of activity.sets) {
      const group = strengthGroupOf(set.exercise);
      if (!group) continue;
      sets[group] += 1;
      for (const other of halfCredit[group] ?? []) sets[other] += 0.5;
    }
  }
  return sets;
}

export type LiftUnit = "hold" | "assist" | "lb" | "reps";
/** What `liftHistory` plots for a set: hold seconds, assistance as −lb, Epley lb for a loaded set, or reps. */
export const unitOf = (set: CalisthenicsSet): LiftUnit =>
  set.reps === null ? "hold" : /\bassist/.test(set.exercise.toLowerCase()) ? "assist" : set.loadLb ? "lb" : "reps";

/** Epley estimated max; a hold is its seconds, assistance plots as −lb, and an unloaded set is its reps. */
function estimate(set: CalisthenicsSet): number | null {
  const unit = unitOf(set);
  if (unit === "hold") return set.holdSeconds;
  if (unit === "assist") return set.loadLb === null ? null : 0 - set.loadLb; // 0 - x avoids -0
  return unit === "lb" ? set.loadLb! * (1 + set.reps! / 30) : set.reps;
}

/** Best estimate of `exercise` in each 7-day bin back from `asOf`; `week` is 0 for the latest bin, negative before it. */
export function liftHistory(activities: Activity[], exercise: string, asOf: IsoDateTime): Array<{ week: number; value: number }> {
  const now = Date.parse(asOf);
  const weeks = new Map<number, number>();
  for (const activity of activities) {
    const ms = Date.parse(activity.date);
    if (ms > now) continue;
    const week = 0 - Math.floor((now - ms) / WEEK_MS);
    for (const set of activity.sets) {
      const value = set.exercise.toLowerCase() === exercise.toLowerCase() ? estimate(set) : null;
      if (value !== null && value > (weeks.get(week) ?? -Infinity)) weeks.set(week, value);
    }
  }
  return [...weeks].map(([week, value]) => ({ week, value })).sort((a, b) => a.week - b.week);
}

/**
 * Weekly forecast, weeks 0 to `weeks`, from a non-empty `liftHistory`: a Bayesian line whose slope prior is centred on no gain,
 * so the trend comes from your sets. Noise is 5% of the latest value (at least 0.75, about one rep).
 */
export function forecastLift(history: Array<{ week: number; value: number }>, weeks: number): Array<{ week: number; band: Band }> {
  const first = history[0].value, noise = Math.max(0.75, 0.05 * Math.abs(history.at(-1)!.value));
  const prior = { intercept: { mean: first, sd: 3 * noise / 1.2816 }, slopePerWeek: { mean: 0, sd: noise / 1.2816 } };
  return bayesTrend(history.map(({ week, value }) => ({ t: week * 7, y: value })), prior, 0, weeks * 7, noise).points.map(({ band }, week) => ({ week, band }));
}
