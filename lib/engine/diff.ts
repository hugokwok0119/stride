import { type PlannedSession, weekIndex } from "./planner.ts";

export interface PlanChange {
  type: "added" | "removed" | "moved" | "easier" | "harder" | "updated";
  before: PlannedSession | null;
  after: PlannedSession | null;
  reason: string;
}

// More than 5% apart; a missing distance never differs.
const differs = (a: number | null, b: number | null) => a !== null && b !== null && Math.abs(a - b) > 0.05 * b;
// Pinned sessions match each other whatever their kind, so a new approved program is one change per session.
const key = (s: PlannedSession) => `${weekIndex(s.date)}:${s.pinned ? "pinned" : s.kind}`;

/**
 * Sessions match by kind within the same Monday-start week: same-day pairs first, then the rest in date order. A pinned
 * session is never easier or harder; it is updated only when the approved program version changed.
 */
export function diffPlans(before: PlannedSession[], after: PlannedSession[]): PlanChange[] {
  const changes: PlanChange[] = [];
  for (const k of new Set([...before, ...after].map(key))) {
    const unmatched = before.filter((s) => key(s) === k).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const pairs: [PlannedSession, PlannedSession][] = [];
    const rest: PlannedSession[] = [];
    for (const s of after.filter((s) => key(s) === k).sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
      const i = unmatched.findIndex((b) => b.date === s.date);
      if (i >= 0) pairs.push([unmatched.splice(i, 1)[0], s]);
      else rest.push(s);
    }
    rest.forEach((s, i) => (unmatched[i] ? pairs.push([unmatched[i], s]) : changes.push({ type: "added", before: null, after: s, reason: s.reason })));
    for (const s of unmatched.slice(rest.length)) changes.push({ type: "removed", before: s, after: null, reason: "No longer in this week's plan." });
    for (const [b, a] of pairs) {
      if (a.pinned && a.planVersionId !== b.planVersionId) changes.push({ type: "updated", before: b, after: a, reason: "updated by your approval" });
      else if (b.date !== a.date) changes.push({ type: "moved", before: b, after: a, reason: a.reason });
      else if (!a.pinned && (differs(a.minutes, b.minutes) || differs(a.distanceKm, b.distanceKm))) {
        const harder = differs(a.minutes, b.minutes) ? a.minutes > b.minutes : a.distanceKm! > b.distanceKm!;
        changes.push({ type: harder ? "harder" : "easier", before: b, after: a, reason: a.reason });
      }
    }
  }
  const date = (c: PlanChange) => Date.parse((c.after ?? c.before)!.date);
  return changes.sort((a, b) => date(a) - date(b));
}
