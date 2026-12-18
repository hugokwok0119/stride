import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCoachContext, contextApproval, verifyContextApproval } from '../lib/coach.ts';
import type { JournalBootstrap } from '../lib/journal.ts';

test('coach consent is bound to the preview snapshot and rejects changed disclosure', async () => {
  const source: JournalBootstrap = { ownerScope: 'owner', profileFacts: [], plans: [], sessions: [], symptoms: [], proposals: [] };
  const now = new Date();
  const preview = buildCoachContext(source, { idKey: 'test-key', now });
  const approval = await contextApproval(preview);
  assert.equal(approval.contextAsOf, now.toISOString());
  await verifyContextApproval(buildCoachContext(source, { idKey: 'test-key', now }), approval.contextDigest);
  const changed = { ...preview, recentWorkouts: [{ id: 'new-record' }] } as unknown as typeof preview;
  await assert.rejects(verifyContextApproval(changed, approval.contextDigest), /changed/);
});

test('logging one exercise does not hide comparable history for unlogged prescribed exercises', () => {
  const now = new Date();
  const source = { ownerScope: 'owner', profileFacts: [], plans: [], symptoms: [], proposals: [], sessions: [
    { id: 'today', status: 'in_progress', createdAt: now.toISOString(), startedAt: now.toISOString(), planVersionId: null,
      originalPrescription: { exercises: [{ id: 'squat', name: 'Squat' }, { id: 'bench', name: 'Bench' }], intervals: [] }, revisions: [],
      actualSets: [{ id: 'today-squat', exerciseId: 'squat', equipment: 'barbell' }], actualIntervals: [] },
    { id: 'older-bench', status: 'completed', createdAt: new Date(now.getTime() - 100 * 86400000).toISOString(), completedAt: new Date(now.getTime() - 100 * 86400000).toISOString(),
      originalPrescription: { exercises: [{ id: 'old-bench-id', name: 'Bench' }], intervals: [] }, revisions: [],
      actualSets: [{ id: 'old-set', exerciseId: 'old-bench-id', equipment: 'barbell' }], actualIntervals: [] },
  ] } as unknown as JournalBootstrap;
  const context = buildCoachContext(source, { idKey: 'test-key', now, sessionId: 'today' });
  assert.deepEqual(context.olderComparables.map(s => s.id), ['older-bench']);
});
