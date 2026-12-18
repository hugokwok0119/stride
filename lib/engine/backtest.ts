import { efficiencyNoise, localLinearTrend } from "./kalman.ts";
import type { HeartRateProfile } from "./load.ts";
import { efficiency } from "./running.ts";
import type { Activity } from "./types.ts";

export interface BacktestResult {
  folds: number;
  mae: { model: number; lastValue: number; linear: number } | null;
  coverage80: number | null;
  reason: string;
}

const DAY_MS = 86_400_000;
const MIN_FOLDS = 5;

/** Least-squares line through `obs`, read at day `t`; flat at the mean when every run is on one day. */
function linearAt(obs: Array<{ t: number; eff: number }>, t: number): number {
  const tMean = obs.reduce((sum, o) => sum + o.t, 0) / obs.length;
  const yMean = obs.reduce((sum, o) => sum + o.eff, 0) / obs.length;
  const sxx = obs.reduce((sum, o) => sum + (o.t - tMean) ** 2, 0);
  const sxy = obs.reduce((sum, o) => sum + (o.t - tMean) * (o.eff - yMean), 0);
  return yMean + (sxx ? sxy / sxx : 0) * (t - tMean);
}

/**
 * Walk-forward check of the race forecast's efficiency model: each run with heart rate after the first `minTrain` is
 * forecast from the runs before it, as the app would have, against last value and a straight line. Errors are in
 * efficiency (metres per minute per bpm above rest).
 */
export function backtestRunning(activities: Activity[], hr: HeartRateProfile, minTrain = 10): BacktestResult {
  const obs = activities.flatMap((a) => {
    const eff = efficiency(a, hr);
    return eff === null ? [] : [{ t: Date.parse(a.date) / DAY_MS, eff }];
  }).sort((a, b) => a.t - b.t);
  const folds = obs.slice(minTrain).map((target, i) => {
    const train = obs.slice(0, minTrain + i);
    // Same model as `forecastRace`: log efficiency, so the exponentiated band centre is a median.
    const band = localLinearTrend(train.map((o) => ({ t: o.t, y: Math.log(o.eff) })), efficiencyNoise).forecast(target.t);
    return {
      model: Math.abs(Math.exp(band.mean) - target.eff),
      lastValue: Math.abs(train.at(-1)!.eff - target.eff),
      linear: Math.abs(linearAt(train, target.t) - target.eff),
      inside: Math.exp(band.low) <= target.eff && target.eff <= Math.exp(band.high),
    };
  });
  if (folds.length < MIN_FOLDS) {
    return {
      folds: folds.length, mae: null, coverage80: null,
      reason: `Only ${folds.length} runs with heart rate come after the first ${minTrain} used to start the model; the backtest needs at least ${MIN_FOLDS}, so there are no accuracy figures yet.`,
    };
  }
  const mean = (value: (f: (typeof folds)[number]) => number) => folds.reduce((sum, f) => sum + value(f), 0) / folds.length;
  const mae = { model: mean((f) => f.model), lastValue: mean((f) => f.lastValue), linear: mean((f) => f.linear) };
  const coverage80 = mean((f) => Number(f.inside));
  return {
    folds: folds.length, mae, coverage80,
    reason: `Over ${folds.length} runs, each forecast from the runs before it, the model's typical miss was ${mae.model.toFixed(3)} vs ${mae.lastValue.toFixed(3)} for last value and ${mae.linear.toFixed(3)} for a straight line (metres per minute per bpm above rest); ${Math.round(coverage80 * 100)}% of runs fell inside its 80% band.`,
  };
}
