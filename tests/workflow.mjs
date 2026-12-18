import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// This deliberately exercises only a running local preview. It never deletes data.
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Workflow fixtures are local-only');
const id = () => randomUUID();
const now = new Date().toISOString();
const provenance = { source: 'user', kind: 'user_reported', sourceName: 'Local workflow test', externalId: null, recordedAt: now };
const unauthenticated = await fetch(`${base}/api/journal`);
assert.equal(unauthenticated.status, 401, 'Anonymous journal access is denied');
const signIn = await fetch(`${base}/signin-with-chatgpt?return_to=/`, { redirect: 'manual' });
const cookie = signIn.headers.get('set-cookie')?.split(';')[0];
assert.ok(cookie, 'Local preview sign-in provides a cookie');
const headers = { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' };
async function get(path = '/api/journal') {
  const response = await fetch(`${base}${path}`, { headers });
  assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`);
  return response.json();
}
async function post(payload, expected = 200, path = '/api/journal') {
  const response = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
  const body = await response.json();
  assert.equal(response.status, expected, `${payload.action || path}: ${JSON.stringify(body)}`);
  return body;
}
const initial = await get();
assert.ok(initial.ownerScope);
const foreignOrigin = await fetch(`${base}/api/journal`, {
  method: 'POST', headers: { ...headers, Origin: 'https://attacker.invalid' },
  body: JSON.stringify({ action: 'deleteAll', mutationId: id(), confirmation: 'DELETE MY JOURNAL' }),
});
assert.equal(foreignOrigin.status, 403, 'Cross-origin writes are denied before processing');

const factId = id();
const fact = { id: factId, field: `Workflow goal ${factId}`, value: 'Consistent logging', originalValue: 'Consistent logging', normalizedValue: 'Consistent logging', originalUnit: null, normalizedUnit: null, occurredAt: now, timezone: 'America/Vancouver', provenance, verification: 'user_confirmed', supersedesId: null };
await post({ action: 'saveProfileFact', mutationId: id(), fact });
const correctionId = id();
await post({ action: 'saveProfileFact', mutationId: id(), fact: { ...fact, id: correctionId, value: 'Accurate logging', originalValue: 'Accurate logging', normalizedValue: 'Accurate logging', supersedesId: factId } });
let journal = await get();
assert.equal(journal.profileFacts.find(f => f.id === factId).value, 'Consistent logging');
assert.equal(journal.profileFacts.find(f => f.id === correctionId).supersedesId, factId);

const exerciseId = id();
const intervalId = id();
const prescription = { exercises: [{ id: exerciseId, name: 'Workflow row', notes: 'Test fixture', sets: [{ reps: 8, weight: 20, weightUnit: 'kg', durationSeconds: null, distanceMeters: null, restSeconds: 60 }] }], intervals: [{ id: intervalId, label: 'Workflow walk', rounds: 1, workSeconds: 60, restSeconds: null, distanceMeters: null }] };
const planId = id();
const planVersionId = id();
await post({ action: 'savePlanVersion', mutationId: id(), plan: { id: planVersionId, planId, version: 1, name: 'Workflow plan', prescription } });
const sessionId = id();
await post({ action: 'createSession', mutationId: id(), session: { id: sessionId, title: `Workflow ${sessionId.slice(0, 8)}`, status: 'in_progress', version: 1, planVersionId, scheduledAt: now, startedAt: now, completedAt: null, timezone: 'America/Vancouver', provenance, originalPrescription: prescription } });
const revised = structuredClone(prescription);
revised.exercises[0].sets[0].reps = 6;
await post({ action: 'reviseSession', mutationId: id(), sessionId, expectedVersion: 1, reason: 'Technique declined', prescription: revised });
await post({ action: 'reviseSession', mutationId: id(), sessionId, expectedVersion: 1, reason: 'Stale update', prescription }, 409);

const set = { id: id(), sessionId, exerciseId, setNumber: 1, reps: 6, weight: 20, weightUnit: 'kg', durationSeconds: null, distanceMeters: null, rpe: 7, notes: null, occurredAt: now, timezone: 'America/Vancouver', provenance, equipment: 'Dumbbell', loadBasis: 'per_hand', heartRateBpm: null, heartRateZoneVersion: null, rpeScale: '0-10' };
const setAction = { action: 'logSet', mutationId: id(), set };
await post(setAction);
await post(setAction);
await post({ ...setAction, set: { ...set, reps: 99 } }, 409);
await post({ action: 'logInterval', mutationId: id(), interval: { id: id(), sessionId, intervalId, round: 1, durationSeconds: 60, distanceMeters: null, completed: true, notes: null, occurredAt: now, timezone: 'America/Vancouver', provenance, equipment: null, movingSeconds: 55, elapsedSeconds: 60, device: 'watch', heartRateBpm: null, heartRateZoneVersion: null } });
journal = await get();
let session = journal.sessions.find(s => s.id === sessionId);
assert.deepEqual(session.originalPrescription, prescription, 'Original prescription remains unchanged');
assert.equal(session.revisions[0].prescription.exercises[0].sets[0].reps, 6);
assert.equal(session.actualSets.filter(s => s.id === set.id).length, 1, 'Retry writes one set');
assert.equal(session.actualIntervals[0].distanceMeters, null, 'Missing distance remains null');
await post({ action: 'completeSession', mutationId: id(), sessionId, expectedVersion: session.version, completedAt: now });
journal = await get();
session = journal.sessions.find(s => s.id === sessionId);
assert.equal(session.status, 'completed');
const correctedSetId = id();
await post({ action: 'logSet', mutationId: id(), set: { ...set, id: correctedSetId, reps: 5, supersedesId: set.id } });
journal = await get();
session = journal.sessions.find(s => s.id === sessionId);
assert.equal(session.actualSets.find(s => s.id === set.id).reps, 6, 'Correction preserves original actual');
assert.equal(session.actualSets.find(s => s.id === correctedSetId).supersedesId, set.id);

const symptomId = id();
const old = new Date(Date.now() - 70 * 86400000).toISOString();
await post({ action: 'recordSymptom', mutationId: id(), symptomId, name: 'Workflow unresolved discomfort', provenance, event: { id: id(), symptomId, kind: 'opened', severity: 2, notes: 'Old unresolved test symptom', occurredAt: old, timezone: 'America/Vancouver' } });
const contextResponse = await get(`/api/coach?sessionId=${sessionId}`);
for (const secret of [symptomId, 'Workflow unresolved discomfort', 'Old unresolved test symptom']) assert.equal(JSON.stringify(contextResponse.context).includes(secret), false, 'Symptoms stay out of the coach context');
await post({ message: 'Summarize training', sessionId, consent: false }, 400, '/api/coach');
if (!contextResponse.configured) await post({ message: 'Summarize training', sessionId, consent: true, contextDigest: contextResponse.contextDigest, contextAsOf: contextResponse.contextAsOf }, 503, '/api/coach');
await post({ action: 'recordSymptom', mutationId: id(), symptomId, name: 'Workflow unresolved discomfort', provenance, event: { id: id(), symptomId, kind: 'resolved', severity: null, notes: 'Test complete', occurredAt: now, timezone: 'America/Vancouver' } });
const archive = await get('/api/journal?export=json');
assert.equal(archive.schemaVersion, 1);
assert.ok(archive.sessions.some(s => s.id === sessionId));
const csv = await fetch(`${base}/api/journal?export=csv`, { headers });
assert.equal(csv.status, 200);
assert.match(csv.headers.get('content-type') || '', /csv/);
assert.ok((await csv.text()).includes(sessionId));
const preview = await post({ action: 'previewRestore', mutationId: id(), archive });
assert.ok(preview.result.previewId);
assert.ok(preview.result.issues.some(issue => issue.message.includes('empty journal')));
await post({ action: 'commitRestore', mutationId: id(), previewId: preview.result.previewId }, 409);
const importedFact = { ...archive.profileFacts.find(f => f.id === factId), id: id(), field: 'Imported workflow goal', supersedesId: null, provenance: { ...provenance, source: 'import', sourceName: 'Workflow JSON', externalId: id() } };
const importArchive = { schemaVersion: 1, exportedAt: now, profileFacts: [importedFact], plans: [], sessions: [], symptoms: [], proposals: [], coachResponses: [] };
const importPreview = await post({ action: 'previewImport', mutationId: id(), archive: importArchive });
await post({ action: 'commitImport', mutationId: id(), previewId: importPreview.result.previewId });
const duplicatePreview = await post({ action: 'previewImport', mutationId: id(), archive: importArchive });
assert.equal(duplicatePreview.result.duplicateExternalIds.length, 1);
await post({ action: 'commitImport', mutationId: id(), previewId: duplicatePreview.result.previewId });
journal = await get();
assert.equal(journal.profileFacts.filter(f => f.id === importedFact.id).length, 1);
console.log('PASS: authentication, cross-origin protection, profile/actual corrections, immutable plan/session revisions, stale writes, idempotent logging, intervals, completion, symptoms kept out of the coach context, AI consent/unavailable, JSON/CSV export, restore rejection, manual import and duplicate prevention');
