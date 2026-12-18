# Read-only coach implementation report

## Scope

Task 3 implements owner-scoped context selection and a server-only OpenAI Responses request. The coach can save a pending plan proposal, but it cannot mutate a plan. Proposal approval remains a separate journal action with an expected-version check.

## Context contract

The context builder includes current user-confirmed profile facts, source-labelled measurement conflicts, the latest version of the current plan, the live session, up to 20 completed workouts from the prior 14 days, every unresolved symptom, up to five older comparable workouts, deterministic 6-week and 12-week aggregates, and the last four saved coach exchanges.

Comparable workouts match normalized exercise name and equipment, or interval label and equipment. They do not assume exercise UUIDs are shared across independently created sessions. Aggregate calculations use only correction-chain leaves. Weight volume requires a known unit and remains split by `per_hand`, `total`, or unspecified load basis. Coverage counts expose missing reps, weight, units, load basis, duration, distance, and heart rate indirectly through total and populated counts.

Unresolved symptoms are never silently truncated. If symptom history or the final context exceeds the configured byte limit, the request is rejected. Other bounded collections report omitted counts. Previous coach messages are context only and cannot be cited as source records.

## API and safety controls

`GET /api/coach?sessionId=...` returns `{ context, configured }`. `POST /api/coach` requires authentication, an exact same-origin `Origin`, JSON content, an 8 KiB request limit, a message of at most 4,000 characters, and `consent: true`.

The route enforces a persisted 10-successful-responses-per-hour owner limit. It reads `OPENAI_API_KEY` and optional `OPENAI_MODEL` only from the Worker environment. Missing credentials return `503`; no simulated response is produced.

The OpenAI request uses `store:false`, disabled automatic truncation, a 20-second timeout that remains active through response-body parsing, and a strict JSON schema. The fixed developer instruction treats journal and user text as untrusted data, prohibits diagnosis and medical clearance, requires source IDs, and limits plan changes to pending proposals. Returned citations must exist in the supplied context. A proposal must target the active plan ID and version before it is persisted.

Provider refusals, incomplete responses, malformed JSON, invalid schemas, unknown citations, stale proposals, timeouts, and provider errors return explicit non-success responses. Transport details are not returned to the caller.

## Official API verification

The official [GPT-5.6 Sol model page](https://developers.openai.com/api/docs/models/gpt-5.6-sol) lists `v1/responses` and Structured Outputs as supported. The official [Responses reference](https://developers.openai.com/api/reference/cli/resources/responses/methods/create) documents `store`, strict structured text output, response statuses, `max_output_tokens`, and disabled truncation behavior.

## Verification

- `node --test --experimental-strip-types tests/coach.test.ts`: 8 passed, 0 failed.
- `node --test --experimental-strip-types tests/*.test.ts`: 26 passed, 0 failed.
- `npx eslint lib/coach.ts app/api/coach/route.ts tests/coach.test.ts`: passed with no warnings.
- `npx tsc --noEmit`: passed.

No live OpenAI request was run because no API key is configured in this workspace.
