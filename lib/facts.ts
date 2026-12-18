// Browser-safe: the client engine imports this, so it must not pull in lib/coach.ts (which uses node:crypto).
import type { ProfileFact } from "./journal.ts";

export function currentVerifiedFacts(facts: ProfileFact[]): ProfileFact[] {
  const superseded = new Set(facts.map((fact) => fact.supersedesId).filter((id): id is string => id !== null));
  return facts
    .filter((fact) => fact.verification === "user_confirmed" && fact.provenance.kind !== "ai_inferred" && fact.provenance.source !== "ai" && !superseded.has(fact.id))
    .sort((left, right) => left.field.localeCompare(right.field) || right.occurredAt.localeCompare(left.occurredAt));
}
