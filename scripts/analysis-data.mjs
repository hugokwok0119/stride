// Turns a Strava activities.csv or a Stride backup into the cleaned activities.json the analysis harness reads.
// `log` appends today's engine forecasts to forecasts.jsonl, the forward test that stride_analysis.forecast_log scores later.
// Only dates, kinds and measurements leave the archive, and only into STRIDE_PRIVATE_DIR, never into a git repository.
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { toActivities } from "../lib/engine/activities.ts";
import { backtestRunning } from "../lib/engine/backtest.ts";
import { runEngine } from "../lib/engine/index.ts";
import { efficiencyNoise, localLinearTrend } from "../lib/engine/kalman.ts";
import { estimateHeartRateProfile } from "../lib/engine/load.ts";
import { efficiency } from "../lib/engine/running.ts";
import { normalizeStravaCsv } from "../lib/strava-import.ts";
import { parseJournalArchive } from "../lib/validation.ts";

const usage = "Usage: npm run analysis:export -- <activities.csv or backup.json> [--as-of YYYY-MM-DD]";
const logUsage = "Usage: npm run analysis:log -- <backup.json or activities.csv> [--as-of YYYY-MM-DD]";
const DAY_MS = 86_400_000;
const HORIZON_DAYS = 84;
const engineDir = fileURLToPath(new URL("../lib/engine/", import.meta.url));

// Later today is allowed: an as-of date means the end of that UTC day.
const afterToday = (ms) => ms >= (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS;

/** Refuses a private file that is a symlink, which could point anywhere, even into a repository; names the file only. */
function refuseLink(path) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${basename(path)} is a symlink. Replace it with a regular file; nothing was written.`);
}

export function readSource(text, fileName) {
  if (fileName.toLowerCase().endsWith(".csv")) return { source: "strava", ...normalizeStravaCsv(text) };
  return { source: "stride-backup", archive: parseJournalArchive(JSON.parse(text)), skipped: 0 };
}

export function buildExport({ source, archive, skipped }, asOf) {
  const all = toActivities(archive.sessions);
  const asOfMs = Date.parse(asOf);
  if (Number.isNaN(asOfMs)) throw new Error("The as-of time is not a valid date.");
  // An as-of before the data would score runs the engine could not yet have seen.
  if (afterToday(asOfMs)) throw new Error("The as-of date is after today (UTC). Use the date the file was downloaded.");
  if (all.length && asOfMs < Date.parse(all.at(-1).date)) throw new Error("The as-of date is before the latest activity. Use the date the file was downloaded.");
  const hr = estimateHeartRateProfile(all, archive.profileFacts);
  const { folds, mae, coverage80 } = backtestRunning(all, hr);
  return {
    schemaVersion: 1, source, asOf: new Date(asOfMs).toISOString(), skipped, hr: { rest: hr.rest, max: hr.max },
    // UTC ISO dates parse to the same instant in Python; the offset a backup may carry is dropped with everything else.
    activities: all.map((a) => ({
      date: new Date(Date.parse(a.date)).toISOString(), kind: a.kind, durationSeconds: a.durationSeconds, distanceMeters: a.distanceMeters,
      elevationGainMeters: a.elevationGainMeters, avgHeartRate: a.avgHeartRate, maxHeartRate: a.maxHeartRate,
    })),
    engineBacktest: { folds, mae, coverage80 },
  };
}

/** `path` after symlinks, refused when it is not a folder or when it or any folder above it holds a .git entry. */
function outsideRepository(path, name) {
  let dir;
  try {
    dir = realpathSync(path);
  } catch {
    throw new Error(`${name} must be an existing folder; nothing is created for it.`);
  }
  if (!statSync(dir).isDirectory()) throw new Error(`${name} must be an existing folder; nothing is created for it.`);
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) throw new Error(`${name} is inside a git repository. Personal history must stay outside every repository.`);
    if (dirname(d) === d) return dir;
  }
}

/** STRIDE_PRIVATE_DIR after symlinks, refused when it or any folder above it holds a .git entry. */
export function privateDir(env) {
  const value = env.STRIDE_PRIVATE_DIR?.trim();
  if (!value) throw new Error("STRIDE_PRIVATE_DIR is not set. Point it at an existing folder outside any git repository.");
  return outsideRepository(value, "STRIDE_PRIVATE_DIR");
}

/** Parses `<file> [--as-of YYYY-MM-DD]` and returns the source with its own date: --as-of, else a backup's exportedAt. */
function datedSource(args, env, usageText) {
  const [file, flag, date, ...rest] = args;
  if (!file || (flag !== undefined && flag !== "--as-of") || rest.length) throw new Error(usageText);
  let asOf;
  if (flag) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "");
    // The date means the end of that UTC day; the round trip rejects 2026-02-30 and similar.
    asOf = `${date}T23:59:59.999Z`;
    const ms = Date.parse(asOf);
    if (!match || Number.isNaN(ms) || new Date(ms).toISOString() !== asOf) throw new Error(`--as-of must be a date like YYYY-MM-DD. ${usageText}`);
  }
  const dir = privateDir(env);
  const source = readSource(readFileSync(file, "utf8"), basename(file));
  // A Strava file says nothing about when it was downloaded, and later weeks without rows are unknown, not rest.
  if (!asOf && source.source === "strava") throw new Error(`A Strava CSV needs --as-of, the date the file was downloaded. ${usageText}`);
  return { dir, source, asOf: asOf ?? source.archive.exportedAt };
}

/** Runs `export <file> [--as-of YYYY-MM-DD]`, writes activities.json and returns its path; prints counts only. */
export function exportCommand(args, env, log = console.log) {
  const { dir, source, asOf } = datedSource(args, env, usage);
  const data = buildExport(source, asOf);
  const path = join(dir, "activities.json");
  refuseLink(path);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  // `mode` only applies when the file is created, so an older file is tightened here.
  chmodSync(path, 0o600);
  const kinds = Object.entries(Object.groupBy(data.activities, (a) => a.kind)).map(([kind, list]) => `${kind} ${list.length}`).join(", ");
  log(`Activities: ${data.activities.length} (${kinds || "none"}); skipped rows: ${data.skipped}`);
  log(`Runs with heart rate: ${data.activities.filter((a) => a.kind === "run" && a.avgHeartRate !== null).length}; engine backtest folds: ${data.engineBacktest.folds}`);
  log(`Wrote ${path}`);
  return path;
}

/** First 12 hex characters of SHA-256 over lib/engine/*.ts in name order, so an entry names the model that made it. */
function engineHash() {
  const hash = createHash("sha256");
  for (const name of readdirSync(engineDir).filter((n) => n.endsWith(".ts")).sort()) hash.update(readFileSync(join(engineDir, name)));
  return hash.digest("hex").slice(0, 12);
}

/** The engine's forecasts at `loggedAt`, as numbers and enums only: goal labels, ids and reasons are typed by the owner, so they stay out. */
export function forecastEntry(archive, loggedAt) {
  const result = runEngine({ ownerScope: "analysis", ...archive }, loggedAt);
  const { hr } = result;
  const now = Date.parse(loggedAt);
  const obs = result.activities.filter((a) => Date.parse(a.date) <= now).flatMap((a) => {
    const eff = efficiency(a, hr);
    return eff === null ? [] : [{ t: Date.parse(a.date) / DAY_MS, eff }];
  }).sort((a, b) => a.t - b.t);
  let runs = null;
  if (obs.length) {
    const trend = localLinearTrend(obs.map(({ t, eff }) => ({ t, y: Math.log(eff) })), efficiencyNoise);
    const day = now / DAY_MS;
    const points = Array.from({ length: HORIZON_DAYS + 1 }, (_, offset) => {
      const band = trend.forecast(day + offset);
      return [offset, band.mean, band.low, band.high];
    });
    runs = { rest: hr.rest, last: obs.at(-1).eff, points };
  }
  const latest = result.activities.at(-1);
  return {
    schemaVersion: 1, loggedAt: new Date(now).toISOString(), engine: engineHash(),
    dataThrough: latest ? new Date(Date.parse(latest.date)).toISOString() : null,
    efficiency: runs,
    adherence: { pTrainWeek: result.adherence.pTrainWeek.mean, expectedSessionsPerWeek: result.adherence.expectedSessionsPerWeek },
    goals: result.forecasts.map(({ objective, points, probabilityByDate, probabilityKind }) => {
      // The point on or nearest the goal date; an undated goal uses the last point.
      const gap = (p) => Math.abs(Date.parse(p.date) - Date.parse(objective.date));
      const nearest = objective.date === null ? points.at(-1) : points.reduce((best, p) => (best && gap(best) <= gap(p) ? best : p), undefined);
      return {
        metric: objective.metric, distanceMeters: objective.distanceMeters ?? null, exercise: objective.exercise ?? null,
        target: objective.target, date: objective.date, probability: probabilityByDate, probabilityKind,
        endpoint: nearest ? { mean: nearest.band.mean, low: nearest.band.low, high: nearest.band.high } : null,
      };
    }),
  };
}

/** Appends `entry` to forecasts.jsonl unless one from the same UTC day, engine and data is there; never rewrites a line. */
export function appendEntry(dir, entry) {
  const path = join(outsideRepository(dir, "The forecast log folder"), "forecasts.jsonl");
  refuseLink(path);
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line.trim()) : [];
  const parse = (line) => {
    try {
      return JSON.parse(line);
    } catch {
      // The message names the file only: the line holds private forecasts.
      throw new Error("forecasts.jsonl has a line that is not valid JSON. Fix or move the log; nothing was appended.");
    }
  };
  const same = (e) => e.loggedAt.slice(0, 10) === entry.loggedAt.slice(0, 10) && e.engine === entry.engine && e.dataThrough === entry.dataThrough;
  if (lines.map(parse).some(same)) return false;
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  // `mode` only applies when the file is created, so an older file is tightened here.
  chmodSync(path, 0o600);
  return true;
}

/** Runs `log <file> [--as-of YYYY-MM-DD]` at the real clock; prints only whether it appended and where. */
export function logCommand(args, env, log = console.log) {
  const { dir, source, asOf } = datedSource(args, env, logUsage);
  const now = Date.now();
  // Weeks between the download and now would read as missed training, so only a source from the last day is logged.
  if (now - Date.parse(asOf) > DAY_MS) throw new Error("The source is older than one day. Export a fresh backup or CSV and log again.");
  if (afterToday(Date.parse(asOf))) throw new Error("The source's date is after today (UTC). Check --as-of.");
  const appended = appendEntry(dir, forecastEntry(source.archive, new Date(now).toISOString()));
  log(`${appended ? "Appended a forecast to" : "Already logged today for this engine and data; nothing appended to"} ${join(dir, "forecasts.jsonl")}`);
  return appended;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "log") logCommand(args, process.env);
    else if (command === "export") exportCommand(args, process.env);
    else throw new Error(`${usage}\n${logUsage}`);
  } catch (error) {
    // JSON.parse and Zod messages can quote the file's contents, so only the failing paths are printed.
    const issues = error?.issues?.map((issue) => issue.path.join(".")).slice(0, 5);
    console.error(issues ? `Not a valid Stride backup; check ${issues.join(", ")}.` : error instanceof SyntaxError ? "The backup is not valid JSON." : error.message);
    process.exit(1);
  }
}
