import type { JournalArchive, WorkoutSession } from "./journal.ts";

const sourceName = "Strava export";
const formatHelp = "Choose the activities.csv file from a Strava bulk export.";
const supportedTypes = new Set(["Run", "Hike", "Walk", "Weight Training", "Workout", "Ride"]);
const noDistanceTypes = new Set(["Weight Training", "Workout"]);
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** RFC 4180: quoted fields may hold commas, line breaks and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += char;
  }
  if (quoted) throw new Error(`The CSV ends inside a quoted field. ${formatHelp}`);
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.length > 1 || cells[0] !== "");
}

function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

/** Strava writes "Oct 11, 2026, 3:21:14 AM" in UTC. */
function timestamp(value: string, path: string): string {
  const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})\s(AM|PM)$/.exec(value.trim());
  const month = match ? months.indexOf(match[1]) : -1;
  if (!match || month < 0 || Number(match[4]) < 1 || Number(match[4]) > 12) fail(path, 'expected a date like "Oct 11, 2026, 3:21:14 AM"');
  const [, , day, year, hour, minute, second, meridiem] = match;
  const hours = (Number(hour) % 12) + (meridiem === "PM" ? 12 : 0);
  const date = new Date(Date.UTC(Number(year), month, Number(day), hours, Number(minute), Number(second)));
  if (date.getUTCDate() !== Number(day) || date.getUTCMinutes() !== Number(minute) || date.getUTCSeconds() !== Number(second)) fail(path, "invalid date or time");
  return date.toISOString();
}

function number(value: string | undefined, path: string): number | null {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) fail(path, "expected a non-negative number");
  return parsed;
}

function heartRate(value: string | undefined, path: string): number | null {
  const parsed = number(value, path);
  if (parsed !== null && (parsed < 1 || parsed > 300)) fail(path, "expected heart rate from 1 through 300 bpm");
  return parsed === null ? null : Math.round(parsed);
}

/** Converts Strava's activities.csv, reading only whitelisted columns so names, notes and gear never enter the journal. */
export function normalizeStravaCsv(text: string): { archive: JournalArchive; skipped: number } {
  const [header, ...rows] = parseCsv(text.replace(/^﻿/, ""));
  // Strava repeats some headers; the later column holds raw units (metres, seconds), and Map keeps the last index.
  const columns = new Map((header ?? []).map((name, index) => [name.trim(), index]));
  for (const name of ["Activity ID", "Activity Date", "Activity Type", "Elapsed Time"]) {
    if (!columns.has(name)) throw new Error(`Missing column "${name}". ${formatHelp}`);
  }
  const sessions: WorkoutSession[] = [];
  const ids = new Set<string>();
  let skipped = 0;
  for (const [index, row] of rows.entries()) {
    const path = `row ${index + 2}`;
    const cell = (name: string) => { const column = columns.get(name); return column === undefined ? undefined : row[column]; };
    const type = cell("Activity Type")?.trim() ?? "";
    if (!supportedTypes.has(type)) { skipped++; continue; }
    const activityId = cell("Activity ID")?.trim() ?? "";
    if (!activityId || activityId.length > 160) fail(`${path}, Activity ID`, "expected a nonempty identifier of at most 160 characters");
    if (ids.has(activityId)) fail(`${path}, Activity ID`, "duplicate activity in this file");
    ids.add(activityId);
    const start = timestamp(cell("Activity Date") ?? "", `${path}, Activity Date`);
    const elapsedSeconds = number(cell("Elapsed Time"), `${path}, Elapsed Time`);
    if (elapsedSeconds === null) fail(`${path}, Elapsed Time`, "expected elapsed seconds");
    const movingSeconds = number(cell("Moving Time"), `${path}, Moving Time`);
    // Strava writes 0.0 distance and elevation for gym sessions; those are not measurements.
    const measuresDistance = !noDistanceTypes.has(type);
    const distanceMeters = measuresDistance ? number(cell("Distance"), `${path}, Distance`) : null;
    const elevationGainMeters = measuresDistance ? number(cell("Elevation Gain"), `${path}, Elevation Gain`) : null;
    const end = new Date(Date.parse(start) + elapsedSeconds * 1000).toISOString();
    const sessionId = `strava:${activityId}`;
    const intervalId = `${sessionId}:summary`;
    const provenance = { source: "import" as const, kind: "measured" as const, sourceName, externalId: activityId, recordedAt: end };
    sessions.push({
      id: sessionId, title: type, status: "completed", version: 1,
      planVersionId: null, scheduledAt: null, startedAt: start, completedAt: end, timezone: "UTC", provenance,
      originalPrescription: { exercises: [], intervals: [{
        id: intervalId, label: "Imported workout summary (no prescribed targets)", rounds: 1,
        workSeconds: null, restSeconds: null, distanceMeters: null,
      }] },
      revisions: [], actualSets: [], actualIntervals: [{
        id: `${sessionId}:actual`, sessionId, intervalId, round: 1, durationSeconds: movingSeconds ?? elapsedSeconds,
        distanceMeters, completed: true, notes: "Imported Strava activity summary; original prescribed targets were not supplied.",
        occurredAt: start, timezone: "UTC", provenance, movingSeconds, elapsedSeconds, device: null,
        heartRateBpm: heartRate(cell("Average Heart Rate"), `${path}, Average Heart Rate`),
        maxHeartRateBpm: heartRate(cell("Max Heart Rate"), `${path}, Max Heart Rate`), elevationGainMeters,
      }], createdAt: end,
    });
  }
  const archive: JournalArchive = {
    schemaVersion: 1, exportedAt: new Date().toISOString(), profileFacts: [], plans: [], sessions,
    symptoms: [], proposals: [], coachResponses: [],
  };
  return { archive, skipped };
}
