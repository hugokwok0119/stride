# 2026-12-17 analysis harness verification on real history

All figures are aggregates from one run of the Python harness in `analysis/` on the owner's training history. The source was a same-day Stride backup (schema 1, 193 sessions), kept with every derived file in the private folder outside all git repositories. This note has no per-activity values, activity dates, notes, goals or symptoms. The backtest and adherence figures come from `analysis/results/history-summary.json`, written by `uv run python -m stride_analysis.report`. The p-values come from `scipy.stats.binomtest` on the inside count and the folds. The activity counts come from `npm run analysis:export`, and the check figures come from the check commands.

The engine's constants were chosen after looking at this history (`lib/engine/kalman.ts:3`), so the backtest below is not a clean forward test of the current model. The logged forecasts are, once they can be scored.

## Run

- `npm run analysis:export`: 193 activities (65 runs, 82 strength, 31 walks, 11 hikes, 3 rides, 1 other), 0 skipped rows, engine backtest folds 26.
- `uv run python -m stride_analysis.report`: `verify_engine` passed, so the Python twin matches the engine's own backtest on the same data.
- `uv run python -m stride_analysis.render private`: wrote the private HTML into the private folder.
- `npm run analysis:log`: appended the first logged forecast.

### Against the 2026-10-19 Strava file

The brief's expected numbers came from the owner's Strava `activities.csv` of 2026-10-19. This run used a Stride backup of the same 193 sessions.

- Activity and kind counts: identical.
- Skipped rows: 0 here, 1 in the Strava file. The Strava file's skipped row was an activity of an unsupported type. The backup holds only the 193 sessions Stride stores, so it has nothing to skip.
- Folds, mean absolute errors and band coverage: identical (26 folds, 0.211, 0.235 and 0.314, 16 inside).
- The export prints 60 runs with heart rate. That counts every run with a heart-rate value. The backtest uses only runs that also qualify for an efficiency value: 26 folds after the first 10 means 36 such runs, the count the 2026-10-19 note gives.

## Running efficiency

- 26 folds. Each forecasts the next qualifying run from all runs before it.
- Mean absolute miss in efficiency units: model 0.211, last value 0.235, straight line 0.314. The model misses 10% less than repeating the last run.
- Gain over the last value (last-value miss minus model miss): bootstrap 95% interval -0.011 to 0.063. The interval includes 0, so the model is not shown to beat the last value.

## Band coverage

| Bands | Inside | Rate | Wilson 95% interval | Binomial p against 80% | Consistent | Mean band score |
| --- | --- | --- | --- | --- | --- | --- |
| Current (engine) | 16 of 26 | 0.615 | 0.425 to 0.776 | 0.026 | no | 1.011 |
| Rescaled by each fold's band scale | 19 of 26 | 0.731 | 0.539 to 0.863 | 0.337 | yes | 0.856 |

- Band scale on all runs: 1.82. A value near 1 would mean the bands match the misses; 1.82 means the misses are about 1.8 times as large as the bands assume.
- The current nominal 80% bands are too narrow on this history.

By gap since the previous run (each group has at least 5 folds):

| Gap | Folds | Coverage | Model MAE | Last-value MAE |
| --- | --- | --- | --- | --- |
| 0 to 7 days | 8 | 0.625 | 0.150 | 0.193 |
| 8 to 28 days | 9 | 0.444 | 0.261 | 0.273 |
| 29 days or more | 9 | 0.778 | 0.215 | 0.234 |

By assumed resting heart rate: coverage 0.615 at 50 and 60, and 0.538 at 70. The model to last-value error ratio is 0.878, 0.898 and 0.915. At all three values the bands stay below 80% coverage and the model has the lower point-estimate miss.

At least 28 and 84 days ahead (24 folds each), coverage is 0.792 and 0.833. These targets overlap, so they describe the bands and do not test them.

## Weekly chance of training

- 184 weeks scored.
- Brier score: model 0.227, average so far 0.252, straight line 0.241, last week 0.337. The model has a lower Brier score than the average so far and the other baselines (point estimate, no interval).
- Session count miss per week: model 0.856, straight line 0.804, last week 0.859, average so far 1.021. The straight line has the lowest count miss, so the model does not beat every baseline on counts.
- 46 four-week blocks: 0.848 of them fell inside the model's interval for trained weeks, against that interval's nominal coverage of 0.942. The block intervals cover less than they claim.

## Forward test

One forecast is logged at the time of this run. None is scored yet, because no later export exists. The forward section of the summary reports 0 runs and 0 weeks with null metrics.

## Proposal

The harness proposes `widen`, with band scale 1.82. The Decision rule inputs:

- Current bands consistent: no (16 of 26, p = 0.026).
- Rescaled bands consistent: yes (19 of 26, p = 0.337).
- Rescaled mean band score 0.856 is lower than the current 1.011.

All three conditions hold. Whether to widen the engine's bands is the owner's decision. The engine is unchanged at the time of this run.

## Limits

- 26 folds is a small sample. The coverage interval for the current bands spans 0.425 to 0.776.
- The engine's constants were picked after looking at this history, so the current model's score here is optimistic and not a clean forward test.
- Each fold's band scale uses only the runs before it, so the rescaled coverage is a walk-forward result. It comes from the same 26 runs that showed the current bands too narrow, so only the logged forecasts can show whether widening holds up.
- Resting heart rate is the engine default of 60, because the backup has no recorded resting value.
- The real history is analysed once. A second run needs a recorded code defect or a newer export.

## Checks

- `npm run analysis:check`: format, lint and mypy clean, 45 passed, coverage 97.14% against the 80% gate.
- `npm test`: 343 tests, 343 passed, 0 failed. The 400 ms engine timing test passed on this run.
- `npm run typecheck` and `npm run lint` exited 0 with no output.

## Outcome (2026-12-17)

- The owner approved `widen`.
- `efficiencyNoise` was multiplied by 3.3, the band scale 1.82 squared to two significant figures, in `lib/engine/kalman.ts` and its Python twin in commit db8de36.
- Forecast centres are unchanged, and every efficiency band is sqrt(3.3) times as wide.
- A second forecast was logged under the new engine hash.
- The shipped bands use one factor fitted on all of these same runs. The 19 of 26 above came from the per-fold walk-forward rescale, not from the shipped factor. So no coverage of the shipped bands on this history is evidence. Only logged forecasts can test them.
