# Stride: an adaptive training journal with an AI coach

Stride is a mobile-first training journal for running, hiking and calisthenics. A deterministic engine re-forecasts each goal and re-plans the coming weeks after every logged session, with uncertainty bands and a walk-forward backtest. A Gemini coach drafts goals, explains plan changes and answers questions under a hard daily cap, and every number it states is checked against the engine. The database is authoritative: the coach only proposes, and the owner approves.

Live demo: https://stride.hugohhkwok.workers.dev (a synthetic athlete, read-only)

Visitors see a read-only demo journal built from synthetic data. Only the owner, signed in through Cloudflare Access, can write to the journal or use the coach.

## What it shows

### Applied AI

- **Goal translation.** Free-text goals become schema-validated objectives that the user confirms. Text matching a built-in template never reaches Gemini. See [`lib/goal-translate.ts`](lib/goal-translate.ts) and the templates in [`lib/engine/objectives.ts`](lib/engine/objectives.ts).
- **Grounded explanations.** "Explain this change" is rejected when it cites a number the engine did not produce, matched by quantity. See [`lib/explain.ts`](lib/explain.ts).
- **Offline evaluation.** `npm run eval:ai` scores goal translation and explanation faithfulness from recorded replies and runs in CI. See [`scripts/ai-eval.mjs`](scripts/ai-eval.mjs) and [`tests/fixtures/ai-eval/`](tests/fixtures/ai-eval/).
- **Cost control.** At most 10 Gemini calls a day across all users, reserved in D1 before each call, with cached answers served free. See [`lib/ai-budget.ts`](lib/ai-budget.ts).
- **Observability.** Every call logs model, tokens, latency and outcome to an operators-only panel. See [`app/api/ai/ops/route.ts`](app/api/ai/ops/route.ts).
- **Privacy by design.** Consent before every AI call, symptom names replaced, and workout ids sent as keyed aliases. See [`lib/coach.ts`](lib/coach.ts) and [`lib/redact.ts`](lib/redact.ts).
- **Owner sign-in that cannot be forged.** The app verifies the Cloudflare Access token itself and checks the email against an allowlist. See [`lib/access-jwt.ts`](lib/access-jwt.ts) and [`lib/owner.ts`](lib/owner.ts).
- **Documented decisions and delivery.** A decision log, specs and plans for each stage, test-first changes and CI. See [`docs/decisions/2026-11-ai-layer.md`](docs/decisions/2026-11-ai-layer.md), [`docs/superpowers/specs/`](docs/superpowers/specs/), [`docs/superpowers/plans/`](docs/superpowers/plans/) and [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

### Data science

- **Forecasts with uncertainty on sparse data.** Running efficiency is smoothed by a Kalman filter with a damped local linear trend and a nominal 80% band. Calisthenics goals use simple Bayesian trends. See [`lib/engine/kalman.ts`](lib/engine/kalman.ts), [`lib/engine/running.ts`](lib/engine/running.ts) and [`lib/engine/calisthenics.ts`](lib/engine/calisthenics.ts).
- **Backtests against naive baselines.** A walk-forward backtest compares the model with the last value and a straight line, and checks band coverage. See [`lib/engine/backtest.ts`](lib/engine/backtest.ts).
- **Adherence model.** A weekly chance of training, since consistency is the main limit in sparse personal data. See [`lib/engine/adherence.ts`](lib/engine/adherence.ts).
- **A decision rule with a probability.** From 8 weeks out, a marathon plan switches to the half when the chance of reaching the marathon build drops below 60%. See [`lib/engine/index.ts`](lib/engine/index.ts).

### Analysis

- **Independent Python check.** A Python twin of the engine reruns the backtest, simulates synthetic athletes with known noise and scores forecasts logged before their outcome. See [`analysis/README.md`](analysis/README.md) and [`analysis/src/stride_analysis/`](analysis/src/stride_analysis/).
- **Written findings.** Plain-language results are in "What the data shows" below and in [`docs/superpowers/2026-12-17-analysis-verification.md`](docs/superpowers/2026-12-17-analysis-verification.md). The notebook is [`analysis/notebooks/validation.ipynb`](analysis/notebooks/validation.ipynb).
- **Reproducible data cleaning.** A script turns a Strava export or a Stride backup into the cleaned file the harness reads, and writes only outside every git repository. See [`scripts/analysis-data.mjs`](scripts/analysis-data.mjs).
- **Metric definitions.** Training load, fatigue and summit-hike readiness are defined in code next to their sources. See [`lib/engine/load.ts`](lib/engine/load.ts), [`lib/engine/fatigue.ts`](lib/engine/fatigue.ts) and [`lib/engine/fuji.ts`](lib/engine/fuji.ts).

## Known limits

- Owner sign-in needs a Cloudflare Access application that the owner sets up by hand ([`docs/deploy.md`](docs/deploy.md)). Until it exists, nobody is the owner and everyone sees the demo.
- Visitors cannot edit the demo journal or chat with the coach. Both are deferred to a later release.
- The live accuracy and calibration chart, fed by a forecast log in D1, is deferred. The forward test runs in the Python harness for now.
- No live Gemini evaluation is recorded yet. The recorded replies are hand-written, so the eval score measures the validators, not the model.
- The demo journal is fixed when it is seeded and goes stale until it is re-seeded.

## Product workflow

1. Visitors read the demo journal. The owner signs in through Cloudflare Access at `/owner`. A new owner journal starts empty.
2. Review and confirm profile facts. Confirmation is attributed to the user, not to a clinician. Corrections preserve previous records.
3. Start a planned session from its card on the Plan calendar, or use Log workout to create one or load an explicitly labeled sample. Original prescriptions remain unchanged; live revisions and actual sets/intervals are recorded separately.
4. Log sets and intervals. Pending drafts survive reload on the same browser, retain their retry identifiers, and show save errors. Finish only after pending writes are saved.
5. Review past sessions by paging back on the Plan calendar. Export JSON or CSV on the Profile tab. JSON is the backup/restore format; CSV is for analysis.
6. Import past training from a Strava `activities.csv` on the Profile tab. Preview the counts, then confirm. Re-importing the same file skips existing activities.
7. Add goals on the Plan or Forecast tab: a marathon (saved with a half-marathon fallback on the same date), a half marathon, a summit hike, max pull-ups, a handstand hold or weekly strength volume.
8. Plan is a weekly calendar: past weeks show logged sessions and the next four weeks show planned ones, each opening into one card per exercise. The latest change shows which recent session moved the plan and by how much.
9. Forecast shows one goal at a time with event-labelled probabilities where supported and a metric chart (nominal 80% model band), and a Fitness part with Cardio (easy pace, long runs, a walk-forward check of the race model) and Muscle strength (muscle map, weekly sets, per-lift trends, fatigue).
10. Review coaching context and explicitly consent before sending it to Google Gemini. Review a proposal's before/after values before approving it.

## Screens

Four tabs, in this order: Plan, Forecast, Coach and Profile. Today and History are not tabs any more.

- **Plan**: a weekly calendar you page back and forward, the latest plan change, and session cards. A session opens in a sheet (Today) for logging sets and intervals.
- **Forecast**: Goals (pick one from the chips; chance and metric charts) and Fitness (Cardio and Muscle strength). Every chart follows chart standard v2.3 in `docs/superpowers/specs/2026-10-20-ui-redesign-design.md`.
- **Coach**: preview the context, consent, ask, and approve proposals.
- **Profile**: confirmed facts, import and export, and journal deletion.

## Architecture and privacy

- React/TypeScript, Vinext, a Cloudflare Worker, and D1. The owner signs in with Cloudflare Access. The app verifies the Access token's signature, issuer, audience and expiry itself, and only emails in `OPERATOR_EMAILS` count as the owner. Anyone else is a visitor, reads the demo journal under the owner id `demo`, and gets 401 on every POST, which covers every write and every Gemini call.
- Every query is scoped to the authenticated user. D1 does not provide PostgreSQL row-level policies; authorization is enforced in application queries and tested with multiple owners.
- Original prescriptions, plan versions, revisions, profile corrections and actual performance have separate records. Missing measurements remain null.
- Provenance distinguishes measured, user-reported, calculated, AI-inferred and clinician-confirmed claims. A clinician attribution entered by the user is not independent verification by this app.
- API keys stay server-side. Explicit per-request AI consent defaults off. On Gemini's free tier, Google's terms allow it to use what is sent to improve its products, and the consent text says so. Stride therefore sends no symptoms, profile facts or notes to Gemini.
- Local drafts contain workout data on the device. Signing out stops authenticated server access. Clear this site's browser data on a shared device.
- Manual Stride JSON, Strava `activities.csv` and Health Auto Export v2 running/hiking summaries are supported. See [Apple Watch import instructions](docs/apple-watch-import.md). Automatic HealthKit sync, GPS routes, automated medical clearance and autonomous programming are outside this release.

## AI layer

Gemini drafts goals, explains plan changes and answers coach questions. It never changes the plan, forecasts or objectives by itself: every output is a proposal, an explanation or a draft the user confirms, labelled as AI inference.

- **Daily cap.** At most 10 Gemini calls per UTC day across all users (`DAILY_AI_LIMIT` in `lib/ai-budget.ts`). A slot is reserved in D1 with one conditional insert before the call, so two requests cannot both take the last one. Failed and rejected calls still spend their slot. Cached answers are served without spending one.
- **Send less.** Gemini's free-tier terms ask callers not to send personal information. Gemini never receives symptom names, notes the owner writes, workout titles, program or plan names, goal labels, revision reasons, profile facts, timezones, or the source name and external id fields of imported records. The coach gets workout data (ids, dates, sets, intervals, equipment, provenance source and kind), the active plan's exercises and aggregates, plus the last four questions and replies with every symptom name replaced by "an open symptom". "Explain this change" gets engine output: symptom names become "an open symptom", the program name becomes "your approved program", each goal label becomes its kind (for example "your half marathon goal"), and the approved program's exercise notes are blanked. What still goes: the question or goal text the user types, exercise names, interval labels, equipment and the engine's numbers. An imported workout's id is built from the source's activity id (`strava:<id>`, `hae:<id>`), so the coach gets an opaque alias (`workout-` and 10 hex characters of an HMAC-SHA256 of the real id, keyed with the `OPAQUE_ID_SECRET` secret) in its place, in every id built from it and in chat history; citations name the alias. "Explain this change" sends the fixed session id "latest", never the real one. The consent preview shows exactly what is sent.
- **Templates first.** Goal text that matches a built-in template is translated locally and is not sent to Gemini for translation. Other goal text is sent only after the user ticks the consent box. Before this change, a saved goal's label, which is the text the user typed, still reached Gemini through "Explain this change"; it no longer does.
- **Grounding.** "Explain this change" is rejected if it contains a number the engine did not produce. Rounding passes, and a number must match an engine number of the same quantity: 50 minutes does not support "50 sets".
- **Ops panel.** The Profile tab shows calls used today and the last 20 calls with model, tokens, latency and outcome. It never shows prompts, replies or owner IDs.
- **Evaluation.** `npm run eval:ai` scores goal translation and explanation faithfulness from recorded replies in `tests/fixtures/ai-eval/`. The recorded replies are hand-written until a live run is approved; the current score is goals 20/20 and explanations 10/10. `--live` calls Gemini under a separate local 10-a-day ledger, not the deployed cap.

Without `GEMINI_API_KEY` every AI control says AI is not configured, and the rest of the app works as before. Without `OPAQUE_ID_SECRET` the coach returns 503 and never calls Gemini. Apply `drizzle/0003_*.sql` to every database, with or without a key: deleting all data also clears `ai_cache` and `ai_calls`. Decisions and known limits: `docs/decisions/2026-11-ai-layer.md`.

## Adaptive engine

`lib/engine/` is a deterministic TypeScript engine that runs in the browser on the journal data. It makes no network or AI calls. It is built on published methods:

- Training load uses Banister's TRIMP from duration and heart-rate reserve, or minutes times a per-activity factor when heart rate is missing. Exponentially weighted acute (7-day) and chronic (42-day) load and their ratio follow Firstbeat's public acute/chronic training load material. The planner cuts a week's minutes by 20% when the ratio is above 1.5.
- Running fitness is a heart-rate-adjusted efficiency series smoothed by a Kalman filter with a damped local linear trend, which gives a central forecast and a nominal 80% model band. The transformed race-time centre is a median.
- Race times scale efficiency to the goal distance with Riegel's formula.
- Summit-hike readiness, pull-ups and handstand holds use simple Bayesian trends. Pull-up and handstand goals without relevant performance observations retain visible illustrative scenarios based on engineering assumptions, not population estimates. Only stage 4 free holds inform the handstand time trend. Weekly hard sets are counted, not forecast. Hike readiness is a composite proxy with no goal-success percentage.
- The marathon template saves a half-marathon fallback. From 8 weeks before race day, the plan switches to the half when the chance of reaching the marathon build drops below 60%.

The Forecast tab reports the race model's walk-forward backtest. The Python harness in `analysis/` reran that backtest once on the owner's history with an independent twin of the engine, and the twin matched the engine on the same data. The engine's constants were chosen after looking at this history, so the result is not a clean forward test. Forecasts logged with `npm run analysis:log` and scored against a later export are. This is not validation of calibrated personal success probabilities, and calibration remains follow-up work. See `docs/superpowers/2026-12-17-analysis-verification.md` and `analysis/README.md`.

### What the data shows

- Running efficiency, 26 folds: the model's mean miss is 0.211, against 0.235 for repeating the last run and 0.314 for a straight line. The 95% interval of the gain over the last run is -0.011 to 0.063. It includes 0, so the model is not shown to beat the last value.
- Bands: 16 of 26 runs (62%, 95% interval 43% to 78%) fell inside the engine's nominal 80% band before widening. That is not consistent with 80%, so those bands were too narrow.
- Widening each band by its fold's band scale puts 19 of 26 runs (73%, 95% interval 54% to 86%) inside, which is consistent with 80%, and lowers the mean band score from 1.011 to 0.856. The harness proposed `widen` with an overall band scale of 1.82, and the owner approved it. The engine's efficiency noise values are now 3.3 times the old ones (1.82 squared, rounded to two significant figures). This moves no forecast centre, widens every efficiency band by the square root of 3.3 (about 1.82), and moves explicit race-time chances toward 50%. The 19 of 26 comes from the same runs that showed the bands too narrow, so it is not an independent check. Only logged forecasts scored against a later export can show whether the wider bands hold.
- Weekly chance of training, 184 weeks: the model's Brier score is 0.227, against 0.252 for the average so far, 0.241 for a straight line and 0.337 for last week. For the number of sessions a week, a straight line misses least (0.804 against the model's 0.856).
- Forward test: two forecasts are logged, one before widening and one after, and none is scored yet.

Forecast event semantics: explicit race-time goals use performance on the endpoint date; default races and marathon fallback decisions use plan-conditioned training-volume targets, not race-finish success. Curves describe the same event as their headline. Undated markers identify the first sampled point at or above 50%, not attainment by that week. Historical performance trends do not account for future prescribed training. Calisthenics compress historical gaps beyond 14 days to 14 days in the fit; displayed dates remain calendar dates. See `docs/superpowers/2026-10-21-forecast-evidence-verification.md` for checks and the unshipped research checklist.

## Local development

Use Node 22.13 or newer for the application. The test scripts use native TypeScript stripping and `node:sqlite`; Node 22.18 or newer is recommended for checks.

```sh
npm ci
# Create the local D1 database from drizzle/ and load the demo journal:
npx wrangler d1 migrations apply stride --local
npm run demo:seed
npx wrangler d1 execute stride --local --file dist/demo-seed.sql
npm run dev -- --hostname 127.0.0.1
```

`npm run dev` serves the app on port 5173. Sign in as the owner at `/owner?return_to=/`: under the development server, it hands over to a mock sign-in that makes `seedy@sites.test` the owner. The mock exists only in `vite dev`. `npm run build && npm start` serves the production build on port 8787 against the same local database, with no mock, so it shows the demo journal only. `npm run build` empties `dist/`, so run `npm run demo:seed` again after a build.

To enable the coach locally, copy `.env.example` to `.env` and set `GEMINI_API_KEY` and `OPAQUE_ID_SECRET`. Add `seedy@sites.test` to `OPERATOR_EMAILS` to see the AI usage panel. Never commit `.env`. Without a key, the journal remains usable and the coach reports that it is unavailable.

## Deploying

See [`docs/deploy.md`](docs/deploy.md): set up Cloudflare Access, copy its team domain and AUD into the `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` vars in `wrangler.jsonc`, set the secrets with `wrangler secret put` (`OPERATOR_EMAILS` and `OPAQUE_ID_SECRET` are required, `GEMINI_API_KEY` enables AI, `GEMINI_MODEL` is optional), run `npm run deploy`, seed the demo, and re-import the owner's journal.

## Verification

```sh
npm test
npm run typecheck
npm run lint
npm run eval:ai
npm run build
npm run analysis:check   # needs uv
npm run test:workflow
# Browser checks need Playwright available through module resolution, or:
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/browser.mjs
```

The workflow script only accepts loopback URLs and writes clearly named test fixtures to the local database. It does not delete existing data. CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs every command above except the workflow and browser checks on each push and pull request. Browser checks use installed Chrome. Unit/database tests use in-memory SQLite and never read production records. See `docs/superpowers/verification.md` for actual run results and remaining limitations.

## Backup and restoration

Download a JSON backup before destructive account actions. Keep it in storage you control because it contains sensitive training records. Restore previews are validated before commit. Invalid references, conflicting IDs and stale proposals must fail without partially changing data. Retain original source files alongside backups when external source evidence matters.

## Maintenance

Applied migrations are immutable. After a schema change, run `npm run db:generate` to add a new migration to `drizzle/`; `npm run deploy` applies it. Deploy only a built, tested commit.

Design: `docs/superpowers/specs/2026-09-16-personal-coach-design.md`.
Implementation plan: `docs/superpowers/plans/2026-09-16-personal-coach.md`.
Adaptive engine design and plan: `docs/superpowers/specs/2026-10-19-adaptive-coach-design.md`, `docs/superpowers/plans/2026-10-19-adaptive-engine.md`.
Progress and decisions: `docs/superpowers/progress.md`.
