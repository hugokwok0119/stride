import { currentVerifiedFacts } from "../facts.ts";
import type { IsoDateTime, ProfileFact } from "../journal.ts";
import type { Activity, ActivityKind } from "./types.ts";

export interface HeartRateProfile {
  rest: number;
  max: number;
  reason: string;
}

export interface LoadState {
  acute: number;
  chronic: number;
  ratio: number | null;
}

const DAY_MS = 86_400_000;
const loadPerMinute: Record<ActivityKind, number> = { run: 1.0, hike: 0.9, walk: 0.4, strength: 0.7, ride: 0.8, other: 0.5 };
const acuteAlpha = 1 - Math.exp(-1 / 7);
const chronicAlpha = 1 - Math.exp(-1 / 42);

/** Latest number in `field` among user-confirmed, not AI-sourced facts. */
export function latestNumber(facts: ProfileFact[], field: string): number | null {
  // currentVerifiedFacts drops superseded facts first, so a correction to a non-number cannot resurrect the old value.
  const value = currentVerifiedFacts(facts).filter((fact) => fact.field === field && typeof fact.value === "number")
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)).at(-1)?.value;
  return typeof value === "number" ? value : null;
}

export function estimateHeartRateProfile(activities: Activity[], facts: ProfileFact[]): HeartRateProfile {
  const factRest = latestNumber(facts, "hr_rest");
  const factMax = latestNumber(facts, "hr_max");
  const observed = activities.map((activity) => activity.maxHeartRate).filter((value) => value != null);
  const rest = factRest ?? 60;
  const max = factMax ?? (observed.length ? Math.max(...observed) : 190);
  const restReason = factRest !== null ? `resting HR ${rest} from profile` : `resting HR ${rest} default`;
  const maxReason = factMax !== null ? `max HR ${max} from profile` : observed.length ? `max HR ${max} highest observed` : `max HR ${max} default`;
  // Load divides by max minus rest, so a max not above rest would give NaN or negative loads.
  if (max <= rest) return { rest: 60, max: 190, reason: `max HR ${max} is not above resting HR ${rest}, so resting HR 60 and max HR 190 defaults` };
  return { rest, max, reason: `${restReason}; ${maxReason}` };
}

/** Banister TRIMP when heart rate is known, else minutes times a per-kind factor. */
export function sessionLoad(activity: Activity, hr: HeartRateProfile): number {
  const minutes = (activity.durationSeconds ?? 0) / 60;
  if (activity.avgHeartRate === null) return minutes * loadPerMinute[activity.kind];
  const x = Math.min(1, Math.max(0, (activity.avgHeartRate - hr.rest) / (hr.max - hr.rest)));
  return minutes * x * 0.64 * Math.exp(1.92 * x);
}

const utcDay = (iso: IsoDateTime) => Math.floor(Date.parse(iso) / DAY_MS) * DAY_MS;

export function loadSeries(activities: Activity[], hr: HeartRateProfile, from: IsoDateTime, asOf: IsoDateTime): Array<{ date: IsoDateTime; load: number } & LoadState> {
  const daily = new Map<number, number>();
  for (const activity of activities) {
    if (Date.parse(activity.date) > Date.parse(asOf)) continue;
    const day = utcDay(activity.date);
    daily.set(day, (daily.get(day) ?? 0) + sessionLoad(activity, hr));
  }
  const first = utcDay(from);
  let acute = 0;
  let chronic = 0;
  const series: Array<{ date: IsoDateTime; load: number } & LoadState> = [];
  // Start at the earliest activity so history before `from` warms up the averages.
  for (let day = Math.min(first, ...daily.keys()); day <= utcDay(asOf); day += DAY_MS) {
    const load = daily.get(day) ?? 0;
    acute += acuteAlpha * (load - acute);
    chronic += chronicAlpha * (load - chronic);
    if (day >= first) series.push({ date: new Date(day).toISOString(), load, acute, chronic, ratio: chronic < 1 ? null : acute / chronic });
  }
  return series;
}
