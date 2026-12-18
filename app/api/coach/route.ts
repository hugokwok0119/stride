import { env } from "cloudflare:workers";
import { ZodError } from "zod";

import { getOwner } from "../../owner-auth";
import { AiCapReachedError, budgetStatus } from "../../../lib/ai-budget";
import {
  CoachContextTooLargeError,
  CoachContextChangedError,
  CoachOutputError,
  CoachProviderError,
  buildCoachContext,
  coachIdKey,
  coachWithGemini,
  parseCoachPost,
  sameOrigin,
  contextApproval,
  verifyContextApproval,
} from "../../../lib/coach";
import { DEMO_OWNER_ID } from "../../../lib/demo";
import { DEFAULT_GEMINI_MODEL } from "../../../lib/gemini";
import { HttpInputError, readBoundedJson } from "../../../lib/http";
import { JournalConflictError } from "../../../lib/store";
import {
  getContextSource,
  getRecentCoachHistory,
  saveCoachResponse,
} from "../../../lib/store";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8_192;
const NO_STORE_HEADERS = { "cache-control": "private, no-store" };

type CoachEnvironment = typeof env & {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
};

export async function GET(request: Request): Promise<Response> {
  // A visitor previews the demo journal's context; only the owner can send it.
  const user = await getOwner();
  const ownerId = user?.userId ?? DEMO_OWNER_ID;

  const sessionId = new URL(request.url).searchParams.get("sessionId")?.trim() || undefined;
  if (sessionId && sessionId.length > 200) {
    return jsonError(400, "invalid_request", "sessionId must be at most 200 characters.");
  }
  const idKey = coachIdKey(env);
  if (!idKey) return notConfigured();

  try {
    const db = journalDb();
    const [source, history] = await Promise.all([
      getContextSource(db, ownerId),
      getRecentCoachHistory(db, ownerId, 4),
    ]);
    const context = buildCoachContext(source, { idKey, sessionId, chatHistory: history });
    return Response.json(
      {
        context,
        ...(await contextApproval(context)),
        configured: Boolean(user && coachEnvironment().GEMINI_API_KEY?.trim()),
        budget: user ? await budgetStatus(db).catch(() => null) : null,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return coachErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const user = await getOwner();
  if (!user) return jsonError(401, "unauthorized", "Sign in to use the coach.");
  if (!sameOrigin(request)) return jsonError(403, "invalid_origin", "Same-origin request required.");
  const idKey = coachIdKey(env);
  if (!idKey) return notConfigured();
  try {
    const input = parseCoachPost(await readBoundedJson(request, MAX_BODY_BYTES));
    const coachEnv = coachEnvironment();
    const apiKey = coachEnv.GEMINI_API_KEY?.trim();
    if (!apiKey) return jsonError(503, "ai_unavailable", "The AI coach is not configured. Workout logging still works.");

    const db = journalDb();
    const [source, history] = await Promise.all([
      getContextSource(db, user.userId),
      getRecentCoachHistory(db, user.userId, 4),
    ]);
    const context = buildCoachContext(source, {
      idKey,
      now: new Date(input.contextAsOf),
      sessionId: input.sessionId,
      chatHistory: history,
    });
    await verifyContextApproval(context, input.contextDigest);
    const { answer, budget } = await coachWithGemini(db, {
      apiKey,
      model: coachEnv.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      message: input.message,
      context,
      plans: source.plans,
      ownerId: user.userId,
    });
    await saveCoachResponse(db, user.userId, {
      id: crypto.randomUUID(),
      prompt: input.message,
      response: answer.answer,
      citations: answer.citations,
      context,
      proposals: answer.proposal ? [{
        id: answer.proposal.id,
        planVersionId: answer.proposal.planVersionId,
        expectedVersion: answer.proposal.expectedVersion,
        before: answer.proposal.before,
        after: answer.proposal.after,
        rationale: answer.proposal.rationale,
      }] : [],
    });

    return Response.json({
      answer: answer.answer,
      citations: answer.citations,
      proposal: answer.proposal ?? undefined,
      safetyNote: answer.safetyNote,
      budget,
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AiCapReachedError) {
      return jsonError(429, "ai_cap_reached", error.message, { resetsAt: (await budgetStatus(journalDb()).catch(() => null))?.resetsAt ?? null });
    }
    // These come after the call took a budget slot, so the reply carries the new count.
    if (error instanceof CoachOutputError || error instanceof CoachProviderError || error instanceof JournalConflictError) {
      return coachErrorResponse(error, { budget: await budgetStatus(journalDb()).catch(() => null) });
    }
    return coachErrorResponse(error);
  }
}

function notConfigured(): Response {
  return jsonError(503, "not_configured", "The AI coach is not configured.");
}

function coachEnvironment(): CoachEnvironment {
  return env as CoachEnvironment;
}

function journalDb(): D1Database {
  if (!env.DB) throw new Error("The journal database is unavailable.");
  return env.DB;
}

function coachErrorResponse(error: unknown, extra: object = {}): Response {
  if (error instanceof CoachContextChangedError) {
    return jsonError(409, "context_changed", error.message);
  }
  if (error instanceof HttpInputError) {
    return jsonError(error.status, "invalid_request", error.message);
  }
  if (error instanceof SyntaxError || error instanceof ZodError) {
    return jsonError(400, "invalid_request", "Invalid coach request.");
  }
  if (error instanceof CoachContextTooLargeError) {
    return jsonError(413, "context_too_large", error.message);
  }
  if (error instanceof JournalConflictError) {
    return jsonError(409, "stale_proposal", error.message, extra);
  }
  if (error instanceof CoachOutputError) {
    return jsonError(502, "invalid_coach_output", error.message, extra);
  }
  if (error instanceof CoachProviderError) {
    return jsonError(error.status, "coach_provider_error", error.message, extra);
  }
  return jsonError(500, "coach_error", "The coach request failed.");
}

function jsonError(status: number, code: string, message: string, extra: object = {}): Response {
  return Response.json({ error: { code, message, ...extra } }, { status, headers: NO_STORE_HEADERS });
}
