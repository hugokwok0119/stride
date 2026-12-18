import { GeminiError, type generateJson } from "./gemini.ts";
import { digest, stableJson } from "./store.ts";

export const DAILY_AI_LIMIT = 10;

export class AiCapReachedError extends Error {
  constructor() {
    super(`The daily limit of ${DAILY_AI_LIMIT} AI calls is reached. It resets at 00:00 UTC.`);
  }
}

type Purpose = "coach" | "explain" | "goal";
type Outcome = "ok" | "rejected" | GeminiError["outcome"];

export interface BudgetStatus { used: number; limit: number; remaining: number; resetsAt: string }

export interface AiCallRow {
  createdAt: string;
  purpose: Purpose;
  model: string;
  promptTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  outcome: Outcome | "reserved";
}

function utcDay(now: Date): string { return now.toISOString().slice(0, 10); }

export async function budgetStatus(db: D1Database, now = new Date()): Promise<BudgetStatus> {
  const row = await db.prepare("SELECT count(*) AS used FROM ai_calls WHERE day = ?").bind(utcDay(now)).first<{ used: number }>();
  const used = Number(row?.used ?? 0);
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  return { used, limit: DAILY_AI_LIMIT, remaining: Math.max(0, DAILY_AI_LIMIT - used), resetsAt };
}

// Owner IDs stay out: this feeds the Ops panel.
export async function recentCalls(db: D1Database, limit = 20): Promise<AiCallRow[]> {
  return (await db.prepare(
    "SELECT created_at AS createdAt, purpose, model, prompt_tokens AS promptTokens, output_tokens AS outputTokens, latency_ms AS latencyMs, outcome FROM ai_calls ORDER BY created_at DESC, rowid DESC LIMIT ?",
  ).bind(limit).all<AiCallRow>()).results;
}

export async function cacheKeyFor(purpose: string, parts: unknown[]): Promise<string> {
  return digest(stableJson([purpose, ...parts]));
}

export async function callWithBudget<T>(db: D1Database, options: {
  purpose: Purpose;
  ownerId: string | null;
  model: string;
  cacheKey: string | null;
  run: () => ReturnType<typeof generateJson>;
  validate: (json: unknown) => T;
  now?: Date;
}): Promise<{ value: T; cached: boolean; budget: BudgetStatus }> {
  const now = options.now ?? new Date();
  if (options.cacheKey) {
    const hit = await db.prepare("SELECT response_json FROM ai_cache WHERE key = ?").bind(options.cacheKey).first<{ response_json: string }>();
    if (hit) return { value: options.validate(JSON.parse(hit.response_json)), cached: true, budget: await budgetStatus(db, now) };
  }

  const id = crypto.randomUUID();
  const day = utcDay(now);
  // One statement so parallel requests cannot both take the last slot.
  const reserved = await db.prepare(
    "INSERT INTO ai_calls (id, day, owner_id, purpose, model, outcome, created_at) SELECT ?, ?, ?, ?, ?, 'reserved', ? WHERE (SELECT count(*) FROM ai_calls WHERE day = ?) < ?",
  ).bind(id, day, options.ownerId, options.purpose, options.model, now.toISOString(), day, DAILY_AI_LIMIT).run();
  if (reserved.meta.changes === 0) throw new AiCapReachedError();

  const log = (outcome: Outcome, result?: Awaited<ReturnType<typeof generateJson>>) => db.prepare(
    "UPDATE ai_calls SET outcome = ?, prompt_tokens = ?, output_tokens = ?, latency_ms = ? WHERE id = ?",
  ).bind(outcome, result?.usage.promptTokens ?? null, result?.usage.outputTokens ?? null, result?.latencyMs ?? null, id).run();

  let result: Awaited<ReturnType<typeof generateJson>>;
  try {
    result = await options.run();
  } catch (error) {
    await log(error instanceof GeminiError ? error.outcome : "provider_error");
    throw error;
  }
  let value: T;
  try {
    value = options.validate(result.json);
  } catch (error) {
    await log("rejected", result);
    throw error;
  }
  await log("ok", result);
  if (options.cacheKey) {
    await db.prepare("INSERT OR IGNORE INTO ai_cache (key, purpose, response_json, created_at) VALUES (?, ?, ?, ?)")
      .bind(options.cacheKey, options.purpose, JSON.stringify(result.json), now.toISOString()).run();
  }
  return { value, cached: false, budget: await budgetStatus(db, now) };
}
