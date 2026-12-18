import assert from "node:assert/strict";
import test from "node:test";

import { normalizeWorkoutImport } from "../lib/health-import.ts";
import { parseJournalArchive } from "../lib/validation.ts";

const running = {
  id: "550e8400-e29b-41d4-a716-446655440000", name: "Running",
  start: "2026-10-05 07:00:00 -0700", end: "2026-10-05 07:30:00 -0700", duration: 1750,
  distance: { qty: 3.5, units: "mi" }, avgHeartRate: { qty: 150.4, units: "bpm" },
  elevationUp: { qty: 500, units: "ft" }, activeEnergyBurned: { qty: 350, units: "kcal" },
};
const file = (...workouts: unknown[]) => ({ data: { workouts } });

test("native journal archives pass through unchanged for existing validation", () => {
  const archive = { schemaVersion: 1, exportedAt: "invalid" };
  const normalized = normalizeWorkoutImport(archive);
  assert.equal(normalized.archive, archive);
  assert.equal(normalized.skipped, 0);
});

test("v2 running import converts measured summaries without inventing prescription targets", () => {
  const result = normalizeWorkoutImport(file(running));
  const archive = parseJournalArchive(result.archive);
  const session = archive.sessions[0];
  const actual = session.actualIntervals[0];
  assert.equal(result.skipped, 0);
  assert.equal(session.title, "Running");
  assert.equal(session.status, "completed");
  assert.equal(session.startedAt, "2026-10-05T14:00:00.000Z");
  assert.equal(session.completedAt, "2026-10-05T14:30:00.000Z");
  assert.equal(session.timezone, "UTC");
  assert.equal(session.provenance.externalId, running.id);
  assert.equal(session.provenance.sourceName, "Apple Health via Health Auto Export");
  assert.equal(actual.provenance?.kind, "measured");
  assert.equal(actual.durationSeconds, 1750);
  assert.equal(actual.elapsedSeconds, 1800);
  assert.equal(actual.movingSeconds, null);
  assert.equal(actual.distanceMeters, 5632.704);
  assert.equal(actual.heartRateBpm, 150);
  assert.equal(actual.device, null);
  assert.deepEqual(session.originalPrescription.intervals, [{
    id: actual.intervalId, label: "Imported workout summary (no prescribed targets)", rounds: 1,
    workSeconds: null, restSeconds: null, distanceMeters: null,
  }]);
  assert.match(actual.notes ?? "", /3\.5 mi/);
  assert.match(actual.notes ?? "", /150\.4 bpm/);
  assert.match(actual.notes ?? "", /500 ft/);
  assert.match(actual.notes ?? "", /350 kcal/);
  assert.match(actual.notes ?? "", /2026-10-05 07:00:00 -0700/);
});

test("v2 import keeps elevation gain in metres", () => {
  const archive = parseJournalArchive(normalizeWorkoutImport(file(running)).archive);
  assert.equal(archive.sessions[0].actualIntervals[0].elevationGainMeters, 152.4);
  const metric = parseJournalArchive(normalizeWorkoutImport(file({ ...running, elevationUp: { qty: 40, units: "m" } })).archive);
  assert.equal(metric.sessions[0].actualIntervals[0].elevationGainMeters, 40);
});

test("hiking preserves missing measurements and summary heart rate without deriving samples", () => {
  const { archive } = normalizeWorkoutImport(file({ ...running, id: "hike-1", name: "Hiking", distance: null,
    avgHeartRate: null, heartRate: { avg: { qty: 120, units: "bpm" }, min: { qty: 90, units: "bpm" } },
    heartRateData: [{ Avg: 180, units: "bpm" }], route: [{ latitude: 49, longitude: -123 }],
  }));
  const session = parseJournalArchive(archive).sessions[0];
  assert.equal(session.actualIntervals[0].distanceMeters, null);
  assert.equal(session.actualIntervals[0].heartRateBpm, 120);
  assert.equal(session.actualSets.length, 0);
  assert.equal(JSON.stringify(session).includes("latitude"), false);
  const missing = parseJournalArchive(normalizeWorkoutImport(file({ id: "hike-2", name: "Hiking", start: running.start, end: running.end, duration: 1800 })).archive);
  assert.equal(missing.sessions[0].actualIntervals[0].heartRateBpm, null);
  assert.equal(missing.sessions[0].actualIntervals[0].distanceMeters, null);
});

test("kilometers convert and repeated exports retain IDs for existing duplicate detection", () => {
  const input = file({ ...running, distance: { qty: 5, units: "km" } });
  const first = parseJournalArchive(normalizeWorkoutImport(input).archive).sessions[0];
  const second = parseJournalArchive(normalizeWorkoutImport(input).archive).sessions[0];
  assert.equal(first.actualIntervals[0].distanceMeters, 5000);
  assert.equal(first.id, second.id);
  assert.equal(first.actualIntervals[0].id, second.actualIntervals[0].id);
  assert.deepEqual(first.provenance, second.provenance);
  assert.throws(() => normalizeWorkoutImport(file(running, running)), /duplicate workout id/i);
});

test("other workout types are counted and skipped for manual strength logging", () => {
  const result = normalizeWorkoutImport(file(running, { name: "Traditional Strength Training" }, { name: "Cycling" }));
  assert.equal(result.skipped, 2);
  assert.equal(parseJournalArchive(result.archive).sessions.length, 1);
});

test("unknown export shapes and legacy workouts fail with actionable errors", () => {
  for (const input of [null, [], {}, { workouts: [] }, { data: { metrics: [] } }]) {
    assert.throws(() => normalizeWorkoutImport(input), /Health Auto Export.*Version 2.*JSON/i);
  }
  const legacy: Record<string, unknown> = { ...running };
  delete legacy.id;
  assert.throws(() => normalizeWorkoutImport(file(legacy)), /id.*Version 2/i);
  assert.throws(() => normalizeWorkoutImport(file(null)), /workouts\[0\]/);
});

test("workout imports reject unsupported units and malformed measured values", () => {
  for (const distance of [{ qty: 5, units: "yards" }, { qty: "5", units: "km" }, { qty: -1, units: "mi" }, { qty: NaN, units: "km" }, { qty: 1 }]) {
    assert.throws(() => normalizeWorkoutImport(file({ ...running, distance })), /distance/);
  }
  for (const avgHeartRate of [{ qty: 150, units: "count" }, { qty: 0, units: "bpm" }, { qty: 301, units: "bpm" }]) {
    assert.throws(() => normalizeWorkoutImport(file({ ...running, avgHeartRate })), /avgHeartRate/);
  }
  assert.throws(() => normalizeWorkoutImport(file({ ...running, elevationUp: { qty: 2, units: "yards" } })), /elevationUp/);
});

test("workout imports reject invalid calendars, missing offsets, reversed times and invalid durations", () => {
  for (const start of ["2026-02-30 07:00:00 -0700", "2026-10-05 07:00:00", "2026-10-05 25:00:00 -0700", "2026-10-05 07:00:00 -2500"]) {
    assert.throws(() => normalizeWorkoutImport(file({ ...running, start })), /start/);
  }
  assert.throws(() => normalizeWorkoutImport(file({ ...running, end: "2026-10-05 06:00:00 -0700" })), /end/);
  for (const duration of [null, undefined, -1, "1800", Infinity, 5000]) {
    assert.throws(() => normalizeWorkoutImport(file({ ...running, duration })), /duration/);
  }
});

test("workout count is bounded before any conversion", () => {
  assert.throws(() => normalizeWorkoutImport(file(...Array(501).fill({ name: "Cycling" }))), /500/);
});
