# Restore guard production-fix review

## Verdict

**Spec:** Pass. The fix replaces the six-term compound `SELECT` with six `EXISTS` predicates joined by `OR`, preserving the meaning of “this owner has journal content” while avoiding D1's compound-select limit (`lib/store.ts:47-51`).

**Correctness:** Pass. Each predicate retains `owner_id = ?`; both call sites bind one copy of the same `ownerId` for each table, in the same array order. The `OR` chain is the complete `WHERE` expression, so no outer parentheses are missing. `hasJournalContent` returns one row when any predicate is true and no row otherwise. The in-batch guard uses the same predicate: existing content makes `INSERT ... SELECT` attempt a `NULL` write to the non-null `version_claims.expected_version` column, aborting the batch; an empty journal emits no guard row and allows the restore. The guard remains first in the statement list, and the existing error translation still maps that constraint failure to `JournalConflictError` (`lib/store.ts:113-120,253-280`; `db/schema.ts:20`). Owner scope is unchanged.

**Simplicity:** Pass. One static table list generates one shared predicate for the preview check, commit recheck, and atomic batch guard. No additional abstraction or dependency is warranted.

## Findings

None in this scoped fix. The reported authenticated D1 workflow and 39-test run passed after the change; this review did not rerun the suite, per scope.
