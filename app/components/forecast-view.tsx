"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { buildChart, type ChartSpec } from "@/lib/charts/series";
import type { EngineResult, ObjectiveForecast } from "@/lib/engine/index";
import type { Metric } from "@/lib/engine/objectives";
import type { JournalBootstrap } from "@/lib/journal";
import { chartEvidence, goalCopy } from "@/lib/forecast-copy";
import { pctChance } from "@/lib/engine/planner";
import { FitnessView } from "./fitness-view";
import type { Mutate } from "./journal-views";
import { ObjectiveForm } from "./objective-form";
import { EmptyGoals, formatDay, formatShortDate } from "./plan-view";
import { TrendChart } from "./trend-chart";

const WEEK_MS = 7 * 86_400_000;
const hms = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
};
const int = (v: number) => String(Math.round(v));
const weeks = (n: number) => `${n} week${n === 1 ? "" : "s"}`;
// Targets read as whole numbers, matching the forecast reason.
const TARGET: Record<Metric, (v: number) => string> = {
  race_time: hms,
  hike_readiness: (v) => `readiness ${Math.round(v)}`,
  max_reps: (v) => `${Math.round(v)} reps`,
  hold_seconds: (v) => `a ${Math.round(v)} s hold`,
  weekly_hard_sets: (v) => `${Math.round(v)} hard sets a week`,
};
// Metric chart per goal type (demo Charts board): axis title, tick and headline formats, smoothing and tick steps.
const METRIC: Record<Exclude<Metric, "weekly_hard_sets">, { title: string; yTitle: string; tick: (v: number) => string; head: (v: number) => string; lambda: number; steps: number[]; caption: string }> = {
  race_time: { title: "Predicted finish time", yTitle: "Finish time (h:mm), faster ↑", tick: hms, head: hms, lambda: 120, steps: [600, 900, 1200, 1800, 2400, 3600], caption: "Each dot is a run with heart rate, converted to a finish time." },
  hike_readiness: { title: "Climb readiness", yTitle: "Readiness (score 0–100)", tick: int, head: int, lambda: 60, steps: [10, 20, 25], caption: "Each dot is a weekly score from your recent climbing and hikes." },
  max_reps: { title: "Best set", yTitle: "Reps in best set", tick: int, head: int, lambda: 20, steps: [1, 2, 4, 5], caption: "Each dot is your best set that week." },
  hold_seconds: { title: "Longest hold", yTitle: "Hold time (s)", tick: int, head: (v) => `${Math.round(v)} s`, lambda: 20, steps: [5, 10, 15, 20, 30], caption: "Each dot is your longest hold that week." },
};

function GoalPanel({ forecast, asOf, fallbackFor }: { forecast: ObjectiveForecast; asOf: string; fallbackFor: ObjectiveForecast | undefined }) {
  const { objective: o, status, points, history, probabilityByDate, likelyWeek, chanceCurve, prior, reason } = forecast;
  const weekOf = (date: string) => (Date.parse(date) - Date.parse(asOf)) / WEEK_MS;
  const deadlineWeek = o.date ? weekOf(o.date) : null;
  const last = points.at(-1);
  // Chart standard: the horizon reaches the marker, so the deadline or likely week never falls past the plot edge.
  const horizon = Math.max(1, Math.ceil(Math.max(deadlineWeek ?? likelyWeek ?? 0, last ? weekOf(last.date) : 0)));
  const race = o.metric === "race_time";
  const m = o.metric === "weekly_hard_sets" || !last ? null : METRIC[o.metric];
  const copy = goalCopy(forecast, TARGET[o.metric](o.target));
  const when = !o.date ? copy.when
    : status === "passed" ? "Goal date passed" : `${weeks(Math.round(weekOf(o.date)))} to ${formatDay(o.date)}`;
  const badge = status === "switched_to_fallback" ? "Switched to the half marathon"
    : fallbackFor ? (fallbackFor.status === "switched_to_fallback" ? "Replaces the marathon" : `Fallback for ${fallbackFor.objective.label}`) : null;
  const on = o.date ? `${forecast.probabilityKind === "training_volume" ? "for the race on" : "on"} ${formatDay(o.date)}` : `at +${horizon} wk`;
  const { chanceTitle } = copy;
  // With no deadline the headline uses the first sampled 50% point, matching the marker.
  const atLikely = !o.date && likelyWeek !== null;
  const chance = atLikely ? chanceCurve.find((c) => c.week === likelyWeek)?.p ?? probabilityByDate : probabilityByDate;
  const chanceSub = atLikely ? `at +${likelyWeek} wk` : on;
  const marks = { deadlineWeek, likelyWeek };
  const tag = prior && <span className="tag">Prior-only scenario</span>;

  let metric = null;
  if (m) {
    const spec: ChartSpec = {
      kind: "metric", horizon, lambda: m.lambda, steps: m.steps, invert: race, ...marks,
      history: history.map((h) => [weekOf(h.date), h.value]),
      forecast: points.map((p) => [weekOf(p.date), p.band.low, p.band.mean, p.band.high]),
      // Ruling R21: a race template's default time is not the user's goal, so it gets no goal circle.
      target: race && o.targetIsDefault ? null : o.target,
    };
    const c = buildChart(spec);
    const [endLabel, endText] = o.date ? [`On ${formatShortDate(o.date)}`, m.head(c.valueAt(weekOf(o.date)))]
      : likelyWeek !== null ? [forecast.probabilityKind === "training_volume" ? "Training-volume 50% point" : "First sampled 50% point", `+${likelyWeek} wk`] : [`In ${weeks(horizon)}`, m.head(c.valueAt(horizon))];
    metric = <section className="chart-card" aria-label={m.title}>
      <div className="chart-card-top"><span>{o.label}</span>{tag}</div>
      <h3>{m.title}</h3>
      <p className="chart-headline"><span>{prior ? "Assumed start" : "Now"}</span><strong>{c.nowValue === null ? "–" : m.head(c.nowValue)}</strong><span aria-hidden="true">→</span><span>{endLabel}</span><strong>{endText}</strong></p>
      <div className="chart-bleed"><TrendChart spec={spec} yTitle={m.yTitle} format={m.tick} aria={`${o.label}: ${m.title.toLowerCase()}, history and forecast`} rangeName={o.metric === "hike_readiness" ? "Model proxy range" : undefined}
        caption={prior ? "Illustrative engineering assumptions; relevant logged performance updates this scenario." : m.caption} /></div>
    </section>;
  }

  return <>
    <div className="goal-head">
      <h2>{o.label}</h2>
      <p>{when}</p>
      {badge && <span className="tag">{badge}</span>}
    </div>
    <p className="card-note">{chartEvidence(history, asOf, prior)}</p>
    {copy.showChance && <section className="chart-card" aria-label={chanceTitle}>
      <div className="chart-card-top"><span>{forecast.probabilityKind === "training_volume" ? "Plan-conditioned volume" : "Performance on a date"}</span>{tag}</div>
      <p className="chance-headline"><strong>{chance === null ? "–" : pctChance(chance)}</strong><span>{chanceSub}</span></p>
      <h3>{chanceTitle}</h3>
      <div className="chart-bleed"><TrendChart spec={{ kind: "chance", horizon, history: [], forecast: chanceCurve.map(({ week, p }) => [week, null, p * 100, null]), lambda: 0, steps: [], ...marks }}
        yTitle="Chance (%)" format={(v) => `${v}%`} forecastName="Model estimate" aria={`${o.label}: ${chanceTitle.toLowerCase()} on sampled dates`}
        caption={copy.chanceCaption} /></div>
    </section>}
    {metric}
    {chanceCurve.length > 0 || metric ? <details className="goal-reason"><summary>How this is worked out</summary><p>{reason}</p><p>{copy.assumptions}</p></details> : <p className="week-empty">{reason} {copy.assumptions}</p>}
  </>;
}

function Goals({ engine }: { engine: EngineResult }) {
  const [picked, setPicked] = useState<string>();
  const forecast = engine.forecasts.find((f) => f.objective.id === picked) ?? engine.forecasts[0];
  return <>
    <div role="group" aria-label="Goal" className="goal-chips">
      {engine.forecasts.map((f) => <button key={f.objective.id} type="button" aria-pressed={f === forecast} onClick={() => setPicked(f.objective.id)}>{f.objective.label}</button>)}
    </div>
    <GoalPanel key={forecast.objective.id} forecast={forecast} asOf={engine.asOf} fallbackFor={engine.forecasts.find((m) => m.objective.fallbackId === forecast.objective.id)} />
  </>;
}

export function ForecastView({ data, engine, mutate, readOnly = false }: { data: JournalBootstrap | null; engine: EngineResult | null; mutate: Mutate; readOnly?: boolean }) {
  const [part, setPart] = useState<"goals" | "fitness">("goals");
  return <section aria-labelledby="forecast-title" className="screen">
    <header className="screen-header"><h1 id="forecast-title">Forecast</h1>{part === "goals" && !readOnly && !!engine?.forecasts.length && <ObjectiveForm mutate={mutate} />}</header>
    <div className="segmented">{(["goals", "fitness"] as const).map((p) => <button key={p} type="button" aria-pressed={part === p} onClick={() => setPart(p)}>{p === "goals" ? "Goals" : "Fitness"}</button>)}</div>
    {!engine ? <div className="loading-state"><LoaderCircle className="animate-spin" aria-hidden="true" /> Loading your forecast</div>
      : part === "fitness" ? <FitnessView engine={engine} sessions={data?.sessions ?? []} />
        : engine.forecasts.length ? <Goals engine={engine} /> : !readOnly && <EmptyGoals mutate={mutate} />}
  </section>;
}
