import { currentVerifiedFacts } from "../facts.ts";
import type { IsoDateTime, JournalBootstrap, PlanVersion, ProfileFact, WorkoutSession } from "../journal.ts";
import { latestProgram } from "../program.ts";
import { muscleGroupsOf, toActivities, toLb } from "./activities.ts";
import { type Adherence, adherence } from "./adherence.ts";
import { forecastHandstand, forecastPullUps, weeklyHardSets } from "./calisthenics.ts";
import { diffPlans, type PlanChange } from "./diff.ts";
import { fatigueAt, wholeBody } from "./fatigue.ts";
import { forecastHikeReadiness } from "./fuji.ts";
import { estimateHeartRateProfile, type HeartRateProfile, latestNumber, loadSeries, type LoadState } from "./load.ts";
import { type Objective, readObjectives } from "./objectives.ts";
import { DEFAULT_CONSTRAINTS, LONG_EFFORT_MINUTES, pctChance, planContext, type PlannedSession, plannedLast4w, type PlannerConstraints, planWeeks, pPlanReaches, raceReadinessCurve, weekIndex } from "./planner.ts";
import { type PrescribedExercise, prescribe } from "./prescribe.ts";
import { efficiency, forecastLongRun, forecastRace, raceSeconds } from "./running.ts";
import { strengthGroupOf } from "./strength.ts";
import { bayesTrend } from "./trend.ts";
import type { Activity, ForecastPoint, MuscleGroup } from "./types.ts";

export interface ObjectiveForecast {
  objective: Objective;
  status: "active" | "passed" | "switched_to_fallback";
  points: ForecastPoint[];
  history: Array<{ date: IsoDateTime; value: number }>;
  /** Legacy name: probability on the endpoint date, or plan-conditioned training volume when typed accordingly. */
  probabilityByDate: number | null;
  probabilityKind: "performance_at_date" | "training_volume" | "none";
  /** First sampled week within 52 weeks with at least 50% point-in-time probability; not a first-arrival guarantee. */
  likelyWeek: number | null;
  /**
   * Same event as `probabilityByDate`, sampled at weeks from `asOf` including the exact endpoint.
   * Training-volume curves use hypothetical race dates on the race weekday; performance curves use calendar dates.
   */
  chanceCurve: Array<{ week: number; p: number }>;
  /** True when the relevant performance trend has no observations and is an illustrative engineering-assumption scenario. */
  prior: boolean;
  reason: string;
}

/** Planner inputs that `planDiffForLatestSession` compares to say why the plan changed. */
export interface PlanFactors {
  sessionsPerWeek: number;
  sessionsReason: string;
  longestKm: number | null;
  paceMinPerKm: number;
  loadRatio: number | null;
}

export interface EngineResult {
  asOf: IsoDateTime;
  activities: Activity[];
  hr: HeartRateProfile;
  load: LoadState;
  fatigue: Record<MuscleGroup, number>;
  adherence: Adherence;
  forecasts: ObjectiveForecast[];
  plan: PlannedSession[];
  factors: PlanFactors;
  /** The calendar date the plan was made for, when the caller gave one (ruling U9). */
  today?: string;
}

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const PLAN_WEEKS = 4;
// History window, and for a goal without a date or a likely week the forecast horizon before the 10% margin.
const HORIZON_WEEKS = 26;
// How far ahead a goal without a date looks for its likely week.
const LIKELY_WITHIN_WEEKS = 52;
// Marathon fallback (Global Constraints, R22, R25): from 56 days out, switch to the half below a 60% chance of the race
// build in the peak weeks, which end 14 days before race day.
const FALLBACK = { windowDays: 56, peakEndDaysOut: 14, threshold: 0.6 };
// Week-to-week spread of weekly running distance, km.
const weeklyKmNoise = 5;

const iso = (ms: number) => new Date(ms).toISOString();
const finished = (s: WorkoutSession) => Date.parse(s.completedAt ?? s.startedAt ?? s.createdAt);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const hms = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};

/** An approved program's exercises as the planner prescribes them; sets follow the first set of each exercise. */
function programExercises(program: PlanVersion): PrescribedExercise[] {
  // shortcut: per-set differences (pyramids, drop sets) collapse to the first set; carry sets through if programs vary them.
  return program.prescription.exercises.filter((e) => e.sets.length).map(({ name, notes, sets: [first, ...rest] }) => ({
    name, sets: rest.length + 1, reps: first.reps, holdSeconds: first.reps === null ? first.durationSeconds : null, loadLb: toLb(first.weight, first.weightUnit),
    loadNote: null, restSeconds: first.restSeconds, group: strengthGroupOf(name), suggested: false, note: notes ?? "",
  }));
}

function readConstraints(facts: ProfileFact[]): PlannerConstraints {
  const c = Object.fromEntries(Object.entries(DEFAULT_CONSTRAINTS).map(([key, value]) => [key, latestNumber(facts, `planner_${key}`) ?? value])) as unknown as PlannerConstraints;
  // A long-run day outside 0 to 6 would never be scheduled.
  if (!Number.isInteger(c.longRunDay) || c.longRunDay < 0 || c.longRunDay > 6) c.longRunDay = DEFAULT_CONSTRAINTS.longRunDay;
  c.daysPerWeek = Math.min(5, Math.max(2, c.daysPerWeek));
  return c;
}

/** Why `raw` is not a valid value for a numeric profile fact the engine reads, or null when it is (or `field` is not one). */
export function numberFactError(field: string, raw: string, restHr: number): string | null {
  const n = raw.trim() === "" ? Number.NaN : Number(raw);
  const check = (ok: boolean, rule: string) => (ok ? null : rule);
  switch (field) {
    case "planner_daysPerWeek": return check(Number.isInteger(n) && n >= 2 && n <= 5, "Enter a whole number of days from 2 to 5.");
    case "planner_longRunDay": return check(Number.isInteger(n) && n >= 0 && n <= 6, "Choose a day of the week.");
    case "planner_weekdayMaxMinutes":
    case "planner_weekendMaxMinutes": return check(n > 0 && n <= 300, "Enter minutes above 0 and up to 300.");
    case "planner_hillsPerMonth": return check(Number.isInteger(n) && n >= 0 && n <= 8, "Enter a whole number of hill sessions from 0 to 8.");
    case "hr_rest": return check(n >= 30 && n <= 100, "Enter a resting heart rate from 30 to 100 bpm.");
    case "hr_max": return check(n > restHr && n <= 230, `Enter a max heart rate above your resting ${restHr} bpm and up to 230.`);
    default: return null;
  }
}

/** Best value of each 7-day bin over the forecast window back from `asOf`, dated by the activity that set it; lowest wins when `lower`. */
function weeklyBest(activities: Activity[], asOf: IsoDateTime, value: (a: Activity) => number | null, lower = false) {
  const now = Date.parse(asOf);
  const weeks = new Map<number, { date: IsoDateTime; value: number }>();
  for (const a of activities) {
    const y = value(a);
    const week = Math.floor((now - Date.parse(a.date)) / WEEK_MS);
    if (week >= HORIZON_WEEKS) continue;
    const best = weeks.get(week)?.value;
    if (y !== null && (best === undefined || (lower ? y < best : y > best))) weeks.set(week, { date: a.date, value: y });
  }
  return [...weeks.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

/** `value` at weekly ends back from `asOf` over the forecast window, from the first activity on. */
function weeklySamples(activities: Activity[], asOf: IsoDateTime, value: (end: IsoDateTime) => number) {
  const first = Date.parse(activities[0]?.date ?? asOf);
  return Array.from({ length: HORIZON_WEEKS }, (_, k) => Date.parse(asOf) - (HORIZON_WEEKS - 1 - k) * WEEK_MS)
    .filter((end) => end >= first && activities.length).map((end) => ({ date: iso(end), value: value(iso(end)) }));
}

const best = (a: Activity, value: (set: Activity["sets"][number]) => number | null) =>
  a.sets.reduce<number | null>((max, set) => {
    const y = value(set);
    return y !== null && (max === null || y > max) ? y : max;
  }, null);
const leastTrained = (activities: Activity[], end: IsoDateTime) => {
  const sets = weeklyHardSets(activities, end);
  return Math.min(sets.push, sets.pull, sets.legs, sets.core);
};

/** Mean weekly running km at `until` from a Bayesian line through weekly totals (7-day bins back from `asOf`). */
function weeklyKmTrend(activities: Activity[], asOf: IsoDateTime, until: IsoDateTime): number | null {
  const runs = activities.filter((a) => a.kind === "run" && a.distanceMeters !== null);
  if (!runs.length) return null;
  const now = Date.parse(asOf);
  const weeks = Math.min(HORIZON_WEEKS, Math.floor((now - Date.parse(runs[0].date)) / WEEK_MS) + 1);
  const obs = Array.from({ length: weeks }, (_, k) => {
    const end = now - (weeks - 1 - k) * WEEK_MS;
    const km = runs.filter((a) => Date.parse(a.date) <= end && end - Date.parse(a.date) < WEEK_MS).reduce((sum, a) => sum + a.distanceMeters! / 1000, 0);
    return { t: end / DAY_MS, y: km };
  });
  const y0 = obs[0].y;
  const trend = bayesTrend(obs, { intercept: { mean: y0, sd: 10 / 1.2816 }, slopePerWeek: { mean: 0, sd: 2 / 1.2816 } }, now / DAY_MS, Date.parse(until) / DAY_MS, weeklyKmNoise);
  return trend.predict(Date.parse(until) / DAY_MS).mean;
}

/** `today`, the athlete's calendar date "YYYY-MM-DD", places the plan on their days (ruling U9); forecasts stay at `asOf`. */
export function runEngine(data: JournalBootstrap, asOf: IsoDateTime, today?: string): EngineResult {
  const now = Date.parse(asOf);
  const activities = toActivities(data.sessions.filter((s) => finished(s) <= now));
  // Facts, like sessions and symptoms, count from when they occurred.
  const facts = data.profileFacts.filter((fact) => Date.parse(fact.occurredAt) <= now);
  const hr = estimateHeartRateProfile(activities, facts);
  const constraints = readConstraints(facts);
  // Ruling R20: the plan started when the earliest current goal was set; completion is judged only from then.
  const goalTimes = currentVerifiedFacts(facts).filter((fact) => fact.field === "objective").map((fact) => Date.parse(fact.occurredAt));
  const planStart = goalTimes.length ? iso(Math.min(...goalTimes)) : null;
  const adh = adherence(activities, plannedLast4w(planStart, constraints, asOf), asOf, planStart);
  const { acute, chronic, ratio } = loadSeries(activities, hr, asOf, asOf).at(-1)!;
  const objectives = readObjectives(facts);
  // Open at asOf: opened by then and not yet resolved, so an engine run before a symptom was logged does not see it.
  const openSymptoms = data.symptoms.filter((s) => Date.parse(s.openedAt) <= now && (s.resolvedAt ? Date.parse(s.resolvedAt) > now : s.status === "open")).map((s) => s.name);
  const input = { asOf, weeks: PLAN_WEEKS, objectives, activities, hr, adherence: adh, openSymptoms, constraints, planStart };
  const ctx = planContext(input);

  // Marathons with a fallback: the plan-conditioned chance, decided from 56 days out.
  const marathons = new Map<string, { p: number; switched: boolean; reason: string }>();
  for (const o of objectives) {
    if (o.metric !== "race_time" || !o.fallbackId || o.date === null || Date.parse(o.date) < now) continue;
    const check = Date.parse(o.date) - FALLBACK.peakEndDaysOut * DAY_MS;
    const { p, reason } = pPlanReaches(input, o, ctx);
    const decided = now >= Date.parse(o.date) - FALLBACK.windowDays * DAY_MS;
    const switched = decided && p < FALLBACK.threshold;
    const decision = switched ? `Switched to the half marathon: ${reason}, below the ${pct(FALLBACK.threshold)} needed`
      : decided ? `Kept: ${reason}, at least the ${pct(FALLBACK.threshold)} needed`
        : `${reason}; the switch to the half is decided ${FALLBACK.windowDays / 7} weeks before race day`;
    const longRun = check >= now ? forecastLongRun(activities, asOf, iso(check)).points.at(-1)?.band.mean : undefined;
    const weekKm = check >= now ? weeklyKmTrend(activities, asOf, iso(check)) : null;
    const trend = longRun !== undefined && weekKm !== null
      ? ` Without the plan, the current trend gives a ${longRun.toFixed(1)} km longest run and ${weekKm.toFixed(1)} km weeks by the end of the peak weeks.` : "";
    marathons.set(o.id, { p, switched, reason: `${decision}.${trend}` });
  }
  // A switched marathon hands planning to its half; otherwise the half stays out of planning.
  const benched = new Set(objectives.flatMap((o) => (marathons.get(o.id)?.switched ? [o.id] : o.fallbackId ? [o.fallbackId] : [])));
  // The context depends on the day only through its week, so a local date in the same week reuses it.
  const planCtx = today !== undefined && weekIndex(today) !== ctx.thisWeek ? planContext({ ...input, today }) : ctx;
  // Approved programs, by coach proposal or hand edit, are pinned: the planner places them and never changes their exercises.
  const program = latestProgram(data.plans.filter((p) => Date.parse(p.createdAt) <= now), true);
  const pinnedExercises = program ? programExercises(program) : [];
  // Names no group maps to count as whole body, as fatigue counts set-less strength sessions.
  const programGroups = [...new Set(pinnedExercises.flatMap((e) => muscleGroupsOf(e.name.toLowerCase())))];
  const pinned = program ? { planVersionId: program.id, name: program.name, groups: programGroups.length ? programGroups : wholeBody } : undefined;
  const plan = planWeeks({ ...input, today, pinned, objectives: objectives.filter((o) => !benched.has(o.id)) }, planCtx)
    .map((s) => ({ ...s, exercises: s.pinned ? pinnedExercises : prescribe(s.kind, activities, asOf) }));
  const factors = { sessionsPerWeek: planCtx.sessions.count, sessionsReason: planCtx.sessions.reason, longestKm: planCtx.longest, paceMinPerKm: planCtx.pace, loadRatio: planCtx.ratio };

  const performanceCurve = (points: ForecastPoint[], probability: (day: number) => number) => points.map(({ date }) => ({
    week: (Date.parse(date) - now) / WEEK_MS, p: probability(Date.parse(date) / DAY_MS),
  }));
  const volumeCurve = (objective: Objective, until: IsoDateTime) => {
    const raceWeek = (Date.parse(until) - now) / WEEK_MS;
    const weeks = Array.from({ length: Math.floor(raceWeek / 2) + 1 }, (_, k) => 2 * k);
    return raceReadinessCurve(input, { ...objective, date: until }, weeks.at(-1) === raceWeek ? weeks : [...weeks, raceWeek], ctx);
  };
  const forecastTo = (objective: Objective, until: IsoDateTime): Omit<ObjectiveForecast, "likelyWeek"> => {
    const by = until.slice(0, 10);
    // Calisthenics forecasts model pull-ups and handstands only, so another exercise gets no borrowed probability.
    const modelled = objective.metric === "max_reps" ? "pull-up" : objective.metric === "hold_seconds" ? "handstand" : null;
    if (modelled && objective.exercise && !objective.exercise.toLowerCase().includes(modelled)) {
      return { objective, status: "active", points: [], history: [], probabilityByDate: null, probabilityKind: "none", chanceCurve: [], prior: false, reason: `No forecast model for ${objective.exercise} yet.` };
    }
    const distance = objective.distanceMeters ?? 42195;
    const history = objective.metric === "race_time" ? weeklyBest(activities, asOf, (a) => {
      const eff = efficiency(a, hr);
      return eff === null ? null : raceSeconds(eff, hr, distance);
    }, true)
      : objective.metric === "hike_readiness" ? weeklySamples(activities, asOf, (end) => forecastHikeReadiness(activities, hr, end, end).points[0].band.mean)
        : objective.metric === "max_reps" ? weeklyBest(activities, asOf, (a) => best(a, (set) => (set.exercise.includes("pull-up") ? set.reps : null)))
          : objective.metric === "hold_seconds" ? weeklyBest(activities, asOf, (a) => best(a, (set) => (set.stage === 4 ? set.holdSeconds : null)))
            : weeklySamples(activities, asOf, (end) => leastTrained(activities, end));
    if (Date.parse(until) < now) {
      return { objective, status: "passed", points: [], history, probabilityByDate: null, probabilityKind: "none", chanceCurve: [], prior: false, reason: `The goal date ${by} has passed, so there is no forecast.` };
    }
    const reach = (p: number | null, what: string) => (p === null ? "" : ` ${pctChance(p)} chance of ${what} on ${by}.`);
    const target = Math.round(objective.target);
    switch (objective.metric) {
      case "race_time": {
        const f = forecastRace(activities, hr, distance, asOf, until);
        const marathon = marathons.get(objective.id);
        if (marathon) {
          return { objective, status: marathon.switched ? "switched_to_fallback" : "active", points: f.points, history, probabilityByDate: marathon.p, probabilityKind: "training_volume", chanceCurve: volumeCurve(objective, until), prior: false, reason: `${marathon.reason} ${f.reason}` };
        }
        // Ruling R21: a template's default time is not the user's goal, so judge whether the plan can get them to the start.
        if (objective.targetIsDefault || objective.fallbackId) {
          // Past the peak weeks the reason gives today's figures instead of a chance.
          const { p, tooClose, reason } = pPlanReaches(input, { ...objective, date: until }, ctx);
          return { objective, status: "active", points: f.points, history, probabilityByDate: tooClose ? null : p, probabilityKind: "training_volume", chanceCurve: volumeCurve(objective, until), prior: false, reason: `${reason}. ${f.reason}` };
        }
        const p = f.pAtMost(objective.target, Date.parse(until) / DAY_MS);
        return { objective, status: "active", points: f.points, history, probabilityByDate: p, probabilityKind: "performance_at_date", chanceCurve: performanceCurve(f.points, (day) => f.pAtMost(objective.target, day)!), prior: false, reason: `${f.reason}${reach(p, `finishing within ${hms(objective.target)}`)}` };
      }
      case "hike_readiness": {
        const f = forecastHikeReadiness(activities, hr, asOf, until);
        return { objective, status: "active", points: f.points, history, probabilityByDate: null, probabilityKind: "none", chanceCurve: [], prior: false, reason: f.reason };
      }
      case "max_reps": {
        const f = forecastPullUps(activities, asOf, until);
        const p = f.pAtLeast(objective.target, Date.parse(until) / DAY_MS);
        return { objective, status: "active", points: f.points, history, probabilityByDate: p, probabilityKind: "performance_at_date", chanceCurve: performanceCurve(f.points, (day) => f.pAtLeast(objective.target, day)), prior: f.prior, reason: `${f.reason}${reach(p, `${target} reps`)}` };
      }
      case "hold_seconds": {
        const f = forecastHandstand(activities, asOf, until);
        const p = f.pAtLeast(objective.target, Date.parse(until) / DAY_MS);
        return { objective, status: "active", points: f.points, history, probabilityByDate: p, probabilityKind: "performance_at_date", chanceCurve: performanceCurve(f.points, (day) => f.pAtLeast(objective.target, day)), prior: f.prior, reason: `${f.reason}${reach(p, `a ${target} s hold`)}` };
      }
      case "weekly_hard_sets": {
        // Imported strength sessions carry no sets, so counting them would read as 0 hard sets.
        const counted = activities.some((a) => a.sets.length) || !activities.some((a) => a.kind === "strength")
          ? `${leastTrained(activities, asOf)} hard sets in the last 7 days for the least-trained muscle group`
          : "No sets logged; imported strength sessions carry no sets, so hard sets cannot be counted";
        return { objective, status: "active", points: [], history, probabilityByDate: null, probabilityKind: "none", chanceCurve: [], prior: false, reason: `${counted}, against ${target}; weekly volume has no forecast band.` };
      }
    }
  };
  const forecasts = objectives.map((objective): ObjectiveForecast => {
    let until = objective.date;
    let likelyWeek: number | null = null;
    if (until === null) {
      const far = iso(now + LIKELY_WITHIN_WEEKS * WEEK_MS);
      likelyWeek = forecastTo(objective, far).chanceCurve.find(({ p }) => p >= 0.5)?.week ?? null;
      until = iso(now + Math.min(LIKELY_WITHIN_WEEKS, Math.max(1, Math.ceil((likelyWeek ?? HORIZON_WEEKS) * 1.1))) * WEEK_MS);
    }
    const forecast = forecastTo(objective, until);
    return { ...forecast, likelyWeek };
  });

  return { asOf, activities, hr, load: { acute, chronic, ratio }, fatigue: fatigueAt(activities, hr, asOf), adherence: adh, forecasts, plan, factors, ...(today === undefined ? {} : { today }) };
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const dayText = (date: IsoDateTime) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date));
const legHeavy = new Set<PlannedSession["kind"]>(["calisthenics_legs", "calisthenics_full"]);
const runSessions = new Set<PlannedSession["kind"]>(["long_run", "easy_run", "intervals"]);
// The planner's load cut (rule 4).
const cut = (ratio: number | null) => ratio !== null && ratio > 1.5;

/**
 * Which planner input that differs between `b` and `a` explains `change`, only ever in the direction it moves the plan;
 * `legs` is the leg-spacing cause after a long effort and `sessionKm` the latest session's distance.
 */
function causeOf(change: PlanChange, b: PlanFactors, a: PlanFactors, legs: string | null, sessionKm: number | null): string | null {
  const { type } = change;
  const kinds = [change.before?.kind, change.after?.kind].filter((k) => k !== undefined);
  // The cut makes sessions easier when it comes on and harder when it is lifted.
  if ((type === "easier" || type === "harder") && cut(a.loadRatio) !== cut(b.loadRatio) && (type === "easier") === cut(a.loadRatio)) {
    return cut(a.loadRatio) ? `recent load is now ${a.loadRatio!.toFixed(1)} times your usual, so this week has 20% fewer minutes` : "recent load is back under 1.5 times your usual, so this week's 20% cut is lifted";
  }
  if (a.sessionsPerWeek !== b.sessionsPerWeek && type === (a.sessionsPerWeek > b.sessionsPerWeek ? "added" : "removed")) return `${b.sessionsPerWeek} to ${a.sessionsPerWeek} sessions a week, ${a.sessionsReason}`;
  if (legs && (type === "moved" || type === "easier" || type === "removed") && kinds.some((k) => legHeavy.has(k))) return legs;
  if (kinds.some((k) => runSessions.has(k))) {
    // Only the session itself setting a longer longest run makes it the cause, and a longer base only makes runs harder.
    if (type === "harder" && a.longestKm !== null && a.longestKm > (b.longestKm ?? 0) && a.longestKm === sessionKm) return `your longest run in the 8 weeks the long run builds on is now ${round1(a.longestKm)} km${b.longestKm === null ? "" : ` (was ${round1(b.longestKm)} km)`}, and easy runs are sized from the long run`;
    // Runs are sized in minutes from the long run's distance, so a faster pace shortens them and a slower one lengthens them.
    if (a.paceMinPerKm.toFixed(1) !== b.paceMinPerKm.toFixed(1) && type === (a.paceMinPerKm < b.paceMinPerKm ? "easier" : "harder")) return `your average pace over the last 8 weeks is now ${a.paceMinPerKm.toFixed(1)} min/km (was ${b.paceMinPerKm.toFixed(1)})`;
  }
  return null;
}

/**
 * Plan changes caused by the latest completed session: the engine at `now` without that session against `after`, the
 * engine at `now` (ruling R32), so only what the session changed differs. Each reason names the planner input the
 * session changed, or keeps the planner's reason when no input explains the change.
 */
export function planDiffForLatestSession(data: JournalBootstrap, now: IsoDateTime, after = runEngine(data, now)): { session: WorkoutSession | null; changes: PlanChange[] } {
  const session = data.sessions.filter((s) => s.status === "completed" && finished(s) <= Date.parse(now)).sort((a, b) => finished(a) - finished(b)).at(-1) ?? null;
  if (!session) return { session: null, changes: [] };
  const before = runEngine({ ...data, sessions: data.sessions.filter((s) => s.id !== session.id) }, now, after.today);
  const changes = diffPlans(before.plan, after.plan);
  const activity = toActivities([session])[0];
  if (!activity) return { session, changes };
  const long = activity.kind === "hike" || (activity.kind === "run" && (activity.durationSeconds ?? 0) >= LONG_EFFORT_MINUTES * 60);
  const what = activity.kind === "run" ? (long ? "long run" : "run") : activity.kind === "strength" ? "strength session" : activity.kind === "other" ? "workout" : activity.kind;
  const legs = long ? `legs still at ${Math.round(after.fatigue.legs)}% fatigue, and leg work stays 2 days clear of a long run or hike` : null;
  return {
    session,
    changes: changes.map((change) => {
      const cause = causeOf(change, before.factors, after.factors, legs, activity.distanceMeters === null ? null : activity.distanceMeters / 1000);
      return cause ? { ...change, reason: `because of your ${what} on ${dayText(activity.date)}: ${cause}.` } : change;
    }),
  };
}
