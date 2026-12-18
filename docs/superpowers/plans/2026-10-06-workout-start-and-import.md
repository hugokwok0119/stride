# Visual workout start and Apple Watch file import

User intent: show an editable strength prescription before logging, rather than ask users to construct sessions from scratch. Provide detailed Apple Watch import instructions. Preserve original/live/actual separation and source provenance.

User correction: coach prepares the program before each session; the latest approved update becomes the default. Show that program visually, link to a prefilled pre-session coach request, and return to Today after approval. With no program, create only an empty proposal target on explicit coach request; never substitute a sample. No server API key is configured (Sites revision 0); live generation remains blocked pending credentials.

Ruling: add a usable Health Auto Export JSON file path with preview and confirmation. Background syncing requires a separate authenticated connection and is not represented as configured. No new provider credential or paid service is provisioned.

- [x] Visual latest strength program with exercise, set, rep, load and rest cards; edit before starting; pre-session coach request and approval return.
- [x] Tested Health Auto Export running/hiking adapter and accurate detailed guide; reuse atomic preview/commit and duplicate protection.
- [x] Regression checks (51 tests), mobile workflows, independent review, private publication.

Published privately on 2026-10-06. Live AI generation remains blocked on the server API key; automatic Watch delivery remains unconfigured.

Ownership: lead owns UI, integration, verification and publication; bounded import specialist owns adapter tests and guide.
