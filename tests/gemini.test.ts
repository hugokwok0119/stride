import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_GEMINI_MODEL, GeminiError, generateJson } from "../lib/gemini.ts";

const schema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
const API_KEY = "test-key-secret";

function reply(body: unknown, status = 200): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function candidate(text: string, finishReason = "STOP") {
  return { candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason }] };
}

function call(fetchImpl: typeof fetch, timeoutMs?: number) {
  return generateJson({ apiKey: API_KEY, model: "gemini-test", system: "sys", user: "hello", schema, fetchImpl, timeoutMs });
}

async function rejectsWith(promise: Promise<unknown>, outcome: GeminiError["outcome"], status: number) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof GeminiError);
    assert.equal(error.outcome, outcome);
    assert.equal(error.status, status);
    return true;
  });
}

test("exports a default Gemini model id", () => {
  assert.match(DEFAULT_GEMINI_MODEL, /^gemini-/);
});

test("posts to models/<model>:generateContent with x-goog-api-key and responseMimeType application/json", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (input, options) => {
    url = String(input);
    init = options;
    return new Response(JSON.stringify(candidate('{"ok":true}')));
  };
  await generateJson({ apiKey: API_KEY, model: "gemini-test", system: "sys", user: "hello", schema, maxOutputTokens: 123, fetchImpl });

  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
  assert.equal(init?.method, "POST");
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("x-goog-api-key"), API_KEY);
  assert.equal(headers.get("content-type"), "application/json");
  assert.ok(!url.includes(API_KEY));
  const body = JSON.parse(String(init?.body));
  assert.deepEqual(body.systemInstruction, { parts: [{ text: "sys" }] });
  assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: "hello" }] }]);
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(body.generationConfig.responseJsonSchema, schema);
  assert.equal(body.generationConfig.maxOutputTokens, 123);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "LOW" });
  assert.ok(init?.signal instanceof AbortSignal);
});

test("defaults maxOutputTokens to 2000", async () => {
  let body: { generationConfig: { maxOutputTokens: number } } | undefined;
  await call(async (_input, options) => {
    body = JSON.parse(String(options?.body));
    return new Response(JSON.stringify(candidate('{"ok":true}')));
  });
  assert.equal(body?.generationConfig.maxOutputTokens, 2000);
});

test("returns parsed JSON and usageMetadata token counts", async () => {
  const result = await call(reply({
    ...candidate('{"ok":true}'),
    usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 7, thoughtsTokenCount: 30, totalTokenCount: 79 },
  }));
  assert.deepEqual(result.json, { ok: true });
  assert.deepEqual(result.usage, { promptTokens: 42, outputTokens: 37 });
  assert.equal(typeof result.latencyMs, "number");
  assert.ok(result.latencyMs >= 0);
});

test("counts candidate tokens alone when thoughtsTokenCount is missing", async () => {
  const result = await call(reply({ ...candidate('{"ok":true}'), usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 7 } }));
  assert.deepEqual(result.usage, { promptTokens: 42, outputTokens: 7 });
});

test("reports null token counts when usageMetadata is missing", async () => {
  const result = await call(reply(candidate('{"ok":true}')));
  assert.deepEqual(result.usage, { promptTokens: null, outputTokens: null });
});

test("strips a json code fence before parsing", async () => {
  const result = await call(reply(candidate('```json\n{"ok":false}\n```')));
  assert.deepEqual(result.json, { ok: false });
});

test("strips an uppercase JSON code fence before parsing", async () => {
  const result = await call(reply(candidate('```JSON\n{"ok":true}\n```')));
  assert.deepEqual(result.json, { ok: true });
});

test("maps finishReason SAFETY to outcome blocked, status 422", async () => {
  await rejectsWith(call(reply(candidate("", "SAFETY"))), "blocked", 422);
});

test("maps a blocked prompt with no candidates to outcome blocked", async () => {
  await rejectsWith(call(reply({ promptFeedback: { blockReason: "SAFETY" } })), "blocked", 422);
});

test("maps finishReason MAX_TOKENS to outcome truncated", async () => {
  await rejectsWith(call(reply(candidate('{"ok":', "MAX_TOKENS"))), "truncated", 502);
});

test("maps no candidates to outcome malformed", async () => {
  await rejectsWith(call(reply({ candidates: [] })), "malformed", 502);
});

test("maps unparseable text to outcome malformed", async () => {
  await rejectsWith(call(reply(candidate("not json"))), "malformed", 502);
});

test("maps non-2xx to provider_error with status 502", async () => {
  await rejectsWith(call(reply({ error: { message: "quota" } }, 429)), "provider_error", 502);
});

test("maps a network failure to provider_error", async () => {
  await rejectsWith(call(async () => { throw new TypeError("fetch failed"); }), "provider_error", 502);
});

test("maps abort to timeout with status 504", async () => {
  const hanging: typeof fetch = (_input, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  await rejectsWith(call(hanging, 5), "timeout", 504);
});

test("never includes the API key or provider body in the error message", async () => {
  const providerBody = `provider secret detail ${API_KEY}`;
  const fetchImpl: typeof fetch = async () => new Response(providerBody, { status: 500 });
  await assert.rejects(call(fetchImpl), (error: unknown) => {
    assert.ok(error instanceof GeminiError);
    assert.ok(!error.message.includes(API_KEY));
    assert.ok(!error.message.includes("provider secret detail"));
    return true;
  });
  await assert.rejects(call(reply(candidate(`not json ${API_KEY}`))), (error: unknown) => {
    assert.ok(error instanceof GeminiError);
    assert.ok(!error.message.includes(API_KEY));
    return true;
  });
});
