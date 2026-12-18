# October 19 adaptive engine verification on real history

All figures are aggregates from Hugo's Strava `activities.csv`, loaded into a fresh local preview database on 2026-10-19. The CSV stayed outside the repository. This note has no per-activity rows, activity dates, notes or symptom details.

## Checks

- `npm test`: 141 tests, 141 passed, 0 failed.
- `npm run typecheck` and `npm run lint` passed with no output.
- `npm run build` printed "Build complete."
- `tests/browser.mjs` (installed Chrome, Playwright 1.62.1, local dev server) passed: unsubmitted-input recovery, failed-save/reload/retry, exact saved actuals, completion blocking, six-view navigation, Plan/Forecast empty state, half-marathon forecast band and accuracy card, mobile/desktop overflow and browser runtime errors. It ran against the Task 9 QA database, so its fixtures never mixed with the real history.
- Real-data browser pass: Plan and Forecast at 390 px and 1440 px had no horizontal overflow and no runtime errors.

## Import

- Imported through the Profile import UI: 193 sessions, 0 issues. 1 activity of an unsupported type was skipped.
- Engine activities: 65 runs, 82 strength, 31 walks, 11 hikes, 3 rides, 1 other. 36 runs carry heart rate.
- Heart-rate profile: max 185 (highest observed), resting 60 (default, no resting value recorded).

## Goals

Added through the goal form: Marathon in May 2027 (marathon template, which also saved the half-marathon fallback), Mt Fuji summit hike in July 2027, 10 pull-ups (max reps, target 10), Handstand free hold (hold seconds, target 30) and Strength volume (default target, 10 hard sets a week). The three goals without a date use the 26-week horizon.

| Goal | Status | Chance by goal date | Forecast at goal date (80% range) |
| --- | --- | --- | --- |
| Marathon | active | 0.0019 (plan reaches the race build) | 6:19 (4:46 to 8:23) |
| Half marathon (fallback) | active, fallback | 0.039 (plan reaches the race build) | 3:02 (2:17 to 4:01) |
| Mt Fuji summit hike | active | about 0 (readiness 100) | 32 of 100 (21 to 57) |
| 10 pull-ups | active, typical-beginner prior | 0.46 | 9.5 reps (2.9 to 16.1) |
| Handstand free hold | active, typical-beginner prior | 0.44 | 26 s (0 to 65) |
| Strength volume | active | none (no band) | 0 hard sets in the last 7 days for the least-trained group |

- Marathon fallback: not switched. The switch is decided from 8 weeks before race day, below a 60% chance of reaching the race build.
- Strava strength activities carry no sets, so weekly hard sets read 0 and the pull-up and handstand forecasts start from the beginner prior.

## Running backtest

- 26 folds (runs with heart rate after the first 10, each forecast from the runs before it).
- MAE in running efficiency: model 0.211, last value 0.235, straight line 0.314. The model misses 10% less than the best simple baseline.
- 80% band coverage: 0.615 (16 of 26). The bands are too narrow on this history.

## Plan

- 3 sessions a week ("3 sessions a week to start"), every week of the four planned.
- Week 1: full-body calisthenics, easy run, long run. Week 2: the same three kinds.
- Planner inputs: longest run in the 8-week window 5.2 km, average pace 9.5 min/km, acute to chronic load ratio 0.71, no open leg symptoms.

## Engine timings

Measured once in Node 22 on the loaded journal: `runEngine` 247 ms, `backtestRunning` 1 ms, `planDiffForLatestSession` with the engine result passed in 245 ms.

## Known limits seen on real data

- The Forecast chance tile rounds the marathon's 0.0019 to "0%", while the reason text says "<1%".
- The race charts span the full history back to 2023, so the forecast band takes only a narrow strip at the right edge.
- The Mt Fuji default target is readiness 100, which gives a chance of about 0 even with the forecast rising.
