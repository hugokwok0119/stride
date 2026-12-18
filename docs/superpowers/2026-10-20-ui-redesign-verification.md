# UI redesign verification

Date: 2026-10-20. Branch: `feat/ui-redesign`. Code checked at commit `0332cf5` (Task 10, the last code change of the redesign). Spec: `docs/superpowers/specs/2026-10-20-ui-redesign-design.md`.

## Gates

All four gates ran on the final code after the last edit.

| Check | Result |
| --- | --- |
| `npm test` | 199 tests, 199 passed, 0 failed. |
| `npm run typecheck` | Passed with no errors. |
| `npm run lint` | Passed with no warnings or errors. |
| `npm run build` | "Build complete". |

## Browser checks

`tests/browser.mjs` ran in headless Chrome against `npm run dev -- --hostname 127.0.0.1` on the QA database, never on the real journal. The script refuses to run on a journal that holds sessions it did not create. The final run printed:

> PASS: Log workout create options, profile offers import and export, plan calendar paging, exercise cards, Not planned yet, Nothing logged, latest change, pending entries on Plan, unsubmitted-input recovery, failed-save/reload/retry, exact saved actuals, completion blocking, four-tab navigation (Plan default), Plan/Forecast empty state, goals one at a time with chance and metric charts, forecast chart standard, undated predicted-week pill, cardio shows pace and long-run charts, tapping a muscle group switches the panel, mobile/desktop overflow and browser runtime errors

The new check in Task 10 is "profile offers import and export". It opens Coach and Profile, finds their title-case headings, and checks that the Import & export region has the Export JSON link (`/api/journal?export=json`), the Export CSV link (`/api/journal?export=csv`), a file input and the Preview import button. Before the change it failed with a timeout waiting for the heading "Coach". After the change it passed.

A separate read-only script captured each tab and the session sheet at 390 px and 1440 px. It reported no horizontal overflow on any tab at either width and 0 page errors.

## Screenshots

All screenshots use the QA database. They are kept outside the repository, in the session scratchpad folder `t10/`. I looked at each one.

| Screen | 390 px | 1440 px |
| --- | --- | --- |
| Plan | `t10-plan-390.png` | `t10-plan-1440.png` |
| Forecast (Goals) | `t10-forecast-390.png` | `t10-forecast-1440.png` |
| Coach | `t10-coach-390.png` | `t10-coach-1440.png` |
| Profile | `t10-profile-390.png` | `t10-profile-1440.png` |
| Session sheet (Today), top and scrolled | `t10-sheet-390.png`, `t10-sheet-bottom-390.png` | `t10-sheet-1440.png` (fits without scrolling) |

The browser check also writes its own captures to `outputs/qa/` (ignored by git): mobile Plan, Plan with a latest change, Forecast, undated goal, Cardio, Strength, the session sheet, and desktop Plan, Forecast and sheet.

## Palette

`app/globals.css` now holds only the 12 palette colours from the spec table. The anatomy colours stay in the muscle map component, as the spec allows. The old lime, navy and red colours are gone from the Today sheet, Coach, Profile, the loading state and the error banner. Contrast of the text colours used, computed with the WCAG formula:

| Text on background | Ratio |
| --- | --- |
| Orange 700 on Surface (errors, orange labels) | 5.18:1 |
| Orange 700 on Orange 100 (error banner, tags) | 4.56:1 |
| Orange 700 on Ground | 4.78:1 |
| Muted on Surface | 6.26:1 |
| Muted on Ground | 5.78:1 |
| Green 700 on Ground ("AI configured") | 4.63:1 |
| Surface on Orange 700 (delete button) | 5.18:1 |

## Differences from the demo

- The demo has no Coach, Profile or Today screens. These three screens use the demo's vocabulary: a 32 px title-case heading in the screen header, white cards with a gridline border and 20 px radius, 12 px uppercase muted labels, pill buttons and Orange 100 notes. This is Claude's call, not an approved design.
- The palette has no red. Errors, the delete button and failed saves use Orange 700. This is Claude's call.
- The demo is phone-only. At desktop widths the app keeps a left navigation rail and centres each screen at 640 px. The session sheet opens from the right, 760 px wide.
- At 1440 px the charts keep their fixed phone-sized plot, so a chart card on Forecast is wider than its chart. Task 10 did not change chart code.
- On the Plan screenshots the QA session "Browser recovery check", which holds one dumbbell exercise, shows the run icon. The QA database also holds many unfinished copies of it from repeated browser runs, so the Plan list is long. Neither was changed in Task 10.
- Profile shows facts as one long list. With many saved goals (as in the QA database, which holds one goal fact per browser run) it gets long. Goal facts are labelled with the raw field name "objective".

## Not checked

- The real journal. Every browser check and screenshot used the QA database.
- "Start opens Today for a planned session". That branch only runs when the plan has a session on the current day, and on this run it did not, so it is missing from the PASS line.
- A live AI coach call. No provider key is configured. Only the unavailable state and the consent controls were seen.
- Browsers other than headless Chrome, real phones, screen readers and keyboard-only use.
- Dark mode, which is a non-goal.
- Chart parity with the demo for this task. It was checked in Tasks 5, 8 and 9 and Task 10 did not change any chart code.
