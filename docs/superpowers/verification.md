# Verification record

Date: 2026-09-20. Product: Stride personal coaching journal.

## Verified before publication

| Check | Result |
| --- | --- |
| `npm test` | 39 passed, 0 failed. Covers validation, provenance, owner isolation, correction history, atomic mutations, stale approvals, archive round trips, draft recovery and mocked Responses behavior. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed with no warnings or errors. |
| Sites production build | Passed all five stages. |
| `node tests/workflow.mjs` against local D1 | Passed authentication, cross-origin protection, profile and actual corrections, immutable plan/session revisions, stale writes, idempotent logs, intervals, completion, old symptoms, AI consent/unavailable handling, JSON/CSV export, restore rejection, manual import and duplicate prevention. |
| `node tests/browser.mjs` using installed Chrome | Passed unsubmitted-input recovery, failed-save/reload/retry, exact saved values, pending completion protection, Today/History/Coach/Profile navigation, mobile/desktop overflow and runtime errors. |
| Visual review | Inspected mobile and desktop Today screenshots. |
| Independent review | Overall review findings resolved; final restore guard review passed correctness, specification and simplicity without findings. |
| Sites access | Owner-only custom access confirmed; no groups or external visitors. |

## Restore defect and resolution

The real D1 runtime rejected the six-term UNION ALL existence query with `D1_ERROR: too many terms in compound SELECT: SQLITE_ERROR`. A shared OR of owner-scoped EXISTS predicates now serves preview, commit recheck and the atomic restore guard. The failing real-D1 workflow passed after the fix. The database guard remains inside the write batch.

## Environment and limits

Verification used a source copy at `/private/tmp/stride-local-verification` after iCloud file reads stalled in the original Documents checkout. The production archive contains built application output and migrations, never the local database or test fixtures. Source copies are compared before packaging.

No OpenAI API key is configured. Provider behavior was tested with mocked Responses results; no successful live provider call is claimed. The app exposes its unavailable state and retains journal functionality. HealthKit remains deferred. User-reported confirmation is distinct from clinician-confirmed information, and no athlete facts are seeded.

## Publication

Sites reported terminal `succeeded` on 2026-09-20 at 08:48:25 UTC.

- Production URL: the owner's private Sites address (omitted from the public repository).
- Access: private, owner-only; deployment used the enforcing private operation.
- Published source: `bdf6daaf2c0d1792aa414b2c98b3fd84139b2e4c`.
- Saved version: version 1. The project, version and deployment ids are omitted.
- Archive SHA-256: `a8905584bf023f5f4090e1ed23d2b26214947dcea3e75693be77359edbffaa00`.
- Validated built entrypoint, all three migrations, and exclusion of local database, secrets and temporary copy files.

The exact published source was pushed before saving. This post-publication documentation update does not change the application. The live URL was opened for the owner; automated workflow checks ran locally, not against production data.
