"use client";

import { useMemo, useState } from "react";
import { chartEvidence, MODEL_LIMITS } from "@/lib/forecast-copy";
import { buildChart, type ChartSpec } from "@/lib/charts/series";
import { backtestRunning } from "@/lib/engine/backtest";
import { forecastPullUps, hardSetTarget } from "@/lib/engine/calisthenics";
import type { EngineResult } from "@/lib/engine/index";
import type { PrescribedExercise } from "@/lib/engine/prescribe";
import { efficiency, forecastRace, qualifies, raceSeconds } from "@/lib/engine/running";
import { forecastLift, halfCredit, liftHistory, type LiftUnit, strengthGroupOf, unitOf, weeklySetsByGroup } from "@/lib/engine/strength";
import type { MuscleGroup, StrengthGroup } from "@/lib/engine/types";
import type { WorkoutSession } from "@/lib/journal";
import { addDays, localDate, notStarted } from "@/lib/plan-calendar";
import { GROUP_NAMES, MuscleMap } from "./muscle-map";
import { prescribedDetail } from "./plan-view";
import { TrendChart } from "./trend-chart";

const WEEK_MS = 7 * 86_400_000;
const EASY_BPM = 150;
// Fitness charts look 12 weeks back and ahead (chart standard: equal widths).
const HORIZON = 12;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const weeks = (n: number) => `${n} week${n === 1 ? "" : "s"}`;
const mmss = (seconds: number) => { const s = Math.round(seconds); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const km = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1)} km`;
const int = (v: number) => { const r = Math.round(v); return r < 0 ? `−${-r}` : String(r); };
// Half credit makes set counts like 2.5.
const sets = (n: number) => String(Math.round(n * 10) / 10);
const FATIGUE: Array<[MuscleGroup, string]> = [["legs", "Legs"], ["push", "Push"], ["pull", "Pull"], ["core", "Core"], ["cardio", "Cardio"]];

// One chart keeps one of liftHistory's units.
const UNITS: Record<LiftUnit, { title: string; yTitle: string; head: (v: number) => string; steps: number[]; caption: string }> = {
  lb: { title: "estimated max", yTitle: "Est. max (lb)", head: (v) => `${int(v)} lb`, steps: [2, 5, 10, 20, 25, 50, 100], caption: "Each dot is your best set that week as an estimated one-rep max (Epley formula)." },
  assist: { title: "assistance", yTitle: "Assistance (lb), less ↑", head: (v) => `${int(v)} lb`, steps: [1, 2, 5, 10], caption: "Each dot is your least assistance that week; 0 is unassisted." },
  reps: { title: "best set", yTitle: "Reps in best set", head: int, steps: [1, 2, 4, 5], caption: "Each dot is your best set that week." },
  hold: { title: "longest hold", yTitle: "Hold time (s)", head: (v) => `${Math.round(v)} s`, steps: [5, 10, 15, 20, 30], caption: "Each dot is your longest hold that week." },
};

function ChartCard({ top, title, tag, spec, endLabel, endWeek, head, yTitle, tick, aria, caption, forecastName, assumptions, asOf }: {
  top: string; title: string; tag?: string; spec: ChartSpec; endLabel: string; endWeek: number; head: (v: number) => string; yTitle: string; tick: (v: number) => string; aria: string; caption: string; forecastName?: string; assumptions?: string; asOf: string;
}) {
  const c = buildChart(spec);
  return <section className="chart-card" aria-label={title}>
    <div className="chart-card-top"><span>{top}</span>{tag && <span className="tag">{tag}</span>}</div>
    <h3>{title}</h3>
    <p className="chart-headline"><span>{tag ? "Assumed start" : "Now"}</span><strong>{c.nowValue === null ? "–" : head(c.nowValue)}</strong>
      {endWeek > 0 && <><span aria-hidden="true">→</span><span>{endLabel}</span><strong>{head(c.valueAt(endWeek))}</strong></>}</p>
    <p className="card-note">{chartEvidence(spec.history.map(([week, value]) => ({ date: new Date(Date.parse(asOf) + week * WEEK_MS).toISOString(), value })), asOf, !!tag)}</p>
    <div className="chart-bleed"><TrendChart spec={spec} yTitle={yTitle} format={tick} aria={aria} caption={caption} forecastName={forecastName} /></div>
    {assumptions && <details className="goal-reason"><summary>Model assumptions</summary><p>{assumptions}</p></details>}
  </section>;
}

function Cardio({ engine }: { engine: EngineResult }) {
  const { activities, hr, asOf, plan } = engine;
  const { pace, long, longest, accuracy } = useMemo(() => {
    const now = Date.parse(asOf);
    const weekOf = (date: string) => (Date.parse(date) - now) / WEEK_MS;
    // Pace at 150 bpm and the 10 km time are both inverse to running efficiency, so the race model's band scales to pace.
    const perKm = (eff: number) => 60_000 / (eff * (EASY_BPM - hr.rest));
    const race = hr.rest < EASY_BPM ? forecastRace(activities, hr, 10_000, asOf, new Date(now + HORIZON * WEEK_MS).toISOString()) : null;
    const k = perKm(1) / raceSeconds(1, hr, 10_000);
    const pace: ChartSpec | null = !race?.points.length ? null : {
      kind: "metric", horizon: HORIZON, lambda: 120, steps: [15, 30, 60, 120], invert: true,
      history: activities.flatMap((a): Array<[number, number]> => { const e = efficiency(a, hr); return e === null ? [] : [[weekOf(a.date), perKm(e)]]; }),
      forecast: race.points.map((p) => [weekOf(p.date), p.band.low * k, p.band.mean * k, p.band.high * k]),
    };
    // Longest run in each 7-day bin back from now; the forecast starts from the longest in 8 weeks, as the plan's long runs build on it.
    const weekly = new Map<number, number>();
    for (const a of activities) {
      const w = -Math.floor((now - Date.parse(a.date)) / WEEK_MS);
      if (qualifies(a) && w <= 0) weekly.set(w, Math.max(weekly.get(w) ?? 0, a.distanceMeters / 1000));
    }
    const recent = [...weekly].filter(([w]) => w > -8).map(([, v]) => v);
    const longest = recent.length ? Math.max(...recent) : null;
    const planned = plan.filter((s) => s.kind === "long_run" && s.distanceKm !== null).map((s): [number, number] => [Math.max(0, weekOf(s.date)), s.distanceKm!]);
    const start = longest ?? planned[0]?.[1];
    const long: ChartSpec | null = start === undefined ? null : {
      kind: "metric", horizon: Math.max(4, Math.ceil(planned.at(-1)?.[0] ?? 0)), lambda: 20, steps: [1, 2, 5, 10], smoothForecast: 6,
      history: [...weekly].sort((a, b) => a[0] - b[0]),
      forecast: [[0, start], ...planned].map(([w, v]) => [w, null, v, null]),
    };
    return { pace, long, longest, accuracy: backtestRunning(activities, hr) };
  }, [activities, hr, asOf, plan]);
  const paceNow = pace && buildChart(pace).nowValue;
  const longEnd = long ? Math.floor(Math.min(long.horizon, long.forecast.at(-1)![0])) : 0;
  const { adherence: { pTrainWeek } } = engine;

  return <>
    <section aria-label="Where you are now" className="stat-tiles">
      <p><span>Easy pace</span><strong>{paceNow == null ? "–" : mmss(paceNow)}</strong><small>/km at 150 bpm</small></p>
      <p><span>Longest run</span><strong>{longest === null ? "–" : km(longest)}</strong><small>last 8 weeks</small></p>
      <p><span>Consistency</span><strong>{pct(pTrainWeek.mean)}</strong><small>of weeks trained</small></p>
    </section>
    {pace ? <ChartCard asOf={asOf} top="Cardio" title="Easy pace at 150 bpm" spec={pace} endLabel={`In ${weeks(HORIZON)}`} endWeek={HORIZON} head={(v) => `${mmss(v)} /km`}
      yTitle="Pace (min/km), faster ↑" tick={mmss} aria="Easy pace at 150 bpm, history and forecast" caption="Each dot is a run with heart rate, converted to your pace at 150 bpm." assumptions={`Historical efficiency trend; it does not account for future prescribed training. ${MODEL_LIMITS}`} />
      : <p className="week-empty">No runs of at least 15 minutes with heart rate and distance yet, so there is no easy-pace trend.</p>}
    {long ? <ChartCard asOf={asOf} top="Cardio" title="Longest run each week" spec={long} endLabel={`Plan in ${weeks(longEnd)}`} endWeek={longEnd} head={km}
      yTitle="Distance (km)" tick={int} aria="Longest run each week, history and planned long runs" forecastName="Planned long runs, smoothed"
      caption="Each dot is your longest run that week. The dotted line is the smoothed trend of your planned long runs; exact distances are on the Plan tab." />
      : <p className="week-empty">No runs and no planned long runs yet.</p>}
    <section className="chart-card" aria-labelledby="accuracy-title">
      <div className="chart-card-top"><span>Race model, checked on your past runs</span></div>
      <h3 id="accuracy-title">How accurate has this been</h3>
      {accuracy.mae === null || accuracy.coverage80 === null ? <p className="card-note">{accuracy.reason}</p> : <>
        <div className="stat-tiles">
          <p><span>Runs checked</span><strong>{accuracy.folds}</strong><small>backtested</small></p>
          <p><span>Typical miss</span><strong>{accuracy.mae.model.toFixed(3)}</strong><small>lower is better</small></p>
          <p><span>In 80% range</span><strong>{pct(accuracy.coverage80)}</strong><small>{accuracy.coverage80 < 0.8 ? "below the 80% target" : accuracy.coverage80 > 0.95 ? "range may be too wide" : "observed coverage in these checks"}</small></p>
        </div>
        <p className="card-note">{baselineVerdict(accuracy.mae)} Misses are in running efficiency (metres per minute per bpm above resting heart rate). This historical check is not validation of future personal probabilities. The range was widened using these same past runs, so this check is not independent. New runs are.</p>
      </>}
    </section>
  </>;
}

function baselineVerdict(mae: { model: number; lastValue: number; linear: number }) {
  const [name, miss] = mae.lastValue <= mae.linear ? ["last value", mae.lastValue] : ["straight line", mae.linear];
  return mae.model < miss
    ? `The model misses by ${Math.round((1 - mae.model / miss) * 100)}% less than the best simple baseline (${name}).`
    : `The ${name} baseline has been more accurate than the model (${miss.toFixed(3)} vs ${mae.model.toFixed(3)}), so treat the forecast with caution.`;
}

function Strength({ engine, sessions }: { engine: EngineResult; sessions: WorkoutSession[] }) {
  const [group, setGroup] = useState<StrengthGroup>("back");
  const { activities, asOf, plan } = engine;
  const done = useMemo(() => weeklySetsByGroup(activities, asOf), [activities, asOf]);
  const level = Object.fromEntries(Object.entries(done).map(([g, n]) => [g, n === 0 ? 0 : n < 5 ? 1 : n < 10 ? 2 : 3])) as Record<StrengthGroup, 0 | 1 | 2 | 3>;
  // Planned: the prescriptions for the next 7 days not yet started (a session done today already counts as done), counted like
  // done sets (full for the exercise's group, half for halfCredit).
  const end = addDays(engine.today ?? localDate(asOf), 7);
  const credit = (e: PrescribedExercise) => (e.group === group ? 1 : e.group && halfCredit[e.group]?.includes(group) ? 0.5 : 0);
  const prescribed = useMemo(() => notStarted(plan, sessions).filter((s) => s.date.slice(0, 10) < end).flatMap((s) => s.exercises)
    .filter((e) => e.group === group || (e.group && halfCredit[e.group]?.includes(group))), [plan, sessions, end, group]);
  const planned = prescribed.reduce((n, e) => n + e.sets * credit(e), 0);
  const listed = [...new Map(prescribed.map((e) => [e.name, e])).values()];
  const name = GROUP_NAMES[group];

  // Per-lift charts: the group's main exercises planned for the next 7 days, then its lifts logged in the chart window.
  const charts = useMemo(() => {
    const now = Date.parse(asOf);
    const lifts = new Map<string, string>();
    for (const e of prescribed) if (e.group === group) lifts.set(e.name.toLowerCase(), e.name);
    for (const a of activities) if (now - Date.parse(a.date) < HORIZON * WEEK_MS) for (const s of a.sets) {
      const key = s.exercise.toLowerCase();
      if (strengthGroupOf(key) === group && !lifts.has(key)) lifts.set(key, key[0].toUpperCase() + key.slice(1));
    }
    const logged = (key: string) => activities.some((a) => a.sets.some((s) => s.exercise.toLowerCase() === key));
    // A logged pull-up variant has its own chart, so the prior-only one is not needed.
    const pullUpLogged = [...lifts.keys()].some((key) => key.includes("pull-up") && logged(key));
    return [...lifts].map(([key, lift]) => {
      const latest = activities.filter((a) => a.sets.some((s) => s.exercise.toLowerCase() === key)).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
      const unit = latest ? unitOf(latest.sets.find((s) => s.exercise.toLowerCase() === key)!) : null;
      const history = unit ? liftHistory(activities.map((a) => ({ ...a, sets: a.sets.filter((s) => unitOf(s) === unit) })), key, asOf) : [];
      if (unit && history.length) {
        const u = UNITS[unit];
        // Assistance stops at 0 (unassisted); reps, seconds and loads stay at or above 0.
        const clamp = (v: number) => (unit === "assist" ? Math.min(0, v) : Math.max(0, v));
        return { lift, title: `${lift}, ${u.title}`, unit: u, prior: false, spec: { kind: "metric", horizon: HORIZON, lambda: 20, steps: u.steps,
          history: history.map((h): [number, number] => [h.week, h.value]), forecast: forecastLift(history, HORIZON).map(({ week, band }) => [week, clamp(band.low), clamp(band.mean), clamp(band.high)]) } as ChartSpec | null };
      }
      if (group !== "back" || !key.includes("pull-up") || pullUpLogged) return { lift, title: lift, unit: UNITS.reps, prior: false, spec: null };
      // No sets of the planned pull-up yet: the engine's pull-up forecast, which uses illustrative engineering assumptions.
      const f = forecastPullUps(activities, asOf, new Date(now + HORIZON * WEEK_MS).toISOString());
      return { lift, title: "Pull-ups, best set", unit: UNITS.reps, prior: f.prior, spec: { kind: "metric", horizon: HORIZON, lambda: 20, steps: UNITS.reps.steps, history: [],
        forecast: f.points.map((p) => [(Date.parse(p.date) - now) / WEEK_MS, p.band.low, p.band.mean, p.band.high]) } as ChartSpec };
    });
  }, [activities, asOf, group, prescribed]);
  const missing = charts.filter((c) => !c.spec).map((c) => c.lift);

  return <>
    <section className="chart-card" aria-label="Muscle map">
      <MuscleMap level={level} selected={group} onSelect={setGroup} />
    </section>
    <section className="chart-card" aria-labelledby="sets-title">
      <div className="sets-head"><h2 id="sets-title">{name}</h2><span>{sets(done[group])} done · {sets(planned)} planned</span></div>
      <div className="meter sets-meter" role="img" aria-label={`${name}: ${sets(done[group])} sets done in the last 7 days and ${sets(planned)} planned for the next 7; target ${hardSetTarget.min} to ${hardSetTarget.max} a week`}>
        <span style={{ width: `${Math.min(100, (done[group] / hardSetTarget.max) * 100)}%` }} />
        <span style={{ width: `${Math.min(100, (planned / hardSetTarget.max) * 100)}%` }} />
      </div>
      <div className="sets-scale"><span>0</span><span>Target {hardSetTarget.min}–{hardSetTarget.max} hard sets a week</span></div>
      <p className="card-note">Done in the last 7 days, planned for the next 7.</p>
      {listed.length ? <div className="exercise-cards">{listed.map((e) => <div key={e.name} className="exercise-card">
        <div><strong>{e.name}</strong><span>{e.group === group ? "Main exercise" : "Also counts, half a set each"}</span></div><b>{prescribedDetail(e)}</b>
      </div>)}</div> : <p className="card-note">No {name.toLowerCase()} exercises planned in the next 7 days.</p>}
    </section>
    {charts.map((c) => c.spec && <ChartCard asOf={asOf} key={c.lift} top={name} title={c.title} tag={c.prior ? "Prior-only scenario" : undefined} spec={c.spec} endLabel={`In ${weeks(HORIZON)}`} endWeek={HORIZON}
      head={c.unit.head} yTitle={c.unit.yTitle} tick={int} aria={`${c.title}: history and forecast`}
      caption={c.prior ? "No pull-up sets logged yet; this illustrative scenario uses engineering assumptions." : c.unit.caption}
      assumptions={`${c.prior ? "The starting value and gain rate are engineering assumptions, not population estimates." : "Historical performance trend."} It does not account for future prescribed training. ${c.prior ? "Historical gaps over 14 days count as 14 days in the pull-up fit; this is an approximation, not a detraining model. " : ""}${MODEL_LIMITS}`} />)}
    {missing.length > 0 && <p className="week-empty">No sets of {missing.join(" or ")} logged yet, so there is no trend for {missing.length === 1 ? "it" : "them"}.</p>}
    {!charts.length && <p className="week-empty">No {name.toLowerCase()}-only lift planned or logged yet; {name.toLowerCase()} sets come from the other lifts.</p>}
    <section className="chart-card" aria-labelledby="fatigue-title">
      <div className="chart-card-top"><span>Recovery</span></div>
      <h3 id="fatigue-title">Fatigue (0-100, from recent sessions)</h3>
      <div className="fatigue-rows">{FATIGUE.map(([g, label]) => <div key={g}>
        <span>{label}</span>
        <div className="meter" role="img" aria-label={`${label} fatigue ${Math.round(engine.fatigue[g])} of 100`}><span style={{ width: `${Math.min(100, engine.fatigue[g])}%` }} /></div>
        <strong>{Math.round(engine.fatigue[g])}</strong>
      </div>)}</div>
    </section>
  </>;
}

export function FitnessView({ engine, sessions }: { engine: EngineResult; sessions: WorkoutSession[] }) {
  const [part, setPart] = useState<"cardio" | "strength">("cardio");
  return <>
    <div role="group" aria-label="Fitness view" className="goal-chips">
      {(["cardio", "strength"] as const).map((p) => <button key={p} type="button" aria-pressed={part === p} onClick={() => setPart(p)}>{p === "cardio" ? "Cardio" : "Muscle strength"}</button>)}
    </div>
    {part === "cardio" ? <Cardio engine={engine} /> : <Strength engine={engine} sessions={sessions} />}
  </>;
}
