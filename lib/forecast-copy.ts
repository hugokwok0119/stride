import type { ObjectiveForecast } from "./engine/index.ts";

export const MODEL_LIMITS = "Bands are nominal 80% model ranges, not verified accuracy. Probabilities are model estimates, not calibrated personal success rates.";

/** Chart history is a display summary, not a count of independent model observations. */
export function chartEvidence(history: ObjectiveForecast["history"], asOf: string, prior = false): string {
  if (prior) return "Prior-only scenario: illustrative curve from engineering assumptions; no relevant performance observations.";
  if (!history.length) return "No chart history is available for this metric.";
  const latest = Math.max(...history.map((h) => Date.parse(h.date)));
  const days = Math.max(0, Math.round((Date.parse(asOf) - latest) / 86_400_000));
  return `Observed history: ${history.length} chart point${history.length === 1 ? "" : "s"}; latest ${days} day${days === 1 ? "" : "s"} ago.`;
}

export function goalCopy(forecast: ObjectiveForecast, target: string) {
  const { objective, probabilityKind, chanceCurve, likelyWeek } = forecast;
  const volume = probabilityKind === "training_volume";
  const race = objective.metric === "race_time";
  const calisthenics = objective.metric === "max_reps" || objective.metric === "hold_seconds";
  const showChance = probabilityKind !== "none" && chanceCurve.length > 0;
  const chanceTitle = volume ? "Chance of reaching training-volume targets"
    : race ? `Chance of finishing within ${target}` : `Chance of at least ${target}`;
  const chanceCaption = volume
    ? "For each hypothetical race date: chance of meeting the plan's peak long-run and weekly-distance targets."
    : `Chance of ${race ? `finishing within ${target}` : `at least ${target}`} on each sampled date, not of having achieved it earlier.`;
  const when = likelyWeek !== null ? `No deadline · first sampled 50% point: +${likelyWeek} wk`
    : showChance ? "No deadline · no sampled 50% point within 52 weeks" : "No deadline · likelihood unavailable";
  // A calisthenics goal with no probability has no model behind it (date passed or exercise not modelled).
  const assumptions = calisthenics && probabilityKind === "none" ? "" : [
    volume ? "Training-volume estimate conditional on the plan, estimated adherence and planner constraints; not a probability of race-finish success. The finish-time chart separately projects the historical performance trend and does not account for future prescribed training."
      : objective.metric === "hike_readiness" ? "Hike readiness is a composite proxy score; no goal-success probability is supported."
        : objective.metric === "weekly_hard_sets" ? "Weekly sets are recorded volume, not a future performance forecast."
          : "Historical performance trend with model assumptions; it does not account for future prescribed training.",
    calisthenics ? "Starting values and gain rates are engineering assumptions, not population estimates. Historical gaps over 14 days count as 14 days in the fit, an approximation rather than a detraining model; future points retain calendar dates." : "",
    objective.metric === "hold_seconds" ? "Only stage 4 free holds inform the hold-time trend; wall holds and earlier stages do not measure free-hold seconds." : "",
    objective.metric === "hike_readiness" ? "The displayed range is a model proxy, not a calibrated probability interval."
      : showChance || forecast.points.length ? MODEL_LIMITS : "",
    !objective.date && likelyWeek !== null ? "The 50% marker is the first sampled point meeting that level, not a promise of attainment by that week." : "",
  ].filter(Boolean).join(" ");
  return { chanceTitle, chanceCaption, assumptions, when, showChance };
}
