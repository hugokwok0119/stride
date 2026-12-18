# Independent correctness and ponytail review

## Assessment

**Scoped backend/coach review:** Closed. All reported P1/P2 findings have regression coverage and the focused 38-test set passes. Publication still requires the lead's final full verification after the active frontend edit completes.

The owner predicates and composite foreign keys consistently scope journal reads and writes. Mutation receipts share a batch with domain writes, originals and revisions remain separate, proposal approval checks the latest plan version, coach requests have no mutation tools, and the current coach output contract labels answers as inference and restricts citations to supplied context IDs.

## Open findings

None in the scoped re-review.

## Findings fixed during review

- **P1, consent binding:** the coach UI previously consented to a preview but POST rebuilt and sent live context. `contextDigest` plus `contextAsOf` now binds POST to the preview and returns `409` after journal changes (`lib/coach.ts:24-34`, `app/api/coach/route.ts:45-84`).
- **P1, restore merge:** commit previously ignored a preview's “restore requires an empty journal” issue. Commit now rechecks emptiness and has an in-batch race guard (`lib/store.ts:253-261`).
- **P1, reload recovery:** a persisted `saving` draft reloaded without a Retry control and permanently blocked completion. `loadDrafts` now converts recovered pending/saving log entries to retryable errors while preserving the mutation ID (`lib/drafts.ts:61-83`).
- **P2, archive relationships:** preview previously accepted nested records whose parent IDs pointed elsewhere and sessions whose plan did not exist. Archive refinement now validates those relationships before commit (`lib/validation.ts:227-267`).
- **P2, backup completeness:** JSON export previously dropped saved coach prompts and responses. The archive now exports, validates, restores, and round-trips `coachResponses` (`lib/journal.ts:174-210`, `lib/store.ts:301-309`).
- **P2, coach-only restore guard:** restore emptiness checks initially omitted saved coach responses after they became archive content. `coach_responses` is now included in `JOURNAL_CONTENT_TABLES` (`lib/store.ts:47-51`).
- **P2, AI fact verification:** the API previously accepted a user-confirmed fact with `kind: "ai_inferred"`. Validation and coach selection now exclude that combination (`lib/validation.ts:44-53`, `lib/coach.ts:413-417`).
- **P2, profile option mismatch:** the profile UI previously offered “AI inferred” while submitting it as user-confirmed. That option has been removed from the confirmation picker (`app/components/journal-views.tsx:238`).
- **P2, comparable relevance:** logging one exercise previously removed older comparable sessions for every other unlogged prescribed exercise. Unlogged prescription labels now remain eligible comparable keys (`lib/coach.ts:441-463`).
- **P2, duplicate actual slots:** different mutation IDs previously created multiple current records for one set/round slot. Partial unique indexes now protect base slots and correction targets (`db/schema.ts:13-14`).
- **P2, duplicate archive identities:** preview previously accepted duplicate primary, version, slot, correction-target, and external dedupe keys that could only fail at commit. Archive refinement now rejects those duplicates before preview creation (`lib/validation.ts:228-253`).
- **P2, CSV completeness:** CSV initially contained only profile facts and session metadata. Export now routes through the complete record serializer in `lib/export.ts` (`lib/store.ts:311-312`).

## Ponytail review

The application imports 9 of the 61 bundled `components/ui` modules. The other generated modules total several thousand lines, but they belong to the supplied Sites starter. Per the repository instruction to preserve bundled starter assets and the instruction not to delete pre-existing dead code unless asked, this is optional cleanup and not a release blocker.

## Verification evidence

- Focused counterexamples were run with `node --experimental-strip-types --test /tmp/review-counterexamples.test.ts`.
- The archive relationship counterexamples initially passed, then failed at preview after the fix, confirming the guard became effective.
- Scoped closure command: `node --experimental-strip-types --test tests/journal.test.ts tests/store.test.ts tests/coach.test.ts tests/coach-consent.test.ts tests/drafts.test.ts tests/export.test.ts tests/http.test.ts`.
- Fresh result after `drizzle/0002_tearful_bromley.sql` landed: **38 passed, 0 failed**.
- The lead reported the full local authenticated API workflow passed. Repository-wide typecheck, lint, build, and browser verification remain the lead's final gate after the active frontend edit completes.
