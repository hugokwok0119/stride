# Python Analysis Harness Implementation Plan (plan 3 of 4)

> **Status:** draft, waiting for the owner's approval. Nothing is built.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Check Stride's running and adherence forecasts independently in Python, find out whether the 80% bands can be made honest, and start a log of real forecasts that later sessions can score.

**Architecture:** A small Python package in `analysis/` reimplements the two models from their maths and is tied to the TypeScript engine by a shared fixture file. A Node script reuses the existing Strava and backup parsers to write a cleaned activity file, and appends forecasts to a log. Both files live outside the repository. One notebook renders to HTML twice: on synthetic athletes for the repository, and on real history for the owner only.

**Tech Stack:** Python 3.14 with uv, numpy, pandas, scipy, matplotlib, nbconvert and ipykernel; ruff, mypy, pytest, pytest-cov. Node 22.18 or newer with `--experimental-strip-types`. No new npm dependency. No statsmodels: the spec allows scipy instead, and the model is a custom filter.

**Spec:** `docs/superpowers/specs/2026-10-19-adaptive-coach-design.md`, section 3 and portfolio items 9 to 14 and 16. Also `docs/superpowers/2026-10-21-forecast-evidence-verification.md`, "Research follow-up, not shipped".

**Later plan (not in this one):** 4. Public release on Cloudflare, CI, fresh public repository, live accuracy chart, forecast log moved into the app.

## What already exists and is reused

| Spec item | In TypeScript today | This plan |
|---|---|---|
| Running backtest, two baselines, coverage | `backtestRunning` in `lib/engine/backtest.ts`, next run only | Python twin that must match it, plus uncertainty, longer horizons and a band score |
| Adherence model | `adherence` in `lib/engine/adherence.ts`; never backtested | Python twin and the first backtest |
| Strava cleaning | `normalizeStravaCsv` in `lib/strava-import.ts`, column whitelist | Called from a script. No second parser in Python |
| Accuracy panel | `app/components/fitness-view.tsx`, computed live | No change unless Task 10 runs |
| Stored forecasts | None. Plan 1 chose to recompute | New private log file |
| Shared fixtures | None | New |

## Owner decisions

Made on 2026-12-17:

- Forecasts go to a private log file written by a command. No database change in this plan.
- The repository gets the notebook, an HTML version on synthetic athletes, and aggregate results. The HTML on real history stays outside the repository.
- The Strava path comes from the command line when work starts. It is never written into the repository.

Approved together with this plan, unless the owner says otherwise:

1. The cleaning step reuses the TypeScript parser instead of pandas, so the app and the harness cannot disagree about the data.
2. No `.pre-commit-config.yaml` yet. The `repo-standards` skill asks for one, but a git hook for this repository is already installed and would become active for every commit here. It stashes unstaged edits while it runs, which is unsafe while several sessions share this folder. `npm run analysis:check` runs the same checks. Pre-commit, CI and branch protection move to plan 4, which creates the GitHub repository.
3. Python 3.14, not 3.15. Version 3.15 is the latest stable release, but the installed uv 0.9.22 offers only a 3.15 alpha, and 3.14 is already on this Mac.
4. `uv sync` downloads the packages listed above from PyPI.

Needed later:

5. Before Task 0: commit or otherwise settle the uncommitted edits in `README.md`, `lib/explain.ts` and the other files in `git status`. Task 9 edits `README.md`.
6. Before Task 9: the path of the Strava `activities.csv` and the date that export was downloaded.
7. Before Task 10: approval to change the band constants, after seeing the real result.

## Evidence already in hand

A throwaway simulation on 2026-12-17 used synthetic athletes with 36 runs and 26 folds each. It sets the thresholds below. It used no personal data and is not part of the harness.

| Scenario | Method | 80% band coverage | Band score (lower is better) |
|---|---|---|---|
| Constants are right | current | 0.80 | 0.327 |
| True variance is 2.2 times the constants | current | 0.62 | 0.535 |
| True variance is 2.2 times the constants | rescale from past misses | 0.78 | 0.495 |
| True variance is 2.2 times the constants | refit level and noise | 0.76 | 0.518 |

What follows from it:

- The filter itself is sound. With correct constants it covers 80%.
- The real result, 16 of 26 runs inside, looks like constants that are about 2.2 times too small in variance. This is an inference, not a measurement.
- Rescaling beat refitting in all four scenarios tried, and it leaves the forecast centres unchanged. It is the only candidate this plan tests on real data.
- 26 folds are few. If the constants are right, 16 or fewer inside happens 2% of the time. If they are 2.2 times too small, the current bands still pass the check about 30% of the time, and rescaled bands pass 89% of the time.
- The `shortcut:` in `lib/engine/kalman.ts` about approximate process noise misses 0.7% of the variance over a 150-day gap and 1.3% over a year. It stays.

## Decision rule for the bands, fixed before the real run

`consistent` means `scipy.stats.binomtest(inside, folds, 0.8).pvalue >= 0.10`. With 26 folds that is 18 to 24 inside.

- **Propose `widen`** only if the current bands are not consistent, the rescaled bands are consistent, and the rescaled mean band score is lower than the current one.
- **Otherwise `keep`.** Report the numbers, say the bands are unproven or too narrow, and stop. Do not try further candidates on the same runs.

The real history is analysed once. A second run needs a recorded code defect or a newer export. The current constants were picked after looking at this history (`lib/engine/kalman.ts:3`), so every report says the current model's score on it is not a clean forward test.

## Global Constraints

- Personal history never enters the repository: no activity rows, dates, ids, notes or symptoms. Committed results are aggregates only. A group with fewer than 5 folds shows its count and no metric.
- Private files go to `STRIDE_PRIVATE_DIR`. There is no default. Every writer refuses a directory inside the repository after resolving symlinks, and creates files with mode 0600.
- Synthetic data is seeded and says "synthetic" in the notebook title and in every figure title.
- `lib/engine/` stays pure and changes only in Task 10.
- No numerical population prior. No network call, Gemini call or new npm dependency.
- Bands are nominal 80% with z = 1.2816, as in the engine. Fewer than 5 folds gives null metrics, as `MIN_FOLDS` does.
- `docs/research/` belongs to the owner. Never stage it. Stage files by name, never `git add -A`.
- Python tools follow `repo-standards`: `src` layout, committed `uv.lock`, ruff line length 100 with rules E, F, I, UP, B, coverage `fail_under = 80`.
- Before each commit: `npm run analysis:check`, plus `npm test`, `npm run typecheck` and `npm run lint` when a file outside `analysis/` changed. The engine timing test (400 ms) is known to fail on some runs. Record it, rerun with `--test-concurrency=1`, and never relax it.
- Conventional Commits with the session's Co-Authored-By trailer.

## Review Focus

- A Strava file processed weeks after it was downloaded: the missing weeks are unknown, not missed training. The export date is required. Test in Task 6.
- A private output path that points into the repository, also through a symlink: refused before anything is written. Test in Task 6 and Task 8.
- Two runs on the same day, or a single run: finite bands, no division by zero. Test in Task 1.
- A run that happened before a forecast was logged but was imported afterwards: never scored as if it had been forecast. Test in Task 7.
- A notebook warning that prints a local path such as `/Users/<name>` into the committed HTML: rendering fails instead. Test in Task 8.

## File structure

```
analysis/
  pyproject.toml  uv.lock  .python-version  README.md
  src/stride_analysis/
    kalman.py        filter twin of lib/engine/kalman.ts
    backtest.py      running walk-forward, coverage, band score
    adherence.py     adherence twin and weekly walk-forward
    simulate.py      synthetic athletes and parameter recovery
    fixtures.py      writes tests/fixtures/analysis/engine-parity.json
    data.py          private directory guard, loads the cleaned export
    forecast_log.py  scores logged forecasts
    report.py        aggregate summary of one export
    render.py        notebook to HTML, output folder fixed by mode
  notebooks/validation.ipynb
  results/           validation-synthetic.html, history-summary.json
  tests/
scripts/analysis-data.mjs          export and log commands
tests/analysis-data.test.ts        tests/engine-parity.test.ts
```

---

### Task 0: Branch and baseline

- [ ] **Step 1:** Confirm owner decision 5 is settled and `git status --short` shows nothing but `docs/research/` and this plan. Otherwise stop and ask.
- [ ] **Step 2:** Create `feat/analysis-harness` from `codex/personal-coach` and commit this plan: `docs: plan the analysis harness (plan 3 of 4)`.
- [ ] **Step 3:** Run `npm test`, `npm run typecheck`, `npm run lint`. Record the counts in the ledger.

### Task 1: Python project and Kalman filter

**Files:**
- Create: `analysis/pyproject.toml`, `analysis/uv.lock`, `analysis/.python-version` (`3.14`), `analysis/src/stride_analysis/__init__.py`, `analysis/src/stride_analysis/kalman.py`
- Modify: `package.json` (script `analysis:check`), `eslint.config.mjs` (add `analysis/**` to `globalIgnores`, because ESLint would otherwise lint JavaScript inside `analysis/.venv`), `.gitignore` (`/analysis/.venv/`, `__pycache__/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`, `.coverage`, `.ipynb_checkpoints/`)
- Test: `analysis/tests/test_kalman.py`

**Interfaces (produces):**

```python
Z80 = 1.2816
@dataclass(frozen=True)
class Noise:
    level: float; slope: float; noise: float
    def scaled(self, factor: float) -> "Noise"      # multiplies all three
EFFICIENCY_NOISE = Noise(2e-4, 3e-9, 0.004)
class Band(NamedTuple): mean: float; low: float; high: float
class State(NamedTuple): t: float; level: float; slope: float; variance: float
class LocalLinearTrend:
    def __init__(self, t: Sequence[float], y: Sequence[float], q: Noise = EFFICIENCY_NOISE)
    filtered: list[State]
    innovations: list[tuple[float, float]]  # (miss, predictive variance) for observations 2..n
    def forecast(self, t: float) -> Band
def band_scale(trend: LocalLinearTrend) -> float  # sqrt(mean(miss**2 / variance))
```

- [ ] **Step 1:** Write `pyproject.toml` from the `repo-standards` template with the Global Constraints values, package `stride_analysis`, and a mypy override that ignores missing imports for `scipy`, `pandas` and `matplotlib`. Run `uv lock` in `analysis/`. `analysis:check` is `cd analysis && uv sync --locked && uv run ruff format --check . && uv run ruff check . && uv run mypy src tests && uv run pytest --cov`.
- [ ] **Step 2: Failing tests:**
  - `test_single_run_band`: one observation 0.5 at day 0 gives `forecast(0)` mean 0.5 and half width `1.2816 * sqrt(0.008)` to 1e-12.
  - `test_same_day_runs_are_finite`: days `[0, 0, 7]` give finite numbers everywhere.
  - `test_band_widens_over_a_gap`: the width at day 150 is larger than at day 7.
  - `test_scaling_constants_scales_only_the_band`: with `EFFICIENCY_NOISE.scaled(2.2)` every mean is unchanged to 1e-12 and every half width is `sqrt(2.2)` times larger.
- [ ] **Step 3:** Run `npm run analysis:check`. Expected: FAIL, `kalman` has no such names.
- [ ] **Step 4:** Implement the recurrences of `lib/engine/kalman.ts`, including the 30-day slope half-life, the starting variances and the `reach` approximation.
- [ ] **Step 5:** Run `npm run analysis:check` and `npm run lint`. Expected: both exit 0.
- [ ] **Step 6:** Commit `feat(analysis): add Python project and Kalman filter twin`.

### Task 2: Running backtest and band score

**Files:** Create `analysis/src/stride_analysis/backtest.py`, `analysis/tests/test_backtest.py`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```python
MIN_TRAIN = 10; MIN_FOLDS = 5
class Coverage(NamedTuple):
    inside: int; folds: int; rate: float; low: float; high: float; consistent: bool
def coverage(inside: Sequence[bool]) -> Coverage | None      # None under MIN_FOLDS; Wilson 95% interval
def interval_score(actual, low, high) -> np.ndarray
def walk_forward(t, eff, *, ahead_days: float = 0, rescale: bool = False) -> pd.DataFrame
    # columns: t, gap_days, actual, model, low, high, last_value, linear (efficiency units)
def engine_backtest(t, eff) -> dict  # {"folds", "mae": {"model","lastValue","linear"} | None, "coverage80"}
```

Rules the signatures do not settle:
- The origin is each prefix of at least 10 runs. The target is the first later run at least `ahead_days` after the last training run. An origin with no such run is dropped.
- The model works on log efficiency. `model` is `exp(mean)`. `linear` is least squares on efficiency over the whole prefix, as in `backtest.ts`.
- `rescale` multiplies the half width by `band_scale` of the training prefix only, so the target never affects its own band.
- `interval_score` is computed on logs: `(high - low) + 10 * max(low - actual, 0) + 10 * max(actual - high, 0)`. It rewards narrow bands and punishes misses, so a band cannot win by being very wide.

- [ ] **Step 1: Failing tests:**
  - `test_coverage_of_the_2026_10_19_result`: 16 of 26 gives rate 0.615, interval 0.425 to 0.776, `consistent` False. 18 of 26 and 24 of 26 are consistent. 17 and 25 are not.
  - `test_four_folds_give_no_metrics`: 14 runs give `coverage` None and `mae` None.
  - `test_interval_score_hand_case`: log band 0 to 1 scores 1.0 at 0.5 and 3.0 at 1.2.
  - `test_target_never_changes_its_own_forecast`: changing the last run's value changes no `model`, `low` or `high`, with and without `rescale`.
  - `test_rescale_keeps_the_centre`: `model` is equal with and without `rescale`.
  - `test_ahead_days`: weekly runs with `ahead_days=28` give targets exactly 28 days after each origin.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm run analysis:check`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(analysis): add running walk-forward backtest with band score`.

### Task 3: Adherence backtest

**Files:** Create `analysis/src/stride_analysis/adherence.py`, `analysis/tests/test_adherence.py`

**Interfaces:**
- Consumes: `Band`, `Coverage`, `coverage`.
- Produces:

```python
MIN_WEEKS = 8
class Adherence(NamedTuple):
    alpha: float; beta: float; band: Band; expected_sessions_per_week: float
def adherence(days: Sequence[float], as_of: float) -> Adherence        # days since epoch, training sessions only
def weekly_backtest(days: Sequence[float], until: float) -> pd.DataFrame
    # columns: as_of, trained, sessions, p_model, p_last, p_linear, p_base, n_model, n_last, n_linear, n_base
def block_coverage(days: Sequence[float], until: float) -> tuple[Coverage | None, float]  # observed, nominal
```

Rules:
- The model follows `adherence.ts`: 26 weeks, weight `0.9 ** k`, prior Beta(2, 2), weeks before the first session unknown. Band limits use `scipy.stats.beta.ppf`, not the TypeScript grid, so this is an independent check.
- Weeks start at 00:00 UTC on the day of the first session. The first forecast is made after 8 full weeks. Its target is the window `(as_of, as_of + 7]`. A window that ends after `until` is dropped.
- Baselines for both the chance and the count: last week, a straight line through all past weeks (chance clipped to 0 to 1, count to 0 or more), and the average so far. The average is added to the spec's two because a 0 or 1 forecast is an easy opponent for a probability.
- The app's band is on a probability, which is never observed, so it has no coverage of its own. The observable version is the number of trained weeks in the next 4, with interval `betabinom(4, alpha, beta)` from its 10% to its 90% quantile, on blocks that do not overlap. Whole numbers make this interval wider than 80%, so the nominal coverage is reported beside the observed one.

- [ ] **Step 1: Failing tests:**
  - `test_no_history_is_the_prior`: `adherence([], 100)` gives mean 0.5 and 1.0 times 0.5 expected sessions.
  - `test_every_week_trained`: 26 weekly sessions give `alpha == 2 + sum(0.9**k for k in range(26))` and `beta == 2`.
  - `test_unfinished_week_is_not_scored`: `until` three days into a week adds no row.
  - `test_session_on_the_boundary_counts_once`: a session exactly at `as_of` is history, not target.
  - `test_blocks_do_not_overlap`: 48 weeks with 8 for training give 10 blocks.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm run analysis:check`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(analysis): add adherence twin and weekly backtest`.

### Task 4: Shared fixtures that tie Python to TypeScript

**Files:**
- Create: `analysis/src/stride_analysis/fixtures.py`, `tests/fixtures/analysis/engine-parity.json`
- Test: `tests/engine-parity.test.ts`, `analysis/tests/test_fixtures.py`

**Interfaces:**
- Consumes: Tasks 1 to 3; TypeScript `localLinearTrend`, `efficiencyNoise`, `backtestRunning`, `adherence`.
- Produces: `build() -> dict` and `python -m stride_analysis.fixtures`, which writes the file. Shape:
  - `kalman`: list of `{ name, t, y, filtered: [{t, level, slope, variance}], forecast: [{t, mean, low, high}] }` for a steady series, a series with a 150-day gap, two runs on one day, and a single run. Forecast at 0, 7, 28 and 150 days past the last run.
  - `backtest`: `{ rest: 60, runs: [{date, durationSeconds, distanceMeters, avgHeartRate}], expected: {folds, mae, coverage80} }` with 30 runs.
  - `adherence`: list of `{ name, dates, asOf, mean, low, high, expectedSessionsPerWeek }` for a 30-week history with a lapse, a 5-week history, and no history.

All fixture dates are synthetic and start at 2024-01-01.

- [ ] **Step 1: Failing tests** in `tests/engine-parity.test.ts`: `"Kalman states and forecasts match the Python harness"`, `"the running backtest matches the Python harness"`, and `"adherence matches the Python harness"`. Tolerance 1e-9 everywhere except adherence `low` and `high`, which use 1e-3 because the TypeScript quantile comes from a 2,000-step grid. In Python, `test_committed_fixture_is_current` compares the file with `build()` to 1e-12.
- [ ] **Step 2:** Run `node --experimental-strip-types --test tests/engine-parity.test.ts`. Expected: FAIL, fixture missing.
- [ ] **Step 3:** Implement `fixtures.py` and write the file.
- [ ] **Step 4:** Run both suites. Expected: PASS. If a value disagrees, stop and find which side is wrong. Never widen a tolerance to make it pass.
- [ ] **Step 5:** Commit `test(engine): check the engine against fixtures from the Python harness`.

### Task 5: Synthetic athletes

**Files:** Create `analysis/src/stride_analysis/simulate.py`, `analysis/tests/test_simulate.py`

**Interfaces (produces):**

```python
def athlete_runs(rng, n: int = 36, q: Noise = EFFICIENCY_NOISE) -> tuple[np.ndarray, np.ndarray]  # days, log efficiency
def athlete_weeks(rng, weeks: int = 180, p: float | None = 0.4) -> np.ndarray  # session days; None = on/off habit
def fit_noise(t, y) -> Noise
def simulation_table(athletes: int = 400, seed: int = 1) -> pd.DataFrame
    # one row per scenario and method: scenario, method, coverage, interval_score, mae
def synthetic_export(seed: int = 7) -> dict   # same shape as Task 6's export, engineBacktest None
```

Rules:
- Gaps: with chance 0.06 a lapse of 60 to 150 days, otherwise 1 day plus a geometric draw with mean 9 days.
- Between runs the true state moves in daily steps: level gains slope plus noise, slope shrinks by `0.5 ** (1 / 30)` plus noise. The first slope has variance `noise / 900`. This is the exact model, so it also tests the engine's approximation.
- `athlete_weeks` puts one session at day `7 * week + 3.5` of each trained week. The on/off habit trains with chance 0.75 when on and 0.08 when off, and switches off with chance 0.07 and on with chance 0.12 each week.
- `fit_noise` exists for the spec's parameter-recovery check only, not as a candidate. Fix the slope to noise ratio at 7.5e-7. For a level to noise ratio between 1e-4 and 2, run the filter with noise 1, set `r = mean(miss**2 / V)`, and minimise `0.5 * sum(log V) + 0.5 * n * log(r)` with `minimize_scalar` on the log of the ratio.

- [ ] **Step 1: Failing tests**, all seeded, 400 athletes unless stated:
  - `test_matched_constants_cover_80_percent`: next-run coverage from 0.78 to 0.82; 84 days ahead from 0.77 to 0.85.
  - `test_understated_variance_is_found_and_repaired`: with `q.scaled(2.2)` current coverage is below 0.66, rescaled coverage is 0.75 to 0.82, the rescaled band score is lower, and the MAE is equal.
  - `test_parameters_are_recovered`: 200 athletes with `fit_noise`; the median estimate over truth is 0.75 to 1.25 for level and for noise. In the 2.2 scenario the median `band_scale ** 2` is 1.98 to 2.42.
  - `test_adherence_covers_the_true_chance`: for constant chances 0.2, 0.4, 0.6 and 0.8 with 26 weeks, the band holds the true chance at least 80% of the time. With the on/off habit, observed 4-week coverage is at least 0.80.
  - `test_same_seed_same_athletes`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. If a threshold fails, look for a defect first. Changing a threshold needs a ruling in the ledger with the measured value.
- [ ] **Step 4:** Run `npm run analysis:check`. Expected: exit 0. The whole Python suite should stay under two minutes; reduce athletes before reducing scenarios.
- [ ] **Step 5:** Commit `feat(analysis): add synthetic athletes and recovery checks`.

### Task 6: Cleaned export

**Files:**
- Create: `scripts/analysis-data.mjs`, `analysis/src/stride_analysis/data.py`
- Modify: `package.json` (script `analysis:export`: `node --experimental-strip-types scripts/analysis-data.mjs export`)
- Test: `tests/analysis-data.test.ts`, `analysis/tests/test_data.py`

**Interfaces:**
- Consumes: `normalizeStravaCsv`, `parseJournalArchive`, `toActivities`, `estimateHeartRateProfile`, `backtestRunning`.
- Produces in JavaScript: `readSource(text, fileName)` returning `{ source: "strava" | "stride-backup", archive, skipped }`, `buildExport(source, asOf)`, `privateDir(env)`.
- Produces `activities.json` in the private directory:

```json
{ "schemaVersion": 1, "source": "strava", "asOf": "<iso>", "skipped": 1, "hr": { "rest": 60, "max": 185 },
  "activities": [{ "date": "<iso>", "kind": "run", "durationSeconds": 0, "distanceMeters": 0,
    "elevationGainMeters": 0, "avgHeartRate": 0, "maxHeartRate": 0 }],
  "engineBacktest": { "folds": 0, "mae": null, "coverage80": null } }
```

- Produces in Python: `private_dir() -> Path`, `load_export(path) -> dict`, `runs(export, rest: float | None = None) -> tuple[np.ndarray, np.ndarray]` (days, efficiency), `training_days(export) -> np.ndarray` (run, hike, strength), `verify_engine(export) -> None`.

Rules:
- Command: `npm run analysis:export -- <activities.csv or backup.json> --as-of YYYY-MM-DD`. The date means the end of that UTC day. It is required for a CSV. For a Stride backup it defaults to `exportedAt`.
- `runs` applies `qualifies` and `efficiency` from `lib/engine/running.ts`: kind run, at least 900 seconds, distance above 0, heart rate above rest.
- `verify_engine` recomputes `engineBacktest` in Python and raises if any number differs by more than 1e-9. This checks the two implementations on the real data without committing it.

- [ ] **Step 1: Failing tests** in TypeScript: `"a CSV without --as-of is refused"`; `"an as-of date before the latest activity is refused"`; `"the export holds no id, title, note, fact or symptom"` (a three-row CSV and a small backup with marker strings, none of which appear in the output); `"a private directory inside the repository is refused, also through a symlink"`; `"STRIDE_PRIVATE_DIR unset is refused"`; `"files are created with mode 0600"`. In Python: `test_runs_filter` (a 10-minute run and a run without heart rate are dropped), `test_verify_engine_rejects_a_changed_number`, `test_private_dir_inside_repo_is_refused`.
- [ ] **Step 2:** Run both suites. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run both suites, `npm run typecheck`, `npm run lint`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(analysis): export cleaned activities outside the repository`.

### Task 7: Forecast log and forward scoring

**Files:**
- Modify: `scripts/analysis-data.mjs`, `package.json` (script `analysis:log`)
- Create: `analysis/src/stride_analysis/forecast_log.py`
- Test: extend `tests/analysis-data.test.ts`, create `analysis/tests/test_forecast_log.py`

**Interfaces:**
- Consumes: `runEngine`, `localLinearTrend`, `efficiencyNoise`, `efficiency`, Task 6.
- Produces in JavaScript: `forecastEntry(archive, loggedAt)` and `appendEntry(dir, entry): boolean`.
- Produces one JSON line per entry in `forecasts.jsonl`:

```json
{ "schemaVersion": 1, "loggedAt": "<iso>", "engine": "<12 hex>", "dataThrough": "<iso>",
  "efficiency": { "rest": 60, "last": 1.1, "points": [[0, 0.1, 0.0, 0.2]] },
  "adherence": { "pTrainWeek": 0.4, "expectedSessionsPerWeek": 0.9 },
  "goals": [{ "metric": "race_time", "distanceMeters": 42195, "exercise": null, "target": 16200, "date": "<iso>",
    "probability": 0.1, "probabilityKind": "training_volume", "endpoint": { "mean": 0, "low": 0, "high": 0 } }] }
```

- Produces in Python: `read_log(path) -> list[dict]`, `score_log(entries, export) -> dict` with keys `runs`, `coverage`, `mae_model`, `mae_last_value`, `weeks`, `brier`. Metrics are None under 5 runs or 5 weeks.

Rules:
- Command: `npm run analysis:log -- <backup.json or activities.csv>`. `loggedAt` is always the real clock. There is no option to set it.
- `points` are log efficiency for day offsets 0 to 84 after `loggedAt`: offset, mean, low, high. `efficiency` is null without qualifying runs. `engine` is the first 12 hex characters of the SHA-256 of all `lib/engine/*.ts` files in name order, so a changed model is visible. Goal labels are left out because the owner can type them.
- No second entry on the same UTC day with the same `engine` and `dataThrough`.
- A run is scored by the latest entry logged before it started, if that entry is at most 84 days old. Bands are interpolated between days. Efficiency uses the entry's own `rest`.
- A week is scored when `loggedAt` plus 7 days is at or before the export's `asOf`. Entries closer than 7 days to the last scored one are skipped, so weeks do not overlap.
- Goal forecasts are stored now and scored when their dates arrive. Nothing scores them in this plan.

- [ ] **Step 1: Failing tests:** `"logging twice on one day appends once"`; `"an existing log line is never changed"`; `"an entry has no goal label, id or note"`; `test_run_before_logging_is_not_scored`; `test_latest_earlier_entry_scores_the_run`; `test_entry_older_than_84_days_is_ignored`; `test_weeks_do_not_overlap`; `test_four_runs_give_no_metrics`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run both suites, `npm run typecheck`, `npm run lint`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(analysis): log forecasts privately and score them later`.

### Task 8: Summary, notebook and HTML

**Files:**
- Create: `analysis/src/stride_analysis/report.py`, `analysis/src/stride_analysis/render.py`, `analysis/notebooks/validation.ipynb`, `analysis/results/validation-synthetic.html`, `analysis/README.md`
- Test: `analysis/tests/test_report.py`, `analysis/tests/test_render.py`

**Interfaces:**
- Consumes: Tasks 2, 3, 5, 6, 7.
- Produces `summarize(export: dict, log: list[dict]) -> dict`:
  - `runs`: `folds`, `mae_model`, `mae_last_value`, `mae_linear`, `mae_gain_low`, `mae_gain_high` (seeded bootstrap 95% interval of last-value miss minus model miss), `current` and `rescaled` (each the `Coverage` fields plus `interval_score`), `scale` (from all runs), `by_gap` (`0-7`, `8-28`, `29+` days), `ahead` (`28` and `84` days; overlapping targets, descriptive only), `by_rest` (coverage and model-to-last-value MAE ratio at resting heart rate 50, 60 and 70).
  - `weeks`: `folds`, Brier score for model, last, linear and base, MAE of the count for the same four, `blocks`, `block_coverage`, `block_nominal`.
  - `forward`: the output of `score_log`.
  - `proposal`: `"widen"` or `"keep"`, by the decision rule above.
- Produces `python -m stride_analysis.report`, which reads the private export and log, runs `verify_engine`, writes `analysis/results/history-summary.json` and prints it.
- Produces `render(mode: Literal["synthetic", "private"]) -> Path` and `python -m stride_analysis.render <mode>`. Synthetic writes to `analysis/results/`, private to `STRIDE_PRIVATE_DIR`. The mode alone decides the folder.

Notebook sections, each with one chart and a finding computed from the data: what the data looks like (sessions per month, gaps, runs with heart rate); running backtest; are the bands honest; adherence; simulation; forward test so far; limits. Use the `dataviz` skill before writing chart code. The limits section says the constants were chosen on this history, how few folds there are, and that resting heart rate is a default unless the profile has one.

- [ ] **Step 1: Failing tests:** `test_summary_has_only_numbers` (every leaf is a number, boolean or null, except `proposal`); `test_small_group_has_no_metric`; `test_proposal_rule` (one case for `widen`, and one `keep` case for each of the three conditions); `test_notebook_is_stored_without_outputs`; `test_private_render_never_writes_in_the_repo`; `test_home_path_in_html_fails_the_render`; `test_synthetic_render_runs`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Render with `sys.executable -m nbconvert --to html --execute`, passing the mode in `STRIDE_DATA`.
- [ ] **Step 4:** Render the synthetic HTML, open it, and look at every chart for legible labels and correct units. Run `npm run analysis:check`. Expected: exit 0.
- [ ] **Step 5:** Write `analysis/README.md`: setup, the five commands, where private files go, what each number means.
- [ ] **Step 6:** Commit `feat(analysis): add validation notebook and synthetic report`.

### Task 9: One run on the real history

**Files:** Create `analysis/results/history-summary.json` and `docs/superpowers/<run date>-analysis-verification.md`. Modify `README.md` (the backtest paragraph under "Adaptive engine", and a short "What the data shows" list).

Needs owner decision 6. Read the decision rule again before starting. It may not change after this point.

- [ ] **Step 1:** Run `analysis:export` on the owner's file. Expected for the file used on 2026-10-19: 193 activities, 1 skipped: 65 runs, 82 strength, 31 walks, 11 hikes, 3 rides, 1 other. A newer file may have more.
- [ ] **Step 2:** Run `python -m stride_analysis.report`. Expected: `verify_engine` passes. For the same file the summary gives 26 folds, MAE 0.211, 0.235 and 0.314, and 16 inside. If the same file gives other numbers, stop and report.
- [ ] **Step 3:** Run `python -m stride_analysis.render private` and write the first log entry with `analysis:log`. Give the owner the path of the private HTML.
- [ ] **Step 4:** Write the verification note and README text from the summary: model against baselines with the interval of the gain, coverage with its interval, adherence against the average so far, the proposal, and the limits. If the gain interval includes 0, say the model is not shown to beat last value. If adherence does not beat the average, say so.
- [ ] **Step 5:** Read the full staged diff for dates, per-activity values, paths and notes. Expected: none.
- [ ] **Step 6:** Commit `docs: record the harness results on real history`. Then show the owner the result and stop for decision 7.

### Task 10: Widen the bands (only if the proposal is `widen` and the owner approves)

**Files:** Modify `lib/engine/kalman.ts:3-4`, `analysis/src/stride_analysis/kalman.py`, `tests/fixtures/analysis/engine-parity.json` (regenerated), `app/components/fitness-view.tsx` (the accuracy note), `README.md`. Test: `tests/engine-running.test.ts`.

Multiply all three `efficiencyNoise` values by `scale ** 2`, rounded to two significant figures. Forecast centres do not move. Explicit race-time chances move toward 50%. Marathon plan chances and plans do not use these constants. `longRunNoise` stays, because nothing here tests it.

- [ ] **Step 1: Failing test** `"wider bands keep the race forecast centre"`: `forecastRace` on the existing steady fixture gives the same `mean` as the old constants to 1e-9 and a wider band.
- [ ] **Step 2:** Change both constants and regenerate the fixture. Replace the comment on `kalman.ts:3` with the source of the values: the verification note and its number of folds.
- [ ] **Step 3:** Add this sentence to the accuracy note, after loading the `ui-ux-pro-max` skill as the UI hook requires: "The range was widened using these same past runs, so this check is not independent. New runs are."
- [ ] **Step 4:** Run all checks and `npm run build`. Expected: pass, except the known timing test. A changed expectation in an existing test needs a ledger ruling that names the band change as its cause.
- [ ] **Step 5:** Write a new forecast log entry, because the engine hash changed. Commit `fix(engine): widen efficiency bands to match past misses`.

### Finish

- [ ] Run every check once more on the final commit. Run `/code-review` and `/ponytail-review` on the branch, fix what is confirmed, then `/ponytail-debt`.
- [ ] Write one vault note if the calibration produced a decision. Update this plan's status line. Use `superpowers:finishing-a-development-branch`. There is no GitHub remote, so no issue sync, pull request or CI step.

## Expected and maximum work

| Batch | Decision it serves | What result changes the next step | Cheapest sufficient check |
|---|---|---|---|
| Tasks 1 to 4 | Can the Python numbers be trusted? | A mismatch stops the work until one side is fixed | Fixture tests in both languages |
| Task 5 | Is rescaling a sound method? | Failure removes Task 10 | Seeded simulation, 400 athletes |
| Tasks 6 and 7 | Can real data be used and scored without leaking it? | A privacy test failure blocks Task 9 | Marker-string and path tests |
| Task 8 | Can a reader follow the result? | Unreadable or empty charts block Task 9 | One look at the synthetic HTML |
| Task 9 | Widen or keep the bands | `widen` asks the owner about Task 10; `keep` ends the plan | One run |
| Task 10 | Ship the wider bands | Only with approval | Existing suites |

| | Expected | Maximum |
|---|---|---|
| Implementation sessions | 1 | 2 |
| Implementer agents | 0 (native execution) | 9 (one per task, if the owner picks subagents) |
| Reviewers | 1 for the whole branch | 1 plus 1 repeat review of fixes; with subagents, also 1 per task |
| Repair attempts on a failing check | 0 to 1 per task | 2 per task, then stop and report |
| Runs on real history | 1 | 2, the second only for a recorded defect or a newer export |
| Paid evaluations, Gemini calls, live database writes | 0 | 0 |

Subagents and reviewers run on Opus at high effort.

## Not in this plan

- Population priors, a training-dose model, and separate models for detraining or short-term fatigue. No prior is approved, and 26 folds cannot tell such models apart.
- Calibration of pull-up, handstand and hiking forecasts. There are no logged outcomes to score.
- Storage of forecasts in D1 and the live accuracy chart. The spec item stays open for plan 4.
- A public sample of real activities. The spec allows a scrubbed one; the current rule does not. Plan 4 decides.
- Bands for the baselines, public datasets, pre-commit, CI and branch protection.

## Execution record

- Work ID: `stride-p3-analysis-harness`
- Spec SHA-256: `048bde8038ca4ba835cd7b6e4c3517be5196c20d0ba53354b8a8caae33bb7d1f`
- Workflow: superpowers 7.0.2; `agent-workflow` at `7f44db3` when this was written
- Ledger: `.superpowers/sdd/2026-12-17-analysis-harness/progress.md` (git-ignored), created in Task 0
- Recorded in the ledger at approval: the owner's approval message, this file's SHA-256, and the execution mode
- Status: done 2026-12-17. Tasks 1-10 complete; the owner approved `widen` and `efficiencyNoise` was multiplied by 3.3 (db8de36). Final review fixes in acfcc56 and 0a03774. Follow-ups: score the forward log per engine hash, share the log horizon with JS, and fold duplicated date and band helpers.
