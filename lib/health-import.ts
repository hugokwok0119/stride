import type { JournalArchive, WorkoutSession } from "./journal.ts";

const sourceName = "Apple Health via Health Auto Export";
const formatHelp = "Choose Health Auto Export Version 2 JSON with Export Workouts enabled (data.workouts).";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

function timestamp(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "expected yyyy-MM-dd HH:mm:ss Z with a timezone offset");
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
  if (!match) fail(path, "expected yyyy-MM-dd HH:mm:ss Z with a timezone offset");
  const [, date, time, sign, hours, minutes] = match;
  const local = `${date}T${time}.000Z`;
  const calendar = new Date(local);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString() !== local || Number(hours) > 14 || Number(minutes) > 59 || (hours === "14" && minutes !== "00")) {
    fail(path, "invalid date, time, or timezone offset");
  }
  return new Date(`${date}T${time}${sign}${hours}:${minutes}`).toISOString();
}

function quantity(value: unknown, path: string, units: string[], notes: string[], minimum = 0, maximum = Infinity): number | null {
  if (value === undefined || value === null) return null;
  if (!object(value) || typeof value.qty !== "number" || !Number.isFinite(value.qty) || value.qty < minimum || value.qty > maximum) {
    fail(path, "expected a finite quantity in the supported range");
  }
  if (typeof value.units !== "string" || !units.includes(value.units)) fail(path, `supported units: ${units.join(", ")}`);
  notes.push(`${path.slice(path.lastIndexOf(".") + 1)}: ${value.qty} ${value.units}`);
  return value.qty;
}

function workoutSession(workout: Record<string, unknown>, path: string): WorkoutSession {
  if (typeof workout.id !== "string" || !workout.id.trim() || workout.id !== workout.id.trim() || workout.id.length > 160) {
    fail(`${path}.id`, `expected a nonempty workout identifier of at most 160 characters. ${formatHelp}`);
  }
  const start = timestamp(workout.start, `${path}.start`);
  const end = timestamp(workout.end, `${path}.end`);
  const elapsedSeconds = (Date.parse(end) - Date.parse(start)) / 1000;
  if (elapsedSeconds < 0) fail(`${path}.end`, "workout end precedes its start");
  if (typeof workout.duration !== "number" || !Number.isFinite(workout.duration) || workout.duration < 0 || workout.duration > elapsedSeconds + 1) {
    fail(`${path}.duration`, "expected duration in seconds, from zero through the elapsed workout time");
  }
  const notes = [
    "Imported workout summary; original prescribed targets were not supplied.",
    `Source start: ${workout.start}; source end: ${workout.end}. UTC display preserves these instants; original IANA timezone is unknown.`,
    `Source duration: ${workout.duration} s. Elapsed seconds calculated from start/end: ${elapsedSeconds}.`,
  ];
  const distance = quantity(workout.distance, `${path}.distance`, ["mi", "km"], notes);
  const distanceMeters = distance === null ? null : distance * (object(workout.distance) && workout.distance.units === "mi" ? 1609.344 : 1000);
  if (distanceMeters !== null && !Number.isFinite(distanceMeters)) fail(`${path}.distance`, "converted distance exceeds the supported range");
  const elevationUp = quantity(workout.elevationUp, `${path}.elevationUp`, ["ft", "m"], notes);
  const elevationGainMeters = elevationUp === null ? null : elevationUp * (object(workout.elevationUp) && workout.elevationUp.units === "ft" ? 0.3048 : 1);
  const average = quantity(workout.avgHeartRate, `${path}.avgHeartRate`, ["bpm"], notes, 1, 300);
  let summaryAverage: number | null = null;
  if (workout.heartRate !== undefined && workout.heartRate !== null) {
    if (!object(workout.heartRate)) fail(`${path}.heartRate`, "expected a summary object");
    for (const field of ["min", "avg", "max"]) {
      const value = quantity(workout.heartRate[field], `${path}.heartRate.${field}`, ["bpm"], notes, 1, 300);
      if (field === "avg") summaryAverage = value;
    }
  }
  const heartRate = average ?? summaryAverage;
  const summaries: Record<string, string[]> = {
    maxHeartRate: ["bpm"], activeEnergyBurned: ["kcal"], totalEnergy: ["kcal"],
    intensity: ["MET"], speed: ["mph", "kmph"], avgSpeed: ["mph", "kmph"], maxSpeed: ["mph", "kmph"],
    elevationDown: ["ft", "m"], temperature: ["degF", "degC"],
    humidity: ["%"], stepCadence: ["spm"], flightsClimbed: ["count"],
  };
  for (const [field, units] of Object.entries(summaries)) {
    quantity(workout[field], `${path}.${field}`, units, notes, field === "temperature" ? -Infinity : field === "maxHeartRate" ? 1 : 0, field === "maxHeartRate" ? 300 : field === "humidity" ? 100 : Infinity);
  }
  if (workout.location !== undefined && workout.location !== null) {
    if (typeof workout.location !== "string" || !["Indoor", "Outdoor", "Pool", "Open Water"].includes(workout.location)) fail(`${path}.location`, "unsupported location");
    notes.push(`Source location: ${workout.location}.`);
  }
  if (workout.isIndoor !== undefined && workout.isIndoor !== null && typeof workout.isIndoor !== "boolean") fail(`${path}.isIndoor`, "expected a boolean");
  if (typeof workout.isIndoor === "boolean") notes.push(`Source isIndoor: ${workout.isIndoor}.`);
  if (heartRate !== null && !Number.isInteger(heartRate)) notes.push("Average heart rate rounded to the nearest integer bpm; source value retained above.");
  const sessionId = `hae:${workout.id}`;
  const intervalId = `${sessionId}:summary`;
  const provenance = { source: "import" as const, kind: "measured" as const, sourceName, externalId: workout.id, recordedAt: end };
  return {
    id: sessionId, title: workout.name as string, status: "completed", version: 1,
    planVersionId: null, scheduledAt: null, startedAt: start, completedAt: end, timezone: "UTC", provenance,
    originalPrescription: { exercises: [], intervals: [{
      id: intervalId, label: "Imported workout summary (no prescribed targets)", rounds: 1,
      workSeconds: null, restSeconds: null, distanceMeters: null,
    }] },
    revisions: [], actualSets: [], actualIntervals: [{
      id: `${sessionId}:actual`, sessionId, intervalId, round: 1, durationSeconds: workout.duration,
      distanceMeters, completed: true, notes: notes.join("\n"), occurredAt: start, timezone: "UTC",
      provenance, movingSeconds: null, elapsedSeconds, device: null,
      heartRateBpm: heartRate === null ? null : Math.round(heartRate), elevationGainMeters,
    }], createdAt: end,
  };
}

/** Converts documented Health Auto Export v2 summaries. Native archives keep their existing validation path. */
export function normalizeWorkoutImport(input: unknown): { archive: unknown; skipped: number } {
  if (object(input) && "schemaVersion" in input) return { archive: input, skipped: 0 };
  if (!object(input) || !object(input.data) || !Array.isArray(input.data.workouts)) throw new Error(formatHelp);
  if (input.data.workouts.length > 500) throw new Error("Import at most 500 workouts per file. Choose a shorter export date range.");
  const sessions: WorkoutSession[] = [];
  const ids = new Set<string>();
  let skipped = 0;
  for (const [index, workout] of input.data.workouts.entries()) {
    const path = `data.workouts[${index}]`;
    if (!object(workout) || typeof workout.name !== "string" || !workout.name.trim()) fail(path, `expected a workout with a name. ${formatHelp}`);
    if (workout.name !== "Running" && workout.name !== "Hiking") { skipped++; continue; }
    const session = workoutSession(workout, path);
    if (ids.has(session.id)) fail(`${path}.id`, "duplicate workout id in this file; export each workout only once");
    ids.add(session.id);
    sessions.push(session);
  }
  const archive: JournalArchive = {
    schemaVersion: 1, exportedAt: new Date().toISOString(), profileFacts: [], plans: [], sessions,
    symptoms: [], proposals: [], coachResponses: [],
  };
  return { archive, skipped };
}
