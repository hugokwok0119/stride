import type { IsoDateTime } from "../journal.ts";
import type { HeartRateProfile } from "./load.ts";
import { bayesTrend } from "./trend.ts";
import type { Activity, ForecastPoint } from "./types.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
// Summit demands: weekly climbing, the biggest single climb and the longest day on foot.
const weeklyGainDemand = 1000;
const hikeGainDemand = 1400;
const hikeHoursDemand = 6;
// Spread of each ratio around its trend: about 250 m of weekly climbing, 280 m of hike climb, 55 min of hike.
const weeklyGainNoise = 0.25;
const hikeGainNoise = 0.2;
const hikeHoursNoise = 0.15;
// Weekly samples of each ratio over the last 26 weeks feed the trend.
const sampleWeeks = 26;
// Ratios start near the first sample (0 with none). No drift is assumed: climbing fitness follows climbing, not just
// any training, so up to 5% of the demand a week either way until the data shows a trend.
const around = (y: number) => ({ mean: y, sd: 0.3 / 1.2816 });
const slopePerWeek = { mean: 0, sd: 0.05 / 1.2816 };

/** `value` of activities in the `days` ending at `end`, merged by `combine`: 0 with none, null when every value is missing. */
function windowValue(activities: Activity[], end: number, days: number, value: (a: Activity) => number | null, combine: (a: number, b: number) => number) {
  const inWindow = activities.filter((a) => Date.parse(a.date) <= end && end - Date.parse(a.date) < days * DAY_MS);
  const known = inWindow.map(value).filter((x) => x !== null);
  return known.length ? known.reduce((a, b) => combine(a, b)) : inWindow.length ? null : 0;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Hike readiness 0 to 100: the mean of three ratios capped at 1, average weekly climbing over 4 weeks / 1000 m, biggest
 * hike climb in 8 weeks / 1400 m and longest hike in 8 weeks / 6 h. Each ratio is sampled weekly back to the first
 * activity, so old hikes leave the windows, and trended; the forecast starts at today's windows, follows the fitted
 * slope, and caps and averages each band edge.
 */
export function forecastHikeReadiness(activities: Activity[], _hr: HeartRateProfile, asOf: IsoDateTime, until: IsoDateTime): { points: ForecastPoint[]; reason: string } {
  const now = Date.parse(asOf);
  const hikes = activities.filter((a) => a.kind === "hike");
  const ratios = (end: number) => {
    const climbing = windowValue(activities, end, 28, (a) => a.elevationGainMeters, (a, b) => a + b);
    const gain = windowValue(hikes, end, 56, (a) => a.elevationGainMeters, Math.max);
    const seconds = windowValue(hikes, end, 56, (a) => a.durationSeconds, Math.max);
    return [
      climbing === null ? null : climbing / 4 / weeklyGainDemand,
      gain === null ? null : gain / hikeGainDemand,
      seconds === null ? null : seconds / 3600 / hikeHoursDemand,
    ];
  };
  // Weeks before the first activity are unknown, not zero.
  const first = activities.reduce((min, a) => Math.min(min, Date.parse(a.date)), Infinity);
  const ends = Array.from({ length: sampleWeeks }, (_, k) => now - (sampleWeeks - 1 - k) * WEEK_MS).filter((end) => end >= first);
  const samples = ends.map((end) => ({ t: end / DAY_MS, values: ratios(end) }));
  const current = ratios(now);
  const trends = [weeklyGainNoise, hikeGainNoise, hikeHoursNoise].map((noise, r) => {
    const obs = samples.flatMap(({ t, values }) => {
      const y = values[r];
      return y === null ? [] : [{ t, y }];
    });
    const { points } = bayesTrend(obs, { intercept: around(obs[0]?.y ?? 0), slopePerWeek }, now / DAY_MS, Date.parse(until) / DAY_MS, noise);
    // Anchor at today's window value: the fit supplies only the slope and the widening band.
    const shift = current[r] === null ? 0 : current[r] - points[0].band.mean;
    return points.map(({ date, band }) => ({ date, band: { mean: band.mean + shift, low: band.low + shift, high: band.high + shift } }));
  });
  const points = trends[0].map(({ date }, i) => {
    const edge = (key: "mean" | "low" | "high") => (100 * trends.reduce((sum, trend) => sum + clamp01(trend[i].band[key]), 0)) / 3;
    return { date, band: { mean: edge("mean"), low: edge("low"), high: edge("high") } };
  });

  const [climbing, gain, hours] = current;
  const metres = (ratio: number | null, demand: number) => (ratio === null ? "an unknown" : `${Math.round(ratio * demand)}`);
  const recentHike = hikes.some((a) => Date.parse(a.date) <= now && now - Date.parse(a.date) < 56 * DAY_MS);
  const hikesText = recentHike
    ? `your biggest hike climb in 8 weeks was ${metres(gain, hikeGainDemand)} m of ${hikeGainDemand} m and your longest hike ${hours === null ? "an unknown" : (hours * hikeHoursDemand).toFixed(1)} h of ${hikeHoursDemand} h`
    : `no hikes in 8 weeks against ${hikeGainDemand} m of climbing and ${hikeHoursDemand} h needed`;
  const reason = `Readiness ${Math.round(points[0].band.mean)} of 100: the last 4 weeks averaged ${metres(climbing, weeklyGainDemand)} m of climbing a week of ${weeklyGainDemand} m, ${hikesText}. `
    + `Trend from ${samples.length} weekly samples of these windows.`;
  return { points, reason };
}
