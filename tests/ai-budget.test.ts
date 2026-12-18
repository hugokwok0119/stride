import assert from "node:assert/strict";
import test from "node:test";

import { AiCapReachedError, DAILY_AI_LIMIT, budgetStatus, cacheKeyFor, callWithBudget, recentCalls } from "../lib/ai-budget.ts";
import { GeminiError } from "../lib/gemini.ts";
import { TestD1 } from "./test-d1.ts";

const now = new Date("2026-11-01T12:00:00.000Z");

function fresh() {
  const test = new TestD1();
  return { test, db: test as unknown as D1Database };
}

function okRun(json: unknown = { ok: true }) {
  let calls = 0;
  const run = async () => {
    calls += 1;
    return { json, usage: { promptTokens: 11, outputTokens: 7 }, latencyMs: 42 };
  };
  return { run, count: () => calls };
}

const accept = (json: unknown) => json as { ok: boolean };

function outcomes(test: TestD1) {
  return (test.database.prepare("SELECT outcome FROM ai_calls ORDER BY created_at").all() as Array<{ outcome: string }>).map((row) => row.outcome);
}

test("reserves up to 10 calls a UTC day then throws AiCapReachedError without calling run", async () => {
  const { db } = fresh();
  const { run, count } = okRun();
  for (let index = 0; index < DAILY_AI_LIMIT; index += 1) {
    const result = await callWithBudget(db, { purpose: "coach", ownerId: "owner", model: "m", cacheKey: null, run, validate: accept, now });
    assert.equal(result.cached, false);
    assert.equal(result.budget.used, index + 1);
  }
  await assert.rejects(
    callWithBudget(db, { purpose: "coach", ownerId: "owner", model: "m", cacheKey: null, run, validate: accept, now }),
    AiCapReachedError,
  );
  assert.equal(count(), DAILY_AI_LIMIT);
  assert.deepEqual(await budgetStatus(db, now), { used: 10, limit: 10, remaining: 0, resetsAt: "2026-11-02T00:00:00.000Z" });
});

test("parallel reservations for the last slot: exactly one runs", async () => {
  const { db } = fresh();
  const { run, count } = okRun();
  for (let index = 0; index < DAILY_AI_LIMIT - 1; index += 1) {
    await callWithBudget(db, { purpose: "coach", ownerId: null, model: "m", cacheKey: null, run, validate: accept, now });
  }
  const results = await Promise.allSettled([1, 2, 3].map(() =>
    callWithBudget(db, { purpose: "goal", ownerId: null, model: "m", cacheKey: null, run, validate: accept, now })));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected" && result.reason instanceof AiCapReachedError).length, 2);
  assert.equal(count(), DAILY_AI_LIMIT);
  assert.equal((await budgetStatus(db, now)).used, DAILY_AI_LIMIT);
});

test("a cache hit returns cached: true and does not reserve", async () => {
  const { db } = fresh();
  const { run, count } = okRun({ ok: true });
  const cacheKey = await cacheKeyFor("explain", [{ b: 1, a: 2 }, "hello"]);
  assert.match(cacheKey, /^[0-9a-f]{64}$/);
  assert.equal(await cacheKeyFor("explain", [{ a: 2, b: 1 }, "hello"]), cacheKey);
  assert.notEqual(await cacheKeyFor("coach", [{ a: 2, b: 1 }, "hello"]), cacheKey);

  const first = await callWithBudget(db, { purpose: "explain", ownerId: "owner", model: "m", cacheKey, run, validate: accept, now });
  const second = await callWithBudget(db, { purpose: "explain", ownerId: "owner", model: "m", cacheKey, run, validate: accept, now });
  assert.deepEqual(first, { value: { ok: true }, cached: false, budget: { used: 1, limit: 10, remaining: 9, resetsAt: "2026-11-02T00:00:00.000Z" } });
  assert.deepEqual(second, { value: { ok: true }, cached: true, budget: first.budget });
  assert.equal(count(), 1);
});

test("a failed run logs its outcome and still counts", async () => {
  const { test: raw, db } = fresh();
  await assert.rejects(
    callWithBudget(db, { purpose: "coach", ownerId: "owner", model: "m", cacheKey: null, run: async () => { throw new GeminiError("timeout", 504, "timed out"); }, validate: accept, now }),
    GeminiError,
  );
  await assert.rejects(
    callWithBudget(db, { purpose: "coach", ownerId: "owner", model: "m", cacheKey: null, run: async () => { throw new Error("boom"); }, validate: accept, now }),
    /boom/,
  );
  assert.deepEqual(outcomes(raw).sort(), ["provider_error", "timeout"]);
  assert.equal((await budgetStatus(db, now)).used, 2);
  const [call] = await recentCalls(db);
  assert.equal(call.promptTokens, null);
  assert.equal(call.latencyMs, null);
});

test("a validate throw logs rejected and is not cached", async () => {
  const { test: raw, db } = fresh();
  const { run, count } = okRun({ ok: "nope" });
  const cacheKey = await cacheKeyFor("goal", ["x"]);
  const reject = () => { throw new Error("schema mismatch"); };
  await assert.rejects(callWithBudget(db, { purpose: "goal", ownerId: "owner", model: "m", cacheKey, run, validate: reject, now }), /schema mismatch/);
  await assert.rejects(callWithBudget(db, { purpose: "goal", ownerId: "owner", model: "m", cacheKey, run, validate: reject, now }), /schema mismatch/);
  assert.equal(count(), 2);
  assert.deepEqual(outcomes(raw), ["rejected", "rejected"]);
  assert.equal(raw.database.prepare("SELECT count(*) AS n FROM ai_cache").get()?.n, 0);
  const [call] = await recentCalls(db);
  assert.deepEqual({ promptTokens: call.promptTokens, outputTokens: call.outputTokens, latencyMs: call.latencyMs }, { promptTokens: 11, outputTokens: 7, latencyMs: 42 });
});

test("a call reserved at 23:59:59.900Z counts on that day even if logged after midnight", async () => {
  const { test: raw, db } = fresh();
  const lastMoment = new Date("2026-11-01T23:59:59.900Z");
  const nextDay = new Date("2026-11-02T00:00:00.100Z");
  await callWithBudget(db, { purpose: "coach", ownerId: null, model: "m", cacheKey: null, run: async () => {
    // The outcome is written while the clock is already in the next UTC day.
    assert.equal((await budgetStatus(db, nextDay)).used, 0);
    return { json: { ok: true }, usage: { promptTokens: 1, outputTokens: 1 }, latencyMs: 200 };
  }, validate: accept, now: lastMoment });
  assert.equal((await budgetStatus(db, lastMoment)).used, 1);
  assert.equal((await budgetStatus(db, nextDay)).used, 0);
  assert.deepEqual(raw.database.prepare("SELECT day, outcome FROM ai_calls").all().map((row) => ({ ...row })), [{ day: "2026-11-01", outcome: "ok" }]);
});

test("budgetStatus.resetsAt is the next 00:00:00.000Z", async () => {
  const { db } = fresh();
  assert.equal((await budgetStatus(db, new Date("2026-12-31T23:59:59.999Z"))).resetsAt, "2027-01-01T00:00:00.000Z");
  assert.equal((await budgetStatus(db, new Date("2026-11-01T00:00:00.000Z"))).resetsAt, "2026-11-02T00:00:00.000Z");
  assert.deepEqual(await budgetStatus(db, now), { used: 0, limit: 10, remaining: 10, resetsAt: "2026-11-02T00:00:00.000Z" });
});

test("recentCalls returns newest first, breaks equal created_at by insert order, and omits owner_id and id", async () => {
  const { db } = fresh();
  const { run } = okRun();
  await callWithBudget(db, { purpose: "coach", ownerId: "owner", model: "older", cacheKey: null, run, validate: accept, now: new Date("2026-11-01T08:00:00.000Z") });
  for (const model of ["tie-first", "tie-second"]) {
    await callWithBudget(db, { purpose: "goal", ownerId: "owner", model, cacheKey: null, run, validate: accept, now });
  }
  const calls = await recentCalls(db);
  assert.deepEqual(calls.map((call) => call.model), ["tie-second", "tie-first", "older"]);
  assert.deepEqual(Object.keys(calls[0]).sort(), ["createdAt", "latencyMs", "model", "outcome", "outputTokens", "promptTokens", "purpose"]);
  assert.equal((await recentCalls(db, 1)).length, 1);
});
