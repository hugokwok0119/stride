# Backend implementation report

Task 1 implements the owner-scoped journal contract, strict request and archive validation, raw prepared D1 storage, and the authenticated journal route.

The store keeps immutable plan and original prescription snapshots, append-only session revisions and actual corrections, profile correction lineage, symptom lifecycle events, provenance, raw and normalized values, idempotent mutation receipts, and optimistic version claims. Domain writes and mutation receipts share one D1 batch. Composite owner foreign keys and checks are generated from `db/schema.ts`; Node SQLite tests execute the generated migrations rather than a separate fixture schema.

JSON backup and empty-journal restore round-trip nested revisions, sets, intervals, symptoms, and proposals. Import previews validate strict archives and deduplicate by record kind, source, and external ID. CSV output escapes spreadsheet formulas. Writes require authenticated same-origin JSON requests and use a streamed 2 MB request limit. Responses are private and non-cacheable.

Review regressions now cover restore previews whose target was already populated, data inserted between preview and commit, coach-only journals, mismatched nested session and symptom references, unresolved plan references, duplicate archive keys, AI-inferred claims presented as user-attributed, duplicate actual set and interval slots, correction branches, and same external IDs from distinct named sources. The restore emptiness guard runs inside the same batch as restored records and the mutation receipt. JSON archives include persisted coach prompts, answers, citations, consent context, and timestamps; schema version 1 archives without coach history remain valid and default to an empty history.

Verification commands:

```text
node --experimental-strip-types --test tests/journal.test.ts tests/store.test.ts tests/http.test.ts tests/coach.test.ts
npx tsc --noEmit
npx eslint lib/journal.ts lib/validation.ts lib/store.ts db/schema.ts app/api/journal/route.ts tests/journal.test.ts tests/store.test.ts --quiet
npm run db:generate
```

The import and restore operation uses one D1 batch for archive atomicity. D1 platform statement limits therefore bound the largest archive that can be committed in one request; no artificial record-count limit is imposed. Live D1 route behavior remains part of the lead's local authenticated workflow verification.
