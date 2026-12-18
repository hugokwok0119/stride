import type { IsoDateTime } from "../journal.ts";
import { bayesTrend } from "./trend.ts";
import type { Activity, CalisthenicsSet, ForecastPoint, MuscleGroup, NormalPrior } from "./types.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
// Week-to-week spread of a best set: about one rep, a few seconds of hold.
const repNoise = 0.75;
const holdNoise = 3;
const z80 = 1.2816;
const stageNames = ["wall hold", "chest-to-wall", "kick-up", "free hold"];

/** Hard sets per muscle group per week the planner aims for. */
export const hardSetTarget = { min: 10, max: 20 };

/** Best value of each 7-day bin counted back from `asOf`, dated by the best set's session, sorted by day. */
function weeklyBest(activities: Activity[], asOf: IsoDateTime, value: (set: CalisthenicsSet) => number | null) {
  const now = Date.parse(asOf);
  const weeks = new Map<number, { t: number; y: number }>();
  for (const activity of activities) {
    const ms = Date.parse(activity.date);
    if (ms > now) continue;
    const week = Math.floor((now - ms) / WEEK_MS);
    for (const set of activity.sets) {
      const y = value(set);
      if (y !== null && y > (weeks.get(week)?.y ?? -Infinity)) weeks.set(week, { t: ms / DAY_MS, y });
    }
  }
  return [...weeks.values()].sort((x, y) => x.t - y.t);
}

// Reps and seconds cannot be negative.
const nonNegative = (points: ForecastPoint[]) =>
  points.map(({ date, band }) => ({ date, band: { mean: Math.max(0, band.mean), low: Math.max(0, band.low), high: Math.max(0, band.high) } }));

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const daysAgo = (asOf: IsoDateTime, day: number) => plural(Math.round(Date.parse(asOf) / DAY_MS - day), "day");
const weeks = (n: number) => plural(n, "week");

/**
 * `bayesTrend` on training time: any gap over 14 days between observations, and from the last one to `asOf`, counts as
 * 14 days, so time off earns no gain. Points keep real weekly dates from `asOf`; `pAtLeast` takes a real day.
 */
function trainingTrend(obs: Array<{ t: number; y: number }>, prior: { intercept: NormalPrior; slopePerWeek: NormalPrior }, asOf: IsoDateTime, until: IsoDateTime, noiseSd: number) {
  const now = Date.parse(asOf) / DAY_MS;
  // Real days minus training days, accumulated over each gap.
  let shift = 0;
  const train = obs.map(({ t, y }, i) => {
    if (i) shift += Math.max(0, t - obs[i - 1].t - 14);
    return { t: t - shift, y };
  });
  if (obs.length) shift += Math.max(0, now - obs.at(-1)!.t - 14);
  const trend = bayesTrend(train, prior, now - shift, Date.parse(until) / DAY_MS - shift, noiseSd);
  return {
    points: trend.points.map(({ date, band }) => ({ date: new Date(Date.parse(date) + Math.round(shift * DAY_MS)).toISOString(), band })),
    pAtLeast: (target: number, day: number) => {
      if (!Number.isFinite(target)) throw new RangeError("Target must be finite.");
      return target <= 0 ? 1 : trend.pAtLeast(target, day - shift);
    },
  };
}

export function forecastPullUps(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime) {
  const obs = weeklyBest(activities, asOf, (set) => (set.exercise.includes("pull-up") ? set.reps : null));
  const first = obs[0]?.y;
  // The first set also enters the fit, so the prior around it stays loose.
  const intercept = first === undefined ? { mean: 3, sd: 4 / z80 } : { mean: first, sd: 3 / z80 };
  const trend = trainingTrend(obs, { intercept, slopePerWeek: { mean: 0.25, sd: 0.2 / z80 } }, asOf, until, repNoise);
  const likely = trend.points.find(({ date }) => trend.pAtLeast(10, Date.parse(date) / DAY_MS) >= 0.5);
  const reason = obs.length
    ? `From the best pull-up set in each of ${weeks(obs.length)}, the latest ${daysAgo(asOf, obs.at(-1)!.t)} ago, with an engineering assumption of about 0.25 reps gained a week.`
    : "No pull-up sets logged yet. This illustrative scenario uses engineering assumptions: about 3 reps, gaining about 0.25 reps a week.";
  return { pAtLeast: trend.pAtLeast, points: nonNegative(trend.points), likelyDateFor10: likely?.date ?? null, prior: !obs.length, reason };
}

export function forecastHandstand(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime) {
  const stages = weeklyBest(activities, asOf, (set) => set.stage);
  const stage = stages.length ? Math.max(...stages.map(({ y }) => y)) : null;
  const obs = weeklyBest(activities, asOf, (set) => (set.stage === 4 ? set.holdSeconds : null));
  const first = obs[0]?.y;
  const intercept = first === undefined ? { mean: 0, sd: 2.5 / z80 } : { mean: first, sd: 5 / z80 };
  const trend = trainingTrend(obs, { intercept, slopePerWeek: { mean: 1, sd: 1.5 / z80 } }, asOf, until, holdNoise);
  const prior = "the illustrative free-hold scenario uses engineering assumptions: 0 s initially, gaining about 1 s a week";
  const reason = stage === null
    ? `No handstand sets logged yet, so the stage is unknown and ${prior}.`
    : obs.length
      ? `Best stage is ${stageNames[stage - 1]} (${stage} of 4); free-hold time uses only stage 4 holds, from the best hold in each of ${weeks(obs.length)}, the latest ${daysAgo(asOf, obs.at(-1)!.t)} ago.`
      : `Best stage is ${stageNames[stage - 1]} (${stage} of 4); no free holds logged yet, so ${prior}.`;
  return { stage, pAtLeast: trend.pAtLeast, points: nonNegative(trend.points), prior: !obs.length, reason };
}

/** Logged sets per muscle group over the 7 days ending at `asOf`. */
export function weeklyHardSets(activities: Activity[], asOf: IsoDateTime): Record<MuscleGroup, number> {
  const now = Date.parse(asOf);
  const sets: Record<MuscleGroup, number> = { legs: 0, push: 0, pull: 0, core: 0, cardio: 0 };
  for (const activity of activities) {
    const ms = Date.parse(activity.date);
    if (ms > now || now - ms >= WEEK_MS) continue;
    for (const set of activity.sets) for (const group of set.groups) sets[group] += 1;
  }
  return sets;
}
