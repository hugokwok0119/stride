"use client";

import { useState } from "react";
import { Check, LoaderCircle, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { marathonWithFallback, type Metric, metrics, type Objective, objectiveFact, TEMPLATES } from "@/lib/engine/objectives";
import { FreeTierNote, type Mutate } from "./journal-views";

type Template = keyof typeof TEMPLATES;

// Race templates have no target field: the engine judges plan readiness and predicts the finish time instead (ruling R21).
const OPTIONS: Array<[Template, string, string | null]> = [
  ["marathon", "Marathon (with a half-marathon fallback)", null],
  ["half_marathon", "Half marathon", null],
  ["summit_hike", "Summit hike", "Readiness target (1-95, default 80)"],
  ["max_reps", "Pull-ups (max reps)", "Target reps"],
  ["skill_hold", "Handstand hold", "Target hold (seconds)"],
  ["strength_volume", "Weekly strength volume", "Hard sets a week, warm-ups count"],
];

const METRICS: Record<Metric, [string, string]> = {
  race_time: ["Race finish", "Target time (seconds)"],
  hike_readiness: ["Hike readiness", "Readiness target (1-95)"],
  max_reps: ["Max reps", "Target reps"],
  hold_seconds: ["Skill hold", "Target hold (seconds)"],
  weekly_hard_sets: ["Weekly strength volume", "Hard sets a week"],
};

type Suggestion = { objectives: Objective[]; source: "template" | "ai" };
type Budget = { remaining: number } | null;
type SuggestBody = Partial<Suggestion> & { budget?: Budget; error?: { message?: string; budget?: Budget } };

const needsExercise = (metric: Metric) => metric === "max_reps" || metric === "hold_seconds";
const ready = (o: Objective) => Number.isFinite(o.target) && o.target > 0 && (o.metric !== "race_time" || !!o.distanceMeters) && (!needsExercise(o.metric) || !!o.exercise?.trim());

export function ObjectiveForm({ mutate }: { mutate: Mutate }) {
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<Template | "">("");
  const [label, setLabel] = useState("");
  const [date, setDate] = useState("");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [goalText, setGoalText] = useState("");
  const [goalDate, setGoalDate] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [callsLeft, setCallsLeft] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const targetLabel = OPTIONS.find(([key]) => key === template)?.[2] ?? null;
  const targetValue = targetLabel && target.trim() !== "" ? Number(target) : undefined;
  const invalidTarget = targetValue !== undefined && !(Number.isFinite(targetValue) && targetValue > 0);

  function reset() {
    setOpen(false); setTemplate(""); setLabel(""); setDate(""); setTarget("");
    setGoalText(""); setGoalDate(""); setSuggestion(null); setSuggestError(null); setConsent(false);
  }

  async function persist(objectives: Objective[]) {
    setSaving(true);
    const now = new Date().toISOString();
    try {
      for (const [i, objective] of objectives.entries()) {
        const saved = await mutate({ action: "saveProfileFact", mutationId: crypto.randomUUID(), fact: objectiveFact(objective, now) }, { refresh: i === objectives.length - 1 });
        if (saved === undefined) return;
      }
      reset();
    } finally { setSaving(false); }
  }

  async function save() {
    if (!template) return;
    const input = { label: label.trim(), date: date ? `${date}T00:00:00.000Z` : null };
    // Readiness is capped at 100, so a target near it would only measure the cap (ruling R33).
    const goalTarget = template === "summit_hike" && targetValue !== undefined ? Math.min(95, Math.max(1, targetValue)) : targetValue;
    await persist(template === "marathon" ? marathonWithFallback(input) : [TEMPLATES[template]({ ...input, target: goalTarget })]);
  }

  async function suggest() {
    setSuggesting(true); setSuggestError(null); setSuggestion(null);
    try {
      const response = await fetch("/api/ai/goal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: goalText, date: goalDate || null, consent }) });
      const body = await response.json().catch(() => ({})) as SuggestBody;
      const budget = body.budget ?? body.error?.budget;
      if (budget) setCallsLeft(budget.remaining);
      if (response.status === 429) setCallsLeft(0);
      if (!response.ok || !body.objectives || !body.source) throw new Error(body.error?.message ?? "Goal suggestions are unavailable.");
      setSuggestion({ objectives: body.objectives, source: body.source });
    } catch (cause) {
      setSuggestError(cause instanceof Error ? cause.message : "Goal suggestions are unavailable.");
    } finally { setConsent(false); setSuggesting(false); }
  }

  // Any edit makes the user the author of that objective.
  const edit = (i: number, patch: Partial<Objective>) => setSuggestion((s) => s && { ...s, objectives: s.objectives.map((o, j) => j === i ? { ...o, ...patch, source: "user" } : o) });
  const saveSuggestion = () => suggestion && persist(suggestion.objectives.map((o) => o.metric === "hike_readiness" ? { ...o, target: Math.min(95, Math.max(1, o.target)) } : o));

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button className="lime-button"><Plus /> Add goal</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Add a goal</DialogTitle><DialogDescription>Stride plans your weeks and forecasts progress toward it.</DialogDescription></DialogHeader>
      <div className="grid gap-2"><Label htmlFor="goal-text">Describe your goal</Label><Input id="goal-text" className="min-h-11" maxLength={300} value={goalText} onChange={(event) => setGoalText(event.target.value)} placeholder="20 strict dips by spring" /></div>
      <div className="grid gap-2"><Label htmlFor="goal-text-date">Goal date (optional)</Label><Input id="goal-text-date" className="min-h-11" type="date" value={goalDate} onChange={(event) => setGoalDate(event.target.value)} /></div>
      <p className="form-note">Common goals match a built-in template. Others are sent to Gemini, which Stride limits to a few calls a day. Check every field before you save.</p>
      <label className="check-row"><Checkbox checked={consent} onCheckedChange={(value) => setConsent(value === true)} /> I consent to send this goal text and date to Google Gemini if it matches no template.</label>
      <FreeTierNote />
      <Button variant="outline" className="min-h-11" disabled={!goalText.trim() || suggesting || saving} onClick={() => void suggest()}>{suggesting ? <LoaderCircle className="animate-spin" /> : <Sparkles />} Suggest</Button>
      {suggestError && <p className="inline-error" role="alert">{suggestError} You can still choose a template below.</p>}
      {suggestion && <div className="preview-box">
        <p className="eyebrow">{suggestion.source === "ai" ? "Gemini suggestion · AI inference" : "Template"}{callsLeft !== null && ` · Calls left today: ${callsLeft}`}</p>
        {suggestion.objectives.map((o, i) => <div key={i} className="grid gap-3" role="group" aria-label={o.label}>
          <strong>{o.label}</strong>
          <div className="grid gap-2"><Label htmlFor={`suggest-metric-${i}`}>Metric</Label><Select value={o.metric} onValueChange={(next) => edit(i, { metric: next as Metric })}><SelectTrigger id={`suggest-metric-${i}`} className="min-h-11 w-full"><SelectValue /></SelectTrigger><SelectContent>{metrics.map((metric) => <SelectItem key={metric} value={metric}>{METRICS[metric][0]}</SelectItem>)}</SelectContent></Select></div>
          {(o.metric !== "race_time" || !o.targetIsDefault) && <div className="grid gap-2"><Label htmlFor={`suggest-target-${i}`}>{METRICS[o.metric][1]}</Label><Input id={`suggest-target-${i}`} className="min-h-11" type="number" min="1" max={o.metric === "hike_readiness" ? "95" : undefined} value={Number.isNaN(o.target) ? "" : o.target} onChange={(event) => edit(i, { target: event.target.value === "" ? NaN : Number(event.target.value), targetIsDefault: undefined })} /></div>}
          <div className="grid gap-2"><Label htmlFor={`suggest-date-${i}`}>Date</Label><Input id={`suggest-date-${i}`} className="min-h-11" type="date" value={o.date?.slice(0, 10) ?? ""} onChange={(event) => edit(i, { date: event.target.value ? `${event.target.value}T00:00:00.000Z` : null })} /></div>
          {needsExercise(o.metric) && <div className="grid gap-2"><Label htmlFor={`suggest-exercise-${i}`}>Exercise</Label><Input id={`suggest-exercise-${i}`} className="min-h-11" maxLength={60} value={o.exercise ?? ""} onChange={(event) => edit(i, { exercise: event.target.value })} /></div>}
          {o.metric === "race_time" && !o.distanceMeters && <p className="inline-error">A race needs a distance. Choose a race template below instead.</p>}
        </div>)}
        {suggestion.objectives.some((o) => o.fallbackId) && <p className="form-note">The half marathon is saved as the fallback. Eight weeks out, Stride switches to it if the marathon build looks out of reach.</p>}
        <Button className="lime-button" disabled={saving || !suggestion.objectives.every(ready)} onClick={() => void saveSuggestion()}><Check /> Save suggestion</Button>
      </div>}
      <p className="eyebrow">Or choose a template</p>
      <div className="grid gap-2"><Label htmlFor="goal-type">Goal type</Label><Select value={template} onValueChange={(next) => { setTemplate(next as Template); setTarget(""); }}><SelectTrigger id="goal-type" className="min-h-11 w-full"><SelectValue placeholder="Choose a goal" /></SelectTrigger><SelectContent>{OPTIONS.map(([key, name]) => <SelectItem key={key} value={key}>{name}</SelectItem>)}</SelectContent></Select></div>
      <div className="grid gap-2"><Label htmlFor="goal-name">Goal name</Label><Input id="goal-name" className="min-h-11" maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Vancouver Half" /></div>
      <div className="grid gap-2"><Label htmlFor="goal-date">Goal date</Label><Input id="goal-date" className="min-h-11" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div>
      {targetLabel && <div className="grid gap-2"><Label htmlFor="goal-target">{targetLabel}</Label><Input id="goal-target" className="min-h-11" type="number" min="1" max={template === "summit_hike" ? "95" : undefined} value={target} onChange={(event) => setTarget(event.target.value)} placeholder="Leave blank for the default" /></div>}
      {template === "marathon" && <p className="form-note">A half marathon on the same date is saved as the fallback. Eight weeks out, Stride switches to it if the marathon build looks out of reach.</p>}
      {template && !targetLabel && <p className="form-note">No target time needed: the forecast shows your chance of being race-ready and a predicted finish time.</p>}
      <DialogFooter><Button className="lime-button" disabled={!template || !label.trim() || invalidTarget || saving} onClick={() => void save()}><Check /> Save goal</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
