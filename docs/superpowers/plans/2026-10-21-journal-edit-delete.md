# Journal editing and deletion implementation plan

> Use superpowers:subagent-driven-development with test-driven-development and verification-before-completion.

**Goal:** Implement the user's requested Edit wording, deletion of logged exercises and profile facts, and understandable, aligned profile entry controls.
**Architecture:** Reuse owner-scoped journal mutations, existing correction lineage, existing dialogs and design styles. Deletion removes a selected record's entire correction lineage to prevent revival. No new dependency or schema change is expected.
**Tech stack:** TypeScript, React, D1 SQLite, Node tests.
**Design:** The request directly specifies this small change. Profile detail controls must reflect field type and units, explain why information is stored, and remain aligned on desktop/mobile. Use existing design with UI Pro Max form/accessibility guidance. Internal structured goal facts must not be edited as free-text profile values.

## Scope and decisions

- Replace visible Correct/Save correction with Edit/Save changes for actual sets, intervals and profile details; internal correction lineage remains.
- Add confirmed deletion for logged sets, intervals, an exercise's logged entries, and profile facts. A workout-level delete is useful for removing an accidentally logged workout; retain planned program prescriptions. Deletion of a log must not remove unrelated logs or other owners' records.
- New journal actions: deleteProfileFact {factId}, deleteSet {sessionId,setId}, deleteInterval {sessionId,intervalId}, deleteExerciseLogs {sessionId,exerciseId}, deleteSession {sessionId}; all include mutationId and existing owner scoping. Use existing transaction and idempotency layer. Missing/cross-owner IDs fail safely. Remove all connected correction versions for a deleted entry.
- Add profile detail heading and brief purpose text; field-specific labels and numeric/select/text inputs, fixed or absent units where appropriate. Changing selected field resets value/unit/edit target; editing uses compatible value controls and Cancel. Preserve server validation and clinician-attribution requirements. Unknown imported scalar fields can retain their own labelled editor, structured facts cannot be coerced to strings.
- Keep successful save/delete feedback; failures retain edit state and are retryable. Use confirmation dialogs for destructive actions. Do not add arbitrary profile fields or redesign navigation.
- Browser recovery check is a synthetic fixture from tests/browser.mjs. Rename visible QA workout to a natural demo name; remove only the known test fixture in the disposable preview, never personal data. Controller owns preview cleanup.

## Review focus

Deletion cannot resurrect prior values; cross-owner and cross-session requests cannot delete; retry cannot duplicate actions; failed save cannot clear form; structured goals cannot be corrupted; deletion updates forecast inputs; mobile controls stay labelled/aligned; other records survive.

## Task: edit/delete flows

- [x] Add failing validation/store tests for all new actions, owner/session isolation, correction chain deletion, idempotent retry and unaffected siblings.
- [x] Implement action types, strict validation and atomic owner-scoped deletions in lib/journal.ts, lib/validation.ts, lib/store.ts using existing patterns.
- [x] Add UI controls in app/components/journal-views.tsx and minimal style adjustments in app/globals.css. Reuse AlertDialog/Button/Field; ensure deletion success refreshes and closes stale session view safely.
- [x] Add focused browser regression script for edit wording, profile input transitions, cancellation, deletion after editing, and saved entries disappearing after reload; verify profile layout at mobile/desktop widths.
- [x] Run focused tests, full suite serially, typecheck, lint, build. Report prior 400ms timing gate separately; never relax it.
- [x] Fresh independent code/complexity review; controller runs disposable browser QA and inspects screenshots.
- [x] Commit only task files, record checks, refresh shared preview. Leave docs/research unstaged. No deployment or merge.

## Execution constraints

Continue on codex/forecast-evidence because this is the user's follow-up to its preview. Baseline4482ee9. Only local origin remote, no GitHub issue sync. Existing user authorization and prior agent execution choice cover this requested change. Only disposable QA data may be mutated by automated checks. Existing real journal must remain untouched.

## Execution status

Implementation, focused browser checks, both viewport screenshots, the full serial test suite, typecheck, lint, build, and independent review are complete. The unchanged timing check measured 292 ms in this serial run. Earlier default-concurrency timing failures remain documented in `docs/superpowers/2026-10-21-forecast-evidence-verification.md`; this change does not address that performance limitation.

Controller refreshed the shared preview at port 5187 and removed only its unchanged `Browser recovery check` fixture. A before/after API comparison verified that every other session, profile fact, plan, symptom and proposal was preserved. Automated browser mutations used the separate disposable QA database at port 5188. Personal journal data was not used by the checks.
