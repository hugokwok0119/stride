import { env } from "cloudflare:workers";
import { ZodError } from "zod";

import { getOwner } from "../../../owner-auth";
import { AiCapReachedError, budgetStatus } from "../../../../lib/ai-budget";
import { sameOrigin } from "../../../../lib/coach";
import { DEFAULT_GEMINI_MODEL, GeminiError } from "../../../../lib/gemini";
import { GoalConsentRequiredError, GoalRefusedError, matchTemplate, parseGoalPost, translateWithGemini } from "../../../../lib/goal-translate";
import { HttpInputError, readBoundedJson } from "../../../../lib/http";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2_048;
const NO_STORE_HEADERS = { "cache-control": "private, no-store" };

type GeminiEnvironment = typeof env & { GEMINI_API_KEY?: string; GEMINI_MODEL?: string };

export async function POST(request: Request): Promise<Response> {
  const user = await getOwner();
  if (!user) return jsonError(401, "unauthorized", "Sign in to translate a goal.");
  if (!sameOrigin(request)) return jsonError(403, "invalid_origin", "Same-origin request required.");
  try {
    const { text, date, consent } = parseGoalPost(await readBoundedJson(request, MAX_BODY_BYTES));
    const db = journalDb();
    const template = matchTemplate(text, date);
    if (template) return Response.json({ objectives: template, source: "template", budget: await budgetStatus(db).catch(() => null) }, { headers: NO_STORE_HEADERS });

    const geminiEnv = env as GeminiEnvironment;
    const apiKey = geminiEnv.GEMINI_API_KEY?.trim();
    if (!apiKey) return jsonError(503, "ai_unavailable", "Goal suggestions are not configured. Choose a template instead.");
    const { objectives, budget } = await translateWithGemini(db, {
      text, date, consent, ownerId: user.userId, apiKey, model: geminiEnv.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    });
    return Response.json({ objectives, source: "ai", budget }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AiCapReachedError) {
      return jsonError(429, "ai_cap_reached", error.message, { resetsAt: (await budgetStatus(journalDb()).catch(() => null))?.resetsAt ?? null });
    }
    if (error instanceof GoalConsentRequiredError) return jsonError(400, "consent_required", error.message);
    // Both come after the call took a budget slot, so the reply carries the new count.
    const budget = () => budgetStatus(journalDb()).catch(() => null);
    if (error instanceof GoalRefusedError) return jsonError(422, "goal_refused", error.message, { budget: await budget() });
    if (error instanceof GeminiError) return jsonError(error.status, "ai_provider_error", error.message, { budget: await budget() });
    if (error instanceof HttpInputError) return jsonError(error.status, "invalid_request", error.message);
    if (error instanceof ZodError) return jsonError(400, "invalid_request", "Send a goal of 1-300 characters and a YYYY-MM-DD date or null.");
    return jsonError(500, "goal_error", "The goal could not be translated.");
  }
}

function journalDb(): D1Database {
  if (!env.DB) throw new Error("The journal database is unavailable.");
  return env.DB;
}

function jsonError(status: number, code: string, message: string, extra: object = {}): Response {
  return Response.json({ error: { code, message, ...extra } }, { status, headers: NO_STORE_HEADERS });
}
