# Journal editing and deletion verification

Date: 2026-10-21
Branch: `codex/forecast-evidence`
Implementation baseline: `4482ee9`

## Result

The journal now offers Edit and Save changes for logged sets, intervals, and profile details. Confirmed deletion is available for one logged set, one interval round, every logged set of an exercise, a profile detail, or a workout. Completed workouts expose these actions in their expanded Plan card. Removing exercise logs retains the prescription, and removing a workout retains its saved program.

Profile entry now explains its purpose and uses labelled text, number, day, or weight-unit controls. Known prose fields have no unit input. Numeric fields show their fixed units in their labels. Field changes and cancellation reset the editor. Unknown scalar imports preserve their value type; structured goals route to Forecast and have no scalar editor. Bracketed prose remains editable.

Deletion uses existing owner-scoped D1 batches and mutation receipts. A recursive query removes both ancestors and descendants of the selected correction. It resolves the lineage in the atomic batch, including an edit arriving after preparation. A transactional guard stops an edit whose target was deleted, or a profile correction whose target was already superseded. No migration or dependency was added.

Failed requests retain form state. Unchanged retries retain the complete original mutation request. A changed unresolved profile retry retains its fact ID, preventing duplicate facts after a lost successful response and showing reload guidance when necessary. Cancel and a new edit reset request identity. Deleting an active workout closes Today and clears only that workout's recovery drafts from the current browser.

## Verification evidence

- `node --experimental-strip-types --test tests/journal.test.ts tests/store.test.ts`: 35 passed, zero failed. Log: `/private/tmp/journal-focused-final.log`.
- `node --experimental-strip-types --test --test-concurrency=1 tests/*.test.ts`: 246 passed, zero failed or skipped. Log: `/private/tmp/journal-final-test.log`.
- `npm run typecheck`: exit 0. Log: `/private/tmp/journal-final-typecheck.log`.
- `npm run lint`: exit 0. Log: `/private/tmp/journal-final-lint.log`.
- `npm run build`: exit 0. Log: `/private/tmp/journal-final-build.log`. Vinext prints its existing static route-classification notice.
- `JOURNAL_QA_DISPOSABLE=1 TEST_BASE_URL=http://127.0.0.1:5188 PLAYWRIGHT_MODULE=<playwright>/index.mjs node tests/journal-edit-browser.mjs`: passed. Log: `/private/tmp/journal-browser-final.log`.
- `TEST_BASE_URL=http://127.0.0.1:5188 PLAYWRIGHT_MODULE=<playwright>/index.mjs node tests/browser.mjs`: passed. Log: `/private/tmp/journal-browser-legacy.log`.
- `git diff --check`: passed.

The focused store tests exercise strict deletion validation, owner and session isolation, ancestors and descendants, unaffected siblings, idempotent replay, session cascade behavior, saved-program preservation, both edit/delete race orders, stale profile corrections, and changed profile retry conflict feedback. Relevant tests were observed failing before implementation.

The focused browser script covers field transitions, cancellation, lost successful responses for profile saves/deletion and actual-set edits, changed-input retry protection, cancelled request identity, stale correction rejection, bracketed prose, structured goals, individual and whole-exercise deletions, logging after a middle-set deletion, deletion after completion, active-workout draft isolation, persistence after reload, and browser runtime errors. It requires an explicitly disposable empty journal and cleans only its submitted fixture IDs. The existing browser script gives its workout the natural name `Evening strength session` and cleans its explicitly submitted workout and goal IDs; its known Strava import fixtures remain in the disposable database.

Screenshots are `outputs/qa/journal-profile-390.png` and `outputs/qa/journal-profile-1440.png`. Geometry assertions check full control width, matching left and right track edges, desktop row alignment, and horizontal overflow. The controller inspected both recaptured screenshots and reported no remaining visual blocker.

Independent review feedback was addressed with regression coverage for lost-response retries, new request identity after Cancel, stale profile branches, prose mistaken for structured data, and form track alignment. The controller reported final source review approval before commit authorization.

## Limits and handoff

The unchanged 400 ms engine check measured 292 ms in the full serial run, with `CI_SLOW` unset. Earlier default-concurrency failures remain documented in `docs/superpowers/2026-10-21-forecast-evidence-verification.md`. This UI change does not resolve that performance limitation, and no timing threshold was weakened or disabled.

Automatic approval review rejected a proposed legacy cleanup based on journal snapshot differences because it could delete concurrent records. That proposal did not execute. The implemented cleanup uses only IDs explicitly submitted by the browser run.

Controller follow-up remains pending: refresh port 5187 and delete only its known `Browser recovery check` fixture. All automated mutations ran against the separate disposable port 5188. No deployment or merge was performed. User-owned `docs/research/` remains unstaged.

Existing shortcut debt was enumerated without modification: `lib/engine/activities.ts:51` uses an unweighted mean of interval heart-rate averages until multi-interval heart-rate logging appears; `lib/engine/kalman.ts:19` uses its documented approximate noise terms until the Plan 3 model needs exact damped terms. This task adds no shortcut marker.

## Controller completion

Implementation committed as `bfaff59`. The controller inspected source changes, final test/build logs, both browser-suite logs, and the final 390px and 1440px screenshots. Independent backend and final connected-source reviews approved the change after retry identity, stale correction, bracketed prose and alignment findings were repaired.

The local preview at `http://127.0.0.1:5187/` received all seven changed application and library files, byte-verified against the repository. One unchanged session with the exact title `Browser recovery check` and provenance source name `Browser QA` was removed using the journal API after a local snapshot was saved. An equality comparison verified that all other sessions, profile facts, plans, symptoms and proposals remained unchanged. The first cleanup read received 401 from Python's cookie handling and made no mutation; the existing authenticated curl session completed the operation successfully.

The controller opened the refreshed Plan and Profile screens: the test card was absent, Edit/Delete controls were present, structured goals offered Manage in Forecast, and selecting Training days a week showed its numeric value control without an unrelated unit box. Shared-preview data was not used for automated deletion regression tests.

No production deployment or merge was performed. Deletion is irreversible through the normal UI and requires a confirmation that states this, including removal of edit history. The earlier default-concurrency performance limitation remains outside this task; the final serial run passed its unchanged threshold.
