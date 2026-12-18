import type { Band } from "./types.ts";

// Hand-picked from the real data shape (log efficiency: run-to-run sd ~6%, ~17% drift over a 5-month gap; longest run ~5 km, week-to-week sd ~1.5 km).
// efficiencyNoise is then multiplied by 3.3 (band scale 1.82 squared, two significant figures): its 80% bands held 16 of 26 folds in docs/superpowers/2026-12-17-analysis-verification.md.
export const efficiencyNoise = { level: 6.6e-4, slope: 9.9e-9, noise: 0.0132 };
export const longRunNoise = { level: 0.02, slope: 1e-6, noise: 2.25 };
// Per-day slope damping: half-life 30 days, so a post-gap step is not extrapolated for months.
const slopeDamping = 0.5 ** (1 / 30);

const z80 = 1.2816;

interface State { t: number; level: number; slope: number; p00: number; p01: number; p11: number }
type Noise = { level: number; slope: number; noise: number };

/** Advance the state `dt` days with a damped slope; process variance grows with the gap. */
function predict(s: State, dt: number, q: Noise): State {
  const decay = slopeDamping ** dt;
  // Days of slope the level gains: dt when undamped, at most 1 / (1 - slopeDamping).
  const reach = (1 - decay) / (1 - slopeDamping);
  // shortcut: level/slope noise terms use the undamped integrals with dt replaced by reach (exact as damping -> 1); derive the exact damped Q if Plan 3 needs it.
  return {
    t: s.t + dt,
    level: s.level + s.slope * reach,
    slope: s.slope * decay,
    p00: s.p00 + 2 * reach * s.p01 + reach ** 2 * s.p11 + q.level * dt + q.slope * dt * reach ** 2 / 3,
    p01: decay * (s.p01 + reach * s.p11) + q.slope * dt * reach / 2,
    p11: decay ** 2 * s.p11 + q.slope * (1 - decay ** 2) / (1 - slopeDamping ** 2),
  };
}

/** Local linear trend over non-empty observations sorted by `t` (days). `opts` holds per-day process variances and the observation variance. */
export function localLinearTrend(obs: Array<{ t: number; y: number }>, opts: Noise) {
  // Start at the first observation, with a slope prior of one observation sd per month.
  let s: State = { t: obs[0].t, level: obs[0].y, slope: 0, p00: opts.noise, p01: 0, p11: opts.noise / 900 };
  const states = [s];
  for (const { t, y } of obs.slice(1)) {
    const p = predict(s, t - s.t, opts);
    const k0 = p.p00 / (p.p00 + opts.noise);
    const k1 = p.p01 / (p.p00 + opts.noise);
    const innovation = y - p.level;
    s = {
      t, level: p.level + k0 * innovation, slope: p.slope + k1 * innovation,
      p00: (1 - k0) * p.p00, p01: (1 - k0) * p.p01, p11: p.p11 - k1 * p.p01,
    };
    states.push(s);
  }
  return {
    filtered: states.map(({ t, level, slope, p00 }) => ({ t, level, slope, variance: p00 })),
    /** Predictive 80% band for an observation at day `t`; a `t` before the last observation uses the last filtered state. */
    forecast(t: number): Band {
      const p = predict(s, Math.max(0, t - s.t), opts);
      const half = z80 * Math.sqrt(p.p00 + opts.noise);
      return { mean: p.level, low: p.level - half, high: p.level + half };
    },
  };
}
