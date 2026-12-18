import assert from 'node:assert/strict';
import test from 'node:test';
import { journalToCsv } from '../lib/export.ts';
import type { JournalBootstrap } from '../lib/journal.ts';

test('CSV includes original, revised and actual records with source and null-preserving metrics', () => {
  const journal = { ownerScope: 'private', profileFacts: [], plans: [], symptoms: [], proposals: [], sessions: [{
    id: 'session', title: '=unsafe()', status: 'completed', version: 2, timezone: 'America/Vancouver',
    provenance: { source: 'user', kind: 'user_reported', sourceName: 'Watch', externalId: 'external', recordedAt: '2026-09-16T00:00:00Z' },
    originalPrescription: { exercises: [], intervals: [] },
    revisions: [{ id: 'rev', version: 2, prescription: { exercises: [], intervals: [] }, createdAt: '2026-09-16T00:00:00Z' }],
    actualSets: [{ id: 'set', sessionId: 'session', exerciseId: 'row', setNumber: 1, reps: 6, weight: 100, weightUnit: 'lb', rpe: null, heartRateBpm: null, loadBasis: 'per_hand', notes: 'comma, quote" newline\n', occurredAt: '2026-09-16T00:00:00Z' }],
    actualIntervals: [{ id: 'interval', sessionId: 'session', intervalId: 'run', round: 1, durationSeconds: 60, movingSeconds: 55, elapsedSeconds: 60, distanceMeters: null, completed: true, device: 'watch', occurredAt: '2026-09-16T00:00:00Z' }],
  }] } as unknown as JournalBootstrap;
  const csv = journalToCsv(journal);
  assert.ok(csv.includes('"actualSet","set","session"'));
  assert.ok(csv.includes('"actualInterval","interval","session"'));
  assert.ok(csv.includes('"revision","rev","session"'));
  assert.ok(csv.includes('"45.359237"'), 'Converted weight appears separately from raw load');
  assert.ok(csv.includes('"per_hand"'));
  assert.ok(csv.includes('"\'=unsafe()"'), 'Formula-like text is escaped');
  assert.ok(csv.includes('"Watch"'), 'Source label is preserved');
  assert.ok(csv.includes('comma, quote"" newline\n'), 'Quoted CSV preserves original notes');
  assert.ok(csv.includes('"heartRateBpm"'), 'Missing heart rate has its own column');
});
