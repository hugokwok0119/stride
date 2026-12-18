import assert from "node:assert/strict";
import test from "node:test";

import { budgetStatus } from "../lib/ai-budget.ts";
import { objectiveFact, TEMPLATES } from "../lib/engine/objectives.ts";
import { runEngine } from "../lib/engine/index.ts";
import { allowedNumbers, explainContext, explainWithGemini, parseExplainPost, parseExplainToday, UngroundedExplanationError, ungroundedNumbers } from "../lib/explain.ts";
import type { JournalBootstrap, WorkoutSession } from "../lib/journal.ts";
import { redactor } from "../lib/redact.ts";
import { TestD1 } from "./test-d1.ts";

const DAY_MS = 86_400_000;
// A Monday.
const asOf = "2026-10-19T00:00:00.000Z";
const day = (days: number, hour = 0) => new Date(Date.parse(asOf) + days * DAY_MS + hour * 3_600_000).toISOString();
const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: asOf };

function run(id: string, start: string, minutes: number, km: number): WorkoutSession {
  const end = new Date(Date.parse(start) + minutes * 60_000).toISOString();
  return {
    id, title: "Run", status: "completed", version: 1, planVersionId: null, scheduledAt: null, startedAt: start, completedAt: end,
    timezone: "UTC", provenance, originalPrescription: { exercises: [], intervals: [] }, revisions: [], actualSets: [],
    actualIntervals: [{ id: `${id}:i`, sessionId: id, intervalId: "summary", round: 1, durationSeconds: minutes * 60, distanceMeters: km * 1000, completed: true, notes: null, occurredAt: start, heartRateBpm: 150 }],
    createdAt: start,
  };
}

const half = TEMPLATES.half_marathon({ label: "Spring half", date: day(120) });
// A 3 km run with no run before it shortens the long run from the 5 km start (see engine-planner tests).
const data: JournalBootstrap = {
  ownerScope: "test", plans: [], proposals: [], symptoms: [],
  sessions: [run("short", day(-1, 7), 21, 3)],
  profileFacts: [{ ...objectiveFact(half, day(-100)), createdAt: day(-100) }],
};
const now = day(0, 10);

test("explainContext carries the latest session's changes, factors and forecasts", () => {
  const context = explainContext(data, now)!;
  assert.equal(context.sessionId, "latest");
  assert.ok(context.changes.length > 0);
  assert.equal(typeof context.factors.paceMinPerKm, "number");
  assert.equal(context.forecasts[0].label, "your half marathon goal");
  assert.equal(context.forecasts[0].unit, "s");
  assert.ok(context.forecasts[0].low <= context.forecasts[0].point && context.forecasts[0].point <= context.forecasts[0].high);
});

test("explainContext names no symptom: planner reasons say an open symptom instead", () => {
  const symptom = { id: "knee", name: "knee pain", status: "open" as const, openedAt: day(-30), resolvedAt: null, provenance, events: [] };
  const withSymptom = { ...data, symptoms: [symptom] };
  const onScreen = JSON.stringify(runEngine(withSymptom, now).plan);
  assert.ok(onScreen.includes("knee pain"), "the engine itself still names the symptom");
  const context = explainContext(withSymptom, now)!;
  const sent = JSON.stringify(context);
  assert.equal(sent.includes("knee pain"), false);
  assert.ok(sent.includes("an open symptom"));
  assert.deepEqual(ungroundedNumbers("Your long run growth is held to 5%.", allowedNumbers(context)), []);
});

// Twelve easy runs over 6 weeks, so a long run moves the pinned leg sessions (see engine-planner tests).
const easyRuns = Array.from({ length: 12 }, (_, i) => run(`r${i}`, day(-42 + Math.floor(i / 2) * 7 + 1 + (i % 2) * 2, 7), 30, 5));

test("explainContext sends no program note, program name or goal label; the screen keeps them", () => {
  const symptom = { id: "shoulder", name: "shoulder ache", status: "open" as const, openedAt: day(-30), resolvedAt: null, provenance, events: [] };
  const exercise = (id: string, name: string, notes: string | null) => ({ id, name, notes, sets: [{ reps: 8, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, restSeconds: 90 }] });
  const program = { id: "p1", planId: "program", version: 1, name: "Maple block", createdAt: day(-3), prescription: { intervals: [], exercises: [exercise("p1:0", "Pull-up", "Ease off if the shoulder ache flares"), exercise("p1:1", "Squat", null)] } };
  const pinnedData: JournalBootstrap = { ...data, symptoms: [symptom], plans: [program], sessions: [...easyRuns, run("long", day(0, 7), 90, 15)] };
  const onScreen = JSON.stringify(runEngine(pinnedData, now));
  for (const shown of ["Maple block", "Spring half", "Ease off if the shoulder ache flares"]) assert.ok(onScreen.includes(shown), shown);
  const context = explainContext(pinnedData, now)!;
  assert.ok(context.changes.some((c) => c.after?.pinned), "a pinned session is in the changes");
  const sent = JSON.stringify(context);
  for (const secret of ["Maple block", "Spring half", "Ease off", "shoulder ache"]) assert.equal(sent.includes(secret), false, secret);
  assert.ok(sent.includes("Your approved program"));
  assert.equal(context.forecasts[0].label, "your half marathon goal");
  assert.ok(context.changes.flatMap((c) => [c.before, c.after]).some((s) => s?.pinned && s.exercises[0].name === "Pull-up" && s.exercises[0].note === ""));
});

test("redaction matches whole names in any case, longest first", () => {
  const hide = redactor([["leg", "an open symptom"], ["leg cramp", "an open symptom"]]);
  assert.equal(hide("Leg cramp again; legs and legwork stay, leg work goes."), "an open symptom again; legs and legwork stay, an open symptom work goes.");
  assert.equal(redactor([["Half marathon (fallback for Spring half)", "your half marathon goal"]])("before Half marathon (fallback for Spring half)."), "before your half marathon goal.");
  assert.equal(redactor([])("unchanged"), "unchanged");
});

test("explainContext never sends the real session id, so an imported activity id stays home", () => {
  const sent = JSON.stringify(explainContext({ ...data, sessions: [run("strava:12345678901", day(-1, 7), 21, 3)] }, now));
  for (const secret of ["strava:", "12345678901"]) assert.equal(sent.includes(secret), false, secret);
});

test("explainContext is null without a completed session", () => {
  assert.equal(explainContext({ ...data, sessions: [] }, now), null);
});

test("context numbers are grounded in any form of their own unit", () => {
  const allowed = allowedNumbers({ sessionId: "s1", changes: [], factors: { sessionsPerWeek: 3, sessionsReason: "after 4 weeks", longestKm: 44.6, paceMinPerKm: 6.5, loadRatio: 0.8 }, forecasts: [] });
  for (const text of ["3 sessions", "4 weeks", "44.6 km", "44,600 m", "6.5 min/km", "6:30 per km", "390 seconds", "0.8 times", "80%"]) assert.deepEqual(ungroundedNumbers(text, allowed), [], text);
});

test("a context number does not ground the same figure in another unit", () => {
  const exercise = { name: "pull-up", sets: 4, reps: 8, holdSeconds: null, loadLb: 135, loadNote: null, restSeconds: 90, group: null, suggested: false, note: "" };
  const session = { id: "a", date: "2026-10-22T00:00:00.000Z", kind: "calisthenics_upper" as const, minutes: 50, distanceKm: 12, groups: [], reason: "", exercises: [exercise] };
  const allowed = allowedNumbers({
    sessionId: "s1", changes: [{ type: "added", before: null, after: session, reason: "held to 5%" }],
    factors: { sessionsPerWeek: 3, sessionsReason: "", longestKm: null, paceMinPerKm: 7, loadRatio: 0.8 },
    forecasts: [{ label: "your half marathon goal", point: 8100, low: 7680, high: 8640, unit: "s" }, { label: "your pull-up goal", point: 11, low: 9, high: 13, unit: "reps" }],
  });
  for (const text of ["50 sets", "50 km", "12 minutes", "8 sets", "4 reps", "135 kg", "90 minutes", "5 km", "3 km", "22 km", "11 sets", "8100 m", "50-rep"]) assert.equal(ungroundedNumbers(text, allowed).length, 1, text);
  for (const text of ["50 minutes", "50-minute", "12 km", "4 sets", "8 reps", "135 lb", "90 s", "5%", "Thursday 22", "11 reps", "2:15:00", "2:15", "from 128 to 144 minutes"]) assert.deepEqual(ungroundedNumbers(text, allowed), [], text);
});

test("digits inside ids are not allowed numbers", () => {
  const pinned = { id: "pinned-1", date: "2026-10-20T00:00:00.000Z", kind: "calisthenics_upper" as const, minutes: 30, distanceKm: null, groups: [], reason: "updated by your approval", exercises: [], pinned: true as const, planVersionId: "7f3e45a2-9c81-4b37-a1d0-2e6f8b904c15" };
  const allowed = allowedNumbers({ sessionId: "s1", changes: [{ type: "updated", before: { ...pinned, planVersionId: "a" }, after: pinned, reason: "updated by your approval" }], factors: { sessionsPerWeek: 3, sessionsReason: "", longestKm: null, paceMinPerKm: 7, loadRatio: 0.8 }, forecasts: [] });
  assert.deepEqual(ungroundedNumbers("45 km, 81 reps, 904 sets, 37 minutes", allowed), ["45 km", "81 reps", "904 sets", "37 minutes"]);
});

test("ungroundedNumbers rounds to the reply's precision", () => {
  const km = [{ value: 44.6, unit: "km" as const }];
  assert.deepEqual(ungroundedNumbers("Your long run is about 45 km.", km), []);
  assert.deepEqual(ungroundedNumbers("Your long run is 44.6 km.", km), []);
  assert.deepEqual(ungroundedNumbers("Your long run is 44.5 km.", km), ["44.5 km"]);
});

test("a percentage passes when its 0-1 form is in the context", () => {
  assert.deepEqual(ungroundedNumbers("You completed 80% of sessions.", allowedNumbers({ sessionId: "s", changes: [], factors: { sessionsPerWeek: 3, sessionsReason: "", longestKm: null, paceMinPerKm: 7, loadRatio: 0.8 }, forecasts: [] })), []);
});

test("a number the engine did not produce is flagged with its unit", () => {
  assert.deepEqual(ungroundedNumbers("Build up to 50 km next week.", [{ value: 44.6, unit: "km" }, { value: 3, unit: null }, { value: 80, unit: "%" }]), ["50 km"]);
});

test("a clock time is read as seconds or minutes", () => {
  assert.deepEqual(ungroundedNumbers("Hold 4:32 marathon pace.", [{ value: 272, unit: "s" }]), []);
  assert.deepEqual(ungroundedNumbers("Finish in 3:30:00.", [{ value: 12_600, unit: "s" }]), []);
  assert.deepEqual(ungroundedNumbers("Hold 4:40 pace.", [{ value: 272, unit: "s" }]), ["4:40"]);
});

test("a reply with no numbers passes", () => {
  assert.deepEqual(ungroundedNumbers("Your plan eased off after a short run.", []), []);
});

test("calendar days and weekdays of the change dates are allowed", () => {
  const context = explainContext(data, now)!;
  const date = new Date((context.changes[0].after ?? context.changes[0].before)!.date);
  assert.deepEqual(ungroundedNumbers(`On the ${date.getUTCDate()}th`, allowedNumbers(context)), []);
});

test("a local today that differs from the UTC date moves the context's change dates", () => {
  // Sunday 20:00 UTC is already Monday in Hong Kong, so the plan starts a week later there.
  const sunday = day(6, 20);
  const dates = (today?: string) => explainContext(data, sunday, today)?.changes.map((c) => (c.after ?? c.before)!.date);
  const utc = dates();
  const local = dates("2026-10-26");
  assert.ok(utc && local);
  assert.notDeepEqual(local, utc);
  assert.equal(explainContext(data, sunday, "2026-10-26")!.today, "2026-10-26");
});

test("today must be a calendar date within a day of the context time", () => {
  assert.equal(parseExplainToday("2026-10-18", now), "2026-10-18");
  assert.equal(parseExplainToday("2026-10-20", now), "2026-10-20");
  for (const bad of [null, "2026-10-21", "2026-10-17", "19 Oct"]) assert.throws(() => parseExplainToday(bad, now), String(bad));
});

test("parseExplainPost needs consent, a digest, a time and the local day, and nothing else", () => {
  const body = { contextDigest: "a".repeat(64), contextAsOf: now, today: "2026-10-19", consent: true };
  assert.deepEqual(parseExplainPost(body), body);
  for (const bad of [{ ...body, consent: false }, { ...body, contextDigest: "x" }, { ...body, contextAsOf: "today" }, { ...body, today: "2026-10-22" }, { ...body, today: undefined }, { ...body, changes: [] }]) {
    assert.throws(() => parseExplainPost(bad), JSON.stringify(bad));
  }
});

function geminiFetch(reply: unknown) {
  const requests: Array<{ system: string; user: string }> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push({ system: body.systemInstruction.parts[0].text, user: body.contents[0].parts[0].text });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const at = new Date("2026-11-01T12:00:00.000Z");

test("explainWithGemini returns a grounded explanation and serves the same diff from cache", async () => {
  const db = new TestD1() as unknown as D1Database;
  const context = explainContext(data, now)!;
  const { fetchImpl, requests } = geminiFetch({ explanation: "Your short run lowered your longest run, so the long run is shorter." });
  const options = { context, ownerId: "owner", apiKey: "key", model: "m", fetchImpl, now: at };
  const first = await explainWithGemini(db, options);
  assert.match(first.explanation, /short run/);
  assert.equal(first.budget.remaining, 9);
  assert.ok(requests[0].user.includes(JSON.stringify(context)));
  const second = await explainWithGemini(db, options);
  assert.equal(second.explanation, first.explanation);
  assert.equal(requests.length, 1);
  assert.equal((await budgetStatus(db, at)).used, 1);
});

test("explainWithGemini rejects an ungrounded reply, spends the call and does not cache it", async () => {
  const db = new TestD1() as unknown as D1Database;
  const context = explainContext(data, now)!;
  const { fetchImpl, requests } = geminiFetch({ explanation: "Run 977 km next week." });
  const options = { context, ownerId: null, apiKey: "key", model: "m", fetchImpl, now: at };
  await assert.rejects(explainWithGemini(db, options), (error: unknown) => error instanceof UngroundedExplanationError && error.numbers.join() === "977 km");
  await assert.rejects(explainWithGemini(db, options), UngroundedExplanationError);
  assert.equal(requests.length, 2);
  assert.equal((await budgetStatus(db, at)).used, 2);
});
