# SDD ledger — plan: docs/superpowers/plans/2026-09-16-personal-coach.md

## Preflight
| Tasks | Shared interface | Finding / ruling |
|---|---|---|
| 1 + 2 | JournalBootstrap and JournalAction in lib/journal.ts | Backend publishes contract first; frontend consumes it. |
| 1 + 3 | bootstrapJournal/getContextSource/saveCoachResponse | Backend owns persistence, coach only reads data and saves pending proposals. |
| 2 + 3 | /api/coach GET context; POST consent/message | Client sends explicit consent; server repeats validation. |
| 1 + 4 | Migration SQL and database tests | Lead inspects generated migration and reruns tests. |
| 2 + 4 | Browser routes and draft recovery | Lead runs local browser checks after preview handoff. |
| 3 + 4 | Missing credential and live test limits | No key in process. User asked asynchronously; journal remains usable. |
| 1 | Tests versus store operations | Auth isolation, immutable corrections and atomicity remain acceptance conditions. |
| 2 | Tests versus UI behavior | UI completion must await persisted drafts; no fabricated history. |
| 3 | Tests versus AI authority | No plan writes from model; explicit human approval only. |
| 4 | Tests versus publication | Build + tests before commit; exact source pushed and private deployed. |

## Rulings
- Work in the new dedicated checkout on codex/personal-coach. It contained no existing source or commit to protect with another worktree.
- Agent-workflow requirements apply to this repository, not shared global infrastructure; no generated global instruction files are edited.
- No GitHub remote returned by git remote -v. GitHub issue sync is inapplicable; retain local plan and verification records plus Sites source history.
- User explicitly requested agent implementation. Bounded code agents may edit their assigned source files; lead alone handles credentials and Sites lifecycle.
- User explicitly requested publication. No additional conversational deployment permission is needed; sandbox approvals still apply.
- Verification metadata distinguishes source category from confirmation status. AI interpretations cannot be promoted through import or manual API calls.

## Status (2026-09-20)
- Setup, private site registration and all three local migrations complete. Owner-only access confirmed through Sites.
- Task 1 backend: complete. Real D1 exposed a compound SELECT limit in the restore guard; the shared owner-scoped EXISTS predicate fixes preview and atomic restore. Independent scoped review passed without findings.
- Task 2 frontend: complete. Chrome verified unsubmitted-input recovery, failed-save/reload/retry, exact saved actuals, pending completion protection, four-view navigation, mobile and desktop overflow, and runtime errors. Screenshots visually inspected.
- Task 3 coach: server integration and mocked Responses checks passed. No local or configured site API key is available; live provider verification remains blocked on a credential. Journal functions without AI.
- Task 4 integration: 39 tests, TypeScript, clean lint, full authenticated D1 workflow and production build passed. Private publication succeeded on 2026-09-20. Live AI is the remaining credential-dependent item.
- Verification ran from a byte-matched temporary source copy because iCloud-managed Documents stalled cold file reads. Local test data is excluded from publication.
- Ponytail debt scan: no marked shortcuts in application source. Bundled unused UI components preserved per starter instructions.
- Required vault decision note committed separately; unrelated vault changes preserved.
