import type { IsoDateTime, ProfileFact } from "../journal.ts";
import { currentVerifiedFacts } from "../facts.ts";
import { hardSetTarget } from "./calisthenics.ts";

export type Metric = "race_time" | "hike_readiness" | "max_reps" | "hold_seconds" | "weekly_hard_sets";
export const metrics: Metric[] = ["race_time", "hike_readiness", "max_reps", "hold_seconds", "weekly_hard_sets"];

export interface Objective {
  id: string;
  label: string;
  metric: Metric;
  target: number;
  date: IsoDateTime | null;
  distanceMeters?: number;
  exercise?: string;
  fallbackId?: string;
  /** True when a template filled in its default target because the caller gave none. */
  targetIsDefault?: boolean;
  source: "template" | "ai" | "user";
}

type TemplateKey = "marathon" | "half_marathon" | "summit_hike" | "max_reps" | "skill_hold" | "strength_volume";
type TemplateInput = { label: string; date: IsoDateTime | null; target?: number; exercise?: string };

const base = (key: TemplateKey, input: TemplateInput, metric: Metric, target: number) =>
  ({ id: `${key}:${input.label}`, label: input.label, metric, target: input.target ?? target, date: input.date, source: "template" as const, ...(input.target === undefined ? { targetIsDefault: true } : {}) });

/**
 * Default targets when the form leaves one blank: race times in seconds, readiness out of 100, reps, seconds, sets a week.
 * Readiness is capped at 100, so its default is 80 (ruling R33): a chance of reaching 100 would only measure the cap.
 */
export const TEMPLATES: Record<TemplateKey, (input: TemplateInput) => Objective> = {
  marathon: (input) => ({ ...base("marathon", input, "race_time", 4.5 * 3600), distanceMeters: 42195 }),
  half_marathon: (input) => ({ ...base("half_marathon", input, "race_time", 2.25 * 3600), distanceMeters: 21097.5 }),
  summit_hike: (input) => base("summit_hike", input, "hike_readiness", 80),
  max_reps: (input) => ({ ...base("max_reps", input, "max_reps", 10), exercise: input.exercise ?? "pull-up" }),
  skill_hold: (input) => ({ ...base("skill_hold", input, "hold_seconds", 30), exercise: input.exercise ?? "handstand" }),
  strength_volume: (input) => base("strength_volume", input, "weekly_hard_sets", hardSetTarget.min),
};

/** A marathon whose `fallbackId` names the half marathon returned with it; save both. */
export function marathonWithFallback(input: { label: string; date: IsoDateTime | null }): [Objective, Objective] {
  const half = TEMPLATES.half_marathon({ ...input, label: `Half marathon (fallback for ${input.label})` });
  return [{ ...TEMPLATES.marathon(input), fallbackId: half.id }, half];
}

/**
 * Current objectives: user-confirmed, not AI-sourced facts not superseded by another fact, the latest per objective id,
 * values that are not valid JSON or lack an id, a known metric or a finite target skipped.
 */
export function readObjectives(facts: ProfileFact[]): Objective[] {
  const byId = new Map<string, Objective>();
  for (const fact of currentVerifiedFacts(facts).filter((fact) => fact.field === "objective" && typeof fact.value === "string")
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))) {
    try {
      const objective = JSON.parse(fact.value as string) as Objective;
      if (typeof objective?.id === "string" && metrics.includes(objective.metric) && Number.isFinite(objective.target)) byId.set(objective.id, objective);
    } catch {
      // Invalid JSON is not an objective.
    }
  }
  return [...byId.values()];
}

/** Fact for the `saveProfileFact` action; set `supersedesId` on the result to replace an earlier objective fact. */
export function objectiveFact(o: Objective, now: IsoDateTime): Omit<ProfileFact, "createdAt"> {
  const value = JSON.stringify(o);
  return {
    id: `objective:${o.id}:${now}`, field: "objective", value, originalValue: value, normalizedValue: value,
    originalUnit: null, normalizedUnit: null, occurredAt: now, timezone: "UTC",
    provenance: { source: "user", kind: "user_reported", sourceName: null, externalId: null, recordedAt: now },
    verification: "user_confirmed", supersedesId: null,
  };
}
