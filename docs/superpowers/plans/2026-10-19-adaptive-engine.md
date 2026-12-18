# Adaptive Engine Implementation Plan (plan 1 of 4)

> **Status:** complete and merged into `codex/personal-coach`. The checkboxes below were never ticked; see [the verification record](../2026-10-19-engine-verification.md).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import Hugo's Strava history, turn every logged session into updated forecasts and a regenerated plan with a diff, and show both in new Plan and Forecast tabs, all without any AI call.

**Architecture:** A pure TypeScript engine in `lib/engine/` takes the journal bootstrap plus objectives and an `asOf` date and returns activities, load, fatigue, forecasts and a multi-week plan. Because it is deterministic and pure, the plan before a session is `runEngine(data, asOfBefore)` and the plan after is `runEngine(data, now)`, so diffs and walk-forward backtests are recomputed, not stored, and no migration is needed. The engine runs in the browser on data the app already loads, so the same code later powers the public demo.

**Tech Stack:** TypeScript 5.9, React 19, Recharts 3 (already installed), Node test runner with `--experimental-strip-types`, existing Zod validation.

**Spec:** `docs/superpowers/specs/2026-10-19-adaptive-coach-design.md`

**Later plans (not in this one):** 2. AI layer: Gemini swap, goal translation, grounded explanations, global cap, Ops panel, evaluation harness, pinned overrides. 3. Python analysis harness in `analysis/`: exploration, walk-forward backtest, simulation check, calibration, fixtures shared with this engine. 4. Public release: Cloudflare move, Access sign-in, public read API, in-browser demo, scrubbed sample, CI, fresh public repository.

## Global Constraints

- No Gemini, OpenAI or other network calls anywhere in `lib/engine/`. Engine functions are pure: no `Date.now()`, no randomness; `asOf` is always passed in.
- Missing values stay `null`, never `0`. A run without heart rate is still an activity; it uses the fallback load.
- Strava import reads only whitelisted columns: Activity ID, Activity Date, Activity Type, Elapsed Time, Moving Time, Distance (the metres column), Elevation Gain, Average Heart Rate, Max Heart Rate. Names, descriptions, private notes, gear, filenames, weather and all GPS files are never read.
- Applied migrations are immutable; this plan adds none (new fields live in existing `payload_json`).
- Planner defaults from the spec: 3 sessions a week to start (2 runs, 1 calisthenics), long run Saturday, weekday sessions up to 45 min, weekend up to 120 min, hills twice a month, ramp only while 4-week completion is at least 0.75, at most 5 sessions a week.
- Marathon fallback rule: at 56 days before race day, if P(30 km long run and about 45 km weeks by 21 days out) < 0.60, switch the objective to the half marathon.
- Forecast bands are 80% intervals.
- Every model output carries a one-line `reason` string in plain English.
- Open symptoms make leg load conservative (see Task 6).
- Tests: `npm test` (all `tests/*.test.ts`), `npm run typecheck`, `npm run build` must pass before each commit. Commits use Conventional Commits and end with the session's Co-Authored-By trailer.

## Review Focus

- A Strava CSV with the duplicated column names (two "Distance", two "Elapsed Time") must read the metres and seconds columns, not the display ones. Test in Task 2.
- A history with long gaps (5+ months off) must widen the running forecast band and drop expected adherence, not produce a confident flat line. Test in Tasks 4 and 5.
- No objectives yet: tabs show an empty state with "Add a goal", never a crash. Test in Task 9.
- Re-importing the same CSV must not duplicate sessions (external IDs). Test in Task 2.
- An objective date in the past must be reported as passed, not forecast. Test in Task 7.

---

### Task 0: Baseline the verified October 6 work

**Files:** none new. Commits the uncommitted tree listed in `git status` (README, journal views, coach, health import, program, guides, tests).

- [ ] **Step 1:** Run `npm test && npm run typecheck`. Expected: all pass (51 tests per `docs/superpowers/2026-10-06-verification.md`). If anything fails, stop and report; do not fix in this task.
- [ ] **Step 2:** Commit: `git add -A && git commit -m "feat: add workout start, program default and Apple Health import"`.

### Task 1: Activity model and elevation field

**Files:**
- Create: `lib/engine/types.ts`, `lib/engine/activities.ts`
- Modify: `lib/journal.ts` (add `elevationGainMeters?: number | null` to `ActualInterval`), `lib/validation.ts` (same field on the interval schema, `nullableNumber.optional()`), `lib/health-import.ts` (map `elevationUp` to metres into the new field)
- Test: `tests/engine-activities.test.ts`, extend `tests/health-import.test.ts`

**Interfaces:**
- Produces in `types.ts`:
  - `type ActivityKind = "run" | "hike" | "walk" | "strength" | "ride" | "other"`
  - `type MuscleGroup = "legs" | "push" | "pull" | "core" | "cardio"`
  - `interface Activity { id: string; date: IsoDateTime; kind: ActivityKind; durationSeconds: number | null; distanceMeters: number | null; elevationGainMeters: number | null; avgHeartRate: number | null; maxHeartRate: number | null; sets: CalisthenicsSet[] }`
  - `interface CalisthenicsSet { exercise: string; reps: number | null; holdSeconds: number | null; stage: number | null; groups: MuscleGroup[] }`
  - `interface Band { mean: number; low: number; high: number }` (80% interval)
  - `interface ForecastPoint { date: IsoDateTime; band: Band }`
- Produces in `activities.ts`: `toActivities(sessions: WorkoutSession[]): Activity[]`, sorted by date ascending, completed sessions only.

- [ ] **Step 1: Failing tests** in `tests/engine-activities.test.ts`:
  - `"maps an imported run summary to a run activity"`: session titled `Run` with one interval (3011 s, 5242 m, HR 157, elevation 40) gives `{ kind: "run", durationSeconds: 3011, distanceMeters: 5242, avgHeartRate: 157, elevationGainMeters: 40 }`.
  - `"keeps missing heart rate as null"`.
  - `"ignores planned and in-progress sessions"`.
  - `"maps logged sets to calisthenics sets with muscle groups"`: a set on exercise named `Pull-up` with 6 reps gives `{ exercise: "pull-up", reps: 6, groups: ["pull"] }`.
  - In `tests/health-import.test.ts`: `"v2 import keeps elevation gain in metres"`: the existing `running` fixture (500 ft) gives `elevationGainMeters` 152.4.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. Kind comes from the session title by case-insensitive keyword (run, hike, walk, weight/strength/calisthenics, ride; else other); sessions with logged sets and no distance are `strength`. Exercise names map to groups through one table in `activities.ts`: pull-up/chin-up/row to pull; push-up/dip/handstand/pike to push; squat/lunge/step-up/pistol/deadlift to legs; plank/hollow/l-sit/leg raise to core. Handstand sets carry `stage` from the exercise name (wall=1, chest-to-wall=2, kick-up=3, free=4).
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add engine activity model and elevation field`.

### Task 2: Strava CSV import

**Files:**
- Create: `lib/strava-import.ts`
- Modify: `app/components/journal-views.tsx` (file input accepts `.csv,text/csv` too; when the file name ends in `.csv`, read as text and call `normalizeStravaCsv`; label becomes "Choose a Strava activities.csv, Health Auto Export v2 JSON or a Stride backup (max 2 MB)")
- Test: `tests/strava-import.test.ts`

**Interfaces:**
- Consumes: `parseJournalArchive` from `lib/validation.ts`.
- Produces: `normalizeStravaCsv(text: string): { archive: JournalArchive; skipped: number }`. Session ids `strava:<Activity ID>`, `sourceName: "Strava export"`, `externalId: <Activity ID>`, provenance kind `measured`, timezone `UTC`, title equals Activity Type (never Activity Name). One summary interval per activity, like `lib/health-import.ts`.

- [ ] **Step 1: Failing tests**, using a 3-row inline CSV whose header copies the real Strava header order (including both "Distance" and both "Elapsed Time" columns) with a Run, a Weight Training and a Snowboard row:
  - `"reads the metres distance column, not the display column"`: display Distance `5.24`, metres Distance `5242.0` gives `distanceMeters` 5242.
  - `"never copies names, descriptions or notes"`: `JSON.stringify(archive)` does not contain the Activity Name, Description or Private Note strings from the fixture.
  - `"weight training keeps duration and heart rate only"`.
  - `"unsupported types are skipped and counted"`: Snowboard gives `skipped` 1.
  - `"parses Strava dates as UTC"`: `Oct 11, 2026, 3:21:14 AM` gives `startedAt` `2026-10-11T03:21:14.000Z`.
  - `"output passes journal archive validation"`.
  - `"quoted fields with commas parse correctly"`.
- [ ] **Step 2:** Run tests. Expected: fail.
- [ ] **Step 3:** Implement with a small RFC 4180 parser (quoted fields, escaped quotes, commas inside quotes). Resolve duplicate headers by taking the last occurrence of each name, which in Strava's export is the raw-unit column. Supported types: Run, Hike, Walk, Weight Training, Workout, Ride. Duplicate protection comes from the existing external-ID check in the import preview.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: import Strava activities.csv with column whitelist`.

### Task 3: Training load and muscle-group fatigue

**Files:**
- Create: `lib/engine/load.ts`, `lib/engine/fatigue.ts`
- Test: `tests/engine-load.test.ts`

**Interfaces:**
- Consumes: `Activity`, `MuscleGroup`.
- Produces:
  - `interface HeartRateProfile { rest: number; max: number; reason: string }`
  - `estimateHeartRateProfile(activities: Activity[], facts: ProfileFact[]): HeartRateProfile`. Uses profile facts `hr_rest` and `hr_max` if present; else rest 60 and max equal to the highest observed `maxHeartRate`, or 190 if none. Reason states which.
  - `sessionLoad(a: Activity, hr: HeartRateProfile): number`. Banister TRIMP when duration and avg HR exist: `minutes * x * 0.64 * Math.exp(1.92 * x)`, `x = (avg - rest) / (max - rest)` clamped to [0, 1]. Fallback without HR: `minutes * k`, k = run 1.0, hike 0.9, walk 0.4, strength 0.7, ride 0.8, other 0.5.
  - `interface LoadState { acute: number; chronic: number; ratio: number | null }` (acute EWMA 7 days, chronic 42 days, ratio null when chronic < 1)
  - `loadSeries(activities: Activity[], hr: HeartRateProfile, from: IsoDateTime, asOf: IsoDateTime): Array<{ date: IsoDateTime; load: number } & LoadState>`, one entry per day.
  - `fatigueAt(activities: Activity[], hr: HeartRateProfile, asOf: IsoDateTime): Record<MuscleGroup, number>`, each 0 to 100. Half-lives in hours: legs 48, push 36, pull 36, core 24, cardio 24. Runs and hikes load legs and cardio; strength loads its sets' groups. 100 is the fatigue of one 120-minute run at 75% heart-rate reserve finishing at `asOf`.
- [ ] **Step 1: Failing tests:**
  - `"TRIMP for 50 min at 157 bpm with rest 60 max 190"` equals `50 * x * 0.64 * Math.exp(1.92 * x)` with `x = 97 / 130`, to 1e-9.
  - `"falls back to duration load when heart rate is missing"`: 30-minute walk gives 12.
  - `"acute and chronic decay over a 60-day gap"`: after one 60-minute run then 60 empty days, `acute` < 0.01 of its peak and `ratio` is null.
  - `"leg fatigue halves after 48 hours"` within 1%.
  - `"a pull-up session loads pull, not legs"`.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement. EWMA uses `alpha = 1 - Math.exp(-1 / tau)` on daily totals.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add training load and muscle-group fatigue`.

### Task 4: Running fitness (Kalman local linear trend) and race prediction

**Files:**
- Create: `lib/engine/kalman.ts`, `lib/engine/running.ts`
- Test: `tests/engine-running.test.ts`

**Interfaces:**
- Produces in `kalman.ts`: `localLinearTrend(obs: Array<{ t: number; y: number }>, opts: { level: number; slope: number; noise: number }): { filtered: Array<{ t: number; level: number; slope: number; variance: number }>; forecast(t: number): Band }`. `t` in days; the transition uses the actual gap `dt`, so process variance grows with `dt` and the band widens over gaps. Default noise values are constants at the top of the file with a one-line source note; Plan 3 tunes them.
- Produces in `running.ts`:
  - `efficiency(a: Activity, hr: HeartRateProfile): number | null`: metres per minute per bpm above rest, from runs of at least 15 minutes with HR; else null.
  - `interface RaceForecast { distanceMeters: number; points: ForecastPoint[]; reason: string }` (band values are finish time in seconds)
  - `forecastRace(activities: Activity[], hr: HeartRateProfile, distanceMeters: number, asOf: IsoDateTime, until: IsoDateTime): RaceForecast`. Speed at 88% of heart-rate reserve from the efficiency forecast gives a 10 km time; Riegel `t2 = t1 * (d2 / 10000) ** 1.06` scales to the target distance. Weekly points from `asOf` to `until`. The band's low/high come from the efficiency band.
  - `forecastLongRun(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime): { points: ForecastPoint[]; reason: string }`: weekly longest run in km with the same filter.
- [ ] **Step 1: Failing tests:**
  - `"filter recovers a constant level"`: 30 observations of y=10 plus small fixed noise gives final level within 0.2 of 10.
  - `"band widens across a 150-day gap"`: band width at 150 days after the last observation is greater than 2x the width at 7 days.
  - `"no qualifying runs gives an explicit no-data reason and empty points"`.
  - `"Riegel scaling from 10 km to half marathon"`: a 10 km time of 3600 s gives a half time of 3600 * 2.10975 ** 1.06 within 1 s.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: forecast running fitness with a gap-aware Kalman filter`.

### Task 5: Adherence and Bayesian trends for calisthenics

**Files:**
- Create: `lib/engine/adherence.ts`, `lib/engine/trend.ts`, `lib/engine/calisthenics.ts`
- Test: `tests/engine-adherence.test.ts`, `tests/engine-calisthenics.test.ts`

**Interfaces:**
- Produces in `adherence.ts`: `interface Adherence { pTrainWeek: Band; expectedSessionsPerWeek: number; completion4w: number | null; reason: string }` and `adherence(activities: Activity[], plannedLast4w: number, asOf: IsoDateTime): Adherence`. Beta-binomial over the last 26 weeks, each week weighted by `0.9 ** weeksAgo`, prior Beta(2, 2); the band is the 10th and 90th percentile of the posterior. `completion4w` = completed / planned sessions over the last 4 weeks, null when nothing was planned.
- Produces in `trend.ts`: `bayesTrend(obs: Array<{ t: number; y: number }>, prior: { intercept: Band; slopePerWeek: Band }, asOf: number, until: number): { points: ForecastPoint[]; pReachBy(target: number, t: number): number }`. Conjugate normal linear regression with known noise, prior from the given bands (band half-width / 1.2816 = sd).
- Produces in `calisthenics.ts`:
  - `forecastPullUps(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime): { points: ForecastPoint[]; likelyDateFor10: IsoDateTime | null; reason: string }`. Observation = best set of pull-ups per week. Prior intercept from the first observation, or `{ mean: 3, low: 0, high: 8 }` when none; slope 0.25 reps/week, 80% band 0.05 to 0.45. `likelyDateFor10` = first week where `pReachBy(10)` is at least 0.5.
  - `forecastHandstand(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime): { stage: number | null; points: ForecastPoint[]; reason: string }`. Observation = best free-hold seconds per week (stage 4 only); prior slope 1 s/week, band 0 to 3.
  - `weeklyHardSets(activities: Activity[], asOf: IsoDateTime): Record<MuscleGroup, number>`. Target range 10 to 20 hard sets per group per week (planner's call under the spec's "left to the builder"), shown in the UI.
- [ ] **Step 1: Failing tests:**
  - `"five months off lowers the chance of training this week"`: a history of weekly runs for 12 weeks then 20 empty weeks gives `pTrainWeek.mean` < 0.3; the same history without the gap gives > 0.7.
  - `"cold-start pull-up band is wide and narrows with data"`: band width 12 weeks ahead with no data is greater than 2x the width after 8 weekly observations.
  - `"likely date for 10 is null when the band never reaches 10 before until"`.
  - `"no handstand data gives stage null and an explicit reason"`.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add adherence model and Bayesian calisthenics trends`.

### Task 6: Objectives and Fuji readiness

**Files:**
- Create: `lib/engine/objectives.ts`, `lib/engine/fuji.ts`
- Test: `tests/engine-objectives.test.ts`

**Interfaces:**
- Produces in `objectives.ts`:
  - `type Metric = "race_time" | "hike_readiness" | "max_reps" | "hold_seconds" | "weekly_hard_sets"`
  - `interface Objective { id: string; label: string; metric: Metric; target: number; date: IsoDateTime | null; distanceMeters?: number; exercise?: string; fallbackId?: string; source: "template" | "ai" | "user" }`
  - `TEMPLATES: Record<"marathon" | "half_marathon" | "summit_hike" | "max_reps" | "skill_hold" | "strength_volume", (input: { label: string; date: IsoDateTime | null; target?: number; exercise?: string }) => Objective>`
  - `readObjectives(facts: ProfileFact[]): Objective[]`: reads the latest non-superseded profile facts with `field === "objective"`, whose `value` is the JSON-encoded `Objective`; invalid JSON is skipped.
  - `objectiveFact(o: Objective, now: IsoDateTime): Omit<ProfileFact, "createdAt">`: builds the fact for the existing `saveProfileFact` action, provenance source `user`, verification `user_confirmed`.
- Produces in `fuji.ts`: `forecastHikeReadiness(activities: Activity[], hr: HeartRateProfile, asOf: IsoDateTime, until: IsoDateTime): { points: ForecastPoint[]; reason: string }`. Readiness 0 to 100 = mean of three capped ratios: 4-week weekly elevation gain / 1000 m, longest hike gain in 8 weeks / 1400 m, longest hike duration in 8 weeks / 6 h. Forecast extends each ratio with `bayesTrend`.
- [ ] **Step 1: Failing tests:**
  - `"marathon template builds a race_time objective with 42195 m and a half-marathon fallback"`: produces two objectives, the marathon's `fallbackId` pointing to the half (21097.5 m).
  - `"objectives round-trip through profile facts"`: `readObjectives([objectiveFact(o, now)])` deep-equals `[o]`.
  - `"a superseded objective is not read"`.
  - `"readiness is 100 when all three demands are met"` and `"0 with no hikes"`.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add objectives, templates and hike readiness`.

### Task 7: Planner, plan diff and engine entry point

**Files:**
- Create: `lib/engine/planner.ts`, `lib/engine/diff.ts`, `lib/engine/index.ts`
- Test: `tests/engine-planner.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces in `planner.ts`:
  - `interface PlannerConstraints { daysPerWeek: number; longRunDay: 0|1|2|3|4|5|6; weekdayMaxMinutes: number; weekendMaxMinutes: number; hillsPerMonth: number }` and `DEFAULT_CONSTRAINTS` with the Global Constraints values (`longRunDay: 6`). Overridden by profile facts `planner_<key>`.
  - `interface PlannedSession { id: string; date: IsoDateTime; kind: "easy_run" | "long_run" | "intervals" | "hike" | "calisthenics_upper" | "calisthenics_full" | "calisthenics_legs" | "rest"; minutes: number; distanceKm: number | null; groups: MuscleGroup[]; reason: string }`. `id` = `${date}:${kind}` so diffs match across runs.
  - `planWeeks(input: { asOf: IsoDateTime; weeks: number; objectives: Objective[]; activities: Activity[]; hr: HeartRateProfile; adherence: Adherence; openSymptoms: string[]; constraints: PlannerConstraints }): PlannedSession[]`.
- Rules, in order (each sets the session's `reason`):
  1. Sessions per week = 3, plus 1 per 2 consecutive weeks with `completion4w >= 0.75`, capped at `daysPerWeek` and 5; minus 1 (minimum 2) when `completion4w < 0.5`.
  2. Long run on `longRunDay`: starts at the recent longest run (8 weeks) or 5 km, +10% per week, every 4th week at 70%; capped by `weekendMaxMinutes` at the current average pace.
  3. Calisthenics 1 to 3 sessions; leg-heavy (`calisthenics_legs` or `_full`) never within 48 h after a long run or hike, nor 24 h before one; if no slot fits, it becomes `calisthenics_upper`.
  4. When `ratio > 1.5`, the week's minutes drop 20%.
  5. Open symptoms whose name mentions knee, leg, foot or ankle: no `calisthenics_legs`, long-run growth capped at 5%.
  6. Hikes replace the long run on `hillsPerMonth` weekends in the 8 weeks before a `hike_readiness` objective.
  7. Phases per race objective: base until 16 weeks out, build to 4 weeks out, peak 3 weeks, taper last 2 weeks at 60% then 40% volume.
- Produces in `diff.ts`: `interface PlanChange { type: "added" | "removed" | "moved" | "easier" | "harder"; before: PlannedSession | null; after: PlannedSession | null; reason: string }` and `diffPlans(before: PlannedSession[], after: PlannedSession[]): PlanChange[]`. Match by kind within the same week; `moved` when the date differs, `easier`/`harder` when minutes or distance differ by more than 5%; reason taken from `after.reason`.
- Produces in `index.ts`:
  - `interface ObjectiveForecast { objective: Objective; status: "active" | "passed" | "switched_to_fallback"; points: ForecastPoint[]; history: Array<{ date: IsoDateTime; value: number }>; probabilityByDate: number | null; reason: string }`
  - `interface EngineResult { asOf: IsoDateTime; activities: Activity[]; hr: HeartRateProfile; load: LoadState; fatigue: Record<MuscleGroup, number>; adherence: Adherence; forecasts: ObjectiveForecast[]; plan: PlannedSession[] }`
  - `runEngine(data: JournalBootstrap, asOf: IsoDateTime): EngineResult`. Uses only sessions completed at or before `asOf`. Plans 4 weeks. Applies the marathon fallback rule from Global Constraints using `forecastLongRun` and the weekly-distance trend.
  - `planDiffForLatestSession(data: JournalBootstrap, now: IsoDateTime): { session: WorkoutSession | null; changes: PlanChange[] }` = diff of `runEngine` just before the latest completed session vs at `now`.
- [ ] **Step 1: Failing tests:**
  - `"no leg day within 48 hours after a long run"`: for 12 generated weeks, every `calisthenics_legs`/`_full` session is at least 48 h after any `long_run`/`hike`.
  - `"starts at 3 sessions a week for a new user"`.
  - `"low completion lightens the next week"`: `completion4w` 0.25 gives 2 sessions.
  - `"knee symptom removes leg calisthenics"`.
  - `"taper week volume is 60% of peak"`.
  - `"logging a long run moves the next leg day and the diff says why"`: `planDiffForLatestSession` returns a `moved` change whose reason mentions the long run.
  - `"runEngine ignores sessions after asOf"`.
  - `"past objective is marked passed"`.
  - `"fallback switches to half when the long-run forecast cannot reach 30 km"`: with an asOf 56 days before a marathon date and a history of 5 km runs, the marathon forecast `status` is `switched_to_fallback` and its reason cites the probability.
  - `"runEngine is deterministic"`: two calls deep-equal.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add joint planner, plan diff and engine entry point`.

### Task 8: Walk-forward backtest

**Files:**
- Create: `lib/engine/backtest.ts`
- Test: `tests/engine-backtest.test.ts`

**Interfaces:**
- Produces: `interface BacktestResult { folds: number; mae: { model: number; lastValue: number; linear: number } | null; coverage80: number | null; reason: string }` and `backtestRunning(activities: Activity[], hr: HeartRateProfile, minTrain = 10): BacktestResult`. For each qualifying run after the first `minTrain`, forecast its efficiency from the runs before it and compare with the actual; baselines are last value and a least-squares line on the previous runs. Fewer than 5 folds gives null metrics and a reason that says so.
- [ ] **Step 1: Failing tests:**
  - `"on a constant series the model error is near zero and coverage is reported"`.
  - `"too few runs returns null metrics with a reason"`.
  - `"never uses the target run in its own forecast"`: perturbing run N's value does not change fold N's prediction.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat: add walk-forward backtest for running forecasts`.

### Task 9: Plan and Forecast tabs, goal entry

**Files:**
- Create: `app/components/plan-view.tsx`, `app/components/forecast-view.tsx`, `app/components/objective-form.tsx`
- Modify: `app/journal-client.tsx` (`View` adds `"plan" | "forecast"`; nav items "Plan" with `CalendarDays` icon and "Forecast" with `TrendingUp` icon from lucide-react; compute `runEngine(data, new Date().toISOString())` with `useMemo` on `data`), `app/globals.css` (only classes the new views need, in the existing style)
- Test: extend `tests/browser.mjs` with the Review Focus empty-state check and one forecast render check

**Interfaces:**
- Consumes: `runEngine`, `planDiffForLatestSession`, `backtestRunning`, `TEMPLATES`, `objectiveFact`, the existing `mutate` prop.
- Plan view: this week and next 3 weeks as day cards (kind, minutes or km, reason on tap). Above them, "Latest change" lists `PlanChange`s for the latest session in plain English (e.g. "Leg day moved to Thursday: legs still at 70% fatigue from Sunday's long run.").
- Forecast view: one Recharts `ComposedChart` per objective: history as dots, forecast mean as a line, 80% band as an `Area`, a reference line at the target and one at the date. Under each, the reason and, for race objectives, `probabilityByDate`. A "How accurate has this been" card shows `backtestRunning` folds, MAE vs both baselines and coverage, or its reason when metrics are null. A fatigue strip shows the five groups.
- Objective form: pick a template, enter label, date and target, save through `mutate({ action: "saveProfileFact", ... })` with `objectiveFact`. Free text and Gemini come in plan 2.
- Empty state on both tabs when no objectives: "Add a goal to see your plan and forecast." with a button opening the form.

- [ ] **Step 1: Failing browser checks** in `tests/browser.mjs`: `"Plan and Forecast tabs show the add-goal empty state on a fresh journal"`; `"after adding a half-marathon goal and importing the fixture CSV, the Forecast tab renders a chart with a band and the accuracy card"`.
- [ ] **Step 2:** Run `npm run build` then the browser test command from README. Expected: the new checks fail.
- [ ] **Step 3:** Implement the three components and wiring. Keep 44 px touch targets and keyboard access, per the original design.
- [ ] **Step 4:** Run `npm test && npm run typecheck && npm run build` and the browser checks. Expected: pass. Take one mobile and one desktop screenshot of each new tab for the verification note.
- [ ] **Step 5:** Commit `feat: add Plan and Forecast tabs with goal entry`.

### Task 10: Hugo's data and verification note

**Files:**
- Create: `docs/superpowers/2026-10-19-engine-verification.md`
- Modify: `README.md` (product workflow gains the Plan and Forecast tabs and Strava import; architecture section names the engine and cites Banister TRIMP, the Kalman local linear trend, Riegel and Firstbeat's public acute/chronic load material)

- [ ] **Step 1:** Run the app locally, import Hugo's real `activities.csv` from the scratchpad (never copy it into the repo), and add his five goals through the form: marathon mid May 2027 with half fallback, Fuji summit early July 2027, 10 pull-ups, free handstand hold, strength volume.
- [ ] **Step 2:** Record in the verification note: test counts, typecheck and build results, the backtest folds and metrics on his data, the first plan's sessions per week, and the marathon fallback status. Numbers only, no personal notes, no symptom details.
- [ ] **Step 3:** Run `git status` and confirm no CSV, zip or `.wrangler` file is staged.
- [ ] **Step 4:** Commit `docs: record engine verification on real history`.
