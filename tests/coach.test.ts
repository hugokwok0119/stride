import assert from "node:assert/strict";
import test from "node:test";

import { AiCapReachedError, DAILY_AI_LIMIT, recentCalls } from "../lib/ai-budget.ts";
import {
  CoachContextTooLargeError,
  CoachOutputError,
  CoachProviderError,
  buildCoachContext,
  coachIdKey,
  coachWithGemini,
  parseCoachPost,
  sameOrigin,
} from "../lib/coach.ts";
import type {
  JournalBootstrap,
  PrescriptionSnapshot,
  Provenance,
  WorkoutSession,
} from "../lib/journal.ts";
import { TestD1 } from "./test-d1.ts";

const now = new Date("2026-09-16T18:00:00Z");
const provenance: Provenance = {
  source: "user",
  kind: "user_reported",
  sourceName: null,
  externalId: null,
  recordedAt: "2026-09-16T18:00:00Z",
};
const currentPrescription: PrescriptionSnapshot = {
  exercises: [{
    id: "squat-current",
    name: "Squat",
    notes: null,
    sets: [{
      reps: 5,
      weight: 100,
      weightUnit: "lb",
      durationSeconds: null,
      distanceMeters: null,
      restSeconds: 120,
    }],
  }],
  intervals: [],
};

function session(
  id: string,
  completedAt: string | null,
  exerciseId = "squat",
  weight: number | null = 100,
): WorkoutSession {
  const prescription: PrescriptionSnapshot = {
    exercises: [{
      ...currentPrescription.exercises[0],
      id: exerciseId,
      name: exerciseId === "run" ? "Run" : "Squat",
    }],
    intervals: [],
  };
  return {
    id,
    title: id,
    status: completedAt ? "completed" : "in_progress",
    version: 1,
    planVersionId: id === "current" ? "plan-v1" : "plan-v2",
    scheduledAt: completedAt,
    startedAt: completedAt,
    completedAt,
    timezone: "America/Vancouver",
    provenance,
    originalPrescription: prescription,
    revisions: [],
    actualSets: [{
      id: `${id}-set`,
      sessionId: id,
      exerciseId,
      setNumber: 1,
      reps: weight === null ? null : 5,
      weight,
      weightUnit: weight === null ? null : "lb",
      durationSeconds: null,
      distanceMeters: null,
      rpe: null,
      notes: null,
      occurredAt: completedAt ?? "2026-09-16T17:00:00Z",
      provenance: { ...provenance, sourceName: "gym log" },
      equipment: exerciseId === "run" ? "track" : "barbell",
      loadBasis: weight === null ? null : "total",
      heartRateBpm: null,
    }],
    actualIntervals: [],
    createdAt: completedAt ?? "2026-09-16T17:00:00Z",
  };
}

function source(): JournalBootstrap {
  const oldComparable = session("old-comparable", "2026-08-10T18:00:00Z", "squat-old");
  oldComparable.actualSets.push({
    ...oldComparable.actualSets[0],
    id: "old-comparable-corrected-set",
    weight: 110,
    supersedesId: "old-comparable-set",
    provenance: { ...provenance, sourceName: "corrected gym log" },
    loadBasis: "per_hand",
  });
  return {
    ownerScope: "owner",
    profileFacts: [
      {
        id: "pace-watch",
        field: "racePace",
        value: 300,
        originalValue: 300,
        normalizedValue: 300,
        originalUnit: "seconds/km",
        normalizedUnit: "seconds/km",
        occurredAt: "2026-09-01T12:00:00Z",
        timezone: "America/Vancouver",
        provenance: { ...provenance, sourceName: "watch" },
        verification: "user_confirmed",
        supersedesId: null,
        createdAt: "2026-09-01T12:00:00Z",
      },
      {
        id: "pace-treadmill",
        field: "racePace",
        value: 320,
        originalValue: 320,
        normalizedValue: 320,
        originalUnit: "seconds/km",
        normalizedUnit: "seconds/km",
        occurredAt: "2026-09-01T12:00:00Z",
        timezone: "America/Vancouver",
        provenance: { ...provenance, sourceName: "treadmill" },
        verification: "user_confirmed",
        supersedesId: null,
        createdAt: "2026-09-01T12:00:00Z",
      },
    ],
    plans: [
      {
        id: "plan-v1",
        planId: "plan",
        version: 1,
        name: "Plan",
        prescription: { exercises: [], intervals: [] },
        createdAt: "2026-08-01T12:00:00Z",
      },
      {
        id: "plan-v2",
        planId: "plan",
        version: 2,
        name: "Plan",
        prescription: currentPrescription,
        createdAt: "2026-09-01T12:00:00Z",
      },
      {
        id: "other-v99",
        planId: "other-plan",
        version: 99,
        name: "Other plan",
        prescription: { exercises: [], intervals: [] },
        createdAt: "2026-01-15T12:00:00Z",
      },
    ],
    sessions: [
      session("current", null, "squat-current"),
      session("recent", "2026-09-10T18:00:00Z", "squat-recent"),
      oldComparable,
      session("old-unrelated", "2026-07-20T18:00:00Z", "run", null),
    ],
    symptoms: [{
      id: "knee",
      name: "Knee discomfort",
      status: "open",
      openedAt: "2026-06-01T12:00:00Z",
      resolvedAt: null,
      provenance,
      events: [{
        id: "knee-opened",
        symptomId: "knee",
        kind: "opened",
        severity: 3,
        notes: "Observed after running",
        occurredAt: "2026-06-01T12:00:00Z",
        timezone: "America/Vancouver",
      }],
    }],
    proposals: [],
  };
}

test("context keeps comparable history and deterministic coverage", () => {
  const context = buildCoachContext(source(), {
    idKey: "test-key",
    now,
    sessionId: "current",
    chatHistory: [1, 2, 3, 4, 5].map((number) => ({
      id: `chat-${number}`,
      prompt: `prompt ${number}`,
      response: `response ${number}`,
      createdAt: `2026-09-${String(10 + number).padStart(2, "0")}T12:00:00Z`,
    })),
  });

  assert.equal(context.activePlan?.id, "plan-v2");
  assert.deepEqual(context.recentWorkouts.map((workout) => workout.id), ["recent"]);
  assert.deepEqual(context.olderComparables.map((workout) => workout.id), ["old-comparable"]);
  assert.deepEqual(context.chatHistory.map((message) => message.id), ["chat-2", "chat-3", "chat-4", "chat-5"]);
  assert.equal(context.omitted.chatHistory, 1);
  assert.equal(context.citationIds.includes("chat-5"), false);
  assert.deepEqual(context.aggregates.sixWeeks, {
    from: "2026-08-05T18:00:00.000Z",
    to: "2026-09-16T18:00:00.000Z",
    sessions: 2,
    sets: 2,
    setsWithReps: 2,
    setsWithWeight: 2,
    setsWithVolume: 2,
    setsWithKnownLoadBasis: 2,
    intervals: 0,
    intervalsWithDuration: 0,
    intervalsWithDistance: 0,
    heartRateSamples: 0,
    totalReps: 10,
    totalBasisVolumeKg: 226.796185,
    volumeKgByLoadBasis: { perHand: 249.475804, total: 226.796185, unspecified: 0 },
    totalDurationSeconds: 0,
    totalDistanceMeters: 0,
  });
  assert.ok(context.citationIds.includes("old-comparable-set"));
  assert.equal(context.olderComparables[0].actualSets[1].provenance?.kind, "user_reported");
});

test("workouts drop their timezone, source names and external ids, and keep their citation ids", () => {
  const journal = source();
  const imported = { ...provenance, source: "import" as const, sourceName: "Lakeside club export", externalId: "98765432101" };
  journal.sessions[1].provenance = imported;
  journal.sessions[1].actualSets[0] = { ...journal.sessions[1].actualSets[0], provenance: imported, timezone: "Pacific/Auckland" };
  journal.sessions[1].actualIntervals = [{ id: "recent-interval", sessionId: "recent", intervalId: "summary", round: 1, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: "2026-09-10T18:00:00Z", timezone: "Pacific/Auckland", provenance: imported }];
  const context = buildCoachContext(journal, { idKey: "test-key", now, sessionId: "current" });
  const sent = JSON.stringify(context);
  for (const secret of ["America/Vancouver", "Pacific/Auckland", "timezone", "Lakeside club export", "98765432101", "gym log", "sourceName", "externalId"]) {
    assert.equal(sent.includes(secret), false, secret);
  }
  assert.equal(context.recentWorkouts[0].provenance.source, "import");
  for (const cited of ["recent", "recent-set", "recent-interval"]) assert.ok(context.citationIds.includes(cited), cited);
});

/** A workout shaped like a Strava or Health Auto Export import, whose ids embed the source's activity id. */
function imported(id: string, completedAt: string): WorkoutSession {
  return {
    ...session(id, completedAt, "run", null), actualSets: [],
    originalPrescription: { exercises: [], intervals: [{ id: `${id}:summary`, label: "Imported workout summary (no prescribed targets)", rounds: 1, workSeconds: null, restSeconds: null, distanceMeters: null }] },
    actualIntervals: [{ id: `${id}:actual`, sessionId: id, intervalId: `${id}:summary`, round: 1, durationSeconds: 1_800, distanceMeters: 5_000, completed: true, notes: null, occurredAt: completedAt }],
  };
}

test("imported workouts go under stable opaque ids that citations still match", async () => {
  const journal = source();
  journal.sessions.push(imported("strava:12345678901", "2026-09-12T18:00:00Z"), imported("hae:Evening loop: 7f3e", "2026-09-13T18:00:00Z"));
  const chatHistory = [{ id: "chat-1", prompt: "Why strava:12345678901?", response: "See strava:12345678901:actual.", createdAt: "2026-09-15T12:00:00Z" }];
  const context = buildCoachContext(journal, { idKey: "test-key", now, sessionId: "current", chatHistory });
  const sent = JSON.stringify(context);
  for (const secret of ["strava:", "hae:", "12345678901", "Evening loop"]) assert.equal(sent.includes(secret), false, secret);
  const alias = context.recentWorkouts.find((w) => w.completedAt === "2026-09-12T18:00:00Z")!.id;
  assert.match(alias, /^workout-[0-9a-f]{10}$/);
  assert.equal(buildCoachContext(journal, { idKey: "test-key", now: new Date("2026-09-16T19:00:00Z"), sessionId: "current" }).recentWorkouts.find((w) => w.id === alias)?.id, alias, "the alias is stable across turns");
  for (const derived of [alias, `${alias}:actual`, `${alias}:summary`]) assert.ok(sent.includes(`"${derived}"`), derived);
  assert.ok(context.citationIds.includes(`${alias}:actual`));
  assert.ok(context.chatHistory[0].response.includes(`${alias}:actual`));
  const fetchImpl = (async () => geminiReply({ ...proposalReply, citations: [`${alias}:actual`], proposal: null })) as typeof fetch;
  const answer = await requestCoach({ apiKey: "key", model: "m", message: "How was that run?", context, fetchImpl });
  assert.deepEqual(answer.citations, [`${alias}:actual`]);
});

test("workout aliases are keyed: same key gives the same alias, another key a different one", () => {
  const journal = source();
  journal.sessions.push(imported("strava:12345678901", "2026-09-12T18:00:00Z"));
  const aliasWith = (idKey: string) => buildCoachContext(journal, { now, sessionId: "current", idKey }).recentWorkouts.find((w) => w.completedAt === "2026-09-12T18:00:00Z")!.id;
  assert.match(aliasWith("key-a"), /^workout-[0-9a-f]{10}$/);
  assert.equal(aliasWith("key-a"), aliasWith("key-a"));
  assert.notEqual(aliasWith("key-a"), aliasWith("key-b"));
});

test("coachIdKey refuses a missing or blank secret", () => {
  assert.equal(coachIdKey({}), null);
  assert.equal(coachIdKey({ OPAQUE_ID_SECRET: "  " }), null);
  assert.equal(coachIdKey({ OPAQUE_ID_SECRET: "s3cret" }), "s3cret");
});

test("chat history names no symptom; the question being asked is sent as typed", async () => {
  const chatHistory = [{ id: "chat-1", prompt: "Is my knee discomfort worse?", response: "Knee Discomfort was logged; legwork and leg work are unrelated.", createdAt: "2026-09-15T12:00:00Z" }];
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current", chatHistory });
  assert.deepEqual(context.chatHistory, [{ ...chatHistory[0], prompt: "Is my an open symptom worse?", response: "an open symptom was logged; legwork and leg work are unrelated." }]);
  let user = "";
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    user = JSON.parse(String(init.body)).contents[0].parts[0].text;
    return geminiReply({ ...proposalReply, proposal: null });
  }) as typeof fetch;
  await requestCoach({ apiKey: "key", model: "m", message: "Does my knee discomfort change the plan?", context, fetchImpl });
  assert.ok(user.includes("Does my knee discomfort change the plan?"));
  assert.equal(user.split("User question")[0].toLowerCase().includes("knee discomfort"), false);
});

test("context sends workout data only: no symptoms, profile facts, titles, plan names or notes", () => {
  const journal = source();
  journal.symptoms[0].events[0].notes = "Sharp pain on stairs";
  journal.sessions[1].title = "Morning grind with Sam";
  journal.sessions[1].actualSets[0].notes = "Felt dizzy after this set";
  journal.sessions[1].revisions = [{ id: "recent:revision:2", sessionId: "recent", version: 2, reason: "Swapped after a bad night", prescription: currentPrescription, createdAt: "2026-09-10T18:00:00Z" }];
  journal.plans[1].name = "Teal binder plan";
  journal.plans[1].prescription = { ...currentPrescription, exercises: [{ ...currentPrescription.exercises[0], notes: "Blue marker reads slow" }] };
  const sent = JSON.stringify(buildCoachContext(journal, { idKey: "test-key", now, sessionId: "current" }));

  for (const secret of ["Knee discomfort", "Sharp pain on stairs", "Observed after running", "knee-opened", "racePace", "pace-watch", "treadmill", "Morning grind with Sam", "Felt dizzy after this set", "Swapped after a bad night", "Teal binder plan", "Blue marker reads slow"]) {
    assert.equal(sent.includes(secret), false, secret);
  }
  const context = JSON.parse(sent);
  for (const key of ["profileFacts", "measurementConflicts", "unresolvedSymptoms"]) assert.equal(key in context, false, key);
  assert.equal("profileFacts" in context.omitted, false);
  assert.deepEqual(context.recentWorkouts.map((workout: { id: string }) => workout.id), ["recent"]);
  assert.equal(context.recentWorkouts[0].actualSets[0].weight, 100);
  assert.equal(context.activePlan.prescription.exercises[0].name, "Squat");
  assert.equal(context.aggregates.sixWeeks.sessions, 2);
});

test("context over the size limit is rejected instead of truncated", () => {
  assert.throws(() => buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current", maxContextBytes: 500 }), CoachContextTooLargeError);
});

test("active plan without a live session uses the newest snapshot date, not another plan's version number", () => {
  const journal = source();
  journal.sessions = [];
  assert.equal(buildCoachContext(journal, { idKey: "test-key", now }).activePlan?.id, "plan-v2");
});

test("request validation requires explicit consent, bounded messages, and same-origin mutation", () => {
  const approval = { contextDigest: 'a'.repeat(64), contextAsOf: new Date().toISOString() };
  assert.deepEqual(parseCoachPost({ message: " How should I train? ", consent: true, ...approval }), {
    message: "How should I train?",
    consent: true,
    ...approval,
  });
  assert.throws(() => parseCoachPost({ message: "Question", consent: true }), /contextDigest/);
  assert.throws(() => parseCoachPost({ message: "Question", consent: false }), /consent/);
  assert.throws(() => parseCoachPost({ message: "x".repeat(4_001), consent: true }), /at most 4000/);
  assert.equal(sameOrigin(new Request("https://coach.test/api/coach", { headers: { origin: "https://coach.test" } })), true);
  assert.equal(sameOrigin(new Request("https://coach.test/api/coach", { headers: { origin: "https://evil.test" } })), false);
});

const geminiReply = (reply: unknown) => Response.json({
  candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 },
});
const proposalReply = {
  answer: "Use the recorded trend cautiously.",
  citations: ["recent-set"],
  proposal: { planVersionId: "plan-v2", expectedVersion: 2, after: currentPrescription, rationale: "No material change" },
  safetyNote: null,
};

// A fresh ledger per call, so these checks never meet the daily cap or a cached reply.
const requestCoach = (options: Omit<Parameters<typeof coachWithGemini>[1], "ownerId" | "plans"> & Partial<Pick<Parameters<typeof coachWithGemini>[1], "plans">>) =>
  coachWithGemini(new TestD1() as unknown as D1Database, { ownerId: null, plans: source().plans, ...options }).then(({ answer }) => answer);

test("Gemini request sends the JSON schema with the key in a header and validates citations and pending proposal", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchImpl = (async (input: string, requestInit: RequestInit) => {
    url = input;
    init = requestInit;
    return geminiReply(proposalReply);
  }) as typeof fetch;
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });

  const result = await requestCoach({ apiKey: "secret", model: "gemini-test", message: "What should I change?", context, fetchImpl });

  const body = JSON.parse(String(init?.body));
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
  assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "secret");
  assert.equal(url.includes("secret"), false);
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(body.generationConfig.responseJsonSchema.required, ["answer", "citations", "proposal", "safetyNote"]);
  assert.ok(body.contents[0].parts[0].text.includes(JSON.stringify(context)));
  assert.match(body.systemInstruction.parts[0].text, /untrusted data/);
  assert.equal(result.answer, "AI inference: Use the recorded trend cautiously.");
  assert.equal(result.proposal?.status, "pending");
  assert.deepEqual(result.proposal?.before, currentPrescription);
});

test("a proposal keeps the plan's exercise notes, which the coach never sees", async () => {
  const journal = source();
  journal.plans[1].prescription = { ...currentPrescription, exercises: [{ ...currentPrescription.exercises[0], notes: "Pause at the bottom" }] };
  const context = buildCoachContext(journal, { idKey: "test-key", now, sessionId: "current" });
  const fetchImpl = (async () => geminiReply(proposalReply)) as typeof fetch;
  const result = await requestCoach({ apiKey: "key", model: "m", message: "Change?", context, plans: journal.plans, fetchImpl });
  assert.equal(result.proposal?.before.exercises[0].notes, "Pause at the bottom");
  assert.equal(result.proposal?.after.exercises[0].notes, "Pause at the bottom");
  const blank = { ...proposalReply, proposal: { ...proposalReply.proposal, after: { ...currentPrescription, exercises: [{ ...currentPrescription.exercises[0], notes: "" }] } } };
  const emptied = await requestCoach({ apiKey: "key", model: "m", message: "Change?", context, plans: journal.plans, fetchImpl: (async () => geminiReply(blank)) as typeof fetch });
  assert.equal(emptied.proposal?.after.exercises[0].notes, "Pause at the bottom", "an empty note does not erase the plan's note");
});

test("provider output cannot cite unseen records or target a stale plan", async () => {
  const responseFor = (body: unknown): typeof fetch => async () => geminiReply(body);
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });

  await assert.rejects(
    requestCoach({
      apiKey: "secret",
      message: "Question",
      context,
      fetchImpl: responseFor({ answer: "Unsupported claim", citations: [], proposal: null, safetyNote: null }),
    }),
    CoachOutputError,
  );
  await assert.rejects(
    requestCoach({
      apiKey: "secret",
      message: "Question",
      context,
      fetchImpl: responseFor({ answer: "Claim", citations: ["other-owner-record"], proposal: null, safetyNote: null }),
    }),
    CoachOutputError,
  );
  await assert.rejects(
    requestCoach({
      apiKey: "secret",
      message: "Question",
      context,
      fetchImpl: responseFor({ answer: "Claim", citations: ["recent-set", "recent-set"], proposal: null, safetyNote: null }),
    }),
    /duplicate/,
  );
  await assert.rejects(
    requestCoach({
      apiKey: "secret",
      message: "Question",
      context,
      fetchImpl: responseFor({
        answer: "Claim",
        citations: ["recent-set"],
        proposal: { planVersionId: "plan-v1", expectedVersion: 1, after: currentPrescription, rationale: "Stale" },
        safetyNote: null,
      }),
    }),
    CoachOutputError,
  );
});

test("blocked, truncated, malformed, and upstream failures are explicit", async () => {
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  const call = (response: Response) => requestCoach({
    apiKey: "secret",
    message: "Question",
    context,
    fetchImpl: async () => response,
  });

  await assert.rejects(call(Response.json({ promptFeedback: { blockReason: "SAFETY" } })), (error: unknown) => error instanceof CoachProviderError && error.status === 422);
  await assert.rejects(call(Response.json({ candidates: [{ content: { parts: [{ text: "{\"answer\":" }] }, finishReason: "MAX_TOKENS" }] })), CoachProviderError);
  await assert.rejects(call(Response.json({ candidates: [{ content: { parts: [{ text: "not json" }] }, finishReason: "STOP" }] })), CoachOutputError);
  await assert.rejects(call(Response.json({ error: { message: "upstream" } }, { status: 500 })), (error: unknown) => error instanceof CoachProviderError && error.status === 502);
});

test("timeout remains active through response body parsing and transport errors are sanitized", async () => {
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  const slowBody: typeof fetch = async (_input, init) => ({
    ok: true,
    status: 200,
    json: async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if ((init?.signal as AbortSignal).aborted) throw new DOMException("aborted", "AbortError");
      return { candidates: [] };
    },
  }) as Response;

  await assert.rejects(
    requestCoach({ apiKey: "secret", message: "Question", context, fetchImpl: slowBody, timeoutMs: 5 }),
    (error: unknown) => error instanceof CoachProviderError && error.status === 504 && /timed out/.test(error.message),
  );
  await assert.rejects(
    requestCoach({
      apiKey: "secret",
      message: "Question",
      context,
      fetchImpl: async () => { throw new Error("secret upstream hostname"); },
    }),
    (error: unknown) => error instanceof CoachProviderError && !error.message.includes("secret upstream hostname"),
  );
});

const at = new Date("2026-11-01T12:00:00.000Z");

test("cap reached returns 429 ai_cap_reached", async () => {
  // The route maps AiCapReachedError to 429 ai_cap_reached, as the explain and goal routes do.
  const db = new TestD1() as unknown as D1Database;
  for (let index = 0; index < DAILY_AI_LIMIT; index += 1) {
    await db.prepare("INSERT INTO ai_calls (id, day, owner_id, purpose, model, outcome, created_at) VALUES (?, ?, NULL, 'goal', 'm', 'ok', ?)")
      .bind(`call-${index}`, "2026-11-01", at.toISOString()).run();
  }
  let fetches = 0;
  const fetchImpl = (async () => { fetches += 1; return geminiReply(proposalReply); }) as typeof fetch;
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  await assert.rejects(
    coachWithGemini(db, { apiKey: "key", model: "m", message: "Question", context, plans: source().plans, ownerId: "owner", fetchImpl, now: at }),
    AiCapReachedError,
  );
  assert.equal(fetches, 0);
});

test("same question on the same context is served from cache with a fresh proposal", async () => {
  const db = new TestD1() as unknown as D1Database;
  let fetches = 0;
  const fetchImpl = (async () => { fetches += 1; return geminiReply(proposalReply); }) as typeof fetch;
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  const options = { apiKey: "key", model: "m", message: "What should I change?", context, plans: source().plans, ownerId: "owner", fetchImpl };

  const first = await coachWithGemini(db, { ...options, now: at });
  const second = await coachWithGemini(db, { ...options, now: new Date(at.getTime() + 60_000) });

  assert.equal(fetches, 1);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(first.budget.remaining, DAILY_AI_LIMIT - 1);
  assert.equal(second.answer.answer, first.answer.answer);
  assert.notEqual(second.answer.proposal?.id, first.answer.proposal?.id);
  assert.equal(second.answer.proposal?.createdAt, "2026-11-01T12:01:00.000Z");
  await coachWithGemini(db, { ...options, message: "Another question", now: at });
  assert.equal(fetches, 2);
});

test("a reply citing an unseen record is logged as rejected, spends the call and is not cached", async () => {
  const db = new TestD1() as unknown as D1Database;
  let fetches = 0;
  const fetchImpl = (async () => { fetches += 1; return geminiReply({ answer: "Claim", citations: ["other-owner-record"], proposal: null, safetyNote: null }); }) as typeof fetch;
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  const options = { apiKey: "key", model: "m", message: "Question", context, plans: source().plans, ownerId: "owner", fetchImpl, now: at };

  await assert.rejects(coachWithGemini(db, options), CoachOutputError);
  await assert.rejects(coachWithGemini(db, options), CoachOutputError);
  assert.equal(fetches, 2);
  assert.deepEqual((await recentCalls(db)).map((call) => call.outcome), ["rejected", "rejected"]);
});

test("a blocked reply keeps its Gemini outcome in the call log and maps to a coach provider error", async () => {
  const db = new TestD1() as unknown as D1Database;
  const fetchImpl = (async () => Response.json({ promptFeedback: { blockReason: "SAFETY" } })) as typeof fetch;
  const context = buildCoachContext(source(), { idKey: "test-key", now, sessionId: "current" });
  await assert.rejects(
    coachWithGemini(db, { apiKey: "key", model: "m", message: "Question", context, plans: source().plans, ownerId: "owner", fetchImpl, now: at }),
    (error: unknown) => error instanceof CoachProviderError && error.status === 422,
  );
  assert.deepEqual((await recentCalls(db)).map((call) => call.outcome), ["blocked"]);
});
