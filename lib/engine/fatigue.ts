import type { IsoDateTime } from "../journal.ts";
import { type HeartRateProfile, sessionLoad } from "./load.ts";
import type { Activity, MuscleGroup } from "./types.ts";

const halfLifeHours: Record<MuscleGroup, number> = { legs: 48, push: 36, pull: 36, core: 24, cardio: 24 };
// Load of a 120-minute run at 75% heart-rate reserve; scores 100.
const referenceLoad = 120 * 0.75 * 0.64 * Math.exp(1.92 * 0.75);
export const wholeBody: MuscleGroup[] = ["push", "pull", "legs", "core"];

/** Fraction of the session load each muscle group takes. */
function groupShares(activity: Activity): [MuscleGroup, number][] {
  if (activity.kind === "run" || activity.kind === "hike") return [["legs", 1], ["cardio", 1]];
  if (activity.kind !== "strength") return [];
  const sets = activity.sets.filter((set) => set.groups.length);
  // Strava strength imports carry no sets, so spread the load over the whole body.
  if (!sets.length) return wholeBody.map((group) => [group, 1 / wholeBody.length]);
  return sets.flatMap((set) => set.groups.map((group): [MuscleGroup, number] => [group, 1 / sets.length / set.groups.length]));
}

export function fatigueAt(activities: Activity[], hr: HeartRateProfile, asOf: IsoDateTime): Record<MuscleGroup, number> {
  const now = Date.parse(asOf);
  const fatigue: Record<MuscleGroup, number> = { legs: 0, push: 0, pull: 0, core: 0, cardio: 0 };
  for (const activity of activities) {
    const start = Date.parse(activity.date);
    if (start > now) continue;
    // Decay runs from the session's end; a session still in progress counts at full strength.
    const hours = Math.max(0, now - start - (activity.durationSeconds ?? 0) * 1000) / 3_600_000;
    const load = sessionLoad(activity, hr);
    for (const [group, share] of groupShares(activity)) fatigue[group] += load * share * 0.5 ** (hours / halfLifeHours[group]);
  }
  for (const group of Object.keys(fatigue) as MuscleGroup[]) fatigue[group] = Math.min(100, (fatigue[group] / referenceLoad) * 100);
  return fatigue;
}
