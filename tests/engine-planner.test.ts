import assert from "node:assert/strict";
import test from "node:test";

import { type Adherence, adherence } from "../lib/engine/adherence.ts";
import { diffPlans } from "../lib/engine/diff.ts";
import { numberFactError, planDiffForLatestSession, runEngine } from "../lib/engine/index.ts";
import type { HeartRateProfile } from "../lib/engine/load.ts";
import { marathonWithFallback, objectiveFact, type Objective, TEMPLATES } from "../lib/engine/objectives.ts";
import { DEFAULT_CONSTRAINTS, type PlannedSession, pctChance, plannedLast4w, planWeeks, pPlanReaches, raceReadinessCurve } from "../lib/engine/planner.ts";
import type { Activity, ActivityKind } from "../lib/engine/types.ts";
import type { JournalBootstrap, PlanVersion, ProfileFact, Symptom, WorkoutSession } from "../lib/journal.ts";

const DAY_MS = 86_400_000;
// A Monday.
const asOf = "2026-10-19T00:00:00.000Z";
const day = (days: number, hour = 0) => new Date(Date.parse(asOf) + days * DAY_MS + hour * 3_600_000).toISOString();
const hr: HeartRateProfile = { rest: 60, max: 190, reason: "test" };
const band = { mean: 0.5, low: 0.3, high: 0.7 };
const adherenceAt = (completion4w: number | null): Adherence => ({ pTrainWeek: band, expectedSessionsPerWeek: 2, completion4w, reason: "test" });
const legHeavy = new Set<PlannedSession["kind"]>(["calisthenics_legs", "calisthenics_full"]);

function activity(date: string, kind: ActivityKind, minutes: number, km: number | null): Activity {
  return { id: date, date, kind, durationSeconds: minutes * 60, distanceMeters: km === null ? null : km * 1000, elevationGainMeters: null, avgHeartRate: null, maxHeartRate: null, sets: [] };
}

/** Four trainings a week for 8 weeks: completion stays at 1, so the planner ramps to 5 sessions. */
const consistent = Array.from({ length: 8 * 4 }, (_, i) => activity(day(-56 + Math.floor(i / 4) * 7 + (i % 4), 7), i % 4 === 3 ? "strength" : "run", 30, i % 4 === 3 ? null : 5));

function plan(overrides: Partial<Parameters<typeof planWeeks>[0]> = {}): PlannedSession[] {
  return planWeeks({ asOf, weeks: 4, objectives: [], activities: [], hr, adherence: adherenceAt(null), openSymptoms: [], constraints: DEFAULT_CONSTRAINTS, planStart: null, ...overrides });
}

const perWeek = (sessions: PlannedSession[]) => {
  const weeks = new Map<number, PlannedSession[]>();
  for (const s of sessions) {
    const week = Math.floor((Date.parse(s.date) - Date.parse(asOf)) / (7 * DAY_MS));
    weeks.set(week, [...(weeks.get(week) ?? []), s]);
  }
  return [...weeks.values()];
};

const provenance = { source: "user" as const, kind: "user_reported" as const, sourceName: null, externalId: null, recordedAt: asOf };

function run(id: string, start: string, minutes: number, km: number, heartRate: number | null = 150): WorkoutSession {
  const end = new Date(Date.parse(start) + minutes * 60_000).toISOString();
  return {
    id, title: "Run", status: "completed", version: 1, planVersionId: null, scheduledAt: null, startedAt: start, completedAt: end,
    timezone: "UTC", provenance, originalPrescription: { exercises: [], intervals: [] }, revisions: [], actualSets: [],
    actualIntervals: [{ id: `${id}:i`, sessionId: id, intervalId: "summary", round: 1, durationSeconds: minutes * 60, distanceMeters: km * 1000, completed: true, notes: null, occurredAt: start, heartRateBpm: heartRate }],
    createdAt: start,
  };
}

function bootstrap(sessions: WorkoutSession[], objectives: Objective[] = [], symptoms: Symptom[] = [], goalsSetAt = day(-100), facts: ProfileFact[] = []): JournalBootstrap {
  return {
    ownerScope: "test", plans: [], proposals: [], sessions, symptoms,
    profileFacts: [...objectives.map((o) => ({ ...objectiveFact(o, goalsSetAt), createdAt: goalsSetAt })), ...facts],
  };
}

function numberFact(field: string, value: number): ProfileFact {
  return { ...objectiveFact(TEMPLATES.summit_hike({ label: field, date: null }), day(-100)), id: field, field, value, originalValue: value, normalizedValue: value, createdAt: day(-100) };
}

/** Four runs a week for 26 weeks at `pace` min/km, 5.2 km each. */
const steadyRuns = (pace: number) => Array.from({ length: 26 * 4 }, (_, i) => run(`s${i}`, day(-182 + Math.floor(i / 4) * 7 + [0, 1, 3, 4][i % 4], 7), Math.round(5.2 * pace), 5.2));

/** Easy 5 km runs on Tuesdays and Thursdays for six weeks before `asOf`. */
const easyRuns = Array.from({ length: 12 }, (_, i) => run(`r${i}`, day(-42 + Math.floor(i / 2) * 7 + 1 + (i % 2) * 2, 7), 30, 5));

test("no leg day within 48 hours after a long run", () => {
  const hike = TEMPLATES.summit_hike({ label: "Fuji", date: day(60) });
  const race = TEMPLATES.half_marathon({ label: "Half", date: day(80) });
  for (const longRunDay of [0, 1, 2, 3, 4, 5, 6] as const) {
    for (const activities of [[], consistent]) {
      const sessions = plan({ weeks: 12, objectives: [hike, race], activities, adherence: adherenceAt(activities.length ? 1 : null), constraints: { ...DEFAULT_CONSTRAINTS, longRunDay }, planStart: day(-100) });
      const efforts = sessions.filter((s) => s.kind === "long_run" || s.kind === "hike");
      assert.ok(efforts.some((s) => s.kind === "hike"));
      for (const legs of sessions.filter((s) => legHeavy.has(s.kind))) {
        for (const effort of efforts) {
          const after = Date.parse(legs.date) - Date.parse(effort.date);
          assert.ok(after < 0 || after >= 48 * 3_600_000, `${legs.id} is ${after / 3_600_000} h after ${effort.id}`);
        }
      }
    }
  }
});

/** An approved program: 3 sets of each `[name, reps]` at 90 s rest. */
function program(id: string, version: number, exercises: Array<[string, number]>, createdAt = day(-3)): PlanVersion {
  return {
    id, planId: "program", version, name: "Hugo's program", createdAt,
    prescription: { intervals: [], exercises: exercises.map(([name, reps], i) => ({ id: `${id}:${i}`, name, notes: null, sets: Array.from({ length: 3 }, () => ({ reps, weight: null, weightUnit: null, durationSeconds: null, distanceMeters: null, restSeconds: 90 })) })) },
  };
}
const strength = (s: PlannedSession) => s.kind.startsWith("calisthenics");

test("an approved program appears as pinned in every planned calisthenics slot", () => {
  const unpinned = runEngine(bootstrap(easyRuns), asOf).plan.filter(strength);
  const slots = runEngine({ ...bootstrap(easyRuns), plans: [program("p1", 1, [["Pull-up", 5], ["Push-up", 12]])] }, asOf).plan.filter(strength);
  assert.ok(slots.length > 0);
  assert.equal(slots.length, unpinned.length);
  for (const s of slots) {
    assert.equal(s.pinned, true);
    assert.equal(s.planVersionId, "p1");
    assert.deepEqual(s.exercises.map((e) => [e.name, e.sets, e.reps, e.restSeconds]), [["Pull-up", 3, 5, 90], ["Push-up", 3, 12, 90]]);
  }
});

test("regenerating after a logged long run keeps the pinned prescription unchanged", () => {
  const data = { ...bootstrap([...easyRuns, run("long", day(0, 7), 90, 15)]), plans: [program("p1", 1, [["Squat", 8], ["Pull-up", 5]])] };
  const { changes } = planDiffForLatestSession(data, day(0, 10));
  assert.ok(changes.some((c) => c.type === "moved" && c.after?.pinned), JSON.stringify(changes, null, 1));
  assert.ok(!changes.some((c) => (c.type === "easier" || c.type === "harder") && (c.before?.pinned || c.after?.pinned)));
  const pinned = [data, { ...data, sessions: data.sessions.filter((s) => s.id !== "long") }].flatMap((d) => runEngine(d, day(0, 10)).plan.filter((s) => s.pinned));
  assert.ok(pinned.length > 0);
  for (const s of pinned) {
    assert.ok(s.groups.includes("legs"));
    assert.deepEqual(s.exercises, pinned[0].exercises);
  }
});

test("a pinned leg-heavy session keeps 2 days clear of a long run or hike", () => {
  const hike = TEMPLATES.summit_hike({ label: "Fuji", date: day(60) });
  for (const longRunDay of [0, 1, 2, 3, 4, 5, 6] as const) {
    for (const activities of [[], consistent]) {
      const sessions = plan({ weeks: 12, objectives: [hike], activities, adherence: adherenceAt(activities.length ? 1 : null), constraints: { ...DEFAULT_CONSTRAINTS, longRunDay }, planStart: day(-100), pinned: { planVersionId: "p1", name: "Hugo's program", groups: ["legs", "core"] } });
      const efforts = sessions.filter((s) => s.kind === "long_run" || s.kind === "hike");
      const pinned = sessions.filter((s) => s.pinned);
      assert.ok(pinned.length > 0);
      for (const legs of pinned) {
        assert.equal(legs.kind, "calisthenics_legs");
        for (const effort of efforts) assert.ok(Math.abs(Date.parse(legs.date) - Date.parse(effort.date)) >= 2 * DAY_MS, `${legs.id} is near ${effort.id}`);
      }
    }
  }
});

test("approving a new proposal shows one change \"updated by your approval\"", () => {
  const v1 = program("p1", 1, [["Pull-up", 5], ["Push-up", 12]], day(-10));
  const v2 = program("p1:v2", 2, [["Pull-up", 6], ["Push-up", 12]], day(-1));
  const before = runEngine({ ...bootstrap(easyRuns), plans: [v1] }, asOf).plan;
  const after = runEngine({ ...bootstrap(easyRuns), plans: [v1, v2] }, asOf).plan;
  const changes = diffPlans(before, after);
  assert.ok(after.some((s) => s.pinned));
  assert.equal(changes.length, after.filter((s) => s.pinned).length, JSON.stringify(changes, null, 1));
  for (const c of changes) assert.deepEqual([c.type, c.reason, c.before?.planVersionId, c.after?.planVersionId], ["updated", "updated by your approval", "p1", "p1:v2"]);
  // A version approved after asOf is not yet the program.
  assert.ok(runEngine({ ...bootstrap(easyRuns), plans: [v1, { ...v2, createdAt: day(1) }] }, asOf).plan.filter((s) => s.pinned).every((s) => s.planVersionId === "p1"));
});

test("starts at 3 sessions a week for a new user", () => {
  const { plan: sessions } = runEngine(bootstrap([]), asOf);
  const weeks = perWeek(sessions);
  assert.equal(weeks.length, 4);
  for (const week of weeks) assert.equal(week.length, 3);
});

// Ruling U9: the device's calendar date, not the UTC day of asOf, decides the plan's today and week. 26 Oct 2026 is a Monday.
const weekdays = (plan: PlannedSession[], kind: PlannedSession["kind"]) => [...new Set(plan.filter((s) => s.kind === kind).map((s) => new Date(s.date).getUTCDay()))];

test("Hong Kong morning plans from the local day, a day after the UTC day", () => {
  // Monday 26 Oct 07:30 in Hong Kong is Sunday 23:30 UTC, in the previous Monday-start week.
  const { plan } = runEngine(bootstrap([]), "2026-10-25T23:30:00.000Z", "2026-10-26");
  assert.ok(plan.every((s) => s.date >= "2026-10-26"), "nothing is planned before the local today");
  assert.ok(plan.some((s) => s.date.startsWith("2026-10-26")), "today has a session");
  assert.equal(plan.find((s) => s.kind === "long_run")!.date.slice(0, 10), "2026-10-31");
  assert.deepEqual(weekdays(plan, "long_run"), [6], "long runs stay on Saturday");
  assert.equal(perWeek(plan).length, 4);
});

test("Vancouver evening plans from the local day, a day before the UTC day", () => {
  // Friday 23 Oct 18:00 in Vancouver is Saturday 01:00 UTC.
  const asOfUtc = "2026-10-24T01:00:00.000Z";
  const { plan } = runEngine(bootstrap([]), asOfUtc, "2026-10-23");
  assert.ok(plan.some((s) => s.date.startsWith("2026-10-23")), "today has a session");
  assert.equal(plan.find((s) => s.kind === "long_run")!.date.slice(0, 10), "2026-10-24");
  assert.deepEqual(weekdays(plan, "long_run"), [6], "long runs stay on Saturday");
  // Without a local date the UTC day still decides.
  assert.ok(!runEngine(bootstrap([]), asOfUtc).plan.some((s) => s.date.startsWith("2026-10-23")));
});

test("low completion lightens the next week", () => {
  for (const week of perWeek(plan({ adherence: adherenceAt(0.25) }))) assert.equal(week.length, 2);
});

test("one session logged today keeps 3 sessions a week", () => {
  const goal = TEMPLATES.summit_hike({ label: "Fuji", date: day(200) });
  const { plan: sessions } = runEngine(bootstrap([run("first", day(0, 7), 30, 5)], [goal], [], day(-1)), day(0, 10));
  for (const week of perWeek(sessions)) assert.equal(week.length, 3);
});

test("training history from before the first goal does not lighten the plan", () => {
  const goal = TEMPLATES.summit_hike({ label: "Fuji", date: day(200) });
  // Sparse runs months before the goal, then two runs in the week since it was set.
  const history = [run("old1", day(-90, 7), 30, 5), run("old2", day(-45, 7), 30, 5), run("new1", day(-5, 7), 30, 5), run("new2", day(-3, 7), 30, 5)];
  const result = runEngine(bootstrap(history, [goal], [], day(-7)), asOf);
  assert.ok(result.adherence.completion4w! >= 0.5);
  for (const week of perWeek(result.plan)) assert.equal(week.length, 3);
});

test("a goal set yesterday does not lighten the plan before a week has passed", () => {
  const goal = TEMPLATES.summit_hike({ label: "Fuji", date: day(200) });
  const result = runEngine(bootstrap([run("last", day(-8, 7), 30, 5)], [goal], [], day(-1)), asOf);
  assert.equal(result.adherence.completion4w, null);
  for (const week of perWeek(result.plan)) assert.equal(week.length, 3);
});

test("knee symptom removes leg calisthenics", () => {
  const base = plan({ activities: consistent, adherence: adherenceAt(1), planStart: day(-100) });
  assert.ok(base.some((s) => s.kind === "calisthenics_legs"));
  assert.ok(plan().some((s) => s.kind === "calisthenics_full"));
  const sore = plan({ activities: consistent, adherence: adherenceAt(1), openSymptoms: ["Left knee pain"], planStart: day(-100) });
  assert.ok(!sore.some((s) => legHeavy.has(s.kind)));
  assert.ok(!plan({ openSymptoms: ["Sore ankle"] }).some((s) => legHeavy.has(s.kind)));
  assert.ok(sore.some((s) => /knee/i.test(s.reason)));
});

test("taper week volume is 60% of peak", () => {
  // Race on the Sunday of the fourth week: weeks 1 and 2 are the last peak week and the first taper week.
  const race = TEMPLATES.half_marathon({ label: "Half", date: day(27) });
  const weeks = perWeek(plan({ objectives: [race] }));
  const minutes = (week: PlannedSession[]) => week.reduce((sum, s) => sum + s.minutes, 0);
  assert.ok(Math.abs(minutes(weeks[2]) / minutes(weeks[1]) - 0.6) < 0.03, `${minutes(weeks[2])} vs ${minutes(weeks[1])}`);
  assert.ok(weeks[2].every((s) => /taper/i.test(s.reason)));
});

test("logging a long run moves the next leg day and the diff says why", () => {
  const longRun = run("long", day(0, 7), 90, 15);
  const { session, changes } = planDiffForLatestSession(bootstrap([...easyRuns, longRun]), day(0, 10));
  assert.equal(session?.id, "long");
  const moved = changes.find((c) => c.type === "moved" && c.after && legHeavy.has(c.after.kind));
  assert.ok(moved, JSON.stringify(changes, null, 1));
  assert.match(moved.reason, /long run/);
});

test("the moved leg day names the long run and the leg fatigue it left", () => {
  const { changes } = planDiffForLatestSession(bootstrap([...easyRuns, run("long", day(0, 7), 90, 15)]), day(0, 10));
  const moved = changes.find((c) => c.type === "moved" && c.after && legHeavy.has(c.after.kind));
  assert.ok(moved, JSON.stringify(changes, null, 1));
  assert.match(moved.reason, /^because of your long run on Monday 19 Oct: legs still at \d+% fatigue/);
});

test("a new longest run makes the next long run harder and the reason names it", () => {
  const { changes } = planDiffForLatestSession(bootstrap([...easyRuns, run("tempo", day(-1, 7), 50, 10)]), day(0, 10));
  const harder = changes.find((c) => c.type === "harder" && c.after?.kind === "long_run");
  assert.ok(harder, JSON.stringify(changes, null, 1));
  assert.match(harder.reason, /^because of your run on Sunday 18 Oct: your longest run in the 8 weeks the long run builds on is now 10 km \(was 5 km\)/);
});

test("a symptom open at now is not credited to the latest session", () => {
  // Ruling R32: both plans are computed at now, so a symptom logged after the session is in both and changes neither.
  const knee: Symptom = { id: "knee", name: "Knee pain", status: "open", openedAt: day(0, 9), resolvedAt: null, provenance, events: [] };
  const { changes } = planDiffForLatestSession(bootstrap([...easyRuns, run("easy", day(0, 7), 30, 5)], [], [knee]), day(0, 10));
  assert.ok(changes.every((c) => !/knee/i.test(c.reason)), JSON.stringify(changes.map((c) => c.reason), null, 1));
});

test("a run shorter than the plan step does not get the longest-run reason", () => {
  // A 3 km run at the default 7 min/km with no run before it: the long run drops from the 5 km start to 3.3 km.
  const { changes } = planDiffForLatestSession(bootstrap([run("short", day(-1, 7), 21, 3)]), day(0, 10));
  assert.equal(changes.find((c) => c.after?.kind === "long_run")?.type, "easier", JSON.stringify(changes, null, 1));
  assert.ok(changes.every((c) => !/^because .*longest run/.test(c.reason)), JSON.stringify(changes.map((c) => c.reason), null, 1));
});

test("the plan diff compares plans at the same now with and without the latest session", () => {
  // Last Tuesday's 10 km run enters the long run's 8-week window only this week; Sunday's easy run changes neither plan.
  const data = bootstrap([...easyRuns, run("long", day(-6, 7), 60, 10), run("easy", day(-1, 7), 30, 5)]);
  const { session, changes } = planDiffForLatestSession(data, day(0, 10));
  assert.equal(session?.id, "easy");
  const withoutLatest = runEngine({ ...data, sessions: data.sessions.filter((s) => s.id !== "easy") }, day(0, 10));
  const shape = (c: { type: string; before: PlannedSession | null; after: PlannedSession | null }) => [c.type, c.before, c.after];
  assert.deepEqual(changes.map(shape), diffPlans(withoutLatest.plan, runEngine(data, day(0, 10)).plan).map(shape));
  assert.ok(!changes.some((c) => c.type === "harder" && c.after?.kind === "long_run"), JSON.stringify(changes, null, 1));
});

test("runEngine ignores profile facts after asOf", () => {
  const later = TEMPLATES.summit_hike({ label: "Fuji", date: day(200) });
  assert.deepEqual(runEngine(bootstrap(easyRuns, [later], [], day(1)), asOf).forecasts, []);
  assert.equal(runEngine(bootstrap([], [], [], day(-100), [{ ...numberFact("planner_daysPerWeek", 2), occurredAt: day(1) }]), asOf).factors.sessionsPerWeek, 3);
});

test("planDiffForLatestSession accepts the engine result it would compute", () => {
  const data = bootstrap([...easyRuns, run("long", day(0, 7), 90, 15)]);
  assert.deepEqual(planDiffForLatestSession(data, day(0, 10), runEngine(data, day(0, 10))), planDiffForLatestSession(data, day(0, 10)));
});

test("pull-up and handstand goals with no logged sets are marked prior-only; a race from runs is not", () => {
  const goals = [TEMPLATES.max_reps({ label: "Pull-ups", date: day(84) }), TEMPLATES.skill_hold({ label: "Handstand", date: day(84) }), TEMPLATES.half_marathon({ label: "Half", date: day(120) })];
  const prior = Object.fromEntries(runEngine(bootstrap(easyRuns, goals), asOf).forecasts.map((f) => [f.objective.label, f.prior]));
  assert.deepEqual(prior, { "Pull-ups": true, Handstand: true, Half: false });
});

test("runEngine ignores sessions after asOf", () => {
  const later = run("later", day(2, 7), 90, 15);
  const withLater = runEngine(bootstrap([...easyRuns, later]), asOf);
  assert.ok(!withLater.activities.some((a) => a.id === "later"));
  assert.deepEqual(withLater, runEngine(bootstrap(easyRuns), asOf));
});

test("past objective is marked passed", () => {
  const old = TEMPLATES.half_marathon({ label: "Old half", date: day(-10) });
  const [forecast] = runEngine(bootstrap(easyRuns, [old]), asOf).forecasts;
  assert.equal(forecast.status, "passed");
  assert.deepEqual(forecast.points, []);
  assert.equal(forecast.probabilityByDate, null);
  assert.ok(forecast.history.length > 0);
});

test("fallback switches to half when the long-run forecast cannot reach 30 km", () => {
  const [marathon, half] = marathonWithFallback({ label: "Spring marathon", date: day(56) });
  const { forecasts } = runEngine(bootstrap(easyRuns, [marathon, half]), asOf);
  const m = forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.equal(m.status, "switched_to_fallback");
  assert.match(m.reason, /\d+%/);
  assert.ok(m.probabilityByDate !== null && m.probabilityByDate < 0.6);
  assert.equal(forecasts.find((f) => f.objective.id === half.id)!.status, "active");
});

test("marathon probability is above 0 when the build fits the race caps", () => {
  // About 9.6 min/km, the pace of the real data, with default limits: a 210-minute long run (about 21.9 km) fits the 240-minute cap.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(300) });
  const result = runEngine(bootstrap(steadyRuns(9.6), [marathon, half]), asOf);
  const m = result.forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.equal(m.status, "active");
  assert.ok(m.probabilityByDate! > 0, m.reason);
  assert.match(m.reason, /a 210-minute long run \(about 2\d\.\d km at your pace\) and 360-minute weeks \(about 3\d\.\d km\)/);
});

test("a faster runner is held to the 30 km and 45 km distances", () => {
  // 7 min/km: 30 km takes 210 min, so the distance comes first.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(300) });
  const result = runEngine(bootstrap(steadyRuns(7), [marathon, half]), asOf);
  const m = result.forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.ok(m.probabilityByDate! > 0, m.reason);
  assert.match(m.reason, /a 30 km long run and 45 km weeks/);
  // Before the build the weekend limit still caps the long run.
  assert.ok(result.plan.filter((s) => s.kind === "long_run").every((s) => s.minutes <= 120));
});

test("a race build lets the long run pass the weekend limit and says so", () => {
  const sessions = plan({ objectives: [TEMPLATES.marathon({ label: "Autumn marathon", date: day(84) })], activities: [activity(day(-3, 7), "run", 126, 18)] });
  const over = sessions.filter((s) => s.kind === "long_run" && s.minutes > 120);
  assert.ok(over.length > 0);
  for (const s of over) assert.match(s.reason, /above the 120-minute weekend limit for the Autumn marathon build/);
});

test("a new plan at about 9.6 min/km can still reach the marathon build as sessions ramp", () => {
  // Goals set 5 days ago: 3 sessions a week now; 360-minute weeks need the ramp to 5.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(210) });
  const result = runEngine(bootstrap(steadyRuns(9.6), [marathon, half], [], day(-5)), asOf);
  assert.ok(perWeek(result.plan).every((week) => week.length === 3));
  const m = result.forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.ok(m.probabilityByDate! > 0, m.reason);
});

test("pPlanReaches matches exhaustive enumeration of the planner over a short horizon", () => {
  // 8 min/km with 20 km long runs: the 26.25 km (210-minute) long run and 45 km weeks need 4 build steps and 5 sessions.
  const runAt = (date: string, km: number): Activity => ({ ...activity(date, "run", 0, km), durationSeconds: km * 8 * 60 });
  const history = Array.from({ length: 12 }, (_, k) => day(-84 + 7 * k)).flatMap((monday) => [
    runAt(new Date(Date.parse(monday) + 5 * DAY_MS + 7 * 3_600_000).toISOString(), 20),
    runAt(new Date(Date.parse(monday) + DAY_MS + 7 * 3_600_000).toISOString(), 5.6),
    runAt(new Date(Date.parse(monday) + 3 * DAY_MS + 7 * 3_600_000).toISOString(), 5.6),
    activity(new Date(Date.parse(monday) + 2 * DAY_MS + 7 * 3_600_000).toISOString(), "strength", 30, null),
  ]);
  // Race on the Sunday of week 10: weeks 6 to 8 are the peak weeks.
  const race = TEMPLATES.marathon({ label: "Short build", date: day(76) });
  // A long-running plan starts at 5 sessions; one set 5 days ago starts at 3 and must ramp.
  for (const planStart of [day(-100), day(-5)]) {
    const adherenceAt = (acts: Activity[], at: string) => adherence(acts, plannedLast4w(planStart, DEFAULT_CONSTRAINTS, at), at, planStart);
    const p = adherenceAt(history, asOf).pTrainWeek.mean;
    // Every trained/missed pattern, replanning each Monday with the real planner and logging a trained week's sessions.
    const enumerate = (acts: Activity[], w: number, chance: number): number => {
      if (w > 8) return 0;
      const at = day(7 * w);
      const week = planWeeks({ asOf: at, weeks: 1, objectives: [race], activities: acts, hr, adherence: adherenceAt(acts, at), openSymptoms: [], constraints: DEFAULT_CONSTRAINTS, planStart });
      const longRun = week.find((s) => s.kind === "long_run")?.distanceKm ?? 0;
      const runKm = week.reduce((sum, s) => sum + (s.kind.endsWith("run") || s.kind === "intervals" ? s.distanceKm! : 0), 0);
      if (w >= 6 && longRun >= 26.25 && runKm >= 45) return chance * p + enumerate(acts, w + 1, chance * (1 - p));
      const done = week.map((s) => {
        const date = new Date(Date.parse(s.date) + 7 * 3_600_000).toISOString();
        return s.distanceKm === null ? activity(date, "strength", s.minutes, null) : runAt(date, s.distanceKm);
      });
      return enumerate([...acts, ...done], w + 1, chance * p) + enumerate(acts, w + 1, chance * (1 - p));
    };
    const expected = enumerate(history, 0, 1);
    const model = pPlanReaches({ asOf, weeks: 4, objectives: [race], activities: history, hr, adherence: adherenceAt(history, asOf), openSymptoms: [], constraints: DEFAULT_CONSTRAINTS, planStart }, race);
    assert.ok(expected > 0.05 && expected < 0.95, `${expected}`);
    assert.ok(Math.abs(model.p - expected) < 1e-9, `model ${model.p} vs enumeration ${expected}`);
  }
});

// Measured from the enumeration-verified model (see the task 7 report).
const EXPECTED_85 = 0.878;

test("a runner training in 85% of weeks gets the enumeration-verified marathon chance", () => {
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(210) });
  const result = runEngine(bootstrap(steadyRuns(9.6), [marathon, half], [], day(-5)), asOf);
  assert.ok(Math.abs(result.adherence.pTrainWeek.mean - 0.85) < 0.02);
  const m = result.forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.ok(Math.abs(m.probabilityByDate! - EXPECTED_85) <= 0.05, m.reason);
});

test("a fully built marathoner is not switched in race week", () => {
  // Race on Saturday: 8 weeks of 25 km long runs and 3 x 4.7 km runs at 9.6 min/km, then a 60% taper week.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(5) });
  const at = (k: number, d: number) => day(7 * k + d, 7);
  const weekOf = (k: number, scale: number) => [run(`l${k}`, at(k, 5), 25 * scale * 9.6, 25 * scale), ...[1, 2, 3].map((d) => run(`e${k}${d}`, at(k, d), 4.7 * scale * 9.6, 4.7 * scale))];
  const sessions = [...Array.from({ length: 8 }, (_, i) => weekOf(-9 + i, 1)).flat(), ...weekOf(-1, 0.6)];
  const m = runEngine(bootstrap(sessions, [marathon, half]), asOf).forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.equal(m.status, "active", m.reason);
  assert.equal(m.probabilityByDate, 1);
});

test("a zero chance names the limit that binds", () => {
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(300) });
  const reason = (facts: ProfileFact[]) => runEngine(bootstrap(steadyRuns(9.6), [marathon, half], [], day(-100), facts), asOf).forecasts[0].reason;
  assert.match(reason([numberFact("planner_daysPerWeek", 3)]), /^0% chance.*3 sessions a week \(your days-per-week limit\)/);
  assert.match(reason([numberFact("planner_weekdayMaxMinutes", 20)]), /^0% chance.*the 20-minute weekday limit/);
});

test("a default-target race past its peak weeks gives today's figures, not a chance", () => {
  const half = TEMPLATES.half_marathon({ label: "City half", date: day(10) });
  const [forecast] = runEngine(bootstrap(steadyRuns(9.6), [half]), asOf).forecasts;
  assert.equal(forecast.probabilityByDate, null);
  assert.match(forecast.reason, /past its peak weeks.*your best peak week had a 5\.2 km long run and 20\.8 km of running/);
  assert.doesNotMatch(forecast.reason, /by \d{4}-/);
});

test("raised planner limits keep a slow runner's marathon active before the 56-day window", () => {
  // About 9.6 min/km, the pace of the real data: the default caps cannot fit a 30 km long run.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(280) });
  const facts = [numberFact("planner_weekendMaxMinutes", 330), numberFact("planner_weekdayMaxMinutes", 90)];
  const { forecasts } = runEngine(bootstrap(steadyRuns(9.6), [marathon, half], [], day(-100), facts), asOf);
  const m = forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.equal(m.status, "active");
  assert.ok(m.probabilityByDate! > 0, m.reason);
});

test("a default race target is not shown as the user's goal time", () => {
  const half = TEMPLATES.half_marathon({ label: "City half", date: day(200) });
  assert.equal(half.targetIsDefault, true);
  const [forecast] = runEngine(bootstrap(steadyRuns(7), [half]), asOf).forecasts;
  assert.doesNotMatch(forecast.reason, /within \d+:\d\d/);
  assert.match(forecast.reason, /16 km long run and 30 km weeks/);
  assert.ok(forecast.probabilityByDate !== null);
  const timed = TEMPLATES.half_marathon({ label: "City half", date: day(200), target: 2 * 3600 });
  assert.equal(timed.targetIsDefault, undefined);
  assert.match(runEngine(bootstrap(steadyRuns(7), [timed]), asOf).forecasts[0].reason, /within 2:00/);
});

test("runEngine is deterministic", () => {
  const [marathon, half] = marathonWithFallback({ label: "Spring marathon", date: day(200) });
  const data = bootstrap([...easyRuns, run("long", day(-2, 7), 90, 15)], [marathon, half, TEMPLATES.summit_hike({ label: "Fuji", date: day(120) }), TEMPLATES.max_reps({ label: "Pull-ups", date: null })]);
  assert.deepEqual(runEngine(data, asOf), runEngine(data, asOf));
});

test("a deload week is not counted as a long-run growth step", () => {
  // Longest run 5 km at 6 min/km; week 3 of this plan is the 4th calendar week, eased to 70%.
  const longRuns = plan({ weeks: 5, activities: [activity(day(-3, 7), "run", 30, 5)] }).filter((s) => s.kind === "long_run").map((s) => s.distanceKm);
  // +10% a week over the three weeks before the deload, then the week after it takes the 4th step, not a 5th.
  assert.deepEqual(longRuns, [5.5, 6.1, 6.7, 5.1, 7.3]);
});

test("a planner days-per-week fact is clamped to 2 to 5", () => {
  assert.equal(runEngine(bootstrap([], [], [], day(-100), [numberFact("planner_daysPerWeek", 1)]), asOf).factors.sessionsPerWeek, 2);
});

test("race history is plotted for the last 26 weeks only", () => {
  const half = TEMPLATES.half_marathon({ label: "Half", date: day(120) });
  const [forecast] = runEngine(bootstrap([run("old", day(-300, 7), 30, 5), ...easyRuns], [half]), asOf).forecasts;
  assert.ok(forecast.history.length > 0);
  assert.ok(forecast.history.every((h) => Date.parse(h.date) > Date.parse(day(-26 * 7))), JSON.stringify(forecast.history));
});

test("forecast reasons keep whole-number performance targets and suppress hike probabilities", () => {
  const goals = [TEMPLATES.summit_hike({ label: "Fuji", date: day(120) }), TEMPLATES.max_reps({ label: "Pull-ups", date: day(84), target: 10.4 })];
  const [hike, reps] = runEngine(bootstrap(easyRuns, goals), asOf).forecasts;
  assert.equal(hike.objective.target, 80);
  assert.equal(hike.probabilityByDate, null);
  assert.doesNotMatch(hike.reason, /chance of readiness/);
  assert.match(reps.reason, /chance of 10 reps on/);
  assert.equal(pctChance(0.001), "<1%");
  assert.equal(pctChance(0), "0%");
});

test("strength sessions without sets are named instead of counted as 0 hard sets", () => {
  const goal = TEMPLATES.strength_volume({ label: "Strength volume", date: null });
  const lift = { ...run("lift", day(-2, 7), 45, 5), title: "Weight Training", actualIntervals: [] };
  const [forecast] = runEngine(bootstrap([lift], [goal]), asOf).forecasts;
  assert.match(forecast.reason, /^No sets logged; imported strength sessions carry no sets/);
  assert.doesNotMatch(forecast.reason, /0 hard sets/);
});

test("numeric profile facts the engine reads are validated before saving", () => {
  assert.equal(numberFactError("planner_daysPerWeek", "4", 60), null);
  assert.match(numberFactError("planner_daysPerWeek", "6", 60)!, /2 to 5/);
  assert.match(numberFactError("planner_daysPerWeek", "3.5", 60)!, /whole number/);
  assert.equal(numberFactError("planner_longRunDay", "0", 60), null);
  assert.match(numberFactError("planner_longRunDay", "7", 60)!, /day of the week/);
  assert.equal(numberFactError("planner_weekendMaxMinutes", "300", 60), null);
  assert.match(numberFactError("planner_weekdayMaxMinutes", "0", 60)!, /above 0 and up to 300/);
  assert.match(numberFactError("planner_hillsPerMonth", "9", 60)!, /0 to 8/);
  assert.match(numberFactError("hr_rest", "abc", 60)!, /30 to 100/);
  assert.match(numberFactError("hr_max", "55", 60)!, /above your resting 60 bpm/);
  assert.match(numberFactError("hr_max", "231", 60)!, /up to 230/);
  assert.equal(numberFactError("hr_max", "185", 60), null);
  assert.equal(numberFactError("goals", "anything", 60), null);
});

test("race readiness curve matches pPlanReaches at the race week", () => {
  // Race on the Saturday 208 days out: weeks 0, 2, ..., 28 and the exact race week.
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(208) });
  const data = bootstrap(steadyRuns(9.6), [marathon, half], [], day(-5));
  const m = runEngine(data, asOf).forecasts.find((f) => f.objective.id === marathon.id)!;
  assert.deepEqual(m.chanceCurve.map((c) => c.week), [...Array.from({ length: 15 }, (_, k) => 2 * k), 208 / 7]);
  assert.equal(m.chanceCurve.at(-1)!.p, m.probabilityByDate);
  assert.equal(m.likelyWeek, null);
  // Week 28 is a race on the Saturday a week earlier.
  const activities = runEngine(data, asOf).activities;
  const input = { asOf, weeks: 4, objectives: [], activities, hr, adherence: runEngine(data, asOf).adherence, openSymptoms: [], constraints: DEFAULT_CONSTRAINTS, planStart: day(-5) };
  assert.equal(m.chanceCurve.at(-2)!.p, pPlanReaches(input, { ...marathon, date: day(201) }).p);
});

test("race readiness curve is 0 when the race is too close and targets are not met", () => {
  const race = TEMPLATES.half_marathon({ label: "City half", date: day(10) });
  const input = { asOf, weeks: 4, objectives: [race], activities: consistent, hr, adherence: adherenceAt(1), openSymptoms: [], constraints: DEFAULT_CONSTRAINTS, planStart: day(-100) };
  assert.deepEqual(raceReadinessCurve(input, race, [0, 1]), [{ week: 0, p: 0 }, { week: 1, p: 0 }]);
});

test("engine with chance curves stays under 400 ms on a 200-session history", (t) => {
  // 200 runs over 50 weeks at about 9.6 min/km, the pace of the real data, with a weekly 12 km long run.
  const sessions = Array.from({ length: 200 }, (_, i) => {
    const km = i % 4 === 3 ? 12 : 5.2;
    return run(`h${i}`, day(-350 + Math.floor(i / 4) * 7 + [0, 1, 3, 5][i % 4], 7), Math.round(km * 9.6), km);
  });
  const [marathon, half] = marathonWithFallback({ label: "Autumn marathon", date: day(210) });
  const data = bootstrap(sessions, [marathon, half, TEMPLATES.summit_hike({ label: "Fuji", date: day(260) }), TEMPLATES.max_reps({ label: "Pull-ups", date: null })]);
  runEngine(data, asOf);
  const start = performance.now();
  const result = runEngine(data, asOf);
  const ms = performance.now() - start;
  t.diagnostic(`runEngine with chance curves: ${ms.toFixed(0)} ms`);
  assert.ok(result.forecasts.every((f) => f.probabilityKind === "none" ? f.chanceCurve.length === 0 : f.chanceCurve.length > 0));
  if (!process.env.CI_SLOW) assert.ok(ms < 400, `${ms.toFixed(0)} ms`);
});
