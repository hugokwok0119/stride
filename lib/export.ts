import type { JournalBootstrap, Provenance } from './journal.ts';
import { normalizeWeight } from './validation.ts';

const columns = ['recordType', 'id', 'parentId', 'occurredAt', 'timezone', 'name', 'status', 'value', 'originalValue', 'originalUnit', 'normalizedValue', 'normalizedUnit', 'reps', 'weight', 'weightUnit', 'normalizedWeightKg', 'loadBasis', 'equipment', 'durationSeconds', 'movingSeconds', 'elapsedSeconds', 'distanceMeters', 'rpe', 'rpeScale', 'heartRateBpm', 'heartRateZoneVersion', 'device', 'source', 'sourceName', 'externalId', 'provenance', 'verification', 'supersedesId', 'notes', 'details'];

function cell(value: unknown): string {
  let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function sourceFields(source?: Provenance) {
  return { source: source?.source, sourceName: source?.sourceName, externalId: source?.externalId, provenance: source?.kind };
}

export function journalToCsv(journal: JournalBootstrap): string {
  const rows: Record<string, unknown>[] = [];
  for (const fact of journal.profileFacts) rows.push({ ...fact, ...sourceFields(fact.provenance), recordType: 'profileFact', name: fact.field });
  for (const plan of journal.plans) rows.push({ recordType: 'planVersion', id: plan.id, parentId: plan.planId, name: plan.name, occurredAt: plan.createdAt, details: plan });
  for (const session of journal.sessions) {
    rows.push({ recordType: 'session', id: session.id, occurredAt: session.startedAt ?? session.scheduledAt, timezone: session.timezone, name: session.title, status: session.status, ...sourceFields(session.provenance), details: session.originalPrescription });
    for (const revision of session.revisions) rows.push({ recordType: 'revision', id: revision.id, parentId: session.id, occurredAt: revision.createdAt, timezone: session.timezone, notes: revision.reason, details: revision.prescription });
    for (const set of session.actualSets) rows.push({ ...set, ...sourceFields(set.provenance ?? session.provenance), recordType: 'actualSet', parentId: session.id, timezone: set.timezone ?? session.timezone, name: set.exerciseId, normalizedWeightKg: normalizeWeight(set.weight, set.weightUnit), details: { setNumber: set.setNumber } });
    for (const interval of session.actualIntervals) rows.push({ ...interval, ...sourceFields(interval.provenance ?? session.provenance), recordType: 'actualInterval', parentId: session.id, timezone: interval.timezone ?? session.timezone, name: interval.intervalId, status: interval.completed ? 'completed' : 'incomplete', details: { round: interval.round } });
  }
  for (const symptom of journal.symptoms) {
    rows.push({ recordType: 'symptom', id: symptom.id, name: symptom.name, status: symptom.status, occurredAt: symptom.openedAt, ...sourceFields(symptom.provenance) });
    for (const event of symptom.events) rows.push({ ...event, recordType: 'symptomEvent', parentId: symptom.id, name: symptom.name, status: event.kind, value: event.severity, ...sourceFields(symptom.provenance) });
  }
  for (const proposal of journal.proposals) rows.push({ recordType: 'proposal', id: proposal.id, parentId: proposal.planVersionId, occurredAt: proposal.createdAt, status: proposal.status, provenance: 'ai_inferred', notes: proposal.rationale, details: proposal });
  return `${[columns.map(cell).join(','), ...rows.map(row => columns.map(column => cell(row[column])).join(','))].join('\n')}\n`;
}
