# Forecast evidence verification, 2026-10-21

## Delivered behavior

The baseline engine retains its existing numerical assumptions. Explicit Gaussian priors preserve their former effective variance. Event probabilities use predictive distributions and exact calendar endpoints rather than reconstructing a Gaussian from display bands.

Forecast cards consume `probabilityKind`. Explicit timed races and calisthenics describe performance on each sampled date. Default races and marathon fallback decisions describe the plan's peak training-volume targets, conditional on adherence and planner constraints. Those volume probabilities do not estimate race-finish success. The finish-time chart remains a separate historical trend, without an effect from future prescribed training.

Prior-only calisthenics remain visible as illustrative engineering-assumption scenarios. Evidence sentences count explicitly labelled chart history points, not independent observations or an evidence grade. Engine explanations retain the actual weekly-best input count and recency. Handstand time uses only stage 4 free holds. Historical gaps beyond 14 days count as 14 days in the calisthenics fit, an approximation rather than a detraining model; displayed dates remain calendar dates.

Undated markers identify the first sampled point at or above 50%, not first arrival or a promise of attainment by that week. Unsupported likelihoods are unavailable. Hiking retains its composite proxy score and chart without success probability; its range is labelled a model proxy, not an 80% probability interval. Other bands are labelled nominal 80% model ranges, not verified personal accuracy.

## Task 2 verification before chart corrections

- Task 1 review approved commit `0ae41b4`; its report records focused mathematical and endpoint checks.
- Task 2 regression cycle: five semantic tests failed with empty copy stubs and the old engine explanations; the additional hiking-range test failed against the generic nominal-interval wording. All six now pass.
- `npm test`: 218 passed, 0 failed, 0 skipped.
- `npm run typecheck`: exit 0, no diagnostics.
- `npm run lint`: exit 0, no diagnostics.
- `npm run build`: exit 0, printed `Build complete`. Vinext reported that some routes could not be statically classified; no build failure.
- `git diff --check`: exit 0.
- Existing browser assertions were updated for semantic labels, sampled markers and prior-only explanations. The controller owns the final browser run from an isolated disposable checkout and QA database. This report does not claim that run has passed.
- UI Pro Max React and accessibility guidance was consulted: existing styles and native details/buttons were retained; chart accessible names describe the same event as the visible copy. Final visual reflow remains for controller QA.

No production deployment, private-history import, new dependency, storage migration or scheduling change was performed by Task 2. README's 26-fold/62% backtest statement refers to the historical 2026-10-19 report, not fresh validation of this change.

## Research follow-up, not shipped

- [ ] Select cohort- and protocol-matched population priors; distinguish individual response SD from group-mean SEM and from observation error.
- [ ] Specify a training-dose response model and test whether its prospective predictions improve on the historical-trend baseline.
- [ ] Separate latent adaptation, short-term fatigue, observation noise, detraining and return from gaps.
- [ ] Compare the preserved baseline against last-value, straight-line and proposed population-informed models using held-out or walk-forward data without leakage.
- [ ] Measure interval coverage, probability calibration and subgroup transfer on enough relevant outcomes; calibrate before describing probabilities as personal success rates.

Literature can motivate candidates, but this change introduces no numerical population prior and makes no claim that the research supplies a validated pull-up, handstand, hiking or race-deadline distribution.

## Final chart correction and acceptance

Commit `6e9d6b6` resolves both findings from the independent final review. Chart samples now retain exact fractional deadlines, including three-day and ten-day forecasts. Predictive bands retain supplied lower and upper values, including current uncertainty and later narrowing. This deliberately supersedes the old visual rule that collapsed uncertainty at Now and forced widths to grow. Banded and chance series bypass statistical smoothing; unbanded smoothing retains its first and last values. Bézier time controls stay inside adjacent dated segments to prevent overshoot near integer weeks.

A fresh scoped reviewer approved the corrections after reading connected callers and running all 28 chart tests. The controller inspected the diff, regression assertions and verification logs. No remaining scoped correctness or complexity finding was reported.

Final verification:

- `node --experimental-strip-types --test --test-concurrency=1 tests/*.test.ts`: 232 passed, zero failed or skipped. The unchanged 400 ms engine timing check measured 367 ms.
- Default `npm test` did not pass consistently: the first run had 230/231 passing with a 420 ms timing failure; the final-source standalone run had 231/232 passing with a 408 ms timing failure. A cold isolated timing run measured 607 ms and failed. No threshold was weakened or disabled. These outcomes do not establish a clean default test run or a resolved performance issue.
- Final `npm run typecheck`, `npm run lint`, and `npm run build`: exit 0. Build retained the route static-classification warning.
- Final local browser suite: exit 0 against a disposable QA database at port 5187. Covered journal recovery, exact saved values, completion blocking, navigation, forecast cards, undated markers, fitness panels, mobile/desktop overflow and browser runtime errors.
- Controller inspected final mobile and desktop forecast screenshots. Labels and legends remain readable; observed forecasts visibly retain nonzero uncertainty at Now. Browser data was synthetic, not personal history.
- `git diff --check`: exit 0.

The branch remains `codex/forecast-evidence`, without deployment or merge. Default test timing remains an integration limitation; do not represent this as all gates green. The repository has only a local origin remote, so no GitHub issue or pull request was created. User-owned untracked `docs/research/` was not staged.

## Workflow decisions and existing debt

The accepted scope is correctness and evidence presentation before population fitting. Existing numerical assumptions remain unchanged; research does not supply validated production priors. The latest checkout was isolated by a feature branch because the app-managed worktree tool was attached to the older checkout. Repeated user authorization covered this execution. The interval-rendering change is an explicit correction to the previous chart design, not a calibration claim.

Two pre-existing shortcuts remain unchanged: interval heart-rate averages are unweighted (`lib/engine/activities.ts`), and damped Kalman process noise uses an approximate integral (`lib/engine/kalman.ts`). Duration weighting and an exact damped process-noise model remain follow-up work. No GitHub remote exists for issue capture.
