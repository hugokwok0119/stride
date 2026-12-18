import type { IsoDateTime } from "../journal.ts";
import { type Adherence, adherence, training } from "./adherence.ts";
import { type HeartRateProfile, loadSeries } from "./load.ts";
import type { Objective } from "./objectives.ts";
import type { PrescribedExercise } from "./prescribe.ts";
import { qualifies } from "./running.ts";
import type { Activity, MuscleGroup } from "./types.ts";

export interface PlannerConstraints {
  daysPerWeek: number;
  longRunDay: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  weekdayMaxMinutes: number;
  weekendMaxMinutes: number;
  hillsPerMonth: number;
}

/** Spec defaults; profile facts `planner_<key>` override them. `longRunDay` 6 is Saturday. */
export const DEFAULT_CONSTRAINTS: PlannerConstraints = { daysPerWeek: 5, longRunDay: 6, weekdayMaxMinutes: 45, weekendMaxMinutes: 120, hillsPerMonth: 2 };

type Kind = "easy_run" | "long_run" | "intervals" | "hike" | "calisthenics_upper" | "calisthenics_full" | "calisthenics_legs" | "rest";

export interface PlannedSession {
  id: string;
  date: IsoDateTime;
  kind: Kind;
  minutes: number;
  distanceKm: number | null;
  groups: MuscleGroup[];
  reason: string;
  /** Empty for runs and hikes; `runEngine` fills strength sessions. */
  exercises: PrescribedExercise[];
  /** Set on calisthenics sessions that carry the approved program, whose exercises the engine never changes. */
  pinned?: true;
  planVersionId?: string;
}

export interface PlanInput {
  asOf: IsoDateTime;
  weeks: number;
  objectives: Objective[];
  activities: Activity[];
  hr: HeartRateProfile;
  adherence: Adherence;
  openSymptoms: string[];
  constraints: PlannerConstraints;
  /** When the plan started (the first goal was set); completion is judged only from then. */
  planStart: IsoDateTime | null;
  /**
   * The athlete's calendar date, "YYYY-MM-DD" (ruling U9): when given it is the plan's today and sets its week, so a session
   * is planned on the athlete's weekday when their date differs from the UTC day of `asOf`. Activities and load stay at `asOf`.
   */
  today?: string;
  /** The approved program: every calisthenics slot carries it, spaced by the muscle groups it works. */
  pinned?: { planVersionId: string; name: string; groups: MuscleGroup[] };
}

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
// Race builds (ruling R19): the long-run cap, in minutes, that replaces the weekend limit outside base phase, and what
// finishing comfortably needs in the peak weeks (rulings R22, R25): a long run and weekly running of the distance or the time,
// whichever comes first at the runner's pace, so slower runners are held to time as coaches do.
const RACE_BUILDS = {
  marathon: { capMinutes: 240, longRunKm: 30, longRunMinutes: 210, weekKm: 45, weekMinutes: 360 },
  half: { capMinutes: 150, longRunKm: 16, longRunMinutes: 120, weekKm: 30, weekMinutes: 240 },
};
const BASE_SESSIONS = 3;
const MAX_SESSIONS = 5;
const START_KM = 5;
// Minutes per km assumed until a run is logged.
const DEFAULT_PACE = 7;
// A logged run this long counts as a long run for leg-day spacing.
export const LONG_EFFORT_MINUTES = 60;
const CALISTHENICS_MINUTES = 30;
const groups: Record<Kind, MuscleGroup[]> = {
  easy_run: ["legs", "cardio"], long_run: ["legs", "cardio"], intervals: ["legs", "cardio"], hike: ["legs", "cardio"],
  calisthenics_upper: ["push", "pull", "core"], calisthenics_full: ["push", "pull", "legs", "core"], calisthenics_legs: ["legs", "core"], rest: [],
};
const calisthenicsMix: Kind[][] = [["calisthenics_full"], ["calisthenics_legs", "calisthenics_upper"], ["calisthenics_legs", "calisthenics_upper", "calisthenics_full"]];
// Days after the long run tried in turn for other sessions: two days after first, the day before last.
const dayPreference = [2, 4, 3, 5, 1, 6];

const dayOf = (iso: IsoDateTime) => Math.floor(Date.parse(iso) / DAY_MS);
/** Monday-start UTC week number; day 0 (1970-01-01) was a Thursday. */
export const weekIndex = (iso: IsoDateTime) => Math.floor((dayOf(iso) + 3) / 7);
const dateText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Race build for a race objective: marathon-length (30 km or more) or half. */
export const raceBuild = (race: Objective) => ((race.distanceMeters ?? 42195) >= 30000 ? RACE_BUILDS.marathon : RACE_BUILDS.half);

/**
 * Sessions the base rule plans in the last 28 days without completion feedback, prorated over the days since `planStart`
 * (ruling R20); 0, so completion is not judged, until the plan has run a full week.
 */
export function plannedLast4w(planStart: IsoDateTime | null, constraints: PlannerConstraints, asOf: IsoDateTime): number {
  const days = planStart === null ? 0 : Math.min(28, (Date.parse(asOf) - Date.parse(planStart)) / DAY_MS);
  return days < 7 ? 0 : (days / 7) * Math.min(BASE_SESSIONS, constraints.daysPerWeek);
}

/** Rule 7: whole weeks from a week's Monday to race day set the phase. */
function phaseOf(race: Objective | undefined, start: number) {
  const out = race ? Math.floor((dayOf(race.date!) - start) / 7) : Infinity;
  const phase = out >= 16 ? "base" : out >= 5 ? "build" : out >= 2 ? "peak" : "taper";
  return { out, phase, taper: phase === "taper" ? (out === 1 ? 0.6 : 0.4) : 1 };
}

const rampedSessions = (streak: number, constraints: PlannerConstraints) => Math.min(BASE_SESSIONS + Math.floor(streak / 2), constraints.daysPerWeek, MAX_SESSIONS);

/**
 * Rule 1 from `completions`, the 4-week completion now and 1 to 3 weeks back (null where not judged): 3 a week, plus 1
 * per 2 weeks running at 0.75 or more, capped; one fewer, at least 2, below 0.5 now. Shared with `pPlanReaches`.
 */
function rule1(completions: Array<number | null>, constraints: PlannerConstraints) {
  const broken = completions.findIndex((c) => c === null || c < 0.75);
  const streak = broken === -1 ? completions.length : broken;
  const ramped = rampedSessions(streak, constraints);
  const completion4w = completions[0];
  if (completion4w !== null && completion4w < 0.5) {
    return { count: Math.max(2, ramped - 1), streak, reason: `one session lighter because ${pct(completion4w)} of planned sessions were done in the last 4 weeks` };
  }
  return { count: ramped, streak, reason: streak >= 2 ? `${ramped} sessions a week after ${streak} weeks of at least 75% completion` : `${ramped} sessions a week to start` };
}

function sessionsPerWeek({ asOf, activities, adherence: { completion4w }, constraints, planStart }: PlanInput) {
  const completions = [0, 1, 2, 3].map((k) => {
    const at = new Date(Date.parse(asOf) - k * WEEK_MS).toISOString();
    return k ? adherence(activities, plannedLast4w(planStart, constraints, at), at, planStart).completion4w : completion4w;
  });
  return rule1(completions, constraints);
}

/** Values every week shares: the long-run start, pace, cap and growth, and the week's session count. */
export function planContext(input: PlanInput) {
  const { asOf, activities, hr, openSymptoms, constraints, today } = input;
  const now = Date.parse(asOf);
  const runs = activities.filter((a) => qualifies(a) && Date.parse(a.date) <= now && now - Date.parse(a.date) < 8 * WEEK_MS);
  const km = runs.reduce((sum, a) => sum + a.distanceMeters! / 1000, 0);
  const pace = runs.length ? runs.reduce((sum, a) => sum + a.durationSeconds! / 60, 0) / km : DEFAULT_PACE;
  const thisWeek = weekIndex(today ?? asOf);
  // The long run builds on the longest run in the 8 weeks before this week, so following the plan grows it each week
  // even though the plan is recomputed every time.
  const monday = ((thisWeek * 7 - 3) * DAY_MS);
  const before = activities.filter((a) => qualifies(a) && Date.parse(a.date) < monday && monday - Date.parse(a.date) <= 8 * WEEK_MS);
  const longest = before.length ? Math.max(...before.map((a) => a.distanceMeters! / 1000)) : null;
  const sore = openSymptoms.filter((name) => /knee|leg|foot|ankle/i.test(name));
  const growth = sore.length ? 1.05 : 1.1;
  const ratio = loadSeries(activities, hr, asOf, asOf).at(-1)?.ratio ?? null;
  const deload = (w: number) => (thisWeek + w) % 4 === 3;
  // Rule 2 and R19: the weekend limit caps the long run, except that a race build outside base phase raises it.
  const capMinutes = (race: Objective | undefined, phase: string) =>
    (race && phase !== "base" ? Math.max(constraints.weekendMaxMinutes, raceBuild(race).capMinutes) : constraints.weekendMaxMinutes);
  // Next long run from the longest so far: +10% (5% with leg symptoms), or 5 km with none.
  const nextLong = (km: number | null) => (km === null ? START_KM : km * growth);
  // Week w of one plan assumes every earlier week was done; every 4th calendar week runs at 70% and, as in
  // `pPlanReaches`, takes no growth step.
  const longKm = (w: number, capKm: number) => {
    const steps = Array.from({ length: w }, (_, v) => v).filter((v) => !deload(v)).length;
    return Math.min(capKm, longest === null ? START_KM * growth ** steps : longest * growth ** (steps + 1)) * (deload(w) ? 0.7 : 1);
  };
  const easyMinutes = (longMinutes: number) => Math.min(constraints.weekdayMaxMinutes, Math.max(20, Math.round(longMinutes / 2)));
  const sessions = sessionsPerWeek(input);
  const calisthenics = (peak: boolean, count = sessions.count) => (peak ? 1 : Math.min(3, Math.max(1, Math.floor(count / 2))));
  const startText = longest !== null ? `building on your longest run in the 8 weeks before this one (${round1(longest)} km)` : `from ${START_KM} km with no run in the 8 weeks before this one`;
  return { pace, longest, nextLong, capMinutes, sore, growth, ratio, thisWeek, deload, longKm, easyMinutes, sessions, calisthenics, startText };
}

const firstOnOrAfter = (objectives: Objective[], metric: Objective["metric"], day: number) =>
  objectives.filter((o) => o.metric === metric && o.date !== null && dayOf(o.date) >= day).sort((a, b) => Date.parse(a.date!) - Date.parse(b.date!))[0];

/** `ctx` defaults to `planContext(input)`, which does not depend on the objectives, so a caller may pass one it already has. */
export function planWeeks(input: PlanInput, ctx = planContext(input)): PlannedSession[] {
  const { asOf, weeks, objectives, activities, constraints, pinned } = input;
  const today = dayOf(input.today ?? asOf);
  const pinnedKind: Kind | undefined = pinned && (!pinned.groups.includes("legs") ? "calisthenics_upper"
    : pinned.groups.some((g) => g === "push" || g === "pull") ? "calisthenics_full" : "calisthenics_legs");
  const pin = pinned && { pinned: true as const, planVersionId: pinned.planVersionId, groups: pinned.groups };
  const now = Date.parse(asOf);
  const paceText = `${ctx.pace.toFixed(1)} min/km`;

  const shapes = Array.from({ length: weeks }, (_, w) => {
    const start = (ctx.thisWeek + w) * 7 - 3;
    const longDay = start + ((constraints.longRunDay + 6) % 7);
    const notes: string[] = [];
    const race = firstOnOrAfter(objectives, "race_time", start);
    const { out, phase, taper } = phaseOf(race, start);
    if (race) notes.push(phase === "taper" ? `taper at ${pct(taper)} of peak volume before ${race.label}` : `${phase} phase, ${out} weeks before ${race.label}`);
    notes.push(ctx.sessions.reason);
    // Rule 4: only this week's load is known.
    const cut = w === 0 && ctx.ratio !== null && ctx.ratio > 1.5 ? 0.8 : 1;
    if (cut < 1) notes.push(`20% fewer minutes because recent load is ${ctx.ratio!.toFixed(1)} times your usual`);
    // Rule 6: hikes on `hillsPerMonth` of every 4 weekends in the 8 weeks before a hike goal.
    const hikeGoal = firstOnOrAfter(objectives, "hike_readiness", start);
    const hikeOut = hikeGoal ? Math.floor((dayOf(hikeGoal.date!) - start) / 7) : 0;
    const h = constraints.hillsPerMonth;
    const hike = hikeOut >= 1 && hikeOut <= 8 && Math.floor(((hikeOut - 1) * h) / 4) !== Math.floor((hikeOut * h) / 4);
    // The taper keeps the last peak week's long run, scaled down.
    const ref = taper < 1 ? Math.max(0, w - (2 - out)) : w;
    const capMinutes = ctx.capMinutes(race, phaseOf(race, start + (ref - w) * 7).phase);
    return { w, start, longDay, race, phase, taper, factor: taper * cut, notes, hike, hikeGoal, hikeOut, capMinutes, longKm: ctx.longKm(ref, capMinutes / ctx.pace) };
  });

  // Rule 3: leg-heavy work stays 2 days clear after, and a day clear before, every long run and hike, logged or planned.
  const efforts = [
    ...activities.filter((a) => Date.parse(a.date) <= now && (a.kind === "hike" || (a.kind === "run" && (a.durationSeconds ?? 0) >= LONG_EFFORT_MINUTES * 60)))
      .map((a) => ({ day: dayOf(a.date), what: a.kind === "hike" ? "hike" : "long run" })),
    ...shapes.filter((s) => s.longDay >= today).map((s) => ({ day: s.longDay, what: s.hike ? "hike" : "long run" })),
  ];
  const legsFit = (day: number) => efforts.every((e) => Math.abs(day - e.day) >= 2);
  // Cites the nearest long run or hike, the earlier one on a tie.
  const spacing = (day: number) => {
    const e = [...efforts].sort((a, b) => Math.abs(day - a.day) - Math.abs(day - b.day) || a.day - b.day)[0];
    if (!e) return "with no long run or hike nearby";
    return e.day < day ? `${day - e.day} days after the ${e.what} on ${dateText(e.day)}` : `${e.day - day} days before the ${e.what} on ${dateText(e.day)}`;
  };

  const sessions: PlannedSession[] = [];
  for (const s of shapes) {
    const free = new Set(dayPreference.map((offset) => s.start + ((s.longDay + offset - s.start) % 7)).filter((day) => day >= today));
    const add = (day: number, kind: Kind, minutes: number, distanceKm: number | null, reason: string, extra: Partial<PlannedSession> = {}) => {
      free.delete(day);
      sessions.push({
        id: `${new Date(day * DAY_MS).toISOString()}:${kind}`, date: new Date(day * DAY_MS).toISOString(), kind,
        minutes: Math.round(minutes * s.factor), distanceKm: distanceKm === null ? null : round1(distanceKm * s.factor),
        groups: groups[kind], reason: `${reason}; ${s.notes.join("; ")}.`, exercises: [], ...extra,
      });
    };
    const longMinutes = s.longKm * ctx.pace;
    if (s.longDay >= today) {
      if (s.hike) add(s.longDay, "hike", constraints.weekendMaxMinutes, null, `Hill hike in place of the long run, ${s.hikeOut} weeks before ${s.hikeGoal!.label}`);
      else {
        const growthText = ctx.sore.length ? `growth held to 5% while ${ctx.sore.join(", ")} is open` : "+10% a week";
        const raised = s.capMinutes > constraints.weekendMaxMinutes;
        const capped = s.longKm >= s.capMinutes / ctx.pace - 1e-9
          ? `, capped at ${s.capMinutes} min at ${paceText} by the ${raised ? `${s.race!.label} build` : "weekend limit"}` : "";
        const over = raised && longMinutes * s.factor > constraints.weekendMaxMinutes ? `, above the ${constraints.weekendMaxMinutes}-minute weekend limit for the ${s.race!.label} build (up to ${s.capMinutes} min)` : "";
        const eased = ctx.deload(s.w) && s.taper === 1 ? ", eased to 70% as every 4th week" : "";
        add(s.longDay, "long_run", longMinutes, s.longKm, `Long run ${round1(s.longKm * s.factor)} km ${ctx.startText}, ${growthText}${capped || over}${eased}`);
      }
    }
    const runs = ctx.sessions.count - ctx.calisthenics(s.phase === "peak" || s.phase === "taper");
    const mix = calisthenicsMix[ctx.calisthenics(s.phase === "peak" || s.phase === "taper") - 1].map((kind) => pinnedKind ?? kind);
    const approved = pinned && `Your approved program, ${pinned.name}`;
    // Leg-heavy sessions take the most constrained slots first.
    for (const kind of [...mix].sort((a, b) => Number(b !== "calisthenics_upper") - Number(a !== "calisthenics_upper"))) {
      const minutes = Math.min(CALISTHENICS_MINUTES, constraints.weekdayMaxMinutes);
      if (kind === "calisthenics_upper") {
        const day = [...free][0];
        if (day !== undefined) add(day, kind, minutes, null, approved ?? "Upper-body calisthenics for push, pull and core", pin);
        continue;
      }
      // Rule 5 and the global constraint: open leg symptoms take every leg-heavy session off, an approved one too.
      if (ctx.sore.length) {
        const day = [...free][0];
        if (day !== undefined) add(day, "calisthenics_upper", minutes, null, `Upper-body calisthenics in place of ${kind === "calisthenics_legs" ? "legs" : "full body"} while ${ctx.sore.join(", ")} is open`);
        continue;
      }
      const day = [...free].find(legsFit);
      const label = kind === "calisthenics_legs" ? "Leg calisthenics" : "Full-body calisthenics";
      if (day !== undefined) add(day, kind, minutes, null, `${approved ?? label}, ${spacing(day)}`, pin);
      else {
        const fallback = [...free][0];
        if (fallback !== undefined) add(fallback, "calisthenics_upper", minutes, null, "Upper-body calisthenics: no day this week is 2 days after and a day clear of the long run or hike, so legs rest");
      }
    }
    for (let i = 1; i < runs; i++) {
      const day = [...free][0];
      if (day === undefined) break;
      const minutes = ctx.easyMinutes(longMinutes);
      const shown = Math.round(minutes * s.factor);
      if (i === 2 && (s.phase === "build" || s.phase === "peak")) add(day, "intervals", minutes, minutes / ctx.pace, `Intervals within ${shown} min for race-pace work in the ${s.phase} phase`);
      else add(day, "easy_run", minutes, minutes / ctx.pace, `Easy run of ${shown} min at about ${paceText}`);
    }
  }
  return sessions.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
export const pctChance = (x: number) => (x > 0 && x < 0.005 ? "<1%" : pct(x));

/**
 * Chance the plan reaches the race build's long run and weekly running in a peak week before the taper (rulings R24 to
 * R26), each the distance or the time at the current pace, whichever is shorter (R22).
 *
 * The plan is recomputed every Monday, so this walks the weeks as the planner applies them. Each week is trained (its
 * planned sessions all done) with probability `pTrainWeek`, or missed. A week's session count comes from rule 1 on
 * the 4-week completion at that Monday and the 3 Mondays before, from logged history and the earlier modelled weeks
 * only. Its long run is the longest so far plus 10%, under the phase's cap, at 70% in a deload week. A path counts once
 * it trains a peak week whose planned long run and weekly running meet both targets, or already did in a logged peak week.
 * States are the last 7 weeks' session counts and the longest run.
 *
 * Not modelled: rule 4's load cut, rule 6's hikes and rounding. `tooClose` is set when no peak week is left; `p` then
 * says whether a logged peak week met the targets. `ctx` defaults to `planContext(input)`, as in `planWeeks`.
 */
export function pPlanReaches(input: PlanInput, race: Objective, ctx = planContext(input)): { p: number; tooClose: boolean; reason: string } {
  const { constraints, activities, planStart } = input;
  const build = raceBuild(race);
  const longKm = Math.min(build.longRunKm, build.longRunMinutes / ctx.pace);
  const weekKm = Math.min(build.weekKm, build.weekMinutes / ctx.pace);
  const long = longKm < build.longRunKm ? `a ${build.longRunMinutes}-minute long run (about ${round1(longKm)} km at your pace)` : `a ${longKm} km long run`;
  const week = weekKm < build.weekKm ? `${build.weekMinutes}-minute weeks (about ${round1(weekKm)} km)` : `${weekKm} km weeks`;
  const now = Date.parse(input.asOf);
  const monday = (w: number) => ((ctx.thisWeek + w) * 7 - 3) * DAY_MS;
  const phaseAt = (w: number) => phaseOf(race, (ctx.thisWeek + w) * 7 - 3).phase;
  const raceWeek = weekIndex(race.date!) - ctx.thisWeek;

  // Logged peak weeks: the best long run and running km of each, judged as the plan would be.
  const logged = Array.from({ length: 16 }, (_, k) => -1 - k).filter((w) => w <= raceWeek && phaseAt(w) === "peak").map((w) => {
    const runs = activities.filter((a) => qualifies(a) && Date.parse(a.date) >= monday(w) && Date.parse(a.date) < monday(w + 1) && Date.parse(a.date) <= now);
    return { long: Math.max(0, ...runs.map((a) => a.distanceMeters! / 1000)), km: runs.reduce((sum, a) => sum + a.distanceMeters! / 1000, 0) };
  });
  const loggedReady = logged.some((w) => w.long >= longKm && w.km >= weekKm);
  const peakWeeks = Array.from({ length: Math.max(0, raceWeek + 1) }, (_, w) => w).filter((w) => phaseAt(w) === "peak");
  if (!peakWeeks.length) {
    const best = logged.reduce((a, b) => (b.long + b.km > a.long + a.km ? b : a), { long: 0, km: 0 });
    const figures = logged.some((w) => w.km > 0) ? `your best peak week had a ${round1(best.long)} km long run and ${round1(best.km)} km of running` : "no runs were logged in the peak weeks";
    return { p: Number(loggedReady), tooClose: true, reason: `The race is past its peak weeks, so readiness comes from them against ${long} and ${week}: ${figures}` };
  }
  const goal = `${long} and ${week} in the peak weeks before the taper`;
  if (loggedReady) return { p: 1, tooClose: false, reason: `100% chance the plan reaches ${goal}: a logged peak week already met both` };

  const p = input.adherence.pTrainWeek.mean;
  const maxSessions = Math.min(constraints.daysPerWeek, MAX_SESSIONS);
  const volume = (longRun: number, sessions: number, peak: boolean) =>
    longRun + (sessions - ctx.calisthenics(peak, sessions) - 1) * (ctx.easyMinutes(longRun * ctx.pace) / ctx.pace);
  // Completion at the Monday of week m from logged history; week 0's Monday and earlier hold no modelled week.
  const since = planStart === null ? -Infinity : Date.parse(planStart);
  const trainedAt = activities.filter((a) => training.has(a.kind) && Date.parse(a.date) <= now && Date.parse(a.date) >= since).map((a) => Date.parse(a.date));
  // Per future Monday: logged sessions in its 4-week window and the sessions planned over it.
  const windows = new Map<number, { logged: number; planned: number }>();
  const windowAt = (m: number) => windows.get(m) ?? windows.set(m, {
    logged: trainedAt.filter((ms) => monday(m) - ms < 4 * WEEK_MS).length,
    planned: plannedLast4w(planStart, constraints, new Date(monday(m)).toISOString()),
  }).get(m)!;
  const pastCompletion = new Map([-2, -1, 0].map((m) => {
    const at = new Date(monday(m)).toISOString();
    return [m, adherence(activities, plannedLast4w(planStart, constraints, at), at, planStart).completion4w];
  }));
  // `recent` holds the session counts of the weeks before w, the last one being week w - 1.
  const completion = (m: number, w: number, recent: number[]) => {
    if (m <= 0) return pastCompletion.get(m)!;
    const { logged: done0, planned } = windowAt(m);
    if (planned === 0) return null;
    let done = done0;
    for (let v = Math.max(0, m - 4); v < m; v++) done += recent[recent.length - (w - v)];
    return Math.min(1, done / planned);
  };

  const weeks = peakWeeks.at(-1)! + 1;
  let states = new Map<string, { chance: number; recent: number[]; longest: number | null }>([["start", { chance: 1, recent: [], longest: ctx.longest }]]);
  let chance = 0;
  for (let w = 0; w < weeks; w++) {
    const phase = phaseAt(w);
    const peak = phase === "peak" || phase === "taper";
    const capKm = ctx.capMinutes(race, phase) / ctx.pace;
    const next = new Map<string, { chance: number; recent: number[]; longest: number | null }>();
    const add = (state: { chance: number; recent: number[]; longest: number | null }) => {
      const key = `${state.recent.slice(-7).join(",")}|${state.longest}`;
      const prev = next.get(key);
      if (prev) prev.chance += state.chance;
      else next.set(key, { ...state, recent: state.recent.slice(-7) });
    };
    for (const { chance: c, recent, longest } of states.values()) {
      const sessions = w === 0 ? ctx.sessions.count : rule1([0, 1, 2, 3].map((k) => completion(w - k, w, recent)), constraints).count;
      const longRun = Math.min(capKm, ctx.nextLong(longest)) * (ctx.deload(w) ? 0.7 : 1);
      if (phase === "peak" && longRun >= longKm && volume(longRun, sessions, peak) >= weekKm) chance += c * p;
      else add({ chance: c * p, recent: [...recent, sessions], longest: Math.max(longest ?? 0, longRun) });
      add({ chance: c * (1 - p), recent: [...recent, 0], longest });
    }
    states = next;
  }
  if (chance > 0) {
    return { p: chance, tooClose: false, reason: `${pctChance(chance)} chance the plan reaches ${goal}: over ${plural(weeks, "week")}, each trained with a ${pct(p)} chance, the long run grows and consistent weeks add sessions up to ${maxSessions} a week` };
  }
  // Name what binds: the long-run cap, then the sessions a week, then the weekday limit, else time.
  const capKm = ctx.capMinutes(race, "peak") / ctx.pace;
  const why = capKm < longKm
    ? `at ${ctx.pace.toFixed(1)} min/km the ${ctx.capMinutes(race, "peak")}-minute long-run cap allows a ${round1(capKm)} km long run`
    : volume(capKm, maxSessions, true) < weekKm
      ? maxSessions < MAX_SESSIONS && volume(capKm, MAX_SESSIONS, true) >= weekKm
        ? `${maxSessions} sessions a week (your days-per-week limit) give at most ${round1(volume(capKm, maxSessions, true))} km weeks`
        : `the ${constraints.weekdayMaxMinutes}-minute weekday limit keeps weeks to ${round1(volume(capKm, maxSessions, true))} km even at ${maxSessions} sessions`
      : `${plural(weeks, "week")} from a ${round1(ctx.longest ?? START_KM)} km longest run are not enough to build up`;
  return { p: 0, tooClose: false, reason: `0% chance the plan reaches ${goal}: ${why}` };
}

/**
 * `pPlanReaches` for a race on `race.date`'s weekday in each of `weeks` (weeks from `input.asOf`, possibly fractional):
 * the first such day on or after that week, so the exact race week gives `race.date` itself. One plan context serves all; `ctx` defaults to `planContext(input)`.
 */
export function raceReadinessCurve(input: PlanInput, race: Objective, weeks: number[], ctx = planContext(input)): Array<{ week: number; p: number }> {
  const raceMs = Date.parse(race.date!);
  return weeks.map((week) => {
    // The tolerance absorbs float error when `week` is the exact race week.
    const back = Math.floor((raceMs - Date.parse(input.asOf) - week * WEEK_MS) / WEEK_MS + 1e-9);
    return { week, p: pPlanReaches(input, { ...race, date: new Date(raceMs - back * WEEK_MS).toISOString() }, ctx).p };
  });
}
