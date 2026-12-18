// Stable free-tier Flash model per https://ai.google.dev/gemini-api/docs/models and /pricing (checked 2026-11-01).
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 2_000;
const BLOCKED_FINISH_REASONS = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);

type GeminiOutcome = "timeout" | "provider_error" | "blocked" | "truncated" | "malformed";

export class GeminiError extends Error {
  readonly status: number;
  readonly outcome: GeminiOutcome;

  constructor(outcome: GeminiOutcome, status: number, message: string) {
    super(message);
    this.outcome = outcome;
    this.status = status;
  }
}

interface GenerateJsonOptions {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  schema: object;
  maxOutputTokens?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export async function generateJson(options: GenerateJsonOptions): Promise<{
  json: unknown;
  usage: { promptTokens: number | null; outputTokens: number | null };
  latencyMs: number;
}> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let body: GeminiResponse;
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `https://generativelanguage.googleapis.com/v1beta/models/${options.model}:generateContent`,
      {
        method: "POST",
        // Key goes in a header, never the URL, so it stays out of logs.
        headers: { "x-goog-api-key": options.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: options.system }] },
          contents: [{ role: "user", parts: [{ text: options.user }] }],
          // Field names per https://ai.google.dev/api/generate-content#generationconfig (responseSchema is deprecated).
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: options.schema,
            maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
            // Thought tokens count against maxOutputTokens (https://ai.google.dev/gemini-api/docs/thinking), so keep reasoning short.
            // thinkingLevel needs Gemini 3 or later; earlier models return an error (https://ai.google.dev/api/generate-content#ThinkingLevel).
            thinkingConfig: { thinkingLevel: "LOW" },
          },
        }),
        signal: controller.signal,
      },
    );
    if (!response.ok) throw new GeminiError("provider_error", 502, `Gemini returned ${response.status}.`);
    body = await response.json() as GeminiResponse;
  } catch (error) {
    if (controller.signal.aborted) throw new GeminiError("timeout", 504, "The Gemini request timed out.");
    if (error instanceof GeminiError) throw error;
    throw new GeminiError("provider_error", 502, "The Gemini request failed.");
  } finally {
    clearTimeout(timeout);
  }

  const candidate = body.candidates?.[0];
  if (body.promptFeedback?.blockReason || BLOCKED_FINISH_REASONS.has(candidate?.finishReason ?? "")) {
    throw new GeminiError("blocked", 422, "Gemini blocked this request.");
  }
  if (candidate?.finishReason === "MAX_TOKENS") {
    throw new GeminiError("truncated", 502, "The Gemini response was cut off.");
  }
  const text = candidate?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("").trim();
  let json: unknown;
  try {
    json = JSON.parse(text?.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1") ?? "");
  } catch {
    throw new GeminiError("malformed", 502, "Gemini returned malformed JSON.");
  }
  const { candidatesTokenCount, thoughtsTokenCount } = body.usageMetadata ?? {};
  return {
    json,
    usage: {
      promptTokens: body.usageMetadata?.promptTokenCount ?? null,
      outputTokens: candidatesTokenCount == null && thoughtsTokenCount == null
        ? null
        : (candidatesTokenCount ?? 0) + (thoughtsTokenCount ?? 0),
    },
    latencyMs: Date.now() - started,
  };
}
