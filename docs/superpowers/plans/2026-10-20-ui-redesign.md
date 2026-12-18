# UI Redesign Implementation Plan

> **Status:** complete and merged into `codex/personal-coach`. The checkboxes below were never ticked; see [the verification record](../2026-10-20-ui-redesign-verification.md).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Stride's UI to match the approved demo: palette and four-tab shell, a weekly Plan calendar with per-exercise prescriptions, a compact latest-change card, Forecast Goals and Fitness (Cardio and Muscle strength) screens, and one shared chart component that follows chart standard v2.3.

**Architecture:** Engine additions stay pure TypeScript in `lib/engine/` (prescriptions, six muscle groups, predicted goal week, race-readiness curve). A pure `lib/charts/series.ts` turns history and forecast rows into a drawable chart model per the standard; `app/components/trend-chart.tsx` only draws it. Screens are React components in `app/components/`, wired in `app/journal-client.tsx`.

**Tech Stack:** TypeScript 5.9, React 19, Next/vinext, existing Tailwind 4 and `app/globals.css`, lucide-react icons, Node test runner (`--experimental-strip-types`), Playwright browser checks in `tests/browser.mjs`.

**Spec:** `docs/superpowers/specs/2026-10-20-ui-redesign-design.md`. Demo reference sources (read-only, local): `<scratchpad>/stride-demo/project/` — `Main.dc.html` (Plan), `Goals.dc.html`, `Fitness.dc.html` (Cardio), `Strength.dc.html`, `AnatomyA1.dc.html` (muscle map paths), `Charts.dc.html` (reference chart engine: `whittaker`, `interp`, `axis`, `smoothPath`, `chart`), `Palette.dc.html`, `Standard.dc.html`. Their screenshots: `.../scratchpad/chart-review/charts-full.png`, `card-1.png`…`card-8.png`.

## Global Constraints

- Palette tokens exactly as the spec table: Ground #F6F6F3, Surface #FFFFFF, Ink #121316, Muted #5C6166, Gridlines #E7E7E2, Dots/axis #B9BCC2, Orange 500 #FF6A13, Orange 700 #C2410C, Orange 200 #FFD9C2, Orange 100 #FFEDE3, Violet 700 #6D28D9, Green 700 #15803D. No other colours in new UI. Small text never uses #FF6A13.
- Font: Inter (400–800) via Google Fonts link in `app/layout.tsx`.
- Every chart obeys chart standard v2.3 (spec section, rules 1–9) through `lib/charts/series.ts` + `TrendChart`; no screen draws its own chart.
- Engine and `lib/charts/` stay pure: `asOf`/`now` passed in, no `Date.now()`, no randomness, no network.
- No AI or network calls are added.
- Touch targets ≥ 44 px; real `<button>`/`<a>`; icon-only buttons have `aria-label`; SVG charts have `role="img"` and an `aria-label`.
- Existing data model, mutations and logging flow are reused; no migrations.
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` pass before every commit. Browser checks run only against the QA database (`.wrangler/state-task9-qa`; the real journal lives in `.wrangler/state` — swap, never delete).
- Commit messages: Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`.

## Review Focus

- Empty journal (no goals, no sessions): Plan shows the calendar with an "Add a goal" card and no crash; Forecast shows the empty state. Test in Task 7 and Task 8.
- Paging far back or forward in the calendar: past weeks with nothing logged show "Nothing logged"; future weeks beyond the 4-week plan show "Not planned yet". Test in Task 7.
- A goal whose forecast never reaches its target within 52 weeks: no predicted-week pill, headline says "Not within a year". Test in Task 4 and Task 5.
- A strength exercise with no logged history: prescription is the template's starting suggestion, marked `suggested: true`; never invents a logged value. Test in Task 2.
- Engine speed on Hugo's real history: `runEngine` plus chance curves under 400 ms in Node. Test in Task 4.

---

### Task 1: Palette, font and four-tab shell

**Files:**
- Modify: `app/globals.css` (add CSS custom properties for every palette token under `:root`; restyle base, cards, nav to the demo), `app/layout.tsx` (Inter link), `app/journal-client.tsx` (`View` = `"plan" | "forecast" | "coach" | "profile"`; nav items Plan `CalendarDays`, Forecast `TrendingUp`, Coach `Bot`, Profile `CircleUserRound`; default view `"plan"`; bottom bar on mobile as in the demo: ink rounded bar, active item white)
- Test: `tests/browser.mjs`

**Interfaces:**
- Produces: CSS variables `--ground --surface --ink --muted --gridline --dot --orange-500 --orange-700 --orange-200 --orange-100 --violet-700 --green-700`; `View` type above. Today/History views are no longer nav targets (Task 7 hosts logging; Task 10 moves export/import).

- [ ] **Step 1: Failing browser check** `"four tabs: Plan, Forecast, Coach, Profile; Plan is the default"`: the nav has exactly those four accessible names in that order and the Plan heading is visible on load.
- [ ] **Step 2:** Run the browser check (swap to QA DB). Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the existing `TodayView`/`HistoryView` components compiling (used by Tasks 7 and 10).
- [ ] **Step 4:** `npm test && npm run typecheck && npm run lint && npm run build` and the browser check. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add palette, Inter and four-tab shell`.

### Task 2: Exercise prescriptions

**Files:**
- Create: `lib/engine/prescribe.ts`
- Modify: `lib/engine/planner.ts` (`PlannedSession` gains `exercises: PrescribedExercise[]`, empty for runs and hikes), `lib/engine/index.ts` (fill `exercises` after `planWeeks`)
- Test: `tests/engine-prescribe.test.ts`

**Interfaces:**
- Produces in `prescribe.ts`:
  - `interface PrescribedExercise { name: string; sets: number; reps: number | null; holdSeconds: number | null; loadLb: number | null; loadNote: "each" | "assist" | "total" | null; restSeconds: number; group: StrengthGroup; suggested: boolean; note: string }`
  - `const TEMPLATES_BY_KIND: Record<"calisthenics_full" | "calisthenics_upper" | "calisthenics_legs", Array<Omit<PrescribedExercise, "suggested" | "note"> & { repRange: [number, number]; loadStepLb: number }>>` — full: Incline dumbbell press 3×10 @45 lb each (range 8–12, step 5, 90 s), Assisted pull-up 5×5 @20 lb assist (range 5–8, step −5 i.e. less assist, 120 s), Squat 3×15 @100 lb total (range 12–15, step 10, 90 s), Plank 3×40 s hold (range 30–60 s by 5 s, 45 s). Upper: press, assisted pull-up, push-up 3×12 bodyweight (8–15), plank. Legs: squat, reverse lunge 3×10 each @0 lb (8–12, step 5), plank.
  - `prescribe(kind: PlannedSession["kind"], activities: Activity[], asOf: IsoDateTime): PrescribedExercise[]` — for each template exercise, find the most recent logged sets with the same exercise name (case-insensitive) before `asOf`; double progression: if every logged working set reached the top of the rep range, next = bottom of range at load + step (assist: load − 5, floored at 0 → then note "unassisted"); otherwise same load, reps = min(top, best logged reps + 1). No history → template values with `suggested: true`, note "Starting suggestion".
- Consumes: `Activity`, `CalisthenicsSet` (Task 1 of plan 1), `StrengthGroup` (Task 3 — define the type in Task 3's file; this task imports it, so do Task 3's type first if needed: put `export type StrengthGroup = "chest" | "shoulders" | "arms" | "back" | "core" | "legs"` in `lib/engine/types.ts` here).

- [ ] **Step 1: Failing tests:**
  - `"no history gives the template with suggested true"`: full body → 4 exercises; press is `{sets:3, reps:10, loadLb:45, loadNote:"each", suggested:true}`.
  - `"top of range on all sets adds load and resets reps"`: logged press 3×12 @45 → `{reps:8, loadLb:50, suggested:false}`.
  - `"short of the top adds one rep at the same load"`: logged 3×(10,10,9) @45 → `{reps:11, loadLb:45}`.
  - `"assisted pull-up progresses by reducing assistance"`: logged 5×8 @20 assist → `{reps:5, loadLb:15, loadNote:"assist"}`.
  - `"runs carry no exercises"`: an `easy_run` planned session from `runEngine` has `exercises: []`.
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: prescribe sets, reps and load for strength sessions`.

### Task 3: Six muscle groups and lift history

**Files:**
- Create: `lib/engine/strength.ts`
- Test: `tests/engine-strength.test.ts`

**Interfaces:**
- Produces in `strength.ts`:
  - `strengthGroupOf(exercise: string): StrengthGroup | null` — press/push-up/dip → chest; overhead press/pike/handstand → shoulders; curl/tricep → arms; pull-up/chin-up/row → back; plank/hollow/l-sit/leg raise → core; squat/lunge/deadlift/step-up → legs. Word-boundary matching (reuse plan 1's approach in `activities.ts`).
  - `weeklySetsByGroup(activities: Activity[], asOf: IsoDateTime): Record<StrengthGroup, number>` — sets logged in the 7 days ending `asOf`; each set counts once for its group, and pull-ups also count 0.5 for arms, presses 0.5 for shoulders and arms (round to 0.5).
  - `liftHistory(activities: Activity[], exercise: string, asOf: IsoDateTime): Array<{ week: number; value: number }>` — weekly best estimated max via Epley `load × (1 + reps / 30)` (holds: longest hold seconds; assisted: `−assist` so less assistance plots higher), `week` = weeks from `asOf` (negative), only weeks with data.
- [ ] **Step 1: Failing tests:** `"narrow push-up is chest"`, `"plank is core"`, `"sets this week count by group with half credit"`, `"Epley estimate for 3 × 10 at 45 lb is 60"`, `"lift history is weekly best, newest week last"`.
- [ ] **Step 2–4:** run, implement, run (`npm test && npm run typecheck`).
- [ ] **Step 5:** Commit `feat: add six strength groups, weekly sets and lift history`.

### Task 4: Predicted goal week and chance curves

**Files:**
- Modify: `lib/engine/index.ts` (`ObjectiveForecast` gains `likelyWeek: number | null` and `chanceCurve: Array<{ week: number; p: number }>`), `lib/engine/planner.ts` (export `raceReadinessCurve`)
- Test: `tests/engine-planner.test.ts`, `tests/engine-objectives.test.ts`

**Interfaces:**
- Produces:
  - `raceReadinessCurve(input: PlanInput, race: Objective, weeks: number[]): Array<{ week: number; p: number }>` — for each week w (weeks from `input.asOf`, race day at the same weekday as `race.date`), the probability `pPlanReaches` would give for a race at that date; computed by reusing one `planContext(input)`; a too-close date gives p = 0 when targets are not met today, 1 when they are.
  - `chanceCurve` for race objectives: weeks 0, 2, 4, … up to the race week (inclusive of the exact race week); for max_reps / hold_seconds / hike_readiness: P(value ≥ target) per forecast point from the band (normal, sd from the band's upper half: `(high − mean) / 1.2816`).
  - `likelyWeek`: for objectives without a date, the first week where `chanceCurve` p ≥ 0.5 within 52 weeks, else null; for dated objectives, null. Forecast horizon for undated objectives becomes `min(52, ceil((likelyWeek ?? 26) * 1.1))` weeks.
- [ ] **Step 1: Failing tests:**
  - `"race readiness curve matches pPlanReaches at the race week"`: curve value at the exact race week equals `probabilityByDate`.
  - `"race readiness curve is 0 when the race is too close and targets are not met"`.
  - `"undated pull-up goal gets a likely week where the chance first reaches 50%"`: with no history (prior), `likelyWeek` is 29 ± 1.
  - `"a goal never reached within 52 weeks has likelyWeek null"`: target 100 reps.
  - `"engine with chance curves stays under 400 ms on a 200-session history"`: build a synthetic 200-run history, time `runEngine` with a marathon, Fuji, pull-up goal; assert < 400 ms (skip assert, log only, when `process.env.CI_SLOW` is set).
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5:** Commit `feat: predict the goal week and chance curves`.

### Task 5: Chart series model (standard v2.3)

**Files:**
- Create: `lib/charts/series.ts`
- Test: `tests/chart-series.test.ts`

**Interfaces:**
- Produces:
  - `interface ChartSpec { kind: "metric" | "chance"; horizon: number; history: Array<[week: number, value: number]>; forecast: Array<[week: number, low: number | null, mean: number, high: number | null]>; lambda: number; invert?: boolean; target?: number | null; deadlineWeek?: number | null; likelyWeek?: number | null; smoothForecast?: number; yFixed?: { lo: number; hi: number; ticks: number[] }; steps: number[] }`
  - `interface ChartModel { width: 338; height: 232; plot: { left: number; right: number; top: number; bottom: number }; x(week: number): number; past: string; future: string; band: string; dots: Array<{ x: number; y: number }>; ticksX: Array<{ x: number; label: string }>; ticksY: Array<{ y: number; value: number }>; now: { x: number; y: number | null }; empty: boolean; marker: null | { kind: "deadline" | "likely"; x: number; label: string; pillX: number; pillWidth: number }; goal: null | { x: number; y: number }; nowValue: number | null; valueAt(week: number): number }`
  - `buildChart(spec: ChartSpec): ChartModel` — port of the demo's `chart()` in `Charts.dc.html` (Whittaker smooth of the in-window history, cubic-Hermite ease into forecast value and slope over the last 4 weeks (6 when horizon ≥ 25), band showing uncertainty added after today when history exists and never narrowing, `axis()` least-waste 4–6 ticks ending on ticks, Catmull-Rom `smoothPath`, Now pill centred on x(0), marker pill flipped at the right edge with its triangle at the exact week, label `"+N"`, tick-step chooser). Marker: `deadlineWeek` → deadline; else `likelyWeek` → likely. Goal circle at (marker week, target).
- [ ] **Step 1: Failing tests:**
  - `"past and forecast get equal width"`: `x(0)` is the horizontal midpoint for `kind: "metric"`.
  - `"no kink or hook at Now"`: sampling the joined polyline (past + future, at 0.25-week steps through `valueAt`), the largest absolute turn angle within 1 week of Now ≤ the largest elsewhere, for the half-marathon fixture (copy `HALF_HIST_ALL`, `HALF_FC` from `Charts.dc.html`) and the Fuji fixture.
  - `"axis starts and ends on a tick, 4 to 6 ticks"` for each fixture.
  - `"band never narrows and starts near zero width when there is history"`.
  - `"no history: empty is true and the band starts wide"` (pull-up prior fixture).
  - `"deadline marker label is +30 and its triangle sits on x(29.8)"`; `"likely marker used only when no deadline"`.
  - `"sessions outside the window are neither drawn nor fitted"`: a session at −40 with horizon 12 changes nothing.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5:** Commit `feat: add chart series model for the chart standard`.

### Task 6: TrendChart component

**Files:**
- Create: `app/components/trend-chart.tsx`
- Test: `tests/browser.mjs`

**Interfaces:**
- Consumes: `buildChart`, `ChartModel`, `ChartSpec` (Task 5).
- Produces: `TrendChart(props: { spec: ChartSpec; yTitle: string; format: (v: number) => string; forecastName?: string; caption?: string; aria: string })` — draws exactly the demo card's SVG (gridlines #E7E7E2, axis #B9BCC2, band #FFD9C2, dots #B9BCC2 r3, past solid #FF6A13 2.5, future dashed `6 5`, Now dot ink r5 white stroke, Now pill ink, deadline pill #6D28D9 / likely pill #15803D with white flag glyph and `+N`, triangle on the exact week, goal hollow circle r6.5 green stroke 2.5 with "Goal N" label and white halo, centred axis titles, legend in the fixed order Sessions · Past trend · Forecast · 80% range · Deadline/Predicted week · Goal). Colours are literal attributes, not computed strings, except where a value selects between two literal branches.
- [ ] **Step 1: Failing browser check** `"forecast chart renders the standard"`: on the Goals tab with the QA half-marathon goal, the chart has a dashed orange path, a band path, an element with accessible text "Now", and an x-axis title "Weeks from now (wk)".
- [ ] **Step 2–4:** run, implement, run (plus unit-free typecheck/build).
- [ ] **Step 5:** Commit `feat: add TrendChart component`.

### Task 7: Plan screen

**Files:**
- Rewrite: `app/components/plan-view.tsx`
- Modify: `app/journal-client.tsx` (pass `data`, `engine`, `mutate`, and an `onStartSession(sessionId | plannedId)` that opens the existing `TodayView` in a full-height sheet), `app/globals.css`
- Test: `tests/browser.mjs`

**Interfaces:**
- Consumes: `EngineResult.plan` with `exercises` (Task 2), `planDiffForLatestSession`, `JournalBootstrap.sessions`, `TodayView`.
- Behaviour (match `Main.dc.html`): header "Plan" + Today button; latest-change card (one row per `PlanChange`: session kind and day, old value struck through in #5C6166, arrow, new value 24 px bold, delta chip, then a tappable "After your <kind> · <day>" that expands the source session's distance/time/heart rate); week pager (prev/next 44 px buttons, label "19 – 25 Oct" and relative "This week"/"Last week"/"In 2 weeks"); 7-day strip with dots (orange for runs, ink for strength), selected day ink; agenda of days with session cards (icon tile, title, meta, status chip Done/Today/Planned), each expanding to exercise cards ("Incline dumbbell press" · "3 × 10 · 45 lb ea", "Starting suggestion" note when `suggested`). Past weeks use logged sessions; current and future weeks use the plan; weeks beyond the plan show "Not planned yet"; a past week with nothing logged shows "Nothing logged this week". Today's planned session card has a "Start" button that calls `onStartSession`.
- [ ] **Step 1: Failing browser checks:** `"plan calendar pages weeks and shows exercise cards"` (QA journal with a goal: expand the first strength session, see a card containing "×"); `"empty journal shows Add a goal and the calendar"`; `"paging past the plan shows Not planned yet"`; `"latest change shows old value struck through and new value"`.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5:** Commit `feat: rebuild Plan as a weekly calendar with exercise cards`.

### Task 8: Forecast · Goals

**Files:**
- Rewrite: `app/components/forecast-view.tsx` (Goals part; segmented control Goals | Fitness)
- Modify: `app/components/objective-form.tsx` (restyle only)
- Test: `tests/browser.mjs`

**Interfaces:**
- Consumes: `EngineResult.forecasts` (`chanceCurve`, `likelyWeek`, Task 4), `TrendChart` (Task 6).
- Behaviour (match `Goals.dc.html` and the standard): goal chips (one goal at a time), title and "N weeks to <deadline>" or "No deadline · likely at +29", chance card (big number from the curve at the deadline or likely week; `TrendChart` kind chance, yFixed 0–100 ticks 0/25/50/75/100), metric card (headline "Now X → <label> Y" from `valueAt`; `TrendChart` kind metric). Race finish times invert the axis, "Finish time (h:mm), faster ↑". Prior forecasts carry the "Typical beginner" tag. Empty state when no goals.
- [ ] **Step 1: Failing browser checks:** `"goals show one goal at a time with chance and metric charts"`; `"undated goal shows the green predicted-week pill"`.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5:** Commit `feat: rebuild Forecast goals with standard charts`.

### Task 9: Forecast · Fitness (Cardio and Muscle strength)

**Files:**
- Create: `app/components/fitness-view.tsx`, `app/components/muscle-map.tsx`
- Modify: `app/components/forecast-view.tsx` (Fitness segment renders `FitnessView`)
- Test: `tests/browser.mjs`

**Interfaces:**
- Consumes: `efficiency`, `EngineResult.activities`, `EngineResult.plan`, `weeklySetsByGroup`, `liftHistory`, `strengthGroupOf` (Task 3), `TrendChart`.
- `MuscleMap(props: { level: Record<StrengthGroup, 0 | 1 | 2 | 3>; selected: StrengthGroup; onSelect(g: StrengthGroup): void })` — front and back figures with the exact paths of `AnatomyA1.dc.html` (muscle definition lines, soft outline via `drop-shadow(0 0 1px #A9ADB3)`), heat fills none #E4E4DE, 1–4 #FFD0B3, 5–9 #FF9A5C, 10+ #FF6A13 by weekly sets; transparent 44 px-min `<button>` overlays per group plus a chip row; selected group outlined.
- Cardio: stats row (easy pace at 150 bpm, longest run in 8 weeks, consistency), easy-pace chart (horizon 12, invert, from per-run efficiency → pace at 150 bpm), long-run chart (weekly max history; forecast = smoothed planned long runs, `smoothForecast: 6`, no band).
- Strength: muscle map, selected group's sets bar ("N done · M planned this week", target 10–20), exercise list from this week's prescriptions for that group, and a lift trend chart from `liftHistory` (Epley estimated max; "No sessions yet" + typical-beginner pull-up forecast for back when no data).
- [ ] **Step 1: Failing browser checks:** `"cardio shows pace and long-run charts"`; `"tapping a muscle group switches the panel"` (tap Legs, see "Squat").
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5:** Commit `feat: add Fitness cardio and muscle strength`.

### Task 10: Coach and Profile restyle, cleanup and verification

**Files:**
- Modify: `app/components/journal-views.tsx` (Coach and Profile to the new style; Profile gains the import/export section previously reached from History), `app/journal-client.tsx` (remove dead Today/History nav code paths that are no longer reachable), `README.md` (screens section)
- Create: `docs/superpowers/2026-10-20-ui-redesign-verification.md`
- Test: `tests/browser.mjs`

- [ ] **Step 1: Failing browser check** `"profile offers import and export"`.
- [ ] **Step 2–4:** run, implement, run the full suite and every browser check.
- [ ] **Step 5:** Screenshots at 390 px and 1440 px of each tab into `outputs/qa/`; look at them; note in the verification doc: test counts, build, browser checks, and any screen that differs from the demo.
- [ ] **Step 6:** Commit `docs: record UI redesign verification`.
