import assert from "node:assert/strict";
import test from "node:test";

import { normalizeStravaCsv } from "../lib/strava-import.ts";
import { parseJournalArchive } from "../lib/validation.ts";

// Header order copies Strava's activities.csv: "Elapsed Time", "Distance" and "Max Heart Rate" each appear twice.
const header = "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Activity Private Note,Activity Gear,Filename,Athlete Weight,Bike Weight,Elapsed Time,Moving Time,Distance,Max Speed,Average Speed,Elevation Gain,Elevation Loss,Elevation Low,Elevation High,Max Grade,Average Grade,Average Positive Grade,Average Negative Grade,Max Cadence,Average Cadence,Max Heart Rate,Average Heart Rate,Calories";
const run = `16000000001,"Jan 1, 2020, 6:00:00 AM",Secret Harbour Loop,Run,"Felt great, legs ""heavy"", windy",1800,5.00,149.0,40,false,"Private, note
second line",Secret Shoe,activities/16000000001.fit.gz,60,,1800.0,1750.0,5000.0,4.0,2.86,30.0,30.0,10,40,10.0,0.0,2.0,-2.0,,80,150.0,140.4,400`;
const weights = `16000000002,"Jan 2, 2020, 6:05:00 PM",Secret Gym Session,Weight Training,,2700,0.00,150.0,20,false,,,,60,,2700.0,2700.0,0.0,0.0,0.0,0.0,0.0,,,0.0,0.0,0.0,0.0,,,150.0,120.0,300`;
const snowboard = `16000000003,"Jan 3, 2020, 9:00:00 AM",Powder Day,Snowboard,,14400,30.10,170.0,90,false,,,,60,,14400.0,9000.0,30100.0,20.0,3.3,0.0,1200.0,1500,2700,40.0,-8.0,0.0,-15.0,,,170.0,130.0,900`;
const csv = [header, run, weights, snowboard].join("\r\n") + "\r\n";

test("reads the metres distance column, not the display column", () => {
  const { archive } = normalizeStravaCsv(csv);
  assert.equal(archive.sessions[0].actualIntervals[0].distanceMeters, 5000);
});

test("reads raw seconds, elevation and the last heart rate columns", () => {
  const { archive } = normalizeStravaCsv(csv);
  const [session] = archive.sessions;
  const actual = session.actualIntervals[0];
  assert.equal(session.id, "strava:16000000001");
  assert.equal(session.title, "Run");
  assert.equal(session.completedAt, "2020-01-01T06:30:00.000Z");
  assert.equal(session.provenance.sourceName, "Strava export");
  assert.equal(session.provenance.externalId, "16000000001");
  assert.equal(actual.provenance?.kind, "measured");
  assert.equal(actual.durationSeconds, 1750);
  assert.equal(actual.movingSeconds, 1750);
  assert.equal(actual.elapsedSeconds, 1800);
  assert.equal(actual.elevationGainMeters, 30);
  assert.equal(actual.heartRateBpm, 140);
  assert.equal(actual.maxHeartRateBpm, 150);
});

test("never copies names, descriptions or notes", () => {
  const text = JSON.stringify(normalizeStravaCsv(csv).archive);
  for (const secret of ["Secret", "Felt great", "Private", "Powder", "fit.gz"]) assert.equal(text.includes(secret), false, secret);
});

test("weight training keeps duration and heart rate only", () => {
  const actual = normalizeStravaCsv(csv).archive.sessions[1].actualIntervals[0];
  assert.equal(actual.durationSeconds, 2700);
  assert.equal(actual.heartRateBpm, 120);
  assert.equal(actual.maxHeartRateBpm, 150);
  assert.equal(actual.distanceMeters, null);
  assert.equal(actual.elevationGainMeters, null);
});

test("unsupported types are skipped and counted", () => {
  const { archive, skipped } = normalizeStravaCsv(csv);
  assert.equal(skipped, 1);
  assert.deepEqual(archive.sessions.map((session) => session.title), ["Run", "Weight Training"]);
});

test("parses Strava dates as UTC", () => {
  const [run, weights] = normalizeStravaCsv(csv).archive.sessions;
  assert.equal(run.startedAt, "2020-01-01T06:00:00.000Z");
  assert.equal(weights.startedAt, "2020-01-02T18:05:00.000Z");
});

test("output passes journal archive validation", () => {
  const archive = parseJournalArchive(normalizeStravaCsv(csv).archive);
  assert.equal(archive.sessions.length, 2);
});

test("quoted fields with commas parse correctly", () => {
  const [session] = normalizeStravaCsv(csv).archive.sessions;
  assert.equal(session.title, "Run");
  assert.equal(session.actualIntervals[0].heartRateBpm, 140);
});

test("re-importing the same file yields the same session and external ids", () => {
  const ids = (text: string) => normalizeStravaCsv(text).archive.sessions.map((session) => [session.id, session.provenance.externalId]);
  assert.deepEqual(ids(csv), ids(csv));
});

test("rejects files that are not a Strava activities export", () => {
  assert.throws(() => normalizeStravaCsv("date,distance\n2026-10-11,5"), /Missing column "Activity ID"/);
});
