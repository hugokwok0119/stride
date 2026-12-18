import assert from "node:assert/strict";
import test from "node:test";
import { chartEvidence, goalCopy, MODEL_LIMITS } from "../lib/forecast-copy.ts";
import type { ObjectiveForecast } from "../lib/engine/index.ts";
import { forecastHandstand, forecastPullUps } from "../lib/engine/calisthenics.ts";
import { TEMPLATES } from "../lib/engine/objectives.ts";

const asOf = "2026-10-21T00:00:00.000Z";
const forecast = (overrides: Partial<ObjectiveForecast> = {}): ObjectiveForecast => ({
  objective: TEMPLATES.max_reps({ label: "Pull-ups", date: null }), status: "active", points: [], history: [],
  probabilityByDate: 0.55, probabilityKind: "performance_at_date", likelyWeek: 29,
  chanceCurve: [{ week: 0, p: 0.1 }, { week: 29, p: 0.55 }], prior: true, reason: "", ...overrides,
});

test("prior-only evidence stays illustrative; observed evidence counts chart points and gives recency", () => {
  assert.match(chartEvidence([], asOf, true), /Prior-only scenario.*illustrative.*engineering assumptions/);
  assert.equal(chartEvidence([{ date: "2026-10-18T00:00:00.000Z", value: 8 }], asOf, false), "Observed history: 1 chart point; latest 3 days ago.");
  assert.match(chartEvidence([], asOf, false), /No chart history/);
  assert.match(MODEL_LIMITS, /nominal 80%.*not verified accuracy/i);
});

test("performance copy describes performance on each date rather than arrival by that date", () => {
  const f = forecast({ objective: TEMPLATES.max_reps({ label: "Pull-ups", date: "2027-01-01T00:00:00.000Z" }), likelyWeek: null });
  const copy = goalCopy(f, "10 reps");
  assert.equal(copy.chanceTitle, "Chance of at least 10 reps");
  assert.match(copy.chanceCaption, /on each sampled date/);
  assert.match(copy.assumptions, /does not account for future prescribed training/);
  assert.match(copy.assumptions, /gaps over 14 days.*14 days.*approximation/);
  assert.doesNotMatch(copy.chanceCaption, /by each|reach.*by/);
});

test("explicit race performance and training volume have distinct events and conditioning", () => {
  const objective = TEMPLATES.half_marathon({ label: "Timed race", date: null, target: 7200 });
  const timed = goalCopy(forecast({ objective, prior: false }), "2:00");
  const volume = goalCopy(forecast({ objective, prior: false, probabilityKind: "training_volume" }), "2:00");
  assert.equal(timed.chanceTitle, "Chance of finishing within 2:00");
  assert.match(timed.assumptions, /does not account for future prescribed training/);
  assert.equal(volume.chanceTitle, "Chance of reaching training-volume targets");
  assert.match(volume.chanceCaption, /hypothetical race date/);
  assert.match(volume.assumptions, /plan.*adherence.*constraints/);
  assert.match(volume.assumptions, /not.*race-finish success/);
});

test("no-date likelihood is a sampled point, and unsupported hike likelihood is unavailable", () => {
  assert.equal(goalCopy(forecast(), "10 reps").when, "No deadline · first sampled 50% point: +29 wk");
  assert.equal(goalCopy(forecast({ likelyWeek: null }), "10 reps").when, "No deadline · no sampled 50% point within 52 weeks");
  const hike = goalCopy(forecast({ objective: TEMPLATES.summit_hike({ label: "Hike", date: null }), probabilityKind: "none", chanceCurve: [], probabilityByDate: null, likelyWeek: null, prior: false }), "readiness 80");
  assert.equal(hike.showChance, false);
  assert.equal(hike.when, "No deadline · likelihood unavailable");
  assert.match(hike.assumptions, /composite proxy.*no goal-success probability/);
});

test("empty calisthenics are engineering assumptions and handstands explain stage-4-only input", () => {
  const pull = forecastPullUps([], asOf, "2027-01-01T00:00:00.000Z");
  const hand = forecastHandstand([], asOf, "2027-01-01T00:00:00.000Z");
  assert.match(pull.reason, /engineering assumption/);
  assert.match(hand.reason, /engineering assumption/);
  assert.match(goalCopy(forecast({ objective: TEMPLATES.skill_hold({ label: "Hold", date: null }) }), "a 30 s hold").assumptions, /stage 4.*free holds.*wall/);
  assert.doesNotMatch(`${pull.reason} ${hand.reason}`, /typical beginner/i);
});

test("hike display range does not inherit a nominal probability interval", () => {
  const copy = goalCopy(forecast({ objective: TEMPLATES.summit_hike({ label: "Hike", date: null }), probabilityKind: "none", chanceCurve: [], probabilityByDate: null, likelyWeek: null, prior: false, points: [{ date: asOf, band: { low: 0, mean: 0, high: 3 } }] }), "readiness 80");
  assert.match(copy.assumptions, /range is a model proxy.*not a calibrated probability interval/);
  assert.doesNotMatch(copy.assumptions, /80%/);
});

test("a calisthenics goal with no forecast model makes no trend or assumption claims", () => {
  const copy = goalCopy(forecast({ objective: { ...TEMPLATES.max_reps({ label: "Dips", date: null, exercise: "dip" }), source: "ai" }, probabilityKind: "none", probabilityByDate: null, chanceCurve: [], likelyWeek: null, prior: false }), "20 reps");
  assert.equal(copy.showChance, false);
  assert.equal(copy.assumptions, "");
});
