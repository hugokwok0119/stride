# Public Release Implementation Plan (plan 4 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Status:** done 2026-12-18. Deployed to https://stride.hugohhkwok.workers.dev and published as github.com/hugokwok0119/stride (one fresh commit). Execution mode: subagent-driven.

**Goal:** Move Stride from OpenAI Sites to Hugo's own Cloudflare account, with owner sign-in that cannot be forged, a read-only public demo on synthetic data, CI, and a fresh public repository.

**Architecture:** Owner identity comes from a Cloudflare Access JWT that the app verifies itself, and only emails in `OPERATOR_EMAILS` count as the owner. Anyone else is a visitor and reads a fixed demo journal stored under the owner id `demo`. Every write and every Gemini call still needs the owner. The build keeps Vinext and the Cloudflare Vite plugin. A committed Wrangler config names the real D1 database, and `npm run deploy` builds, migrates and deploys.

**Tech Stack:** Vinext 1.0.0-beta.5, Vite 8, Wrangler 4.92, D1, drizzle migrations, WebCrypto (RS256 verification), `node:crypto` HMAC under `nodejs_compat`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-10-19-adaptive-coach-design.md`, sections "Anti-goals", "Constraints", "7. Access", portfolio items 3, 7 and 8, and Goals 5 and 6.

## Owner decisions (2026-12-18)

- Outward steps approved: create the public repository `hugokwok0119/stride` with a fresh history, and deploy to Cloudflare, including remote D1 migrations. The live Gemini eval is skipped (no key in `.env`).
- `/api/ai/ops` is restricted with an `OPERATOR_EMAILS` allowlist; others get 404.
- The public repository carries synthetic data only, with no sample of real activities.
- The executor may generate `OPAQUE_ID_SECRET` with openssl and pipe it into `wrangler secret put` without printing it, and may set `OPERATOR_EMAILS` to the owner's account emails.
- Plan 4 may be written and executed without a further approval gate.

## Decisions made in this plan (owner may revisit)

- **Owner sign-in is Cloudflare Access, verified in the app.** The spec picked Access. The Wrangler login has no Access scope, so Hugo creates the Access application in the dashboard. Until `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set, nobody is the owner: the app fails closed and shows only the demo.
- **`oai-authenticated-user-*` headers are trusted only in `vite dev`.** On a plain Worker, any client can send them.
- **The demo is read-only.** It is a journal stored under owner id `demo`, seeded from a deterministic synthetic archive. In-browser editing for visitors and the visitor coach chat with a per-visitor limit are deferred to a later plan.
- **Deferred:** the D1 forecast log and live accuracy chart (spec item 11), branch protection, and the live Gemini eval.

## Global Constraints

- Gemini is capped at 10 calls per day in total (`DAILY_AI_LIMIT`). No change here may add a path that calls Gemini without the owner.
- "Personal data in the public repo or demo: GPS tracks, start locations, names, email, device IDs, body measurements" is an anti-goal. Private symptoms never appear in the repository.
- "An interviewer can ... reach Hugo's write endpoints" is an anti-goal: every POST needs the owner.
- No new npm dependency. Use WebCrypto and `node:crypto`.
- Applied migrations stay immutable; new tables come as new migrations.
- Existing guarantees stay: owner-scoped queries, same-origin check on writes, `cache-control: private, no-store` on owner data.
- Secrets (`OPAQUE_ID_SECRET`, `OPERATOR_EMAILS`, `GEMINI_API_KEY`) never go in the repository or in logs.
- Ponytail full: smallest complete change; `shortcut: <limit>, <when to upgrade>` comments for known limits.

## Review Focus

1. A forged `oai-authenticated-user-email` or `Cf-Access-Authenticated-User-Email` header on the deployed Worker must not make the caller the owner. Test: `getOwner` returns null for those headers when not in dev.
2. A valid Access JWT for an email outside `OPERATOR_EMAILS` must not be the owner. Test in Task 3.
3. An expired JWT, a wrong `aud`, a wrong issuer, or a bad signature must return null rather than throw a 500. Tests in Task 3.
4. A visitor POST to `/api/journal`, `/api/coach`, `/api/ai/explain` or `/api/ai/goal` gets 401 and never reaches Gemini or D1 writes. Test in Task 4.
5. A missing `OPAQUE_ID_SECRET` must make the coach refuse to call Gemini (503) rather than fall back to a guessable alias. Test in Task 2.

---

### Task 0: Branch and baseline

- [ ] Branch `feat/public-release` from `codex/personal-coach`.
- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run eval:ai` and `npm run build`. Expected: all pass, eval 20/20 and 10/10.

### Task 1: Operator allowlist

**Files:** Create `lib/operators.ts`, test `tests/operators.test.ts`; modify `app/api/ai/ops/route.ts`.

**Interfaces:**
- Produces: `isOperator(email: string | null | undefined, list: string | undefined): boolean`. The list is comma-separated, trimmed, and compared case-insensitively. An empty or missing list means nobody.

- [ ] Test `isOperator`: `("a@x.com", "a@x.com, b@y.com")` is true; `("A@X.com", "a@x.com")` is true; `("c@z.com", "a@x.com")` is false; `("a@x.com", undefined)` is false; `("a@x.com", "")` is false; `(null, "a@x.com")` is false. Run it and watch it fail.
- [ ] Implement it, and run it to pass.
- [ ] In the ops route, return 404 `not_found` unless the owner (Task 3 replaces the user source; for now `getChatGPTUser`) is an operator per `env.OPERATOR_EMAILS`. Add `OPERATOR_EMAILS?: string` to `cloudflare-env.d.ts`. Hide `OpsPanel` when the fetch returns 404 (it already shows nothing on error; check that it stays silent).
- [ ] Commit `feat(ops): limit the AI usage panel to operators`.

### Task 2: Keyed workout aliases

**Files:** Modify `lib/coach.ts`, `app/api/coach/route.ts`, `cloudflare-env.d.ts`, `tests/coach.test.ts`.

**Interfaces:**
- Produces: `buildCoachContext(source, options)` takes a required `idKey: string` option. `opaqueId` becomes `workout-` plus the first 10 hex digits of `HMAC-SHA256(idKey, id)`, using `createHmac` from `node:crypto`, so it stays synchronous.

- [ ] Tests: the same id with the same key gives the same alias; the same id with two keys gives different aliases; the alias matches `/^workout-[0-9a-f]{10}$/`. Update the existing `buildCoachContext` calls in `tests/coach.test.ts` to pass `idKey: "test-key"`. Run and watch the new ones fail.
- [ ] Implement it. Remove the cyrb53 `shortcut:` comment, since its upgrade is now done.
- [ ] In `app/api/coach/route.ts`, read `env.OPAQUE_ID_SECRET`. If it is missing or blank, GET and POST return 503 `not_configured` "The AI coach is not configured." before building context. Add a route-level test if the route has one; otherwise test a small exported `coachIdKey(env): string | null` helper.
- [ ] Update `docs/decisions/2026-11-ai-layer.md` known limits: aliases are now keyed.
- [ ] Commit `fix(ai): key workout aliases with a server secret`.

### Task 3: Owner sign-in through Cloudflare Access

**Files:** Create `app/owner-auth.ts` (replaces `app/chatgpt-auth.ts`), `lib/access-jwt.ts`, `tests/access-jwt.test.ts`; modify every caller (`app/api/coach/route.ts`, `app/api/journal/route.ts`, `app/api/ai/{explain,goal,ops}/route.ts`), `app/journal-client.tsx` (sign-in and sign-out links), `cloudflare-env.d.ts`.

**Interfaces:**
- Produces `lib/access-jwt.ts`: `verifyAccessJwt(token: string, opts: { teamDomain: string; aud: string; now?: number; fetchKeys?: () => Promise<JsonWebKey[]> }): Promise<{ sub: string; email: string } | null>`. It checks the RS256 signature against the team's JWKS (`https://<teamDomain>/cdn-cgi/access/certs`, keys matched by `kid`, cached in module scope for 10 minutes), `aud` containing `opts.aud`, `iss === "https://" + teamDomain`, and `exp` in the future. Any failure returns null; it never throws.
- Produces `app/owner-auth.ts`: `type Owner = { userId: string; email: string; displayName: string }`, `getOwner(): Promise<Owner | null>`, `ownerSignInPath(returnTo)` and `ownerSignOutPath()`.
  - The token comes from the `cf-access-jwt-assertion` header, else the `CF_Authorization` cookie.
  - The owner must also pass `isOperator(email, env.OPERATOR_EMAILS)`.
  - `userId` is `access:<sub>`.
  - In `import.meta.env.DEV` only, the Sites dev mock headers (`oai-authenticated-user-*`) are accepted as before, so `npm run dev` keeps working.
  - Sign-in is `/owner?return_to=...`, a path Hugo protects with an Access application. The route redirects to a safe relative `return_to`. Keep `safeRelativeReturnPath`.
  - Sign-out is `/cdn-cgi/access/logout`.
- Env: `ACCESS_TEAM_DOMAIN?: string`, `ACCESS_AUD?: string`. Missing either means `getOwner` returns null.

- [ ] Tests for `verifyAccessJwt`, using a key pair generated in the test with `crypto.subtle.generateKey` (RSASSA-PKCS1-v1_5, SHA-256) and `fetchKeys` injected:
  - A valid token returns `{ sub, email }`.
  - A wrong `aud` gives null.
  - A wrong `iss` gives null.
  - An `exp` in the past gives null.
  - A tampered payload gives null.
  - A `kid` that is not in the keys gives null.
  - A malformed token (`"a.b"`, `""`) gives null.
  - `fetchKeys` rejecting gives null.

  Watch them fail.
- [ ] Implement `verifyAccessJwt`, and run the tests to pass.
- [ ] Implement `app/owner-auth.ts`, with the decision logic in a pure exported helper so it is testable without Next headers: `ownerFromRequest(headers: Headers, env: {...}, dev: boolean): Promise<Owner | null>`. Tests:
  - Forged `oai-authenticated-user-*` headers with `dev=false` give null.
  - Forged `cf-access-authenticated-user-email` gives null.
  - A valid JWT whose email is not in `OPERATOR_EMAILS` gives null.
  - A valid JWT with an allowed email returns the owner.
  - The same token works from the `CF_Authorization` cookie.
  - Missing `ACCESS_AUD` gives null.
- [ ] Add `app/owner/route.ts` (GET), which redirects to `safeRelativeReturnPath(return_to)`.
- [ ] Switch all callers to `getOwner`. Delete `app/chatgpt-auth.ts`. Change the sign-in button text to "Owner sign in".
- [ ] Commit `feat(auth): verify Cloudflare Access tokens for the owner`.

### Task 4: Read-only public demo

**Files:** Create `lib/demo.ts`, `scripts/demo-seed.mjs`, `tests/demo.test.ts`; modify `app/api/journal/route.ts`, `app/api/coach/route.ts` (GET), `app/api/ai/explain/route.ts` (GET), `app/journal-client.tsx`, `package.json`.

**Interfaces:**
- Produces: `DEMO_OWNER_ID = "demo"` and `demoArchive(now: Date): JournalArchive` in `lib/demo.ts`. It returns a deterministic synthetic athlete over the 16 weeks before `now`:
  - runs (2 a week, with gaps), one hike, calisthenics sessions with sets;
  - the five objective types from the spec (marathon, Fuji hike, pull-ups, handstand hold, overall strength);
  - one plan version;
  - no symptoms, no notes and no names.
- Produces: `npm run demo:seed`. It writes `dist/demo-seed.sql`, which deletes and re-inserts every row for owner `demo`. The SQL is built by importing `demoArchive` through the existing store into the `tests/test-d1.ts` SQLite shim and dumping the owner's rows.
- Behaviour:
  - GET `/api/journal` with no owner returns `{ ...bootstrapJournal(db, "demo"), demo: true }`; export is refused with 401.
  - GET coach and explain with no owner read the demo journal, but their budget shows `configured: false` for visitors.
  - Every POST without the owner stays 401.

- [ ] Tests:
  - `demoArchive` passes `parseJournalArchive`.
  - It has no `symptoms`, no free-text `notes`, and no `strava:` or `hae:` ids.
  - Two calls with the same `now` give equal output.
  - Importing it into the test D1 and calling `bootstrapJournal(db, "demo")` gives non-empty sessions and objectives.
  - The journal route helper returns 401 for a visitor POST.
- [ ] Implement `lib/demo.ts` and the seed script, and make the tests pass.
- [ ] In `journal-client.tsx`, when `demo` is true, show a banner: "Demo: a synthetic athlete, read-only. Owner sign in". Disable or hide the write controls. Writes that reach the server still get 401, so this is presentation only.
- [ ] Commit `feat(demo): serve a read-only synthetic journal to visitors`.

### Task 5: Cloudflare hosting, CI and README

**Files:**
- Create: `wrangler.jsonc`, `.github/workflows/ci.yml`, `docs/deploy.md`.
- Modify: `vite.config.ts`, `package.json`, `README.md`, `.env.example`.
- Remove: `.openai/hosting.json`, plus the Sites plugin if Task 3 left it unused outside dev. If dev still needs it, keep it and drop only its production role.

**Interfaces:**
- `wrangler.jsonc` holds:
  - name `stride`;
  - a D1 binding `DB` with `database_name: "stride"` and the `database_id` filled in by Task 7;
  - `migrations_dir: "drizzle"`;
  - `nodejs_compat`;
  - vars `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, empty until Hugo fills them.
- `vite.config.ts` reads its D1 binding from `wrangler.jsonc` rather than the placeholder.
- Scripts:
  - `npm run deploy` runs `npm run build && wrangler d1 migrations apply stride --remote && wrangler deploy --config dist/server/wrangler.json`.
  - `npm run demo:seed:remote` runs `wrangler d1 execute stride --remote --file dist/demo-seed.sql`.
- CI on push and pull request, with Node 22 and uv. It runs `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run eval:ai`, `npm run build` and `npm run analysis:check`.

- [ ] Confirm `npm run build` still passes and `dist/server/wrangler.json` carries the `stride` D1 binding.
- [ ] Write `docs/deploy.md`: create the Access application for the `/owner` path (or the whole hostname plus a bypass policy for everyone on the rest), copy the team domain and AUD into `wrangler.jsonc` vars, then `npm run deploy`. Also list the secrets, setting each with `wrangler secret put`.
- [ ] Rewrite the README opening for the public:
  - what Stride is;
  - the demo link (filled in by Task 7);
  - the proof points in the spec's order, each linked to its file;
  - honest limits (deferred items).
- [ ] Commit `build: deploy to Cloudflare Workers and run CI`.

### Task 6: Public scrub

**Files:** Docs and any tracked file that holds personal data.

- [ ] Run `git grep -n -i -E '@gmail|hugo\.hh|appgprj_|7971bd66|knee|foot|shoe|reaction|symptom|injur'`. Review every hit. In docs:
  - Remove the owner's private symptoms, emails, account ids, project ids, and single dated real activities.
  - Keep aggregate statistics only.
  - Code and tests that model symptoms generically stay.
- [ ] Check that `docs/research/` and any real-data analysis output are untracked or ignored. Check that `analysis/` holds synthetic outputs only.
- [ ] Commit `docs: remove personal details before the public release`.

### Task 7: Publish and deploy (executor, not a subagent)

- [ ] Review the whole branch, then fast-forward `codex/personal-coach`.
- [ ] Build the fresh public history:
  - Get the noreply email from `gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"'`.
  - Export the tree with `git archive`, then create one commit in a new repository in the scratchpad, authored with that noreply address.
  - Re-run the scrub grep on that tree before pushing.
- [ ] Run `gh repo create hugokwok0119/stride --public --source <scratch repo> --push`.
- [ ] Deploy:
  - Run `wrangler d1 create stride` and put its id in `wrangler.jsonc`.
  - Pipe `openssl rand -base64 32` into `wrangler secret put OPAQUE_ID_SECRET`, without printing it.
  - Set `wrangler secret put OPERATOR_EMAILS` with the owner's emails.
  - Run `npm run deploy`, then `npm run demo:seed && npm run demo:seed:remote`.
- [ ] Smoke test the workers.dev URL:
  - `/` loads the demo.
  - `GET /api/journal` returns `demo: true`.
  - `POST /api/journal` with the same origin returns 401.
  - `GET /api/ai/ops` returns 404.
  - A request with forged `oai-authenticated-user-email` gets demo data and 401 on POST.
- [ ] Put the URL in the README, and push the change to both repositories.

## Expected and maximum work

| Batch | Decision it serves | Result that changes the next step | Cheapest sufficient check |
|---|---|---|---|
| Tasks 1-2 | Close the two known release blockers | A failing test stops the batch | Unit tests |
| Task 3 | Owner cannot be forged | Any forged-header test passing as owner blocks deploy | Unit tests on `ownerFromRequest` |
| Task 4 | Visitors see a working app without data | A real-data leak in the demo blocks deploy | Archive content tests |
| Tasks 5-6 | Repository is safe and runnable in public | A scrub hit blocks publishing | Build plus grep |
| Task 7 | Live URL | A smoke-test failure means undeploy (`wrangler delete`) and report | curl |

| | Expected | Maximum |
|---|---|---|
| Implementer subagents (Opus, high) | 4 (Tasks 1-2, 3, 4, 5-6) | 6 |
| Reviewers | 1 whole-branch | 2 |
| Repairs per task | 1 | 2, then stop and report |
| Paid Gemini calls | 0 | 0 |
| Deploys | 1 | 2 |

## Not in this plan

- The D1 forecast log and live accuracy chart (spec item 11).
- In-browser visitor editing, and the visitor coach chat with a per-visitor limit (Goal 5, partly).
- Configuring Cloudflare Access itself (needs Hugo in the dashboard), the live Gemini eval, and branch protection.
- Migrating Hugo's real journal from Sites: once Access is on, he imports his Export JSON through the app.

## Execution record

- Work ID: `stride-p4-public-release`
- Approval: owner answers in the session on 2026-12-18 (memory `plan-4-owner-decisions`).
- Status: done 2026-12-18. Tasks 0-7 complete; final whole-branch review found no Critical issue, and its four fix-now items landed in 75cae11.
- Review fixes along the way: an open redirect in `/owner` (9bb2717), and `node:crypto` reaching the browser bundle through `lib/coach.ts` (42f8464).
- Deployed: D1 `stride`, remote migrations applied, secrets `OPAQUE_ID_SECRET` and `OPERATOR_EMAILS` set, demo seeded (467 statements). Smoke: demo loads; every visitor POST and forged-header POST returns 401; ops returns 404; `/owner?return_to=/.//evil.com` redirects to `/`.
- Owner still to do: create the Cloudflare Access application and fill `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`; set `GEMINI_API_KEY`; re-import the journal from Sites; confirm which option in `docs/deploy.md` lets the Access cookie reach `/api/*` and delete the other.
- Follow-ups: D1 forecast log and live accuracy chart; visitor editing and visitor coach chat; demo re-seed schedule; branch protection; the deferred minors in the final review (token size cap, JWKS failure cache, demo Actuals, demo response caching).
