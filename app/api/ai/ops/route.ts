import { env } from "cloudflare:workers";

import { getOwner } from "../../../owner-auth";
import { budgetStatus, recentCalls } from "../../../../lib/ai-budget";
import { isOperator } from "../../../../lib/operators";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "cache-control": "private, no-store" };

// The cap is global, so this lists every user's calls: recentCalls returns no owner IDs, prompts or responses.
export async function GET(): Promise<Response> {
  const owner = await getOwner();
  // 404, not 401 or 403, so the route does not reveal that it exists. The dev mock owner skips the operator check in getOwner, so check here too.
  if (!owner || !isOperator(owner.email, env.OPERATOR_EMAILS)) return jsonError(404, "not_found", "Not found.");
  try {
    if (!env.DB) throw new Error("The journal database is unavailable.");
    const [budget, calls] = await Promise.all([budgetStatus(env.DB), recentCalls(env.DB)]);
    return Response.json({ budget, calls }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError(500, "ops_error", "AI usage could not be loaded.");
  }
}

function jsonError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status, headers: NO_STORE_HEADERS });
}
