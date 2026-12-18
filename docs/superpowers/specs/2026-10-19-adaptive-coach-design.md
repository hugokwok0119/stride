# Stride adaptive coach: design

Date: 2026-10-19. Status: draft for Hugo's approval.

## Intent

Stride is Hugo's private training journal. This design turns it into an adaptive coach for running, hiking and calisthenics that re-forecasts his progress and re-plans after every logged session, and makes it a public portfolio piece.

The audience is interviewers. In about five minutes, with no account, they should come away believing four things about Hugo (his words): he uses AI to build his own tools, he has real data science skills, he makes decisions backed by data, and he runs a live product.

Hugo is also the real user. His goals, which the planner and forecasts serve:

| Goal | Date | Notes |
|------|------|-------|
| Full marathon | mid May 2027 | Half marathon is the fallback |
| Mt Fuji climb | early July 2027 | |
| 10 strict pull-ups | open | |
| Freestanding handstand | open | |
| Overall strength | ongoing | Calisthenics style, lean usable muscle |

## Portfolio objective

Hugo's target roles, in order: applied AI developer (building on his Klick experience), then data scientist, then data analyst. The README, demo tour and decision log lead with the applied AI proof points, then data science, then analysis. Each proof point below must be visible in the running app or the repository, not only claimed.

Applied AI developer:
1. Goal translation: free-text goals become structured, schema-validated objectives (section 5a), confirmed by the user.
2. Grounded explanations: every number in a Gemini explanation is checked against the engine output, and an explanation that cites a number the engine did not produce is rejected and shown as such. This is the hallucination guard.
3. Evaluation harness: an offline set of goal phrasings and diffs with expected outputs, scoring goal translation accuracy and explanation faithfulness, run in CI against recorded responses and live only on request.
4. Cost engineering: a hard global cap of 10 calls a day, templates before any API call, cached answers for repeated questions, and recorded responses in demo mode.
5. LLM observability: every call logs model, tokens, latency, outcome and cap state to D1, shown in a small Ops panel.
6. Documented decisions: a decision log covers tradeoffs such as pre-assembled context instead of tool calling (each tool round trip would cost a second call against the cap).
7. Agent-assisted delivery, documented as in Divvy: spec, plan, test-first implementation, reviewed pull requests, CI.
8. Health-data privacy by design: scrubbing pipeline, private symptoms, consent before any AI call, nothing personal in the public repo.

Data scientist:
9. Forecasts with uncertainty on sparse, gappy personal data (Kalman filter, Bayesian cold start).
10. Backtests against naive baselines, with calibration of the 80% bands.
11. Live model monitoring: each logged session settles earlier predictions, and the app keeps an accuracy and calibration chart over time.
12. An adherence model, since consistency is the main limiter in Hugo's data.
13. A written decision rule with a probability behind it (marathon or half).

Data analyst:
14. An exploratory notebook on 3.5 years of Strava data with plain-language findings in the README.
15. Clear metric definitions (load, fatigue, readiness, adherence) and a History dashboard built on them.
16. A reproducible data-cleaning step from raw export to the scrubbed public sample.

## What the data shows (Strava export, checked 2026-10-19)

- 194 activities from 2023-04-09 to 2026-10-11: 82 weight training, 65 runs, 31 walks, 11 hikes, 5 other. 181 have average heart rate; all have distance, moving time and elevation.
- Training is sparse and gappy: many months have 0 to 3 sessions, with multi-month gaps (for example 2025-11 to 2026-03). This makes adherence, not fitness, the main limiter, and it rules out a monthly backtest of a Banister fit.
- Recent runs are about 5 km at roughly 9.5 min/km moving pace, average heart rate in the 150s.
- Weight training entries carry only duration and heart rate, no exercises or sets. They count toward load and adherence only.
- The old Stride export holds one unfinished sample session and no real logs, so nothing migrates.
- Any symptoms Hugo reports are private: they go in as open symptoms in his own data, make the planner conservative on leg load, and never appear in the public sample or repository.

## Goals

1. Every logged session (manual entry or import) updates the forecasts and regenerates the plan. The app shows a diff of what changed in the plan and why.
2. A Forecast tab shows each goal metric as a time series: history so far, the predicted path to the goal date, and an uncertainty band. The aim is honest expectations, not encouragement.
3. Running and calisthenics have separate prediction models. One planner schedules both, so a long run and a leg-heavy session do not land back to back (Hugo's requirement).
4. The models are fit and validated on Hugo's real Strava history, and the validation result is visible in the app and the repository.
5. Interviewers can open a public URL, use the app, and talk to the live Gemini coach within a hard daily cap.
6. The repository is public and reads as a well-run project: design doc, tests, CI, an honest README.

## Non-goals

- Decompiling or copying Garmin software. Garmin's terms forbid reverse engineering, and a public repo that says "I decompiled Garmin" would hurt the goal. The coaching logic is modeled on publicly documented methods (Garmin and Firstbeat published material on training load and recovery, the Banister impulse-response model, Riegel's race-time formula), cited in the README. The `morluto/rea` tool is not used.
- Opening the app to the public as a product. There is one real user: Hugo.
- A live Strava or HealthKit connection. Imports are files.
- Medical advice, injury diagnosis, nutrition, body composition tracking.
- Neural networks or anything that cannot be explained on one screen.

## Anti-goals (failure even if it works)

- The core demo depends on Gemini. If the API is down or the cap is spent, the forecast, re-plan and diff must still work.
- An interviewer can spend more than 10 Gemini calls a day, or reach Hugo's write endpoints.
- Personal data in the public repo or demo: GPS tracks, start locations, names, email, device IDs, body measurements.
- Forecasts that look certain. Every prediction shows its uncertainty, and the cold-start strength models visibly start wide.
- Garmin code, assets, names or branding in the repository.

## Constraints

- Gemini is capped at 10 calls per day in total, across Hugo and all visitors. Hugo pays nothing beyond the free tier. A server-side counter in D1 enforces it, as in Divvy (`DAILY_AI_LIMIT`).
- Deploying, making the repository public and spending API quota beyond local tests each need Hugo's explicit go-ahead at the time.
- Real data: Hugo's Strava export (runs and hikes; zip pending) and the existing Apple Health import. Strength has no history; it starts from priors.
- Ponytail full: smallest change that fully solves each part. Reuse Stride's existing code and Divvy's patterns before writing new code.
- Existing Stride guarantees stay: owner-scoped queries, append-only corrections, provenance on every claim, missing values stay null, AI output is never a verified fact.

## How it works

### 1. Data in

- Strava bulk export zip: parse `activities.csv` (date, type, moving time, distance, elevation gain, average and max heart rate). Ignore the GPS files entirely. A scrub step drops names, descriptions, gear, device and location columns before anything is stored or committed.
- Apple Health: the existing Health Auto Export v2 adapter (`lib/health-import.ts`).
- Manual logging: the existing session, set and interval flows, extended with calisthenics fields (exercise, variation level, reps, hold seconds, added or assisted load, RPE).
- A scrubbed, committed sample of Hugo's history powers the public demo.

### 2. Models (pure TypeScript, one module per model)

All models run in pure TypeScript with no I/O, so the same code runs in the Worker and in the browser demo. Each returns a point forecast, an 80% band, and a short reason string.

| Model | Method | Output |
|-------|--------|--------|
| Training load | Daily load per session (heart-rate TRIMP for cardio; sets x difficulty for calisthenics). Acute (7-day) and chronic (42-day) exponentially weighted averages, and their ratio. | Load, fitness, fatigue, acute:chronic ratio |
| Muscle-group fatigue | Each session adds fatigue to legs, upper push, upper pull, core or cardio, decaying exponentially (half-life per group). | Fatigue per group, 0 to 100% |
| Running fitness | Heart-rate-adjusted pace per run (aerobic efficiency), tracked with a Kalman filter local linear trend. It handles irregular, gappy data and its band widens during gaps, which suits this history. Mapped to race time through Riegel's formula, with the long-run distance trend as a second series. | Predicted half and marathon times by date |
| Adherence | Sessions per week and gaps between sessions, modeled as a probability of training in a given week from recent history (logistic or beta-binomial). Used to discount forecasts: a plan only helps if it gets done. | Expected sessions per week, chance of a lapse |
| Fuji readiness | Composite of weekly elevation gain, longest hike duration and gain, and chronic load, against the climb's demands (about 1,400 m gain, 5 to 7 hours). | Readiness 0 to 100% by date |
| Pull-ups | Saturating growth curve (approach to an asymptote) with a Bayesian prior from typical progression rates. Conjugate updates per session, so the band narrows with data. | Best-set reps by date, date likely to reach 10 |
| Handstand | Ordinal stages (wall hold, chest-to-wall, kick-up, free hold) plus hold time, same Bayesian treatment as pull-ups. | Stage and free-hold seconds by date |
| Strength volume | Weekly hard sets per muscle group against a target range. | Volume trend |

The marathon fallback is a decision rule: eight weeks before race day, if the model's probability of finishing the marathon in good shape is below a threshold, the plan switches to the half and the diff says why. The threshold is a constant in code, shown in the UI.

### 3. Validation (the data science showcase)

- A Python harness in `analysis/` (pandas, statsmodels or scipy, a notebook rendered to HTML) does walk-forward backtesting on Hugo's Strava history: fit on runs up to run N, predict run N+1's heart-rate-adjusted pace, score against what happened; the same for weekly adherence. It compares the model against naive baselines (last value, linear trend) and reports error and band coverage (does the 80% band contain the truth about 80% of the time).
- Simulation check: synthetic athletes generated from the model with known true fitness and realistic gaps. The harness checks parameter recovery and that 80% bands cover the truth about 80% of the time. This validates the method without outside data.
- Prospective scoring: every forecast is stored with its timestamp and scored when the outcome arrives, feeding the live monitoring chart.
- Public datasets: none committed. FitRec (Endomondo, UCSD) is academic-use-only and is used locally at most, if Hugo chooses. Calisthenics priors come from published progression studies.
- The TypeScript models are tested against fixtures exported from the harness, so the app and the notebook agree.
- The app's Forecast tab shows a small "how accurate has this been" panel with the backtest numbers.

### 4. Planner

- Deterministic and rule-based, so every change has a reason. It builds the weeks to each goal date in phases (base, build, peak, taper for the marathon; elevation focus before Fuji), with calisthenics at two to three sessions a week, reduced during peak running weeks.
- Placement rules use muscle-group fatigue and the acute:chronic ratio: no leg-heavy calisthenics within a set window after a long run, and the reverse; deload when the ratio is too high.
- After each logged session: recompute models, regenerate the plan from today forward, compare it with the current plan version, and save a new plan version with a structured diff (session moved, made easier or harder, added, removed) and a reason for each change. This reuses Stride's `plan_versions` table.
- Plan versions are kept, so the diff history is itself a timeline an interviewer can scroll.

### 5. Gemini's role

- Gemini never changes the plan or the forecasts. It explains them and answers chat questions.
- Two uses: "Explain this change" on a plan diff, and the existing coach chat, swapped from OpenAI to Gemini.
- The prompt gets the model outputs, the diff and a bounded recent history, never raw identifiers.
- Each call counts against the global daily cap of 10. The UI shows calls left today. When the cap is reached, the button says so and everything else keeps working.
- Plan suggestions from chat stay as proposals that Hugo approves, as Stride does today.

### 5a. Goal translation

- Any new goal (Hugo, demo visitor or a future user) starts as free text with an optional date.
- Built-in templates (marathon, half marathon, summit hike, max reps, skill hold, skill stage) match common goals with no API call.
- Unmatched goals go to Gemini with a fixed schema of supported metric types. The response is validated in code; anything outside the schema is refused.
- The result (metric, target, date, model, any sub-goals) is shown for the user to confirm or edit. Only a confirmed objective drives forecasts and planning, and it keeps provenance showing whether a template, Gemini or the user produced it.
- Hugo's five goals go through the same flow, so his own objectives are the first worked examples.

### 6. App and screens

Tabs: Today (log and the next planned session), Plan (this week and the latest diff), Forecast (one chart per goal plus model accuracy), Coach (chat), History.

### 7. Access

- Public visitors: land in demo mode by default, loading the scrubbed sample of Hugo's real history. They can log a fictional session and watch forecasts and the plan update in their browser. Demo state lives in the browser only and never reaches D1, following Divvy's in-browser demo pattern. The live coach chat is the one demo feature that calls the server, behind the global cap and a per-visitor limit.
- Hugo: signs in to reach his real data and write endpoints.
- Hosting moves from OpenAI Sites to Hugo's own Cloudflare account (Workers and D1), because Sites only allows owner-private access with ChatGPT sign-in, which interviewers cannot use.

## Decided by Hugo

- Separate prediction models for running and strength, one joint planner that accounts for interference between them.
- Use his real data with personal details scrubbed, not mock data.
- Interviewers may call the live API, with a visible limit.
- Gemini, limited to 10 calls a day.
- Goals and dates as in the table above, with the half marathon as fallback.

## Claude's calls (not yet confirmed by Hugo)

- Statistics run in plain code; Gemini only explains. (Hugo did not object.)
- Move to Cloudflare Workers like Divvy. (Hugo did not object.)
- Strava via one-time bulk export, not a live connection.
- Keep Stride's Vinext app, data model and tests, and change only the hosting, auth and AI provider, rather than rewriting on Divvy's Hono stack.
- Hugo signs in through Cloudflare Access on his own routes, which needs no auth code in the app. Divvy's Better Auth with Google is the fallback if Access does not fit.
- The engine regenerates the plan automatically after each session and shows the diff. Changes Gemini suggests still need approval.
- First step of implementation: commit the verified, uncommitted October 6 work already in the tree as the baseline.
- Before going public: publish under a fresh repository with commits using Hugo's GitHub noreply address, as Divvy does, so his personal email stays out of the history.

- Visitors see Hugo's live plan, forecasts and history read-only, served by a public read API that returns scrubbed summaries only (no notes, identifiers or locations). "Try it" copies that snapshot into the browser, where visitor edits stay. The visitor coach chat builds its context on the server from Hugo's scrubbed data, never from context the browser sends.
- Changes Hugo approves (Gemini proposals or hand edits) become pinned overrides that the planner keeps when it regenerates. Hand-built workout templates (`latestProgram`) are folded into the planner as pinned sessions. The README line "only a separate user approval can create a new plan version" is updated to say that engine versions are automatic and pinned changes need approval.
- Hugo is rebuilding a training habit and has no fixed schedule. Planner constraints (training days, long-run day, session length limits, hill access) are editable profile facts, so changing one triggers a re-plan with a diff. Defaults: start at 3 sessions a week (2 runs, 1 calisthenics), long run on Saturday, weekday sessions up to 45 minutes, weekend up to 2 hours, hills twice a month. Volume ramps only while recent completion stays high.
- Adherence is a model input. The planner tracks the share of planned sessions completed over the last 4 weeks; when it drops, the next weeks get lighter and shorter instead of piling up missed work. This is the habit-building feature.
- Marathon success means finishing comfortably, with no target time. The fallback rule checks, eight weeks before race day, the forecast probability of completing a 30 km long run and sustaining about 45 km weeks by three weeks out. Below 60%, the plan switches to the half marathon.
- Heart-rate TRIMP uses max and resting heart rate estimated from the data. These may appear in the public sample; height, weight and body build may not. Runs without heart rate fall back to a load from duration and pace.
- If the backtest has too few months of data to be meaningful, the accuracy panel says so and shows the number of folds rather than hiding it.
- Hugo wants this ready as soon as possible. Build order: the engine and planner for Hugo first, then the forecast tab, then the public demo, Cloudflare move and public repo. The Python validation harness runs alongside on the Strava data, which has arrived.

## Left to the builder

- Exact half-lives, thresholds, prior parameters and phase lengths, chosen from the cited literature and checked in the backtest.
- Chart library details (Recharts is already a dependency).
- Visual design, within Stride's existing look.
- Table and column changes, as new migrations; applied migrations stay immutable.
