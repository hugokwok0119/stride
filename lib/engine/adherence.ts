import type { IsoDateTime } from "../journal.ts";
import type { Activity, Band } from "./types.ts";

export interface Adherence {
  pTrainWeek: Band;
  expectedSessionsPerWeek: number;
  completion4w: number | null;
  reason: string;
}

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const WINDOW_WEEKS = 26;
// Only kinds the planner prescribes count as training; walks and other activities do not.
export const training = new Set<Activity["kind"]>(["run", "hike", "strength"]);
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** Mean and 10th/90th percentiles of Beta(alpha, beta), integrating the density on a grid; both shapes are at least 2, so it is bounded. */
function betaBand(alpha: number, beta: number): Band {
  const n = 2000;
  const cdf: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) / n;
    total += x ** (alpha - 1) * (1 - x) ** (beta - 1);
    cdf.push(total);
  }
  const quantile = (p: number) => (cdf.findIndex((c) => c >= p * total) + 0.5) / n;
  return { mean: alpha / (alpha + beta), low: quantile(0.1), high: quantile(0.9) };
}

/**
 * Beta-binomial chance of training (run, hike or strength) in a week: last 26 weeks (7-day bins back from `asOf`), week k weighted 0.9 ** k, prior Beta(2, 2).
 * `completion4w` counts only sessions from `planStart` on, so training before there was a plan is not held against it.
 */
export function adherence(activities: Activity[], plannedLast4w: number, asOf: IsoDateTime, planStart: IsoDateTime | null = null): Adherence {
  const now = Date.parse(asOf);
  const past = activities.filter((a) => training.has(a.kind)).map((a) => Date.parse(a.date)).filter((ms) => ms <= now);
  const counts = new Array<number>(WINDOW_WEEKS).fill(0);
  for (const ms of past) {
    const weeksAgo = Math.floor((now - ms) / WEEK_MS);
    if (weeksAgo < WINDOW_WEEKS) counts[weeksAgo] += 1;
  }
  // Weeks before the first recorded session are unknown, not missed.
  const weeks = past.length ? Math.min(WINDOW_WEEKS, Math.floor((now - Math.min(...past)) / WEEK_MS) + 1) : 0;
  let trained = 0, total = 0, sessions = 0;
  for (let k = 0; k < weeks; k++) {
    const w = 0.9 ** k;
    total += w;
    sessions += w * counts[k];
    if (counts[k]) trained += w;
  }
  const pTrainWeek = betaBand(2 + trained, 2 + total - trained);
  // Chance of training times sessions in a week with training (one when there is no history).
  const expectedSessionsPerWeek = pTrainWeek.mean * (trained ? sessions / trained : 1);
  const since = planStart === null ? -Infinity : Date.parse(planStart);
  const completed = past.filter((ms) => now - ms < 4 * WEEK_MS && ms >= since).length;
  const completion4w = plannedLast4w > 0 ? Math.min(1, completed / plannedLast4w) : null;
  const trainedWeeks = counts.slice(0, weeks).filter(Boolean).length;
  const reason = past.length
    ? `Trained in ${trainedWeeks} of the last ${plural(weeks, "week")}, the latest session ${plural(Math.round((now - Math.max(...past)) / DAY_MS), "day")} ago; recent weeks count most.`
    : "No sessions recorded yet, so the chance of training this week is the 50% prior.";
  return { pTrainWeek, expectedSessionsPerWeek, completion4w, reason };
}
