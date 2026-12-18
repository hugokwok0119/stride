import { env } from "cloudflare:workers";
import { ZodError } from "zod";

import { getOwner } from "../../../owner-auth";
import { AiCapReachedError, budgetStatus } from "../../../../lib/ai-budget";
import { sameOrigin } from "../../../../lib/coach";
import { explainContext, explainWithGemini, parseExplainPost, parseExplainToday, UngroundedExplanationError } from "../../../../lib/explain";
import { DEMO_OWNER_ID } from "../../../../lib/demo";
import { DEFAULT_GEMINI_MODEL, GeminiError } from "../../../../lib/gemini";
import { HttpInputError, readBoundedJson } from "../../../../lib/http";
import { digest, getContextSource, stableJson } from "../../../../lib/store";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1_024;
const NO_STORE_HEADERS = { "cache-control": "private, no-store" };

type GeminiEnvironment = typeof env & { GEMINI_API_KEY?: string; GEMINI_MODEL?: string };

export async function GET(request: Request): Promise<Response> {
  // A visitor sees the demo journal's change; only the owner can send it to Gemini.
  const user = await getOwner();
  const contextAsOf = new Date().toISOString();
  let today: string;
  try {
    today = parseExplainToday(new URL(request.url).searchParams.get("today"), contextAsOf);
  } catch {
    return jsonError(400, "invalid_request", "Send today as your YYYY-MM-DD date, within a day of the UTC date.");
  }
  try {
    const db = journalDb();
    const context = explainContext(await getContextSource(db, user?.userId ?? DEMO_OWNER_ID), contextAsOf, today);
    return Response.json({
      context, contextAsOf, contextDigest: context ? await digest(stableJson(context)) : null,
      budget: user ? await budgetStatus(db).catch(() => null) : null, configured: Boolean(user && (env as GeminiEnvironment).GEMINI_API_KEY?.trim()),
    }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError(500, "explain_error", "The plan change could not be prepared.");
  }
}

export async function POST(request: Request): Promise<Response> {
  const user = await getOwner();
  if (!user) return jsonError(401, "unauthorized", "Sign in to explain a plan change.");
  if (!sameOrigin(request)) return jsonError(403, "invalid_origin", "Same-origin request required.");
  try {
    const { contextDigest, contextAsOf, today } = parseExplainPost(await readBoundedJson(request, MAX_BODY_BYTES));
    const geminiEnv = env as GeminiEnvironment;
    const apiKey = geminiEnv.GEMINI_API_KEY?.trim();
    if (!apiKey) return jsonError(503, "ai_unavailable", "Explanations are not configured. The engine's reasons above still apply.");
    const db = journalDb();
    // Rebuilt from the journal so the browser cannot put numbers into what Gemini sees or what the check allows.
    const context = explainContext(await getContextSource(db, user.userId), contextAsOf, today);
    if (!context || await digest(stableJson(context)) !== contextDigest) {
      return jsonError(409, "context_changed", "The plan changed after this view loaded. Reload and try again.");
    }
    const { explanation, budget } = await explainWithGemini(db, {
      context, ownerId: user.userId, apiKey, model: geminiEnv.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    });
    return Response.json({ explanation, grounded: true, budget }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AiCapReachedError) {
      return jsonError(429, "ai_cap_reached", error.message, { resetsAt: (await budgetStatus(journalDb()).catch(() => null))?.resetsAt ?? null });
    }
    // Both come after the call took a budget slot, so the reply carries the new count.
    const budget = () => budgetStatus(journalDb()).catch(() => null);
    if (error instanceof UngroundedExplanationError) return jsonError(422, "ungrounded_explanation", error.message, { numbers: error.numbers, budget: await budget() });
    if (error instanceof GeminiError) return jsonError(error.status, "ai_provider_error", error.message, { budget: await budget() });
    if (error instanceof HttpInputError) return jsonError(error.status, "invalid_request", error.message);
    if (error instanceof ZodError) return jsonError(400, "invalid_request", "Send the context digest, time and local day you were shown, with consent.");
    return jsonError(500, "explain_error", "The plan change could not be explained.");
  }
}

function journalDb(): D1Database {
  if (!env.DB) throw new Error("The journal database is unavailable.");
  return env.DB;
}

function jsonError(status: number, code: string, message: string, extra: object = {}): Response {
  return Response.json({ error: { code, message, ...extra } }, { status, headers: NO_STORE_HEADERS });
}
