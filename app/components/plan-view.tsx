"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Dumbbell, LoaderCircle, Route, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { type EngineResult, planDiffForLatestSession } from "@/lib/engine/index";
import type { PlanChange } from "@/lib/engine/diff";
import type { PlannedSession } from "@/lib/engine/planner";
import type { PrescribedExercise } from "@/lib/engine/prescribe";
import type { Activity } from "@/lib/engine/types";
import type { JournalBootstrap, WorkoutSession } from "@/lib/journal";
import { addDays, KIND_LABELS, localDate, notStarted, sessionStart, STRENGTH_KINDS } from "@/lib/plan-calendar";
import { Actuals, DeleteEntryDialog, FreeTierNote, type Mutate } from "./journal-views";
import { ObjectiveForm } from "./objective-form";

// Creating a session while another holds unsaved entries opens that one instead, and says so.
const FINISH = "Finish unsaved entries";
const STATUS_LABELS = { done: "Done", today: "Today", planned: "Planned", open: "In progress" };
// Planned and goal dates are UTC midnights, so format in UTC to keep the day.
const formatDate = (date: string | number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", {
  ...options, ...(new Date(date).getUTCFullYear() !== new Date().getUTCFullYear() ? { year: "numeric" } : {}), timeZone: "UTC",
}).format(new Date(date));
// en-GB matches the engine's change reasons, so one sentence uses one date format; the year shows only when it is not this year.
export const formatDay = (date: string | number) => formatDate(date, { weekday: "long", month: "short", day: "numeric" });
export const formatShortDate = (date: string | number) => formatDate(date, { month: "short", day: "numeric" });

// Calendar days are "YYYY-MM-DD": planned dates are the device's days (ruling U9), as are logged sessions and today.
const dayText = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(Date.parse(day));
const shortDay = (day: string) => dayText(day, { weekday: "short", day: "numeric", month: "short" });
const weekLabel = (start: string) => {
  const end = addDays(start, 6);
  return `${dayText(start, start.slice(5, 7) === end.slice(5, 7) ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${dayText(end, { day: "numeric", month: "short" })}`;
};
const relativeWeek = (w: number) => (w === 0 ? "This week" : w === 1 ? "Next week" : w === -1 ? "Last week" : w > 0 ? `In ${w} weeks` : `${-w} weeks ago`);
const clock = (seconds: number) => {
  const s = Math.round(seconds);
  const mmss = `${Math.floor((s % 3600) / 60)}:${String(s % 60).padStart(2, "0")}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss.padStart(5, "0")}` : mmss;
};
const km = (meters: number) => `${Math.round(meters / 100) / 10} km`;
const amount = (s: PlannedSession) => (s.distanceKm !== null ? `${s.distanceKm} km · ${s.minutes} min` : `${s.minutes} min`);
const rest = (seconds: number) => (seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} min rest` : `${seconds} s rest`);
export const prescribedDetail = (e: PrescribedExercise) => `${e.sets} × ${e.holdSeconds !== null ? `${e.holdSeconds} s` : e.reps ?? "Open target"}${
  !e.loadLb ? "" : e.loadNote === "assist" ? ` · −${e.loadLb} lb` : ` · ${e.loadLb} lb${e.loadNote === "each" ? " ea" : ""}`}`;

interface Card { name: string; note: string; detail: string }
interface Item { id: string; day: string; title: string; meta: string; status: keyof typeof STATUS_LABELS; strength: boolean; cards: Card[]; action: "Start" | "Continue" | null; planned: boolean; at: number }

function loggedCards(session: WorkoutSession, a: Activity | undefined): Card[] {
  // An unfinished session has no activity yet, so show what it was started with.
  if (!a) return session.originalPrescription.exercises.map(({ name, sets: [first], sets }) => ({
    name, note: "Planned",
    detail: !first ? "" : `${sets.length} × ${first.reps ?? `${first.durationSeconds} s`}${first.weight ? ` · ${first.weight} ${first.weightUnit ?? ""}`.trimEnd() : ""}`,
  }));
  const exercises = new Map<string, Activity["sets"]>();
  for (const set of a.sets) exercises.set(set.exercise, [...(exercises.get(set.exercise) ?? []), set]);
  const cards = [...exercises].map(([name, sets]) => {
    const amounts = sets.map((set) => (set.reps !== null ? String(set.reps) : set.holdSeconds !== null ? `${set.holdSeconds} s` : "—"));
    const loads = sets.map((set) => set.loadLb).filter((load) => load !== null);
    return { name: name[0].toUpperCase() + name.slice(1), note: "Logged", detail: `${new Set(amounts).size === 1 ? `${sets.length} × ${amounts[0]}` : amounts.join(", ")}${loads.length ? ` · ${Math.max(...loads)} lb` : ""}` };
  });
  const source = session.provenance.sourceName ? `Logged from ${session.provenance.sourceName}` : "Logged";
  if (a.distanceMeters !== null || a.durationSeconds !== null) cards.push({ name: session.title, note: source, detail: [a.distanceMeters !== null && km(a.distanceMeters), a.durationSeconds !== null && clock(a.durationSeconds)].filter(Boolean).join(" · ") });
  if (a.distanceMeters && a.durationSeconds) cards.push({ name: "Pace", note: "Average", detail: `${clock(a.durationSeconds / (a.distanceMeters / 1000))} /km` });
  if (a.avgHeartRate !== null) cards.push({ name: "Heart rate", note: "Average", detail: `${Math.round(a.avgHeartRate)} bpm` });
  return cards;
}

/** The week's sessions: logged ones up to today, planned ones from today; a started planned session shows as its logged one. */
function weekItems(data: JournalBootstrap, engine: EngineResult, start: string, today: string): Item[] {
  const end = addDays(start, 6);
  const inWeek = (day: string) => day >= start && day <= end;
  const logged = data.sessions.map((s) => ({ s, at: s.startedAt ?? s.completedAt ?? s.scheduledAt ?? s.createdAt })).map(({ s, at }) => ({ s, at, day: localDate(at) }))
    .filter(({ day }) => inWeek(day) && day <= today)
    .map(({ s, at, day }): Item => {
      const a = engine.activities.find(({ id }) => id === s.id);
      const done = s.status === "completed";
      const meta = !done ? "Not finished" : a?.sets.length ? `${new Set(a.sets.map((set) => set.exercise)).size} exercises · ${a.sets.length} sets`
        : [a?.distanceMeters != null && km(a.distanceMeters), a?.durationSeconds != null && `${Math.round(a.durationSeconds / 60)} min`].filter(Boolean).join(" · ") || "Logged";
      return { id: s.id, day, title: s.title, meta, status: done ? "done" : s.status === "in_progress" ? "open" : day === today ? "today" : "planned", strength: Boolean(a?.sets.length || (!a && s.originalPrescription.exercises.length)), cards: loggedCards(s, a), action: done ? null : s.status === "planned" ? "Start" : "Continue", planned: false, at: Date.parse(at) };
    });
  const planned = notStarted(engine.plan, data.sessions).map((s) => ({ s, day: s.date.slice(0, 10) }))
    .filter(({ day }) => inWeek(day) && day >= today)
    .map(({ s, day }): Item => {
      const strength = STRENGTH_KINDS.has(s.kind);
      const cards = strength ? s.exercises.map((e) => ({ name: e.name, note: [e.restSeconds !== null && rest(e.restSeconds), e.note].filter(Boolean).join(" · "), detail: prescribedDetail(e) }))
        : [{ name: KIND_LABELS[s.kind], note: s.reason.split("; ")[0], detail: amount(s) },
          ...(s.distanceKm ? [{ name: "Pace", note: "About your current pace", detail: `~${clock((s.minutes * 60) / s.distanceKm)} /km` }] : [])];
      return { id: s.id, day, title: KIND_LABELS[s.kind], meta: strength ? `${s.exercises.length} exercises · ${s.minutes} min` : amount(s), status: day === today ? "today" : "planned", strength, cards, action: day === today ? "Start" : null, planned: true, at: Date.parse(s.date) };
    });
  return [...logged, ...planned].sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at);
}

const valueOf = (s: PlannedSession, type: PlanChange["type"]) => (type === "moved" ? shortDay(s.date.slice(0, 10)) : amount(s));
function delta({ type, before, after }: PlanChange) {
  if (type !== "easier" && type !== "harder") return type[0].toUpperCase() + type.slice(1);
  const sign = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
  return before!.distanceKm !== null && after!.distanceKm !== null && before!.distanceKm !== after!.distanceKm
    ? `${sign(Math.round((after!.distanceKm - before!.distanceKm) * 10) / 10)} km` : `${sign(after!.minutes - before!.minutes)} min`;
}

export function EmptyGoals({ mutate }: { mutate: Mutate }) {
  return <div className="empty-panel"><p className="eyebrow">NO GOALS YET</p><h2>Add a goal to see your plan and forecast.</h2><div className="empty-actions"><ObjectiveForm mutate={mutate} /></div></div>;
}

type Budget = { remaining: number } | null;
type ExplainState = { context: unknown; contextDigest: string | null; contextAsOf: string; today: string; configured: boolean; budget: Budget };
type ExplainBody = { explanation?: string; budget?: Budget; error?: { code?: string; message?: string; budget?: Budget } };

/** Asks Gemini to explain the change; the server rebuilds what is sent and rejects any number the engine did not produce. */
function ExplainChange({ today }: { today: string }) {
  const [state, setState] = useState<ExplainState | null>(null);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The server plans on the same local day as this view, so the context matches the diff above (ruling U9).
  const load = useCallback(() => fetch(`/api/ai/explain?today=${today}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() as Promise<Omit<ExplainState, "today">> : null))
    .then((body) => body && { ...body, today }).catch(() => null).then(setState), [today]);
  useEffect(() => { void load(); }, [load]);
  const callsLeft = state?.budget?.remaining ?? null;

  async function explain() {
    if (!state?.contextDigest) return;
    setLoading(true); setError(null); setExplanation(null);
    try {
      const response = await fetch("/api/ai/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contextDigest: state.contextDigest, contextAsOf: state.contextAsOf, today: state.today, consent: true }) });
      const body = await response.json().catch(() => ({})) as ExplainBody;
      const budget = body.budget ?? body.error?.budget;
      if (budget) setState({ ...state, budget });
      if (response.status === 429) setState({ ...state, budget: { remaining: 0 } });
      if (response.status === 409) void load();
      if (!response.ok || !body.explanation) throw new Error(body.error?.message ?? "Explanations are unavailable.");
      setExplanation(body.explanation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Explanations are unavailable.");
    } finally { setConsent(false); setLoading(false); }
  }

  return <div className="change-explain">
    {state?.contextDigest && <details className="context-preview"><summary className="flex min-h-11 cursor-pointer items-center text-sm">What Stride would send to Gemini</summary><pre>{JSON.stringify(state.context, null, 2)}</pre></details>}
    <label className="check-row"><Checkbox checked={consent} onCheckedChange={(value) => setConsent(value === true)} /> I consent to send this plan change and its engine figures to Google Gemini for an explanation.</label>
    <FreeTierNote />
    <Button variant="outline" className="min-h-11" disabled={!consent || loading || !state?.configured || !state.contextDigest || callsLeft === 0} onClick={() => void explain()}>
      {loading ? <LoaderCircle className="animate-spin" /> : <Sparkles />} Explain this change{callsLeft !== null && ` · ${callsLeft} ${callsLeft === 1 ? "call" : "calls"} left today`}
    </Button>
    {state && !state.configured && <p className="form-note">Explanations are not configured. The engine&apos;s reasons above still apply.</p>}
    {state?.configured && !state.contextDigest && <p className="form-note">Stride found no plan change to explain right now.</p>}
    {explanation && <div className="preview-box"><p className="eyebrow">Gemini · AI inference</p><p>{explanation}</p></div>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}

function LatestChange({ session, changes, activity, today }: { session: WorkoutSession; changes: PlanChange[]; activity: Activity | undefined; today: string }) {
  const [open, setOpen] = useState(false);
  const day = shortDay(localDate(session.startedAt ?? session.completedAt ?? session.createdAt));
  const stats = [
    activity?.distanceMeters != null && ["Distance", km(activity.distanceMeters)],
    activity?.durationSeconds != null && ["Time", clock(activity.durationSeconds)],
    activity?.avgHeartRate != null && ["Avg HR", String(Math.round(activity.avgHeartRate))],
    activity?.sets.length && ["Sets", String(activity.sets.length)],
  ].filter((stat): stat is string[] => Array.isArray(stat));
  // The engine's cause reads "because of your <session> on <day>: <cause>."; the source line already names the session.
  const causes = [...new Set(changes.filter(({ reason }) => reason.startsWith("because ")).map(({ reason }) => reason.slice(reason.indexOf(": ") + 2)))];
  return <section className="change-card" aria-label="Latest change">
    <p className="change-eyebrow">{changes.length ? "Plan updated" : "Plan unchanged"}</p>
    <button type="button" className="change-source" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>After your <strong>{session.title} · {day}</strong></span><ChevronDown aria-hidden="true" data-open={open} />
    </button>
    {open && <>
      {stats.length > 0 && <div className="change-stats">{stats.map(([label, value], i) => <div key={i}><span>{label}</span><strong>{value}</strong></div>)}</div>}
      {causes.map((cause, i) => <p key={i} className="change-cause">{cause[0].toUpperCase() + cause.slice(1)}</p>)}
    </>}
    {changes.map((change, i) => {
      const s = (change.after ?? change.before)!;
      return <div key={`${i}:${change.type}:${s.id}`} className="change-row">
        <p>{KIND_LABELS[s.kind]} · {shortDay(s.date.slice(0, 10))}</p>
        <div>
          {change.before && change.after && <><del>{valueOf(change.before, change.type)}</del><span aria-hidden="true">→</span></>}
          {change.after ? <strong className="change-new">{valueOf(change.after, change.type)}</strong> : <del>{amount(change.before!)}</del>}
          <span className="change-delta">{delta(change)}</span>
        </div>
      </div>;
    })}
    {changes.length > 0 && <ExplainChange key={`${session.id}:${changes.length}:${today}`} today={today} />}
  </section>;
}

export function PlanView({ data, engine, mutate, pending, onStartSession, readOnly = false }: { data: JournalBootstrap | null; engine: EngineResult | null; mutate: Mutate; pending: WorkoutSession | null; onStartSession: (sessionId: string | null) => void; readOnly?: boolean }) {
  const [week, setWeek] = useState(0);
  // undefined: today, and today's first session open.
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState<string | null>();
  const [starting, setStarting] = useState(false);
  const diff = useMemo(() => (data && engine?.forecasts.length ? planDiffForLatestSession(data, engine.asOf, engine) : null), [data, engine]);
  const today = engine ? engine.today ?? localDate(engine.asOf) : null;
  const monday = today ? addDays(today, -((new Date(today).getUTCDay() + 6) % 7) + week * 7) : null;
  const items = useMemo(() => (data && engine && today && monday ? weekItems(data, engine, monday, today) : []), [data, engine, today, monday]);
  const day = selected ?? today;
  const openId = open === undefined ? items.find((item) => item.day === day)?.id ?? null : open;
  const goToday = () => { setWeek(0); setSelected(undefined); setOpen(undefined); };
  const page = (step: number) => { setWeek(week + step); setSelected(undefined); setOpen(null); };

  async function start(item: Item) {
    const planned = engine?.plan.find(({ id }) => id === item.id);
    if (!planned) return onStartSession(item.id);
    // Unsaved entries belong to the pending session, so finish that one before creating another.
    if (pending) return onStartSession(pending.id);
    setStarting(true);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    try {
      const result = await mutate({ action: "createSession", mutationId: crypto.randomUUID(), session: { id, title: item.title, status: "in_progress", version: 1, scheduledAt: planned.date, startedAt: now, completedAt: null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, provenance: { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: now }, ...sessionStart(planned, data?.plans ?? []) } });
      if (result !== undefined) onStartSession(id);
    } finally { setStarting(false); }
  }

  return <section aria-labelledby="plan-title" className="screen">
    <header className="screen-header"><h1 id="plan-title">Plan</h1><div>{!readOnly && <button type="button" className="pill-button" onClick={() => onStartSession(pending?.id ?? null)}>{pending ? FINISH : "Log workout"}</button>}<button type="button" className="pill-button" onClick={goToday}>Today</button></div></header>
    {pending && <div className="pending-banner" role="status"><span>Unsaved entries in {pending.title}</span><button type="button" className="pill-button" onClick={() => onStartSession(pending.id)}>Open</button></div>}
    {!data || !engine || !monday ? <div className="loading-state"><LoaderCircle className="animate-spin" aria-hidden="true" /> Loading your plan</div> : <>
      {!engine.forecasts.length && !readOnly && <EmptyGoals mutate={mutate} />}
      {diff?.session && <LatestChange session={diff.session} changes={diff.changes} activity={engine.activities.find(({ id }) => id === diff.session!.id)} today={today!} />}
      <nav aria-label="Week" className="week-pager">
        <button type="button" aria-label="Previous week" onClick={() => page(-1)}><ChevronLeft aria-hidden="true" /></button>
        <div><strong>{weekLabel(monday)}</strong><span>{relativeWeek(week)}</span></div>
        <button type="button" aria-label="Next week" onClick={() => page(1)}><ChevronRight aria-hidden="true" /></button>
      </nav>
      <div className="day-strip">{Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((d) => {
        const dayItems = items.filter((item) => item.day === d);
        return <button key={d} type="button" aria-label={shortDay(d)} aria-pressed={d === day} data-today={d === today} onClick={() => { setSelected(d); setOpen(dayItems[0]?.id ?? null); }}>
          <span>{dayText(d, { weekday: "narrow" })}</span><strong>{Number(d.slice(8))}</strong>
          <span className="day-dots">{dayItems.slice(0, 3).map((item, i) => <i key={i} data-strength={item.strength} />)}</span>
        </button>;
      })}</div>
      {items.length === 0 ? <p className="week-empty">{addDays(monday, 6) < today! ? "Nothing logged this week." : "Not planned yet."}</p>
        : <div className="agenda">{[...new Set(items.map((item) => item.day))].map((d) => <div key={d} className="agenda-day">
          <p>{dayText(d, { weekday: "short", day: "numeric", month: "short" })}{d === today && <span>TODAY</span>}</p>
          {items.filter((item) => item.day === d).map((item, i) => <article key={`${i}:${item.id}`} className="session-card">
            <button type="button" aria-expanded={openId === item.id} onClick={() => setOpen(openId === item.id ? null : item.id)}>
              <span className="session-icon" data-strength={item.strength}>{item.strength ? <Dumbbell aria-hidden="true" /> : <Route aria-hidden="true" />}</span>
              <span className="session-text"><strong>{item.title}</strong><span>{item.meta}</span></span>
              <span className="status-chip" data-status={item.status}>{STATUS_LABELS[item.status]}</span>
            </button>
            {openId === item.id && item.cards.length > 0 && <div className="exercise-cards">{item.cards.map((card, i) => <div key={i} className="exercise-card">
              <div><strong>{card.name}</strong><span>{card.note}</span></div><b>{card.detail}</b>
            </div>)}</div>}
            {openId === item.id && !readOnly && !item.planned && item.status === "done" && (() => {
              const session = data.sessions.find(session => session.id === item.id)!;
              return <div className="logged-workout"><Actuals session={session} mutate={mutate} /><DeleteEntryDialog label="Delete workout" title={`Delete ${session.title}?`} description="This removes this workout, its logged entries and all edit history. Saved programs stay available." action={{ action: "deleteSession", sessionId: session.id }} mutate={mutate} /></div>;
            })()}
            {item.action && !readOnly && (item.planned && pending
              ? <button type="button" className="start-button" aria-label={`${FINISH} in ${pending.title}`} onClick={() => onStartSession(pending.id)}>{FINISH}</button>
              : <button type="button" className="start-button" aria-label={`${item.action} ${item.title}`} disabled={starting} onClick={() => void start(item)}>{item.action}</button>)}
          </article>)}
        </div>)}</div>}
    </>}
  </section>;
}
