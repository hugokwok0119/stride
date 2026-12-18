# Forecast evidence and probability correctness

Approved direction: preserve Stride's application and scheduling, distinguish current ability, prescribed training, future outcomes and evidence strength. User authorized implementation and delegated execution on October 21, 2026.

## Deliverable

Deliver the first adoption stage: mathematically explicit baseline forecasts and honest evidence labels. Keep the existing planner, storage, import, graphs, and activity pathways. Replace ambiguous Gaussian prior bounds with explicit mean and standard deviation. Compute event probabilities from the original predictive distribution, including transformed running forecasts and nonnegative calisthenics. Evaluate deadlines exactly, rather than at the preceding weekly point. Distinguish performance on a date from training-volume readiness. Hike readiness is a composite proxy without a justified probability distribution; retain its score but remove its goal-success percentage.

Early scenarios remain visible. Label hand-set priors as engineering assumptions, never typical population growth. Evidence displays describe relevant observations, recency, assumptions and lack of calibration, not a made-up confidence percentage. Separate current trend projections from plan-conditioned readiness. Goal cards must never mix a race performance headline with a training-readiness curve without separate explicit labels.

## Scope constraints

No new numerical population priors are approved. Research report does not establish production-ready distributions. Preserve baseline models for future comparisons. Document remaining population matching, training-dose response, adaptation/fatigue separation and held-out validation work as research follow-up; do not silently install research means as weekly slopes. Do not change scheduling or record data. No new dependency, redesign, remote publication or deployment.

## Technical choices

Use TypeScript, existing Node tests and existing card styles. Gaussian priors use {mean, sd}; preserve currently effective variances explicitly. Predictive distributions retain unclipped latent values for event probabilities. A censored-at-zero performance variable has probability one of being at least a nonpositive target; positive thresholds use latent Gaussian survival probability. Running time is a monotonic inverse transform of log-efficiency; evaluate probability in log-efficiency space. Chart bands stay display values. Exact deadline endpoints are included once.

Keep legacy field probabilityByDate for compatibility but document it as on-date probability, or training-volume readiness where typed accordingly. Add explicit event metadata rather than guessing from goal type. For undated goals, likely week is first sampled week with at least 50% point-in-time probability, not a first-arrival guarantee. No universal minimum-session or invented evidence-grade threshold.
