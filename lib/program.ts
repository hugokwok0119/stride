import type { PlanVersion } from './journal.ts';

export function latestProgram(plans: PlanVersion[], strengthOnly = false): PlanVersion | null {
  const latest = new Map<string, PlanVersion>();
  for (const plan of plans) {
    const previous = latest.get(plan.planId);
    if (!previous || plan.version > previous.version) latest.set(plan.planId, plan);
  }
  return [...latest.values()]
    .filter(plan => !strengthOnly || plan.prescription.exercises.some(exercise => exercise.sets.length > 0))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))[0] ?? null;
}
