# AI layer decisions

Date: 2026-11-01
Plan: `docs/superpowers/plans/2026-11-01-gemini-layer.md`
Spec: `docs/superpowers/specs/2026-10-19-adaptive-coach-design.md`

The AI layer moves the coach from OpenAI to Google Gemini and adds goal translation, "Explain this change", an Ops panel, an offline evaluation harness and pinned approved programs. Every non-AI feature keeps working when the daily cap is spent, the provider is down or no key is set. This file records each decision with the option chosen, the options rejected and the reason.

## Free-tier data terms: send less

The Gemini API terms (https://ai.google.dev/gemini-api/terms) say: "Do not submit sensitive, confidential, or personal information to the Unpaid Services." The same terms say Google uses content sent to the unpaid tier to improve its products.

Chosen by the owner on 2026-11-02: send less. The coach and "Explain this change" send only engine outputs and workout data.

- The coach context has no profile facts, measurement conflicts or symptoms. Workouts keep their ids, dates, sets, intervals, equipment and provenance source and kind, but drop their titles, revision reasons, every notes field, every timezone, and the provenance `sourceName` and `externalId` fields. A timezone names a place, a source name is text the owner can type, and an external id links to an account on another service. The active plan drops its name and its exercise notes. Workout titles and plan names are dropped because the owner can type them. Exercise names and interval labels stay, because the coach cannot reason about training without them.
- The coach instructions say symptoms, profile details and notes are deliberately not supplied, so the model must not assume there are none and should suggest a professional for any pain.
- A coach proposal keeps the plan's own exercise notes wherever the model leaves them empty, so approving a proposal never wipes notes the coach could not see.
- The explain context replaces every symptom name in planner reasons with "an open symptom", every program name with "your approved program", and every goal label with a label built from the goal's kind ("your marathon goal", "your half marathon goal", "your race goal", "your summit hike goal", "your pull-up goal", "your handstand goal", "your max reps goal", "your hold goal", "your weekly strength volume goal"). Forecast labels get the same generic label. Exercises in pinned sessions have their notes blanked, because those notes come from the approved program; the engine's own notes on other sessions stay. The engine and the on-screen plan still show the real names, labels and notes.
- One helper (`redactor` in `lib/redact.ts`) does every replacement in one pass, longest name first, in any case, and only on whole words, so a symptom called "leg" does not change "legs" or "legwork". It still changes "leg work", where "leg" is a whole word. Over-redaction only makes the text vaguer; it never sends a name.
- The coach's chat history (the last four saved questions and replies) passes through the same symptom redaction, because an older reply can name a symptom. The question being asked now is sent as typed, since the user wrote it for Gemini.
- Never sent: symptom names, notes the owner writes, workout titles, program and plan names, goal labels, revision reasons, profile facts, timezones, and the `sourceName` and `externalId` fields. Still sent: the question or goal text the user types, exercise names, interval labels, equipment, ids, dates and the engine's numbers.
- An imported workout's id is built from the source's activity id (`strava:<id>`, `hae:<id>`), and a public Strava activity id leads to the athlete's name and route. The coach context replaces each such id, and every id built from it such as `<id>:actual`, with `workout-` and the first 10 hex characters of a hash of the real id, in every string including chat history. The hash is stable, so a citation saved on one turn names the same alias on the next, and the consent preview resolves citations against the aliased context. The hash is HMAC-SHA256 keyed with the `OPAQUE_ID_SECRET` Worker secret (`createHmac` from `node:crypto`, which keeps `buildCoachContext` synchronous), so nobody without the secret can test candidate activity ids against an alias. Without the secret the coach routes answer 503 `not_configured`. Rotating the secret changes every alias, so citations saved before the rotation no longer match. "Explain this change" sends the fixed session id "latest" in place of the real one.
- The consent preview shows the context exactly as it is sent. The coach cache key is `"v4"` and the explain cache key was `"v5"` (now `"v6"`, see number grounding), since both context shapes changed again when names, labels, notes, timezones, external id fields and imported ids were removed.

Goal suggestions still send the goal text the user types, after its own consent, because translating that text is the whole feature. The chat window still carries the user's last four questions and the coach's replies, with symptom names replaced.

Rejected:

1. A paid key, which falls under the separate terms for paid services. It adds a running cost to a single-owner app that was built to stay inside the free tier.
2. Full context with the plain consent text that shipped first. Consent text does not change what the terms ask, and symptoms are health data.

## Pre-assembled context instead of tool calling

Chosen: the server builds the whole prompt before the call (engine outputs, the plan diff, bounded recent history) and Gemini answers in one request with a JSON schema.

Rejected: letting Gemini call tools to fetch journal data. A tool round trip is a second model call, and every call counts against the cap of 10 a day, so one question could cost two or three slots. Tool calling also lets the model choose what it reads, which makes the consent preview incomplete. With pre-assembled context, the preview the user approves is exactly what is sent.

## Global cap in D1 with reserve-before-call

Chosen: a hard cap of 10 Gemini calls per UTC day across all users (`DAILY_AI_LIMIT` in `lib/ai-budget.ts`). A slot is reserved with one conditional `INSERT ... SELECT ... WHERE count < limit` before the network call, and the outcome, model, tokens and latency are logged after it. A failed or rejected call still spends its slot. A call stays counted on the day it was reserved if the UTC day rolls over mid-call.

Rejected: a per-user hourly limit (the old OpenAI coach had one), because it bounds nothing when there are several users; a read-then-write count, because two requests can both see 9 and both take the 10th slot; a counter in memory or KV, because Workers do not share memory and KV is eventually consistent. D1 gives one atomic statement, which is enough at this scale.

Related rulings:

- `thinkingConfig.thinkingLevel` is sent as `"LOW"`. Gemini docs say thought tokens count against `maxOutputTokens`, and a truncated reply wastes one of 10 daily slots. If this is wrong, replies stay short and the cap can be raised later.
- Logged output tokens are `candidatesTokenCount + thoughtsTokenCount`, so the call log matches billed output.
- `npm run eval:ai -- --live` runs from Node, which cannot reach the Worker's D1. It goes through the same `callWithBudget` against a local file (`.wrangler/ai-eval.sqlite`), so it is bounded at 10 a day per machine. That local ledger is separate from the deployed cap.

## Cache by context digest

Chosen: replies are cached in `ai_cache` under a SHA-256 key of the purpose, a version (`"v4"` for the coach since its context dropped timezones, source fields, symptom names in chat history and imported ids, `"v5"` for explain since program names, goal labels, program notes and the real session id were hidden, then `"v6"` since the number check became unit-aware) and the inputs: the coach uses the consented context digest and the question, explain uses the server-built context, goal translation uses the phrase and date. A cache hit never spends a slot.

Rejected: no cache, because a reload or a repeated question would spend a slot; caching by question text alone, because the same question on new training data needs a new answer. The schema version part exists so a change to a reply schema cannot leave old cached replies that fail validation forever.

## Templates before any API call

Chosen: goal text that matches a built-in template (marathon, half marathon, summit hike, pull-ups, handstand, weekly strength volume) is translated locally and never reaches Gemini. Only unmatched phrases spend a slot, and the user confirms every draft objective before it is saved. A date the user enters overrides a date Gemini returns.

Rejected: sending every goal to Gemini. It spends slots on the common cases and makes the common cases depend on an outside service.

Goals Gemini translates for an exercise the engine has no model for (anything other than pull-ups and handstand holds) show "No forecast model for <exercise> yet." instead of a probability. The spec requires honest forecasts, and a number from the wrong model is worse than none.

## Number grounding instead of a second judging call

Chosen: "Explain this change" rejects any explanation that contains a number the engine did not produce (`ungroundedNumbers` in `lib/explain.ts`). Rounding is allowed: "about 45 km" passes for 44.6, while an invented "50 km" fails and is shown as rejected. The prompt asks Gemini to write every number as digits so the check can see it. Digits inside id fields (`id`, `sessionId`, `planVersionId`) never count as engine numbers.

Rejected: a second Gemini call that judges faithfulness. It doubles the cost of every explanation against the cap, and a model judging a model is weaker evidence than a deterministic check.

Added 2026-12-17: the check is unit-aware. Each engine number keeps its unit, and it only supports numbers of the same quantity, converted between units where needed (75 minutes supports "1.25 hours", not "75 sets"). This fixed the evaluation's two known failures, `pull-unit-swap` and `run-invented-time`.

Known limit: a number written without a unit matches an engine number of any quantity, and an engine reason that gives a number without a unit ("3 sessions") supports that figure in any unit. The second case carries a `shortcut:` comment in the code.

The explain flow mirrors the coach consent flow: a GET returns the context preview, its digest and the time it was built; the POST sends back the digest, that time, the user's local date and consent. The server rebuilds the context and returns 409 if the digest differs, so the browser never supplies the numbers. The local date keeps the explanation on the same plan days the screen shows.

## Deletion removes AI-derived text

Chosen: deleting a journal also deletes every row of `ai_cache` and clears `owner_id` on that owner's `ai_calls` rows. Cache rows have no owner and may hold text derived from health data, so a user-requested deletion must not keep them.

Rejected: keeping the cache. The cost is that other users lose cached answers and spend new slots.

## Pinned approved programs

Chosen: an approved program pins its prescription, not its date. The planner still owns dates and may move a pinned session around fatigue and long-run spacing, but never changes its exercises or sets. The plan diff never reports a pinned session as easier or harder, and a new approval shows as "updated by your approval".

Rejected: pinning dates as well. Approved programs carry no dates, and frozen dates would block re-planning around fatigue.

Safety rules still win. An open leg symptom, or a week with no fitting leg day, replaces a pinned leg session with the engine's upper-body session. A load cut or taper shortens the displayed minutes of a pinned session but never its sets.

## Evaluation harness

`npm run eval:ai` scores goal translation and explanation faithfulness from recorded replies in `tests/fixtures/ai-eval/`. The current score is goals 20/20 and explanations 10/10.

## Known limits

- The recorded eval replies are hand-written. They test the parsing and grounding code, not Gemini. Real scores need an approved live run.
- No live Gemini call has been made. The request fields (`responseJsonSchema`, `thinkingLevel: "LOW"`, the JSON Schema keywords used) are checked against Google's docs only.
- Grounding cannot check a number that has no unit (see above).
- The Ops route (`/api/ai/ops`) answers only emails listed in the `OPERATOR_EMAILS` secret (comma-separated, case-insensitive). Everyone else gets 404 and the Ops panel stays hidden. An unset list means nobody sees it.
- Migration `drizzle/0003_*.sql` must be applied to every database, not only where the AI routes run: deleting all data clears `ai_cache` and unlinks `ai_calls`, and fails without those tables.
