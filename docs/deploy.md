# Deploying Stride to Cloudflare

Stride runs as one Cloudflare Worker with one D1 database. `wrangler.jsonc` names the Worker (`stride`), binds the D1 database `stride` as `DB`, points migrations at `drizzle/`, and holds the two non-secret Access values. Everything else is a Worker secret.

You need Node 22.13 or newer, `npm ci` done, and `npx wrangler login` done for the Cloudflare account that owns the `stride` D1 database.

Until steps 1 to 3 are done, nobody is the owner. The app fails closed: every visitor, including you, sees the read-only demo journal, and every POST, which covers every write and every Gemini call, returns 401.

## 1. Protect `/owner` with Cloudflare Access

The app signs the owner in by sending them to `/owner?return_to=…`. Cloudflare Access must ask for a login on that path and nowhere a visitor needs. After login, the app reads the Access token from the `Cf-Access-Jwt-Assertion` header or the `CF_Authorization` cookie and checks its signature, issuer, audience and email itself. Sign-out is `/cdn-cgi/access/logout`.

In the Cloudflare Zero Trust dashboard, go to Access, then Applications, and add self-hosted applications for the Worker's hostname (its `workers.dev` name or a custom domain). Pick one of these two layouts.

**Option A, the whole hostname (recommended).**

1. Add an application for the hostname with the path `owner`. Give it one Allow policy that includes the owner's emails (the same emails you put in `OPERATOR_EMAILS` in step 3).
2. Add a second application for the same hostname with no path. Give it one Bypass policy that includes Everyone.

Access applies the most specific path, so `/owner` asks for a login, and `/`, `/api/*` and the static assets stay public.

**Option B, a path-scoped application only.**

1. Add the `/owner` application with the Allow policy from option A, step 1.
2. The `CF_Authorization` cookie must also reach `/api/*`, because every journal read and write goes there. Add an application for the hostname with the path `api/*`, with a Bypass policy that includes Everyone.

Check either layout after the first deploy (step 4): sign in through the app, then open `/api/journal`. Owner data, with no `"demo": true`, means the token reaches the API. If you still see the demo journal, switch to option A.

## 2. Copy the team domain and AUD into `wrangler.jsonc`

1. Find the team domain in the Zero Trust dashboard settings. It looks like `your-team.cloudflareaccess.com`. Enter it without `https://`.
2. Open the `/owner` application and copy its Application Audience (AUD) tag.
3. Put both in `wrangler.jsonc`:

   ```jsonc
   "vars": {
     "ACCESS_TEAM_DOMAIN": "your-team.cloudflareaccess.com",
     "ACCESS_AUD": "<the AUD tag>"
   }
   ```

Neither value is a secret: the team domain is public, and the AUD tag only identifies the application. Keep them in `wrangler.jsonc` so every deploy carries them, because `wrangler deploy` replaces variables set in the dashboard.

## 3. Set the secrets

Set each secret once with `wrangler secret put`. Wrangler prompts for the value, or reads it from standard input. If the Worker does not exist yet, Wrangler may ask to create it first; say yes.

| Secret | Required | What it does |
| --- | --- | --- |
| `OPERATOR_EMAILS` | Yes | Comma-separated emails that count as the owner. A valid Access login for any other email is a visitor. |
| `OPAQUE_ID_SECRET` | Yes, for the coach | HMAC key for the workout aliases sent to Gemini. Without it the coach returns 503 and never calls Gemini. |
| `GEMINI_API_KEY` | Yes, for AI features | Google Gemini API key. Without it every AI control says AI is not configured, and the journal still works. |
| `GEMINI_MODEL` | No | Overrides the default Gemini model. |

```sh
npx wrangler secret put OPERATOR_EMAILS
openssl rand -hex 32 | npx wrangler secret put OPAQUE_ID_SECRET
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GEMINI_MODEL   # optional
```

Changing `OPAQUE_ID_SECRET` later changes every alias, so coach citations saved before the change stop matching a workout.

## 4. Deploy

```sh
npm run deploy
```

This runs `npm run build`, then `wrangler d1 migrations apply stride --remote`, then `wrangler deploy --config dist/server/wrangler.json`. Migrations already applied are skipped. Applied migrations are immutable: a schema change needs a new migration in `drizzle/`.

## 5. Seed the demo journal

```sh
npm run demo:seed && npm run demo:seed:remote
```

`npm run demo:seed` writes `dist/demo-seed.sql`: it deletes every row for the owner id `demo` and inserts the synthetic demo journal, with dates relative to today. `npm run demo:seed:remote` runs that file against the remote D1 database. Run the seed after the build, because `npm run build` empties `dist/`.

The demo's dates are fixed when it is seeded, so it goes stale. Re-run this step every few weeks.

## 6. Re-import the owner's journal

The new D1 database starts empty, and the owner's user id is now `access:<Access subject>`, not the old Sites id.

1. In the old app, open Profile and download an Export JSON backup.
2. In the new app, sign in through `/owner`, open Profile, then Import & export.
3. Choose the backup file and use Preview restore. Restore needs an empty journal. Check the counts, then confirm.

Coach citations saved before the keyed aliases change no longer match an alias.
