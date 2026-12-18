import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { runEngine } from "../lib/engine/index.ts";
import { objectiveFact, TEMPLATES } from "../lib/engine/objectives.ts";
import { normalizeStravaCsv } from "../lib/strava-import.ts";
import { appendEntry, buildExport, exportCommand, forecastEntry, logCommand, privateDir, readSource } from "../scripts/analysis-data.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const header = "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Activity Private Note,Activity Gear,Filename,Moving Time,Distance,Elevation Gain,Max Heart Rate,Average Heart Rate";
const csv = [
  header,
  `770011223301,"Oct 11, 2026, 7:00:00 AM",MARKER-NAME,Run,MARKER-DESC,3100,MARKER-NOTE,MARKER-GEAR,MARKER-FILE.fit.gz,3000,8000.5,40,182,151`,
  `770011223302,"Oct 12, 2026, 6:05:00 PM",MARKER-NAME,Weight Training,,2700,,,,2700,0,0,150,120`,
  `770011223303,"Oct 13, 2026, 9:00:00 AM",MARKER-NAME,Snowboard,,14400,,,,9000,30100,0,170,130`,
].join("\n");
const fields = ["date", "kind", "durationSeconds", "distanceMeters", "elevationGainMeters", "avgHeartRate", "maxHeartRate"];
const quiet = () => {};

// A dated marathon and an undated pull-up goal, with labels and ids the owner could have typed.
function goalFacts(recorded: string) {
  const marathon = TEMPLATES.marathon({ label: "MARKER-GOAL", date: "2027-04-18T00:00:00.000Z" });
  const pullUps = TEMPLATES.max_reps({ label: "MARKER-GOAL-2", date: null });
  return [{ ...marathon, id: "MARKER-GOAL-ID" }, pullUps].map((o) => ({ ...objectiveFact(o, recorded), createdAt: recorded }));
}

function backup(goal = false, exportedAt = "2026-10-20T08:00:00.000Z"): string {
  const { archive } = normalizeStravaCsv(csv);
  const recorded = "2026-10-14T00:00:00.000Z";
  const provenance = { source: "user", kind: "user_reported", sourceName: "MARKER-SOURCE", externalId: null, recordedAt: recorded };
  for (const session of archive.sessions) {
    session.title = `${session.title} MARKER-TITLE`;
    for (const interval of session.actualIntervals) interval.notes = "MARKER-NOTE";
  }
  return JSON.stringify({
    ...archive, exportedAt,
    profileFacts: [{
      id: "MARKER-FACT", field: "hr_rest", value: 52, originalValue: 52, normalizedValue: 52, originalUnit: "bpm", normalizedUnit: "bpm",
      occurredAt: recorded, timezone: "UTC", provenance, verification: "user_confirmed", supersedesId: null, createdAt: recorded,
    }, ...(goal ? goalFacts(recorded) : [])],
    symptoms: [{ id: "MARKER-SYMPTOM-ID", name: "MARKER-SYMPTOM", status: "open", openedAt: recorded, resolvedAt: null, provenance, events: [] }],
  });
}

function scratch(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), "stride-analysis-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function csvFile(dir: string): string {
  const path = join(dir, "activities.csv");
  writeFileSync(path, csv);
  return path;
}

test("a CSV without --as-of is refused", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  assert.throws(() => exportCommand([csvFile(dir)], env, quiet), /--as-of/);
  assert.throws(() => exportCommand([csvFile(dir), "--as-of", "2026-13-40"], env, quiet), /YYYY-MM-DD/);
  for (const bad of ["Oct 31", "2026-02-30"]) assert.throws(() => exportCommand([csvFile(dir), "--as-of", bad], env, quiet), /YYYY-MM-DD/);
  assert.equal(existsSync(join(dir, "private", "activities.json")), false);
});

test("an as-of date before the latest activity is refused", () => {
  assert.throws(() => buildExport(readSource(csv, "activities.CSV"), "2026-10-12T00:00:00.000Z"), /before the latest activity/);
  assert.equal(buildExport(readSource(csv, "activities.csv"), "2026-10-12T23:59:59.999Z").activities.length, 2);
});

test("the export holds no id, title, note, fact or symptom", () => {
  const strava = buildExport(readSource(csv, "activities.csv"), "2026-10-31T23:59:59.999Z");
  const stride = buildExport(readSource(backup(), "stride-backup.json"), "2026-10-20T08:00:00.000Z");
  assert.equal(strava.source, "strava");
  assert.equal(strava.skipped, 1);
  assert.equal(stride.source, "stride-backup");
  assert.equal(stride.skipped, 0);
  assert.equal(stride.hr.rest, 52, "the resting heart rate fact is used, not copied");
  for (const out of [strava, stride]) {
    assert.deepEqual(Object.keys(out).sort(), ["activities", "asOf", "engineBacktest", "hr", "schemaVersion", "skipped", "source"]);
    assert.deepEqual(Object.keys(out.hr).sort(), ["max", "rest"]);
    assert.deepEqual(Object.keys(out.engineBacktest).sort(), ["coverage80", "folds", "mae"]);
    for (const activity of out.activities) assert.deepEqual(Object.keys(activity), fields);
    assert.deepEqual(out.activities.map((a: { kind: string }) => a.kind), ["run", "strength"]);
    assert.equal(out.activities[0].distanceMeters, 8000.5);
    const text = JSON.stringify(out);
    for (const secret of ["MARKER", "770011223", "fit.gz", "UTC\"", "supersedes"]) assert.equal(text.includes(secret), false, secret);
  }
});

test("a private directory inside the repository is refused, also through a symlink", (t) => {
  const dir = scratch(t);
  symlinkSync(join(repo, "tests"), join(dir, "link"));
  for (const inside of [repo, join(repo, "tests"), join(dir, "link")]) {
    assert.throws(() => privateDir({ STRIDE_PRIVATE_DIR: inside }), /git repository/, inside);
  }
  assert.throws(() => exportCommand([csvFile(dir), "--as-of", "2026-10-31"], { STRIDE_PRIVATE_DIR: join(dir, "link") }, quiet), /git repository/);
  assert.equal(existsSync(join(repo, "tests", "activities.json")), false);
  mkdirSync(join(dir, "repo", "nested"), { recursive: true });
  writeFileSync(join(dir, "repo", ".git"), "gitdir: elsewhere\n");
  assert.throws(() => privateDir({ STRIDE_PRIVATE_DIR: join(dir, "repo", "nested") }), /git repository/);
});

test("STRIDE_PRIVATE_DIR unset is refused", (t) => {
  const dir = scratch(t);
  for (const env of [{}, { STRIDE_PRIVATE_DIR: " " }]) assert.throws(() => privateDir(env), /STRIDE_PRIVATE_DIR is not set/);
  assert.throws(() => privateDir({ STRIDE_PRIVATE_DIR: join(dir, "missing") }), /existing folder/);
  assert.equal(existsSync(join(dir, "missing")), false);
  assert.equal(privateDir({ STRIDE_PRIVATE_DIR: dir }).endsWith(dir.split("/").at(-1)!), true);
});

test("files are created with mode 0600", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  const path = exportCommand([csvFile(dir), "--as-of", "2026-10-31"], env, quiet);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const text = readFileSync(path, "utf8");
  assert.equal(text.endsWith("}\n"), true);
  assert.equal(JSON.parse(text).asOf, "2026-10-31T23:59:59.999Z");
  chmodSync(path, 0o644);
  exportCommand([csvFile(dir), "--as-of", "2026-10-31"], env, quiet);
  assert.equal(statSync(path).mode & 0o777, 0o600, "an existing file is tightened too");
});

test("a backup defaults --as-of to its export time", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const file = join(dir, "backup.json");
  writeFileSync(file, backup());
  const path = exportCommand([file], { STRIDE_PRIVATE_DIR: join(dir, "private") }, quiet);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).asOf, "2026-10-20T08:00:00.000Z");
});

const loggedAt = "2026-10-20T09:00:00.000Z";
const archive = () => readSource(backup(), "backup.json").archive;

test("logging twice on one day appends once", (t) => {
  const dir = scratch(t);
  const entry = forecastEntry(archive(), loggedAt);
  assert.equal(appendEntry(dir, entry), true);
  assert.equal(appendEntry(dir, forecastEntry(archive(), "2026-10-20T23:00:00.000Z")), false, "same UTC day, engine and data");
  const path = join(dir, "forecasts.jsonl");
  assert.equal(readFileSync(path, "utf8").split("\n").length, 2);
  assert.equal(appendEntry(dir, forecastEntry(archive(), "2026-10-21T09:00:00.000Z")), true, "the next day is a new entry");
  assert.equal(appendEntry(dir, { ...entry, engine: "000000000000" }), true, "a changed engine is a new entry");
  assert.equal(appendEntry(dir, { ...entry, dataThrough: "2026-10-19T07:00:00.000Z" }), true, "newer data on the same day is a new entry");
  assert.equal(readFileSync(path, "utf8").trimEnd().split("\n").length, 4);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("an existing log line is never changed", (t) => {
  const dir = scratch(t);
  const path = join(dir, "forecasts.jsonl");
  const old = '{"schemaVersion":1,"loggedAt":"2026-10-01T00:00:00.000Z","engine":"abc","dataThrough":null,"extra":"kept as written"}\n';
  writeFileSync(path, old);
  chmodSync(path, 0o644);
  assert.equal(appendEntry(dir, forecastEntry(archive(), loggedAt)), true);
  const text = readFileSync(path, "utf8");
  assert.equal(text.startsWith(old), true);
  const lines = text.trimEnd().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).loggedAt, loggedAt);
  assert.equal(text.endsWith("}\n"), true);
  assert.equal(statSync(path).mode & 0o777, 0o600, "an existing file is tightened too");
});

test("an entry has no goal label, id or note", (t) => {
  const entry = forecastEntry(readSource(backup(true), "backup.json").archive, loggedAt);
  assert.deepEqual(Object.keys(entry).sort(), ["adherence", "dataThrough", "efficiency", "engine", "goals", "loggedAt", "schemaVersion"]);
  assert.match(entry.engine, /^[0-9a-f]{12}$/);
  assert.equal(entry.dataThrough, "2026-10-12T18:05:00.000Z");
  assert.deepEqual(Object.keys(entry.adherence).sort(), ["expectedSessionsPerWeek", "pTrainWeek"]);
  const runs = entry.efficiency!;
  assert.equal(runs.rest, 52);
  assert.equal(runs.last, 8000.5 / 50 / (151 - 52));
  assert.equal(runs.points.length, 85);
  assert.deepEqual(runs.points.map((p: number[]) => p[0]), Array.from({ length: 85 }, (_, i) => i));
  assert.equal(entry.goals.length, 2);
  const [goal, undated] = entry.goals;
  assert.deepEqual(Object.keys(goal).sort(), ["date", "distanceMeters", "endpoint", "exercise", "metric", "probability", "probabilityKind", "target"]);
  assert.deepEqual([goal.metric, goal.distanceMeters, goal.exercise, goal.target, goal.date], ["race_time", 42195, null, 4.5 * 3600, "2027-04-18T00:00:00.000Z"]);
  assert.deepEqual(Object.keys(goal.endpoint!).sort(), ["high", "low", "mean"]);
  const engine = runEngine({ ownerScope: "analysis", ...readSource(backup(true), "backup.json").archive }, loggedAt).forecasts;
  const marathonPoint = engine[0].points.find((p) => p.date === "2027-04-18T00:00:00.000Z");
  assert.deepEqual(goal.endpoint, { ...marathonPoint!.band });
  assert.deepEqual([undated.metric, undated.exercise, undated.date, undated.distanceMeters], ["max_reps", "pull-up", null, null]);
  assert.equal(engine[1].points.length > 1, true);
  assert.deepEqual(undated.endpoint, { ...engine[1].points.at(-1)!.band }, "an undated goal uses the last point");
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const file = join(dir, "backup.json");
  writeFileSync(file, backup(true, new Date().toISOString()));
  const printed: string[] = [];
  assert.equal(logCommand([file], { STRIDE_PRIVATE_DIR: join(dir, "private") }, (line: string) => printed.push(line)), true);
  const logged = readFileSync(join(dir, "private", "forecasts.jsonl"), "utf8");
  for (const text of [JSON.stringify(entry), logged, printed.join("\n")]) {
    for (const secret of ["MARKER", "770011223", "label", "\"id\"", "note", "reason"]) assert.equal(text.includes(secret), false, secret);
  }
  assert.throws(() => logCommand([file, "--logged-at", loggedAt], { STRIDE_PRIVATE_DIR: join(dir, "private") }, quiet), /Usage/);
  assert.equal(forecastEntry({ ...archive(), sessions: [] }, loggedAt).efficiency, null);
});

// An ISO time `days` from the real clock; log compares its source's date with the real clock.
const fromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

test("a source older than one day is refused", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  const file = join(dir, "backup.json");
  for (const [exportedAt, message] of [[fromNow(-1.5), /older than one day/], [fromNow(2), /after today/]] as const) {
    writeFileSync(file, backup(false, exportedAt));
    assert.throws(() => logCommand([file], env, quiet), message);
  }
  const strava = csvFile(dir);
  for (const [date, message] of [[fromNow(-2), /older than one day/], [fromNow(2), /after today/]] as const) {
    assert.throws(() => logCommand([strava, "--as-of", date.slice(0, 10)], env, quiet), message);
  }
  assert.equal(existsSync(join(dir, "private", "forecasts.jsonl")), false);
  assert.equal(logCommand([strava, "--as-of", fromNow(0).slice(0, 10)], env, quiet), true, "a CSV downloaded today is logged");
});

test("a future as-of is refused by export", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  assert.throws(() => buildExport(readSource(csv, "activities.csv"), fromNow(2)), /after today/);
  assert.throws(() => exportCommand([csvFile(dir), "--as-of", fromNow(2).slice(0, 10)], env, quiet), /after today/);
  assert.equal(existsSync(join(dir, "private", "activities.json")), false);
  // Later today is allowed: --as-of means the end of that UTC day.
  assert.equal(buildExport(readSource(csv, "activities.csv"), `${fromNow(0).slice(0, 10)}T23:59:59.999Z`).activities.length, 2);
});

test("a private file that is a symlink is refused and nothing is written", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  const targets = ["link-target.json", "link-target.jsonl"].map((name) => join(repo, "tests", name));
  // Only a broken implementation creates these; removed so a failing run leaves the repository clean.
  t.after(() => targets.forEach((target) => rmSync(target, { force: true })));
  symlinkSync(targets[0], join(dir, "private", "activities.json"));
  symlinkSync(targets[1], join(dir, "private", "forecasts.jsonl"));
  assert.throws(() => exportCommand([csvFile(dir), "--as-of", "2026-10-31"], env, quiet), (error: Error) => error.message.startsWith("activities.json is a symlink"));
  assert.throws(() => appendEntry(join(dir, "private"), forecastEntry(archive(), loggedAt)), (error: Error) => error.message.startsWith("forecasts.jsonl is a symlink"));
  for (const target of targets) assert.equal(existsSync(target), false, target);
});

test("a CSV without --as-of is refused by log", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "private"));
  const env = { STRIDE_PRIVATE_DIR: join(dir, "private") };
  assert.throws(() => logCommand([csvFile(dir)], env, quiet), /--as-of/);
  assert.throws(() => logCommand([csvFile(dir), "--as-of", "2026-02-30"], env, quiet), /YYYY-MM-DD/);
  assert.equal(existsSync(join(dir, "private", "forecasts.jsonl")), false);
});

test("appendEntry refuses a directory inside the repository", (t) => {
  const dir = scratch(t);
  symlinkSync(join(repo, "tests"), join(dir, "link"));
  const entry = forecastEntry(archive(), loggedAt);
  for (const inside of [join(repo, "tests"), join(dir, "link")]) assert.throws(() => appendEntry(inside, entry), /git repository/, inside);
  assert.equal(existsSync(join(repo, "tests", "forecasts.jsonl")), false);
  assert.throws(() => appendEntry(join(dir, "missing"), entry), /existing folder/);
  assert.equal(existsSync(join(dir, "missing")), false);
});

test("a malformed log line is refused without quoting it", (t) => {
  const dir = scratch(t);
  const path = join(dir, "forecasts.jsonl");
  writeFileSync(path, "MARKER-LINE {\n");
  assert.throws(() => appendEntry(dir, forecastEntry(archive(), loggedAt)), (error: Error) => /forecasts\.jsonl/.test(error.message) && !error.message.includes("MARKER"));
  assert.equal(readFileSync(path, "utf8"), "MARKER-LINE {\n");
});
