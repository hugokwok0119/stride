# Forecast Evidence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Track tasks below.

**Goal:** Make baseline forecasts mathematically coherent and clearly separate performance, training readiness and evidence strength.

**Architecture:** Preserve existing deterministic engine and cards. Retain predictive distributions for probabilities and attach semantic evidence metadata. Research population models remain explicitly unvalidated follow-up.

**Tech Stack:** TypeScript, React, Node test runner.

**Spec:** docs/superpowers/specs/2026-10-21-forecast-evidence-design.md

## Global Constraints

No new dependencies, storage migrations, scheduling changes, numerical population priors, redesign or deployment. Preserve existing effective prior variance while expressing it explicitly. Keep all existing data. Use calendar time for displayed dates; document training-gap compression until separately modelled. Existing research under docs/research belongs to the user; do not stage it accidentally.

## Review Focus

- Exact off-grid deadlines must not use preceding week's distribution.
- Clipped negative bands and nonlinear race conversion must not supply invented Gaussian probabilities.
- Undated and explicit race-time targets must use consistent probability events.
- Sparse or absent activity evidence must not become population-calibrated confidence.
- Hiking score and missing sets must not acquire unsupported success percentages.

### Task 1: Correct predictive probability plumbing

Files: lib/engine/{trend,types,calisthenics,running,strength,fuji,index}.ts and focused engine tests.

Interfaces: replace prior Band inputs with exported NormalPrior {mean:number; sd:number}; bayesTrend exposes pAtLeast(target,t) and exact prediction access. Update all callers. Activity forecast functions expose distribution-based target probability access as needed. ObjectiveForecast adds probabilityKind: 'performance_at_date' | 'training_volume' | 'none'; chanceCurve must describe same event as headline. Preserve legacy probabilityByDate field with precise documentation.

- [x] Write failing tests for explicit Gaussian priors, exact day 10 endpoint, nonpositive censored threshold, lognormal race-time median giving 50%, and hike probability suppression.
- [x] Run focused tests and record expected failures.
- [x] Implement minimal distribution-based probabilities, explicit priors, consistent race semantics and exact endpoints. Retain pPlanReaches volume event unchanged. Remove pReachBy terminology from endpoint model callers.
- [x] Ensure undated explicit-time race goals use performance probabilities for curve/likely week; default race and fallback retain volume events. Suppress unsupported hike chance/likely-week output, retain chart.
- [x] Run all engine tests and npm test; fix regressions, report baseline failures separately.
- [x] Commit only task-owned changes.

### Task 2: Evidence-aware forecast presentation

Files: lib/engine/index.ts, calisthenics.ts, app/components/forecast-view.tsx, app/components/fitness-view.tsx, focused tests and docs/superpowers/2026-10-21-forecast-evidence-verification.md.

Interfaces: consume probabilityKind and coherent chanceCurve from Task 1. Add evidence metadata in ObjectiveForecast or a small presentation helper only if genuinely shared. Evidence should state observed data support, model basis, calibration status and conditioning in plain language; counts use actual model inputs or accurately labelled chart history, never fabricated independent sample counts.

- [x] Write failing tests for prior-only vs observed labels, no typical-beginner claims, date-event copy, explicit-time vs volume race copy, and no hike probability card.
- [x] Implement compact evidence/assumption copy using existing styles. Label prior-only curves illustrative and engineering assumptions; label history trends as not accounting for future prescribed training. Training-volume chance is not race-finish success. Nominal bands are not verified accuracy. Keep early scenarios visible.
- [x] Display no-date likelihood as first sampled 50% point, without promising attainment by that week. Clarify stage-4-only handstand observations and training-gap approximation where relevant.
- [x] Add readable follow-up checklist covering cohort-matched priors, dose response, fatigue/adaptation separation, model comparison and calibration. Do not claim those features shipped.
- [x] Run npm test, npm run typecheck, npm run lint, npm run build and visual-check forecast with existing local tools where possible. Record exact outcomes and limitations.
- [x] Commit task-owned changes.

### Final review

- [x] Fresh reviewer checks specification, correctness and complexity; repair material findings with tests.
- [x] Controller verifies changes and fresh test evidence, records remaining research limits, and leaves feature branch ready for review without deployment.

Final verification and performance limitation are recorded in `docs/superpowers/2026-10-21-forecast-evidence-verification.md`. Completion of these implementation steps does not mean the default timing gate or population-model research is complete.
