import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5188';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Browser QA is local-only');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const createdSessions = new Set();
const createdFacts = new Set();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => {
  if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/journal') {
    const action = request.postDataJSON();
    if (action?.action === 'saveProfileFact') createdFacts.add(action.fact.id);
  }
});
const now = new Date().toISOString();
const provenance = { source: 'user', kind: 'user_reported', sourceName: 'Journal edit QA', externalId: null, recordedAt: now };
const journal = async () => (await page.request.get(`${base}/api/journal`)).json();
const post = async action => {
  const response = await page.request.post(`${base}/api/journal`, { headers: { Origin: base }, data: { mutationId: crypto.randomUUID(), ...action } });
  assert.equal(response.status(), 200, await response.text());
  const body = await response.json();
  assert.equal(body.ok, true, JSON.stringify(body));
  return body.result;
};
const nav = async name => {
  await page.waitForLoadState('networkidle');
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name, exact: true }).click();
  await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
};
const chooseField = async name => {
  await page.getByRole('combobox', { name: 'Profile detail', exact: true }).click();
  const option = page.getByRole('option', { name, exact: true });
  await option.click();
  await option.waitFor({ state: 'detached' });
};
const confirmDelete = async (trigger, title, cancel = false) => {
  await trigger.click();
  const dialog = page.getByRole('alertdialog', { name: title, exact: true });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: cancel ? 'Cancel' : 'Delete', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
};
try {
  await page.goto(`${base}/signin-with-chatgpt?return_to=/`);
  await page.waitForLoadState('networkidle');
  // These mutations require an explicit disposable server; hostname alone cannot distinguish personal data.
  assert.equal(process.env.JOURNAL_QA_DISPOSABLE, '1', 'Set JOURNAL_QA_DISPOSABLE=1 only for a disposable QA database');
  const initial = await journal();
  assert.equal(initial.sessions.length + initial.profileFacts.length + initial.plans.length + initial.symptoms.length, 0, 'Focused QA requires an empty disposable journal');
  await nav('Profile');
  await page.getByRole('heading', { name: 'Add profile detail', exact: true }).waitFor({ timeout: 8000 });
  await page.getByText('Save details the coach and training plan can use. Choose a detail to see the right value and units.', { exact: true }).waitFor();
  await chooseField('Training background');
  await page.getByLabel('Training background', { exact: true }).fill('Three years of climbing');
  assert.equal(await page.getByLabel('Unit (optional)', { exact: true }).count(), 0, 'Text details have no unrelated unit control');
  await chooseField('Resting heart rate');
  assert.equal(await page.getByLabel('Resting heart rate (bpm)', { exact: true }).inputValue(), '', 'Switching field clears the previous value');
  assert.equal(await page.getByLabel('Resting heart rate (bpm)', { exact: true }).getAttribute('type'), 'number');
  await page.getByLabel('Resting heart rate (bpm)', { exact: true }).fill('55');
  let failSave = true;
  await page.route('**/api/journal', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'saveProfileFact' && failSave) {
      failSave = false;
      await route.fetch(); // The write succeeded, but its response was lost.
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST', message: 'Profile save interrupted' } } });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save detail', exact: true }).click();
  await page.getByText('Profile save interrupted', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Resting heart rate (bpm)', { exact: true }).inputValue(), '55', 'Failed save retains inputs');
  await page.getByRole('button', { name: 'Save detail', exact: true }).click();
  await page.getByText('Profile detail saved.', { exact: true }).waitFor();
  assert.equal((await journal()).profileFacts.length, 1, 'Retry after a lost response saves exactly one fact');
  let fact = (await journal()).profileFacts.find(fact => fact.field === 'hr_rest');
  createdFacts.add(fact.id);
  let row = page.locator('.fact-list > div', { hasText: 'Resting heart rate' });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Resting heart rate (bpm)', { exact: true }).fill('57');
  await page.getByRole('button', { name: 'Cancel edit', exact: true }).click();
  assert.equal(await page.getByRole('heading', { name: 'Edit profile detail' }).count(), 0);
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Resting heart rate (bpm)', { exact: true }).fill('56');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByText('Profile detail saved.', { exact: true }).waitFor();
  fact = (await journal()).profileFacts.find(item => item.supersedesId === fact.id);
  createdFacts.add(fact.id);
  await confirmDelete(row.getByRole('button', { name: 'Delete', exact: true }), 'Delete Resting heart rate?', true);
  await row.waitFor();
  let failDelete = true;
  await page.route('**/api/journal', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'deleteProfileFact' && failDelete) {
      failDelete = false;
      await route.fetch(); // The deletion succeeded, but its response was lost.
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST', message: 'Deletion interrupted' } } });
    }
    await route.fallback();
  });
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  let dialog = page.getByRole('alertdialog', { name: 'Delete Resting heart rate?', exact: true });
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByText('The entry could not be deleted. Try again.', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.reload(); await nav('Profile');
  assert.equal((await journal()).profileFacts.length, 0, 'Deleting edited fact removes history after reload');
  await chooseField('Name');
  await page.getByLabel('Name', { exact: true }).fill('Mina');
  let loseNameReply = true;
  await page.route('**/api/journal', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON()?.fact?.field === 'name' && loseNameReply) {
      loseNameReply = false;
      await route.fetch();
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST', message: 'Name response lost' } } });
    }
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Save detail', exact: true }).click();
  await page.getByText('Name response lost', { exact: true }).waitFor();
  await page.getByLabel('Name', { exact: true }).fill('Mina changed');
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.request().postDataJSON()?.fact?.field === 'name'),
    page.getByRole('button', { name: 'Save detail', exact: true }).click(),
  ]);
  const names = (await journal()).profileFacts.filter(fact => fact.field === 'name');
  assert.equal(names.length, 1, 'Changed input after a lost reply cannot create a duplicate profile detail');
  await page.getByText('This profile detail may already be saved. Reload your journal before editing it again.', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Mina changed', 'Unresolved changed input is retained');
  await post({ action: 'deleteProfileFact', factId: names[0].id });
  await page.reload(); await nav('Profile');
  await chooseField('Constraints');
  await page.getByLabel('Constraints', { exact: true }).fill('[left shoulder] avoid overhead');
  await page.getByRole('button', { name: 'Save detail', exact: true }).click();
  await page.getByText('Profile detail saved.', { exact: true }).waitFor();
  const constraintRow = page.locator('.fact-list > div', { hasText: '[left shoulder] avoid overhead' });
  assert.equal(await constraintRow.getByRole('button', { name: 'Edit', exact: true }).count(), 1, 'Bracketed prose remains editable');
  await constraintRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const constraintRequests = [];
  let loseConstraintReply = true;
  await page.route('**/api/journal', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON()?.fact?.field === 'constraints') constraintRequests.push(route.request().postDataJSON());
    if (route.request().method() === 'POST' && route.request().postDataJSON()?.fact?.field === 'constraints' && loseConstraintReply) {
      loseConstraintReply = false;
      await route.fetch();
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST', message: 'Constraint response lost' } } });
    }
    await route.fallback();
  });
  await page.getByLabel('Constraints', { exact: true }).fill('[left shoulder] no presses');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByText('Constraint response lost', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel edit', exact: true }).click();
  await constraintRow.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Constraints', { exact: true }).fill('[left shoulder] use rows');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByText('the edited entry changed or was deleted; reload your journal', { exact: true }).waitFor();
  assert.notEqual(constraintRequests[0].fact.id, constraintRequests[1].fact.id, 'Cancel starts a fresh edit request');
  assert.equal((await journal()).profileFacts.filter(fact => fact.field === 'constraints').length, 2, 'Cancel and stale edit cannot create correction branches');
  const constraintFact = (await journal()).profileFacts.find(fact => fact.field === 'constraints');
  await post({ action: 'deleteProfileFact', factId: constraintFact.id });
  await page.reload(); await nav('Profile');
  await chooseField('Long-run day');
  await page.getByRole('combobox', { name: 'Long-run day', exact: true }).click();
  await page.getByRole('option', { name: 'Saturday', exact: true }).click();
  await chooseField('Preferred weight unit');
  await page.getByRole('combobox', { name: 'Preferred weight unit', exact: true }).click();
  await page.getByRole('option', { name: 'kg', exact: true }).click();
  await chooseField('Weekday session limit');
  assert.equal(await page.getByLabel('Weekday session limit (minutes)', { exact: true }).inputValue(), '');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.reload(); await nav('Profile'); await chooseField('Weekday session limit');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Profile has no overflow at ${width}px`);
    const controls = page.locator('.profile-form .form-grid .field-stack').filter({ has: page.locator('input,button[role="combobox"]') });
    const geometry = await page.locator('.profile-form .field-stack').evaluateAll(labels => labels.map(label => {
      const box = label.getBoundingClientRect();
      const control = label.querySelector('input,textarea,button[role="combobox"]').getBoundingClientRect();
      return { labelLeft: box.left, labelRight: box.right, controlLeft: control.left, controlRight: control.right };
    }));
    for (const bounds of geometry) {
      assert.ok(Math.abs(bounds.labelLeft - bounds.controlLeft) < 2, 'Controls start at their label track edge');
      assert.ok(Math.abs(bounds.labelRight - bounds.controlRight) < 2, 'Controls fill their label track');
    }
    const positions = await controls.evaluateAll(labels => labels.map(label => label.querySelector('input,button[role="combobox"]').getBoundingClientRect().top));
    if (width === 1440) assert.ok(Math.abs(positions[0] - positions[1]) < 2, 'First profile row controls align');
    await mkdir('outputs/qa', { recursive: true });
    await page.screenshot({ path: `outputs/qa/journal-profile-${width}.png`, fullPage: true });
  }
  const objective = { id: crypto.randomUUID(), label: 'Weekend pull-ups', metric: 'max_reps', target: 10, date: null, exercise: 'pull-up', source: 'user' };
  const objectiveId = crypto.randomUUID(); createdFacts.add(objectiveId);
  await post({ action: 'saveProfileFact', fact: { id: objectiveId, field: 'objective', value: JSON.stringify(objective), originalValue: JSON.stringify(objective), normalizedValue: JSON.stringify(objective), originalUnit: null, normalizedUnit: null, occurredAt: now, timezone: 'UTC', provenance, verification: 'user_confirmed', supersedesId: null } });
  await page.reload(); await nav('Profile');
  row = page.locator('.fact-list > div', { hasText: 'Weekend pull-ups' });
  assert.equal(await row.getByRole('button', { name: 'Edit', exact: true }).count(), 0, 'Structured goals have no scalar editor');
  await row.getByRole('button', { name: 'Manage in Forecast', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Forecast', exact: true }).waitFor();
  await nav('Profile');
  await confirmDelete(page.locator('.fact-list > div', { hasText: 'Weekend pull-ups' }).getByRole('button', { name: 'Delete', exact: true }), 'Delete objective?');
  const sessionId = crypto.randomUUID(); createdSessions.add(sessionId);
  const exerciseId = crypto.randomUUID(); const intervalId = crypto.randomUUID();
  const title = `Evening strength ${sessionId.slice(0, 6)}`;
  await post({ action: 'createSession', session: { id: sessionId, title, status: 'in_progress', version: 1, planVersionId: null, scheduledAt: now, startedAt: now, completedAt: null, timezone: 'UTC', provenance, originalPrescription: { exercises: [{ id: exerciseId, name: 'Dumbbell row', notes: null, sets: [] }], intervals: [{ id: intervalId, label: 'Easy run', rounds: 1, workSeconds: 60, restSeconds: null, distanceMeters: null }] } } });
  for (const setNumber of [1, 2]) await post({ action: 'logSet', set: { id: crypto.randomUUID(), sessionId, exerciseId, setNumber, reps: 8, weight: 12, weightUnit: 'kg', durationSeconds: null, distanceMeters: null, rpe: 7, notes: null, occurredAt: now } });
  await post({ action: 'logInterval', interval: { id: crypto.randomUUID(), sessionId, intervalId, round: 1, durationSeconds: 60, distanceMeters: 200, completed: true, notes: null, occurredAt: now } });
  await page.reload(); await nav('Plan');
  await page.getByRole('button', { name: `Continue ${title}`, exact: true }).click();
  await page.getByRole('tab', { name: 'Actual', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Correct', exact: true }).count(), 0);
  let actualRow = page.locator('.actual-list p').filter({ hasText: 'SET 1' });
  await actualRow.getByRole('button', { name: 'Edit', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Edit set 1', exact: true });
  await dialog.getByLabel('Reps', { exact: true }).fill('9');
  let loseSetReply = true;
  await page.route('**/api/journal', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'logSet' && loseSetReply) {
      loseSetReply = false;
      await route.fetch();
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'TEST', message: 'Set response lost' } } });
    }
    await route.fallback();
  });
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByText('Set response lost', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('Reps', { exact: true }).inputValue(), '9');
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await journal()).sessions.find(session => session.id === sessionId).actualSets.length, 3, 'Set edit retry creates one correction');
  await confirmDelete(actualRow.getByRole('button', { name: 'Delete', exact: true }), 'Delete set 1?');
  assert.equal(await actualRow.count(), 0);
  actualRow = page.locator('.actual-list p').filter({ hasText: 'ROUND 1' });
  await actualRow.getByRole('button', { name: 'Edit', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Edit interval round 1', exact: true });
  await dialog.getByLabel('Elapsed seconds', { exact: true }).fill('65');
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await confirmDelete(actualRow.getByRole('button', { name: 'Delete', exact: true }), 'Delete interval round 1?');
  await page.getByRole('tab', { name: 'Live plan', exact: true }).click();
  await page.getByRole('button', { name: 'Log set', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Dumbbell row · set 3', exact: true });
  await dialog.getByLabel('Reps', { exact: true }).fill('6');
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'logSet'),
    dialog.getByRole('button', { name: 'Save actual set', exact: true }).click(),
  ]);
  await page.waitForLoadState('networkidle');
  assert.ok((await journal()).sessions.find(session => session.id === sessionId).actualSets.some(set => set.setNumber === 3), 'Logging after a middle deletion uses the next free set number');
  await confirmDelete(page.getByRole('button', { name: 'Delete logged sets', exact: true }), 'Delete logged sets for Dumbbell row?');
  const saved = (await journal()).sessions.find(session => session.id === sessionId);
  assert.equal(saved.actualSets.length + saved.actualIntervals.length, 0);
  assert.equal(saved.originalPrescription.exercises.length, 1, 'Deleting logs preserves planned exercise');
  await page.getByRole('button', { name: 'Complete workout', exact: true }).click();
  await page.getByRole('button', { name: 'Close Today', exact: true }).click();
  const card = page.locator('.session-card', { hasText: title });
  if (await card.getByRole('button', { name: new RegExp(title) }).first().getAttribute('aria-expanded') === 'false') await card.getByRole('button').first().click();
  await confirmDelete(card.getByRole('button', { name: 'Delete workout', exact: true }), `Delete ${title}?`);
  await page.reload();
  assert.equal((await journal()).sessions.length, 0, 'Deleted workout stays absent after reload');
  const draftSessionId = crypto.randomUUID(); createdSessions.add(draftSessionId);
  const draftTitle = `Evening recovery ${draftSessionId.slice(0, 6)}`;
  await post({ action: 'createSession', session: { id: draftSessionId, title: draftTitle, status: 'in_progress', version: 1, planVersionId: null, scheduledAt: now, startedAt: now, completedAt: null, timezone: 'UTC', provenance, originalPrescription: { exercises: [{ id: exerciseId, name: 'Dumbbell row', notes: null, sets: [] }], intervals: [] } } });
  await page.reload(); await nav('Plan');
  await page.getByRole('button', { name: `Continue ${draftTitle}`, exact: true }).click();
  await page.getByRole('button', { name: 'Log set', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Dumbbell row · set 1', exact: true });
  await dialog.getByLabel('Reps', { exact: true }).fill('7');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const ownerScope = (await journal()).ownerScope;
  const draftKey = `stride:drafts:${encodeURIComponent(ownerScope)}:${encodeURIComponent(draftSessionId)}`;
  assert.ok(await page.evaluate(key => localStorage.getItem(key), draftKey), 'Unsubmitted entry has a recovery draft');
  const unrelatedDraftKey = `stride:drafts:${encodeURIComponent(ownerScope)}:unrelated-test-sentinel`;
  await page.evaluate(key => localStorage.setItem(key, '[]'), unrelatedDraftKey);
  await confirmDelete(page.getByRole('button', { name: 'Delete workout', exact: true }), `Delete ${draftTitle}?`);
  await page.getByRole('button', { name: 'Close Today', exact: true }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), null, 'Deleted session recovery draft is removed');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), unrelatedDraftKey), '[]', 'Another session draft stays untouched');
  await page.evaluate(key => localStorage.removeItem(key), unrelatedDraftKey);
  await page.reload();
  assert.equal((await journal()).sessions.length, 0);
  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log('PASS: edit wording, aligned field-specific profile controls, field reset, lost-response retries, changed-input conflict protection, Cancel resets request identity, stale correction rejection, bracketed prose editing, structured goal protection, edited set/interval deletion, next free set number, whole exercise logs, completed and active workout deletion, recovery draft isolation, persistence after reload.');
} catch (error) {
  await page.screenshot({ path: '/private/tmp/journal-browser-failure.png', fullPage: true }).catch(() => {});
  console.error((await page.locator('body').innerText()).slice(0, 3500));
  throw error;
} finally {
  // Delete only this run's IDs, including correction descendants, even when a browser assertion fails.
  for (const sessionId of createdSessions) await page.request.post(`${base}/api/journal`, { headers: { Origin: base }, data: { action: 'deleteSession', sessionId, mutationId: crypto.randomUUID() } }).catch(() => {});
  const snapshot = await journal().catch(() => null);
  for (const fact of snapshot?.profileFacts ?? []) if (createdFacts.has(fact.id) || createdFacts.has(fact.supersedesId)) await page.request.post(`${base}/api/journal`, { headers: { Origin: base }, data: { action: 'deleteProfileFact', factId: fact.id, mutationId: crypto.randomUUID() } }).catch(() => {});
  await browser.close();
}
