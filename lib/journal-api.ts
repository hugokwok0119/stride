import { ZodError } from "zod";

import { DEMO_OWNER_ID } from "./demo.ts";
import { HttpInputError, readBoundedJson } from "./http.ts";
import { JournalConflictError, JournalNotFoundError, applyJournalAction, bootstrapJournal, exportJournal, exportJournalCsv } from "./store.ts";
import { parseJournalAction } from "./validation.ts";

const MAX_BODY_BYTES = 2_000_000;
const NO_STORE_HEADERS = { "cache-control": "private, no-store" };

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE_HEADERS });
}

const unauthorized = (body: object = {}) => jsonResponse({ ...body, error: { code: "unauthorized", message: "Sign in is required" } }, 401);

/** `/api/journal` GET: the owner's journal, or the read-only demo for a visitor. Exports need the owner. */
export async function journalGet(request: Request, owner: string | null, database: () => D1Database): Promise<Response> {
  const format = new URL(request.url).searchParams.get("export");
  if (!owner && format !== null) return unauthorized();
  try {
    if (format === "json") {
      return new Response(JSON.stringify(await exportJournal(database(), owner!), null, 2), { headers: { ...NO_STORE_HEADERS, "content-type": "application/json", "content-disposition": "attachment; filename=stride-journal.json" } });
    }
    if (format === "csv") {
      return new Response(await exportJournalCsv(database(), owner!), { headers: { ...NO_STORE_HEADERS, "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=stride-journal.csv" } });
    }
    if (format) return jsonResponse({ error: { code: "invalid_export", message: "Export format must be json or csv" } }, 400);
    if (!owner) return jsonResponse({ ...await bootstrapJournal(database(), DEMO_OWNER_ID), demo: true });
    return jsonResponse(await bootstrapJournal(database(), owner));
  } catch {
    return jsonResponse({ error: { code: "server_error", message: "Journal is temporarily unavailable" } }, 500);
  }
}

/** `/api/journal` POST: every write needs the owner. */
export async function journalPost(request: Request, owner: string | null, database: () => D1Database): Promise<Response> {
  if (!owner) return unauthorized({ ok: false });
  const origin = request.headers.get("origin");
  if (origin === null || origin !== new URL(request.url).origin) return jsonResponse({ ok: false, error: { code: "invalid_origin", message: "Cross-origin writes are not allowed" } }, 403);

  try {
    const action = parseJournalAction(await readBoundedJson(request, MAX_BODY_BYTES));
    const result = await applyJournalAction(database(), owner, action);
    return jsonResponse({ ok: true, mutationId: action.mutationId, result });
  } catch (error) {
    if (error instanceof HttpInputError) return jsonResponse({ ok: false, error: { code: "invalid_request", message: error.message } }, error.status);
    if (error instanceof SyntaxError || error instanceof ZodError) return jsonResponse({ ok: false, error: { code: "invalid_request", message: "Request validation failed", details: error instanceof ZodError ? error.flatten() : undefined } }, 400);
    if (error instanceof JournalConflictError) return jsonResponse({ ok: false, error: { code: "conflict", message: error.message } }, 409);
    if (error instanceof JournalNotFoundError) return jsonResponse({ ok: false, error: { code: "not_found", message: error.message } }, 404);
    return jsonResponse({ ok: false, error: { code: "server_error", message: "Journal write failed" } }, 500);
  }
}
