import type { ForecastPoint, NormalPrior } from "./types.ts";

const DAY_MS = 86_400_000;
const z80 = 1.2816;

/** Standard normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
export function normalCdf(x: number): number {
  if (x === 0) return 0.5;
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const erf = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp((-x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * Bayesian straight line y = intercept + slope * (t - t0) through `obs` sorted by `t` (days), where t0 is the first
 * observation's day, or `asOf` when there are none. Conjugate normal priors and known observation sd `noiseSd`.
 * Weekly points and the exact `until` endpoint carry predictive bands (including observation noise).
 */
export function bayesTrend(
  obs: Array<{ t: number; y: number }>, prior: { intercept: NormalPrior; slopePerWeek: NormalPrior }, asOf: number, until: number, noiseSd: number,
) {
  for (const { mean, sd } of [prior.intercept, prior.slopePerWeek, { mean: 0, sd: noiseSd }]) {
    if (!Number.isFinite(mean) || !Number.isFinite(sd) || sd <= 0) throw new RangeError("Normal means must be finite and standard deviations finite and positive.");
  }
  const t0 = obs[0]?.t ?? asOf;
  const v = noiseSd ** 2;
  const ia = prior.intercept.sd ** -2;
  const ib = (prior.slopePerWeek.sd / 7) ** -2;
  // Posterior precision [[a, b], [b, c]] and precision-weighted mean [p, q], slope per day.
  let a = ia, b = 0, c = ib, p = ia * prior.intercept.mean, q = (ib * prior.slopePerWeek.mean) / 7;
  for (const { t, y } of obs) {
    const x = t - t0;
    a += 1 / v; b += x / v; c += (x * x) / v; p += y / v; q += (x * y) / v;
  }
  const det = a * c - b * b;
  const [s00, s01, s11] = [c / det, -b / det, a / det];
  const [m0, m1] = [s00 * p + s01 * q, s01 * p + s11 * q];
  const predict = (t: number) => {
    const x = t - t0;
    return { mean: m0 + m1 * x, sd: Math.sqrt(s00 + 2 * x * s01 + x * x * s11 + v) };
  };
  const points: ForecastPoint[] = [];
  const point = (t: number) => {
    const { mean, sd } = predict(t);
    return { date: new Date(Math.round(t * DAY_MS)).toISOString(), band: { mean, low: mean - z80 * sd, high: mean + z80 * sd } };
  };
  for (let t = asOf; t < until - 1e-9; t += 7) points.push(point(t));
  // Tolerance: day numbers come from ms / DAY_MS and can miss `until` by one ulp.
  if (until >= asOf - 1e-9) points.push(point(until));
  return {
    points,
    predict,
    /** Chance an observation at day `t` is at least `target`, not a first-arrival probability. */
    pAtLeast(target: number, t: number) {
      if (!Number.isFinite(target)) throw new RangeError("Target must be finite.");
      const { mean, sd } = predict(t);
      return normalCdf((mean - target) / sd);
    },
  };
}
