import assert from "node:assert/strict";
import test from "node:test";

import { adherence } from "../lib/engine/adherence.ts";
import type { Activity } from "../lib/engine/types.ts";

const start = "2026-01-01T07:00:00.000Z";
const day = (days: number) => new Date(Date.parse(start) + days * 86_400_000).toISOString();

function run(date: string): Activity {
  return {
    id: date, date, kind: "run", durationSeconds: 1800, distanceMeters: 5000,
    elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null, sets: [],
  };
}

const weeklyRuns = (weeks: number) => Array.from({ length: weeks }, (_, i) => run(day(i * 7)));

test("five months off lowers the chance of training this week", () => {
  const history = weeklyRuns(12);
  const gap = adherence(history, 0, day(12 * 7 + 20 * 7));
  const steady = adherence(weeklyRuns(32), 0, day(31 * 7 + 1));
  assert.ok(gap.pTrainWeek.mean < 0.3, `gap ${gap.pTrainWeek.mean}`);
  assert.ok(steady.pTrainWeek.mean > 0.7, `steady ${steady.pTrainWeek.mean}`);
  assert.ok(gap.pTrainWeek.low < gap.pTrainWeek.mean && gap.pTrainWeek.mean < gap.pTrainWeek.high);
  assert.ok(gap.expectedSessionsPerWeek < steady.expectedSessionsPerWeek);
  assert.match(gap.reason, /\d+ of the last \d+ weeks/);
});

test("walks do not count as training", () => {
  const asOf = day(31 * 7 + 1);
  const walks = weeklyRuns(32).map((a) => ({ ...a, kind: "walk" as const }));
  assert.equal(adherence(walks, 8, asOf).completion4w, 0);
  assert.match(adherence(walks, 8, asOf).reason, /no sessions/i);
  // A walk every week would read as 26 of 26; only the one run counts.
  const result = adherence([...walks, run(day(31 * 7))], 8, asOf);
  assert.ok(result.pTrainWeek.mean < 0.7, String(result.pTrainWeek.mean));
  assert.equal(result.completion4w, 1 / 8);
  assert.match(result.reason, /1 of the last 1 week, the latest session 1 day ago/);
});

test("4-week completion is completed over planned, null when nothing was planned", () => {
  const asOf = day(31 * 7 + 1);
  assert.equal(adherence(weeklyRuns(32), 0, asOf).completion4w, null);
  assert.equal(adherence(weeklyRuns(32), 8, asOf).completion4w, 0.5);
});
