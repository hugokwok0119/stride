# Personal Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Publish a private, trustworthy workout journal with reliable mobile logging and an approval-gated read-only AI coach.

**Architecture:** Vinext React client, same-origin Worker API and D1 authoritative persistence. Owner-scoped records separate prescription, revisions and actuals; recoverable browser drafts are temporary.

**Tech Stack:** Existing React 19, TypeScript, Zod, Drizzle migrations, D1, Node test runner and Sites hosting.

**Spec:** docs/superpowers/specs/2026-09-16-personal-coach-design.md

## Global Constraints
- No invented athlete facts; user-confirmed is not clinician-confirmed.
- Immutable originals and correction lineage; missing data remains null.
- Every database operation is owner scoped and every write validated.
- All mutations use same-origin API requests; proposal approval checks current versions.
- Server-only secrets and explicit AI consent; logging works without AI.
- Private publication only. HealthKit deferred.
- No GitHub remote was supplied; inspect remotes before applying issue-workflow. Sites source history remains the publication source of truth.

## Task 1: Database journal and domain contract
**Owner:** backend specialist. **Files:** `lib/journal.ts`, `lib/validation.ts`, `lib/store.ts`, `db/schema.ts`, `app/api/journal/route.ts`, `tests/journal.test.ts`, `tests/store.test.ts`.
- [x] Define shared types and strict validation first, then announce the contract to other workers.
- [x] Write failing tests for owner isolation, immutable originals/revisions, idempotency, missingness, unit conversion, correction lineage, duplicate import and stale approvals.
- [x] Implement prepared owner-scoped queries with transactional D1 batches and database constraints.
- [x] Implement bootstrap, profile confirmation/correction, plan snapshots, session creation/revision, set/interval log, completion, symptom events, import preview/commit, export/restore and deletion.
- [x] Run tests, type checks, generate and inspect migrations. Report exact checks and limitations.

## Task 2: Mobile journal interface
**Owner:** frontend specialist. **Files:** `app/page.tsx`, `app/journal-client.tsx`, `app/globals.css`, `app/layout.tsx`, `public/favicon.svg`, `lib/drafts.ts`, `tests/drafts.test.ts`.
- [x] Build a coherent Today slice and shared theme first; tell lead when preview-ready.
- [x] Implement Today, History, Coach and Profile views, original/live/actual comparison, set and interval entry, and large controls.
- [x] Write failing draft tests; preserve pending writes on refresh, distinguish saved/pending/error, retry same mutation ID, block completion while pending.
- [x] Add profile confirmation and correction history, symptom lifecycle, workout creation, plan reuse, import preview, downloads and confirmed restore/deletion.
- [x] Add Coach context preview, opt-in AI send and before/after proposal approval. Never report simulated answers as AI output.
- [x] Complete final mobile (390px) and desktop (1440px) Chrome verification, including draft recovery and retry.

## Task 3: Read-only coach and context evaluation
**Owner:** lead plus bounded specialist review. **Files:** `lib/coach.ts`, `app/api/coach/route.ts`, `tests/coach.test.ts`, `cloudflare-env.d.ts`.
- [x] Test relevance selection with unresolved symptoms older than 14 days, older comparable workouts, conflicting measurement sources and deterministic 6-12-week aggregate coverage.
- [x] Implement bounded context and explicit consent; keep raw user text out of system instructions.
- [x] Implement server-only Responses request with strict output schema, `store:false`, timeout and honest unavailable state when key missing.
- [x] Validate citations and proposals against supplied record IDs and current versions. Persist only proposal records; approvals are a separate human route.
- [x] Test malformed/refusal/incomplete/provider-error outcomes; verify logging independence.

## Task 4: Integration, review and publication
**Owner:** lead and QA specialist. **Files:** `tests/workflow.mjs`, `README.md`, `docs/superpowers/verification.md`.
- [x] Run full domain/database checks, typecheck, lint and production build.
- [x] Run actual application workflow through authenticated local API/browser, including reload recovery, duplicate retries, export/restore, user isolation and stale proposal rejection.
- [x] Review correctness and simplicity; resolve findings and rerun relevant checks.
- [x] Inspect generated migrations and verify source contains no secrets or fixture athlete data.
- [x] Commit, push exact source, save and deploy private version through Sites. Verify terminal deployment status and hosted access boundary.
- [x] Record tests, limitations, deployment URL and any credential blocker. Do not claim live AI worked without a successful live call.

## Execution ledger
- Workspace began empty with an unborn `main`; created `codex/personal-coach` in the provided dedicated project directory. No extra worktree needed for competing work.
- User authorizes specialized implementation agents and publication; lead retains all Sites lifecycle operations.
- Initial architecture review dispatched to Sol/high.
