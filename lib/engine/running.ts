import type { IsoDateTime } from "../journal.ts";
import { efficiencyNoise, localLinearTrend, longRunNoise } from "./kalman.ts";
import type { HeartRateProfile } from "./load.ts";
import { normalCdf } from "./trend.ts";
import type { Activity, Band, ForecastPoint } from "./types.ts";

export interface RaceForecast {
  distanceMeters: number;
  points: ForecastPoint[];
  reason: string;
  /** Chance of a race time at most `target` seconds on calendar day `t`; null without qualifying runs. */
  pAtMost(target: number, t: number): number | null;
}

const DAY_MS = 86_400_000;

type QualifyingRun = Activity & { durationSeconds: number; distanceMeters: number };

// Runs of at least 15 minutes with distance; heart rate is optional so a run without it still counts.
export function qualifies(a: Activity): a is QualifyingRun {
  return a.kind === "run" && (a.durationSeconds ?? 0) >= 900 && (a.distanceMeters ?? 0) > 0;
}

const onOrBefore = (asOf: IsoDateTime) => (a: Activity) => Date.parse(a.date) <= Date.parse(asOf);

/** Metres per minute per bpm above rest. */
export function efficiency(a: Activity, hr: HeartRateProfile): number | null {
  if (!qualifies(a) || a.avgHeartRate === null || a.avgHeartRate <= hr.rest) return null;
  return a.distanceMeters / (a.durationSeconds / 60) / (a.avgHeartRate - hr.rest);
}

function weekly(asOf: IsoDateTime, until: IsoDateTime, band: (day: number) => Band): ForecastPoint[] {
  const points: ForecastPoint[] = [];
  const end = Date.parse(until);
  for (let ms = Date.parse(asOf); ms < end; ms += 7 * DAY_MS) points.push({ date: new Date(ms).toISOString(), band: band(ms / DAY_MS) });
  if (end >= Date.parse(asOf)) points.push({ date: new Date(end).toISOString(), band: band(end / DAY_MS) });
  return points;
}

const daysSince = (asOf: IsoDateTime, day: number) => Math.round(Date.parse(asOf) / DAY_MS - day);

/** Race time in seconds: 10 km time at 88% of heart-rate reserve, then Riegel to the target distance. */
export function raceSeconds(eff: number, hr: HeartRateProfile, distanceMeters: number): number {
  return (10000 / (eff * (0.88 * (hr.max - hr.rest)))) * 60 * (distanceMeters / 10000) ** 1.06;
}

export function forecastRace(activities: Activity[], hr: HeartRateProfile, distanceMeters: number, asOf: IsoDateTime, until: IsoDateTime): RaceForecast {
  const obs = activities.filter(onOrBefore(asOf)).flatMap((a) => {
    const eff = efficiency(a, hr);
    // Log scale keeps efficiency, and so race time, positive; the band centre is then a median.
    return eff === null ? [] : [{ t: Date.parse(a.date) / DAY_MS, y: Math.log(eff) }];
  }).sort((a, b) => a.t - b.t);
  const trend = obs.length ? localLinearTrend(obs, efficiencyNoise) : null;
  const seconds = (eff: number) => raceSeconds(eff, hr, distanceMeters);
  const pAtMost = (target: number, day: number): number | null => {
    if (!Number.isFinite(target)) throw new RangeError("Target must be finite.");
    if (!trend) return null;
    if (target <= 0) return 0;
    const logEff = trend.forecast(day);
    const sd = (logEff.high - logEff.low) / 2 / 1.2816;
    // Race time is inverse to efficiency: a faster target requires a larger latent log efficiency.
    return normalCdf((logEff.mean - Math.log(seconds(1) / target)) / sd);
  };
  if (!trend) return { distanceMeters, points: [], pAtMost, reason: "No runs of at least 15 minutes with heart rate and distance yet, so there is no race forecast." };
  const points = weekly(asOf, until, (day) => {
    const logEff = trend.forecast(day);
    return { mean: seconds(Math.exp(logEff.mean)), low: seconds(Math.exp(logEff.high)), high: seconds(Math.exp(logEff.low)) };
  });
  const reason = `From ${obs.length} runs with heart rate, the latest ${daysSince(asOf, obs.at(-1)!.t)} days ago: pace at 88% of heart-rate reserve (${hr.reason}), scaled by Riegel.`;
  return { distanceMeters, points, reason, pAtMost };
}

/** Weekly longest run in km. */
export function forecastLongRun(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime): { points: ForecastPoint[]; reason: string } {
  const weeks = new Map<number, { t: number; y: number }>();
  for (const a of activities.filter(onOrBefore(asOf))) {
    if (!qualifies(a)) continue;
    const week = Math.floor(Date.parse(a.date) / (7 * DAY_MS));
    const km = a.distanceMeters / 1000;
    if (km > (weeks.get(week)?.y ?? 0)) weeks.set(week, { t: Date.parse(a.date) / DAY_MS, y: km });
  }
  const obs = [...weeks.values()].sort((a, b) => a.t - b.t);
  if (!obs.length) return { points: [], reason: "No runs of at least 15 minutes with distance yet, so there is no long-run forecast." };
  const trend = localLinearTrend(obs, longRunNoise);
  const points = weekly(asOf, until, (day) => {
    const band = trend.forecast(day);
    return { ...band, low: Math.max(0, band.low) };
  });
  return { points, reason: `From the longest run in each of ${obs.length} weeks with runs, the latest ${daysSince(asOf, obs.at(-1)!.t)} days ago.` };
}
