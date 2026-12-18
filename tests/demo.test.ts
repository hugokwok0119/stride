import assert from "node:assert/strict";
import test from "node:test";

import { DEMO_OWNER_ID, demoArchive, importDemo } from "../lib/demo.ts";
import { metrics, readObjectives } from "../lib/engine/objectives.ts";
import { journalGet, journalPost } from "../lib/journal-api.ts";
import { bootstrapJournal } from "../lib/store.ts";
import { parseJournalArchive } from "../lib/validation.ts";
import { TestD1 } from "./test-d1.ts";

const now = new Date("2026-12-18T12:00:00.000Z");
const WEEK_MS = 7 * 86_400_000;

async function seeded() {
  const db = new TestD1() as unknown as D1Database;
  await importDemo(db, now);
  return db;
}

test("demoArchive passes parseJournalArchive", () => {
  assert.doesNotThrow(() => parseJournalArchive(demoArchive(now)));
});

test("demoArchive has no symptoms, notes, names or real import ids", () => {
  const archive = demoArchive(now);
  assert.equal(DEMO_OWNER_ID, "demo");
  assert.deepEqual(archive.symptoms, []);
  assert.deepEqual(archive.coachResponses ?? [], []);
  const text = JSON.stringify(archive);
  assert.doesNotMatch(text, /"notes":"/);
  assert.doesNotMatch(text, /strava:|hae:/);
  assert.doesNotMatch(text, /"(displayName|display_name|email)"/);
  for (const record of [...archive.profileFacts, ...archive.sessions]) {
    assert.equal(record.provenance.externalId, null);
    assert.equal(record.provenance.sourceName, null);
  }
});

test("demoArchive is deterministic for the same now", () => {
  assert.deepEqual(demoArchive(now), demoArchive(new Date(now.getTime())));
  assert.notDeepEqual(demoArchive(now), demoArchive(new Date(now.getTime() + WEEK_MS)));
});

test("demoArchive covers 16 weeks of runs, a hike, calisthenics, five objectives and one plan", () => {
  const archive = demoArchive(now);
  const start = now.getTime() - 16 * WEEK_MS;
  for (const session of archive.sessions) {
    const at = Date.parse(session.startedAt!);
    assert.ok(at >= start && at < now.getTime(), `${session.id} falls in the 16 weeks before now`);
    assert.equal(session.status, "completed");
  }
  const runs = archive.sessions.filter((session) => /run/i.test(session.title));
  assert.ok(runs.length >= 20 && runs.length < 32, `runs: ${runs.length}`);
  assert.ok(runs.every((run) => run.actualIntervals.length && run.actualIntervals.every((i) => i.distanceMeters && i.heartRateBpm)));
  assert.equal(archive.sessions.filter((session) => /hike/i.test(session.title)).length, 1);
  const strength = archive.sessions.filter((session) => session.actualSets.length > 0);
  assert.ok(strength.length >= 10);
  assert.equal(archive.plans.length, 1);
  assert.ok(strength.every((session) => session.planVersionId === archive.plans[0].id));
  const objectives = readObjectives(archive.profileFacts.map((fact) => fact));
  assert.deepEqual(objectives.map((o) => o.metric).sort(), [...metrics].sort());
});

test("imported demo bootstraps with sessions and objectives", async () => {
  const journal = await bootstrapJournal(await seeded(), DEMO_OWNER_ID);
  assert.ok(journal.sessions.length > 0);
  assert.equal(readObjectives(journal.profileFacts).length, 5);
  assert.equal(journal.plans.length, 1);
});

test("journal GET serves visitors the demo and refuses their exports", async () => {
  const db = await seeded();
  const visitor = await journalGet(new Request("https://stride.test/api/journal"), null, () => db);
  assert.equal(visitor.status, 200);
  const body = await visitor.json() as { demo?: boolean; ownerScope: string; sessions: unknown[] };
  assert.equal(body.demo, true);
  assert.ok(body.sessions.length > 0);
  for (const format of ["json", "csv"]) {
    assert.equal((await journalGet(new Request(`https://stride.test/api/journal?export=${format}`), null, () => db)).status, 401);
  }
  const owner = await (await journalGet(new Request("https://stride.test/api/journal"), "access:owner", () => db)).json() as { demo?: boolean; sessions: unknown[] };
  assert.equal(owner.demo, undefined);
  assert.equal(owner.sessions.length, 0);
});

test("journal POST without the owner is 401", async () => {
  const db = await seeded();
  const response = await journalPost(new Request("https://stride.test/api/journal", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://stride.test" },
    body: JSON.stringify({ action: "deleteAll", mutationId: "m-1", confirmation: "DELETE MY JOURNAL" }),
  }), null, () => db);
  assert.equal(response.status, 401);
  assert.ok((await bootstrapJournal(db, DEMO_OWNER_ID)).sessions.length > 0);
});
