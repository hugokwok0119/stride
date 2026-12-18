# Personal Coach: trustworthy journal design

## Authority and scope
The user authorizes planning, bounded specialist agents, implementation, testing and private publication. Their pasted independent review is the product baseline. Ask only for a missing decision or credential that blocks progress. This overrides ceremonial design approvals and the Sites skill's restriction on implementation delegation; only the lead owns registration, credentials, hosting manifests and publication.

## Product
Stride is a mobile-first private workout journal. Today is the primary working surface, with History, Coach and Profile views. Deep navy, bright lime and crisp white create a focused training notebook; typography and set numbers carry the visual hierarchy. No decorative imagery is required. At least 44px touch controls, visible save states, semantic labels and keyboard access are required.

No athlete health facts are preloaded from the review: it describes uncertain prior context, not a verified profile. New accounts start empty. Users can create their own workout or explicitly load a labeled editable sample prescription. Profile confirmation means user-confirmed, not clinically verified.

## Architecture
React and TypeScript on the supplied Vinext starter. Cloudflare Worker API routes and D1 are the authoritative store. Sites private access authenticates visitors; each API obtains the server-forwarded identity and every database query and mutation is scoped to that user. D1 does not supply PostgreSQL-style row policies: row access is enforced through owner predicates, composite constraints, and adversarial tests. No browser-only authoritative database. Local storage contains namespaced, recoverable drafts only.

Original prescriptions, append-only session revisions and performed sets/intervals are separate. Claims carry source, event timestamp, IANA timezone, provenance, verification, original/normalized units, and optional superseded claim ID. Corrections create new records. AI outputs never become verified facts. Templates/plan versions are immutable snapshots; existing session prescriptions do not change when a template changes.

## Reliability and import
Client-generated mutation IDs prevent duplicate writes. Reusing an ID with different data is rejected. Optimistic expected versions reject stale changes, including AI approvals. Completing a session requires pending sets to be saved. Local draft recovery survives reload and retries; authentication scope prevents cross-user draft reuse. JSON import has a preview, validation, explicit commit and source/external-ID duplicate detection. CSV and versioned JSON export preserve raw values and missingness. Restore validates a complete archive, previews it, and imports atomically without silently overwriting current history.

## AI
Server-side Responses API only. Explicit per-request consent with a context preview. The server assembles a verified profile, current session/prescription, recent 14-day details, unresolved symptoms of any age, most recent comparable older sessions, deterministic 6-12-week aggregates and a short chat window. Context is bounded and reports omitted coverage rather than silently deleting symptoms. No chained summaries. Answers cite record IDs and are labeled AI-inferred. Plan suggestions are stored as proposals showing before/after, requiring explicit approval against the current version. The model has no database mutation tool or medical-clearance authority. No diagnosis or automatic clearance. AI errors never block workout logging.

## Privacy
Owner-private hosting; authenticated APIs; same-origin mutation checks; parameterized SQL; strict Zod inputs; no secret in browser bundles; no sensitive request logging. AI consent defaults off. `store:false` is used without promising zero retention. Export and confirmed deletion are user actions. Raw import routes/GPS are rejected or excluded. Missing values remain null, never zero or inferred rest days. OpenAI API credentials are a deployment secret; absent credentials produce an honest unavailable state.

## Alternatives
A local-only prototype would not meet durable history requirements. A separate hosted Postgres/auth provider would add account and credential dependencies. Sites D1 with private authentication is chosen for one coherent deployed service. HealthKit, embeddings, autonomous programming, external route imports and multiple models are deferred as requested.

## Verification
Domain and database tests cover conversions, missing data, corrections, dedupe, old symptoms, conflicting sources, stale approval and cross-owner reads/writes. Browser/API integration covers profile confirmation, workout creation, revisions, set/interval logging, reload recovery, completion, history, import/export and restoration. Production build, source push, migration inspection and terminal deployment success are mandatory. Live AI testing needs a configured API key; mocked contract tests do not count as live verification.

## Primary references
- Local Sites authentication, SQLite and persistence references read during setup.
- https://developers.openai.com/api/docs/guides/structured-outputs : structured schemas constrain form, not truth.
- https://developers.openai.com/api/docs/guides/your-data : `store:false` is not a zero-retention guarantee.
