import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const modulePath = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(modulePath);
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Browser QA is local-only');
await mkdir('outputs/qa', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let page;
const createdSessionIds = new Set();
const createdFactIds = new Set();
try {
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.goto(`${base}/signin-with-chatgpt?return_to=/`);
await page.waitForLoadState('networkidle');
// Refuse a journal holding sessions this script did not create (its own workouts or fixture CSV runs), so QA never writes into a real one.
const fixtureIds = new Set(Array.from({ length: 20 }, (_, i) => String(9100000001 + i)));
const foreign = (await (await page.request.get(`${base}/api/journal`)).json()).sessions
  .filter(s => s.provenance?.sourceName !== 'Browser QA' && !(s.provenance?.sourceName === 'Strava export' && fixtureIds.has(s.provenance.externalId)));
if (foreign.length) throw new Error(`Refusing to run: the local journal at ${base} holds ${foreign.length} sessions not created by these QA fixtures. Run it against a server on a QA database.`);
// Four tabs: Plan, Forecast, Coach, Profile; Plan is the default.
await page.getByRole('heading', { level: 1, name: /^plan$/i }).waitFor();
const tabs = await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button').allTextContents();
assert.deepEqual(tabs.map(name => name.trim()), ['Plan', 'Forecast', 'Coach', 'Profile'], 'Primary navigation has the four tabs in order');
assert.equal(await page.getByRole('button', { name: 'Plan', exact: true }).last().getAttribute('aria-current'), 'page', 'The active tab is marked current');
// Track only IDs explicitly submitted by this page, never a difference between journal snapshots.
page.on('request', request => {
  if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/journal') return;
  const action = request.postDataJSON();
  if (action?.action === 'createSession') createdSessionIds.add(action.session.id);
  if (action?.action === 'saveProfileFact') createdFactIds.add(action.fact.id);
});
const sessionId = crypto.randomUUID();
createdSessionIds.add(sessionId);
const exerciseId = crypto.randomUUID();
const now = new Date().toISOString();
const created = await page.request.post(`${base}/api/journal`, {
  headers: { Origin: base },
  data: {
    action: 'createSession', mutationId: crypto.randomUUID(),
    session: {
      id: sessionId, title: 'Evening strength session', status: 'in_progress', version: 1,
      planVersionId: null, scheduledAt: now, startedAt: now, completedAt: null,
      timezone: 'America/Vancouver',
      provenance: { source: 'user', kind: 'user_reported', sourceName: 'Browser QA', externalId: null, recordedAt: now },
      originalPrescription: { exercises: [{ id: exerciseId, name: 'Dumbbell row', notes: null,
        sets: [{ reps: 8, weight: 10, weightUnit: 'kg', durationSeconds: null, distanceMeters: null, restSeconds: 60 }] }], intervals: [] },
    },
  },
});
assert.equal(created.status(), 200, await created.text());
// Today is no longer a tab; the in-progress session's card on the Plan calendar opens it in a sheet. Wait for hydration so the
// click is not lost; earlier runs leave same-named sessions today, and the newest is listed last.
const openToday = async () => {
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Plan', exact: true }).last().click();
  await page.getByRole('button', { name: 'Continue Evening strength session', exact: true }).last().click();
  await page.getByRole('heading', { level: 1, name: 'Today', exact: true }).waitFor();
};
const closeToday = () => page.getByRole('button', { name: 'Close Today', exact: true }).click();
await page.reload();
await openToday();
await page.getByRole('heading', { name: 'Evening strength session' }).waitFor();
await page.screenshot({ path: 'outputs/qa/mobile-active.png', fullPage: true });
await page.getByRole('button', { name: /Log set/ }).first().click();
await page.getByLabel('Reps', { exact: true }).fill('6');
await page.getByLabel('Weight', { exact: true }).fill('12.5');
await page.reload();
await openToday();
await page.getByRole('button', { name: /Log set/ }).first().click();
assert.equal(await page.getByLabel('Reps', { exact: true }).inputValue(), '6', 'Unsubmitted reps survive reload');
assert.equal(await page.getByLabel('Weight', { exact: true }).inputValue(), '12.5', 'Unsubmitted load survives reload');
let failedSave = false;
await page.route('**/api/journal', async route => {
  const request = route.request();
  if (request.method() === 'POST' && request.postDataJSON()?.action === 'logSet' && !failedSave) {
    failedSave = true;
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'TEST_OFFLINE', message: 'Simulated connection interruption' } }) });
  } else await route.continue();
});
await page.getByRole('button', { name: 'Save actual set', exact: true }).click();
await page.getByText('Simulated connection interruption', { exact: true }).waitFor();
assert.equal(await page.getByRole('button', { name: 'Complete workout', exact: true }).isDisabled(), true);
await page.reload();
// Pending entries are findable from the Plan screen after a reload.
await page.getByText('Unsaved entries in Evening strength session', { exact: true }).waitFor();
await openToday();
await page.getByRole('button', { name: 'Retry', exact: true }).last().click();
await page.getByText('All entries saved', { exact: true }).waitFor();
const journal = await (await page.request.get(`${base}/api/journal`)).json();
const actual = journal.sessions.find(s => s.id === sessionId).actualSets;
assert.equal(actual.length, 1, 'Reload/retry creates one set');
assert.equal(actual[0].reps, 6);
assert.equal(actual[0].weight, 12.5);
await page.screenshot({ path: 'outputs/qa/mobile-today.png', fullPage: true });
assert.ok(await page.getByRole('heading', { level: 1 }).count(), 'Page has primary heading');
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No mobile horizontal overflow');
await closeToday();
// Log workout opens Today with the create options even while another session is in progress.
await page.getByRole('button', { name: 'Log workout', exact: true }).click();
await page.getByText('Other ways to start', { exact: true }).waitFor();
assert.equal(await page.getByRole('heading', { name: 'Evening strength session' }).count(), 0, 'Log workout does not reopen the session in progress');
await closeToday();
for (const name of ['Plan', 'Forecast', 'Coach', 'Profile']) {
  await page.getByRole('button', { name, exact: true }).last().click();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} mobile overflow`);
}
// Coach and Profile use the screen header; Profile offers import and export (History is gone).
await page.getByRole('button', { name: 'Coach', exact: true }).last().click();
await page.getByRole('heading', { level: 1, name: 'Coach', exact: true }).waitFor();
await page.getByRole('button', { name: 'Profile', exact: true }).last().click();
await page.getByRole('heading', { level: 1, name: 'Profile', exact: true }).waitFor();
const portable = page.getByRole('region', { name: 'Import & export', exact: true });
assert.equal(await portable.getByRole('link', { name: 'Export JSON', exact: true }).getAttribute('href'), '/api/journal?export=json', 'Profile exports JSON');
assert.equal(await portable.getByRole('link', { name: 'Export CSV', exact: true }).getAttribute('href'), '/api/journal?export=csv', 'Profile exports CSV');
assert.equal(await portable.locator('input[type="file"]').count(), 1, 'Profile offers a file to import');
assert.equal(await portable.getByRole('button', { name: 'Preview import', exact: true }).count(), 1, 'Profile previews an import');
await openToday();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.screenshot({ path: 'outputs/qa/desktop-today.png', fullPage: true });
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No desktop horizontal overflow');
await page.setViewportSize({ width: 390, height: 844 });
await page.reload();
await page.waitForLoadState('networkidle');

// Plan and Forecast tabs show the add-goal empty state on a fresh journal: serve the real journal without sessions or facts.
const freshJournal = async route => {
  if (route.request().method() !== 'GET') return route.fallback();
  const response = await route.fetch();
  await route.fulfill({ response, json: { ...await response.json(), sessions: [], profileFacts: [] } });
};
await page.route('**/api/journal', freshJournal);
await page.reload();
await page.waitForLoadState('networkidle');
for (const name of ['Plan', 'Forecast']) {
  await page.getByRole('button', { name, exact: true }).last().click();
  await page.getByText('Add a goal to see your plan and forecast.', { exact: true }).waitFor();
  // Empty journal shows Add a goal and the calendar.
  if (name === 'Plan') await page.getByRole('navigation', { name: 'Week' }).getByText('This week', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Add goal', exact: true }).count(), 1, `${name} empty state offers one add-goal button`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} mobile overflow`);
}
await page.unroute('**/api/journal', freshJournal);
await page.reload();
await page.waitForLoadState('networkidle');

// After adding a half-marathon goal and importing the fixture CSV, the Forecast tab renders a chart with a band and the accuracy card.
const day = 86_400_000;
const stravaDate = ms => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'UTC' });
const stravaHeader = 'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Activity Private Note,Activity Gear,Filename,Athlete Weight,Bike Weight,Elapsed Time,Moving Time,Distance,Max Speed,Average Speed,Elevation Gain,Elevation Loss,Elevation Low,Elevation High,Max Grade,Average Grade,Average Positive Grade,Average Negative Grade,Max Cadence,Average Cadence,Max Heart Rate,Average Heart Rate,Calories';
// 20 runs with heart rate over the last 60 days: enough for a race band and 10 backtest folds.
const fixtureCsv = [stravaHeader, ...Array.from({ length: 20 }, (_, i) => {
  const seconds = 1800 + (i % 4) * 300;
  const metres = Math.round(seconds * (2.6 + i * 0.01));
  return `${9100000001 + i},"${stravaDate(Date.now() - (60 - i * 3) * day)}",QA run,Run,,${seconds},${(metres / 1000).toFixed(2)},175,40,false,,,,60,,${seconds}.0,${seconds}.0,${metres}.0,4.0,2.6,20.0,20.0,10,30,5.0,0.1,1.0,-1.0,,85,175.0,${148 + (i % 3)}.0,400`;
})].join('\r\n') + '\r\n';
await page.getByRole('button', { name: 'Profile', exact: true }).last().click();
await page.locator('input[type="file"]').setInputFiles({ name: 'activities.csv', mimeType: 'text/csv', buffer: Buffer.from(fixtureCsv) });
await page.getByRole('button', { name: 'Preview import', exact: true }).click();
const confirmImport = page.getByRole('button', { name: 'Confirm import', exact: true });
await confirmImport.waitFor();
// On a rerun every run is a skipped duplicate, so there is nothing to confirm.
if (await confirmImport.isEnabled()) { await confirmImport.click(); await confirmImport.waitFor({ state: 'detached' }); }
await page.getByRole('button', { name: 'Forecast', exact: true }).last().click();
const addGoal = async (type, name, date) => {
  await page.getByRole('button', { name: 'Add goal', exact: true }).first().click();
  await page.getByRole('combobox', { name: 'Goal type' }).click();
  await page.getByRole('option', { name: type, exact: true }).click();
  await page.getByLabel('Goal name', { exact: true }).fill(name);
  if (date) await page.getByLabel('Goal date', { exact: true }).fill(date);
  await page.getByRole('button', { name: 'Save goal', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
};
await addGoal('Half marathon', 'Browser QA half', new Date(Date.now() + 120 * day).toISOString().slice(0, 10));
await addGoal('Pull-ups (max reps)', 'Browser QA pull-ups', null);
// Goals show one goal at a time with chance and metric charts.
const goalChips = page.getByRole('group', { name: 'Goal' });
await goalChips.getByRole('button', { name: 'Browser QA half', exact: true }).click();
await page.getByRole('heading', { level: 2, name: 'Browser QA half', exact: true }).waitFor();
assert.equal(await page.getByRole('heading', { level: 2, name: 'Browser QA pull-ups', exact: true }).count(), 0, 'Only the selected goal shows');
const halfChance = page.getByRole('img', { name: 'Browser QA half: chance of reaching training-volume targets on sampled dates', exact: true });
const halfMetric = page.getByRole('img', { name: 'Browser QA half: predicted finish time, history and forecast', exact: true });
await halfChance.waitFor();
await page.getByText('Plan-conditioned volume', { exact: true }).waitFor();
await page.getByText(/^Observed history: \d+ chart points?; latest \d+ days? ago\.$/).waitFor();
await halfMetric.waitFor();
// The forecast chart renders the standard: dashed forecast, band, Now pill, x title and the deadline pill in weeks.
assert.equal(await halfMetric.locator('path[stroke-dasharray="6 5"]').count(), 1, 'Dashed forecast line');
assert.equal(await halfMetric.locator('path[fill="#FFD9C2"]').count(), 1, '80% band');
assert.equal(await halfMetric.locator('text', { hasText: /^Now$/ }).count(), 1, 'Now pill');
assert.equal(await halfMetric.locator('text', { hasText: /^Weeks from now \(wk\)$/ }).count(), 1, 'Time axis title');
assert.equal(await halfMetric.locator('rect[fill="#6D28D9"]').count(), 1, 'Violet deadline pill');
assert.match(await halfMetric.locator('text[fill="#FFFFFF"]', { hasText: /^\+\d+$/ }).textContent(), /^\+17$/, 'Deadline pill reads +N weeks');
// Ruling R21: a default race time is not the user's goal, so it gets no goal circle.
assert.equal(await halfMetric.locator('text', { hasText: /^Goal / }).count(), 0, 'No goal label for a default race time');
await page.getByText(/^\d+ weeks to /).waitFor();
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Forecast mobile overflow');
await page.screenshot({ path: 'outputs/qa/mobile-forecast.png', fullPage: true });
// An undated goal shows the green predicted-week pill and its goal circle; with no sets logged it is an illustrative prior-only scenario.
await goalChips.getByRole('button', { name: 'Browser QA pull-ups', exact: true }).click();
const likelyLine = page.getByText(/^No deadline · first sampled 50% point: \+\d+ wk$/);
await likelyLine.waitFor();
const likely = (await likelyLine.textContent()).match(/\+\d+(?= wk$)/)[0];
const pullMetric = page.getByRole('img', { name: 'Browser QA pull-ups: best set, history and forecast', exact: true });
assert.equal(await pullMetric.locator('rect[fill="#15803D"]').count(), 1, 'Green predicted-week pill');
assert.equal(await pullMetric.locator('text[fill="#FFFFFF"]', { hasText: /^\+\d+$/ }).textContent(), likely, 'Pill shows the predicted week');
await page.locator('.chance-headline', { hasText: `at ${likely}` }).waitFor();
assert.equal(await pullMetric.locator('text', { hasText: /^Goal 10$/ }).count(), 1, 'Goal label');
assert.equal(await pullMetric.locator('text', { hasText: /^No sessions yet$/ }).count(), 1, 'Empty past half');
await page.getByText('Prior-only scenario', { exact: true }).first().waitFor();
await page.getByRole('img', { name: 'Browser QA pull-ups: chance of at least 10 reps on sampled dates', exact: true }).waitFor();
await pullMetric.locator('..').getByText('First sampled 50% point', { exact: true }).waitFor();
await page.getByText(/^Prior-only scenario: illustrative curve from engineering assumptions/).waitFor();
await page.getByText('How this is worked out', { exact: true }).click();
await page.getByText(/not a promise of attainment by that week/).waitFor();
await page.getByText('How this is worked out', { exact: true }).click();
await page.screenshot({ path: 'outputs/qa/mobile-forecast-undated.png', fullPage: true });
// Cardio shows pace and long-run charts: the pace forecast has a band, the planned long runs do not.
await page.getByRole('button', { name: 'Fitness', exact: true }).click();
assert.equal(await page.getByRole('button', { name: 'Cardio', exact: true }).getAttribute('aria-pressed'), 'true', 'Cardio is the default Fitness view');
const paceChart = page.getByRole('img', { name: 'Easy pace at 150 bpm, history and forecast', exact: true });
const longChart = page.getByRole('img', { name: 'Longest run each week, history and planned long runs', exact: true });
await paceChart.waitFor();
await longChart.waitFor();
assert.equal(await paceChart.locator('path[stroke-dasharray="6 5"]').count(), 1, 'Dashed pace forecast');
assert.equal(await paceChart.locator('path[fill="#FFD9C2"]').count(), 1, 'Pace 80% band');
assert.equal(await longChart.locator('path[fill="#FFD9C2"]').count(), 0, 'Planned long runs have no band');
await page.getByText('/km at 150 bpm', { exact: true }).waitFor();
await page.getByRole('heading', { name: 'How accurate has this been' }).waitFor();
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Cardio mobile overflow');
await page.screenshot({ path: 'outputs/qa/mobile-cardio.png', fullPage: true });
// Tapping a muscle group switches the panel: Back is selected first, tapping Legs on the map shows the squat.
await page.getByRole('button', { name: 'Muscle strength', exact: true }).click();
const muscleChips = page.getByRole('group', { name: 'Muscle group' });
assert.equal(await muscleChips.getByRole('button', { name: 'Back', exact: true }).getAttribute('aria-pressed'), 'true', 'Back is selected first');
await page.getByRole('img', { name: 'Pull-ups, best set: history and forecast', exact: true }).locator('text', { hasText: /^No sessions yet$/ }).waitFor();
await page.getByText('Prior-only scenario', { exact: true }).first().waitFor();
await page.locator('.muscle-hit[data-group="legs"]').first().click();
assert.equal(await muscleChips.getByRole('button', { name: 'Legs', exact: true }).getAttribute('aria-pressed'), 'true', 'Legs is selected after the tap');
await page.getByRole('heading', { level: 2, name: 'Legs', exact: true }).waitFor();
await page.locator('.exercise-card', { hasText: 'Squat' }).first().waitFor();
await page.getByText('Fatigue (0-100, from recent sessions)', { exact: true }).waitFor();
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Strength mobile overflow');
await page.screenshot({ path: 'outputs/qa/mobile-strength.png', fullPage: true });
await page.getByRole('button', { name: 'Plan', exact: true }).last().click();
// Plan calendar pages weeks and shows exercise cards: open the first strength session within two weeks.
const weekNav = page.getByRole('navigation', { name: 'Week' });
await weekNav.getByText('This week', { exact: true }).waitFor();
const strength = page.getByRole('button', { name: /^(Full body|Upper body|Leg day)/ });
for (let i = 0; i < 2 && !(await strength.count()); i++) await weekNav.getByRole('button', { name: 'Next week', exact: true }).click();
if (await strength.first().getAttribute('aria-expanded') === 'false') await strength.first().click();
await page.locator('.exercise-card', { hasText: ' × ' }).first().waitFor();
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Plan mobile overflow');
await page.screenshot({ path: 'outputs/qa/mobile-plan.png', fullPage: true });
// Paging past the 4-week plan shows Not planned yet; paging back before any logged session shows Nothing logged.
await page.getByRole('button', { name: 'Today', exact: true }).click();
for (let i = 0; i < 4; i++) await weekNav.getByRole('button', { name: 'Next week', exact: true }).click();
await weekNav.getByText('In 4 weeks', { exact: true }).waitFor();
await page.getByText('Not planned yet.', { exact: true }).waitFor();
await page.getByRole('button', { name: 'Today', exact: true }).click();
for (let i = 0; i < 12; i++) await weekNav.getByRole('button', { name: 'Previous week', exact: true }).click();
await weekNav.getByText('12 weeks ago', { exact: true }).waitFor();
await page.getByText('Nothing logged this week.', { exact: true }).waitFor();
// Latest change shows the old value struck through and the new value: serve the journal with a long run just completed.
const runAt = new Date(Date.now() - 3_600_000).toISOString();
const withLongRun = async route => {
  if (route.request().method() !== 'GET') return route.fallback();
  const response = await route.fetch();
  const body = await response.json();
  const provenance = { source: 'user', kind: 'user_reported', sourceName: 'Browser QA', externalId: null, recordedAt: runAt };
  body.sessions.push({ id: 'qa-latest-long-run', title: 'QA long run', status: 'completed', version: 1, planVersionId: null, scheduledAt: runAt, startedAt: runAt, completedAt: runAt, timezone: 'UTC', provenance,
    originalPrescription: { exercises: [], intervals: [{ id: 'qa-long-interval', label: 'Run', rounds: 1, workSeconds: 5400, restSeconds: null, distanceMeters: 15000 }] }, revisions: [], actualSets: [],
    actualIntervals: [{ id: 'qa-long-actual', sessionId: 'qa-latest-long-run', intervalId: 'qa-long-interval', round: 1, durationSeconds: 5400, distanceMeters: 15000, completed: true, notes: null, occurredAt: runAt, provenance, heartRateBpm: 150 }], createdAt: runAt });
  await route.fulfill({ response, json: body });
};
await page.route('**/api/journal', withLongRun);
await page.reload();
await page.waitForLoadState('networkidle');
const latest = page.getByRole('region', { name: 'Latest change' });
await latest.locator('del').first().waitFor();
assert.match(await latest.locator('.change-new').first().textContent(), /\d/, 'The new value is shown');
await latest.getByRole('button', { name: /After your QA long run/ }).click();
await latest.getByText('15 km', { exact: true }).waitFor();
await page.screenshot({ path: 'outputs/qa/mobile-plan-change.png', fullPage: true });
await page.unroute('**/api/journal', withLongRun);
await page.reload();
await page.waitForLoadState('networkidle');
// Reload at desktop size so the full-page capture is not taken mid-reflow.
await page.setViewportSize({ width: 1440, height: 1000 });
await page.reload();
await page.waitForLoadState('networkidle');
await page.getByRole('button', { name: 'Plan', exact: true }).first().click();
await page.getByRole('navigation', { name: 'Week' }).getByText('This week', { exact: true }).waitFor();
await page.screenshot({ path: 'outputs/qa/desktop-plan.png', fullPage: true });
await page.getByRole('button', { name: 'Forecast', exact: true }).first().click();
await page.getByRole('img', { name: / on sampled dates$/ }).first().waitFor();
await page.screenshot({ path: 'outputs/qa/desktop-forecast.png', fullPage: true });
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Forecast desktop overflow');
await page.setViewportSize({ width: 390, height: 844 });
await page.reload();
await page.waitForLoadState('networkidle');
// Start on today's planned session creates a session and opens Today for it (only when the plan has a session today).
// The created session is tagged as QA so the guard above accepts the journal on the next run.
const tagQa = async route => {
  const body = route.request().postDataJSON();
  if (route.request().method() !== 'POST' || body?.action !== 'createSession') return route.fallback();
  await route.fallback({ postData: JSON.stringify({ ...body, session: { ...body.session, provenance: { ...body.session.provenance, sourceName: 'Browser QA' } } }) });
};
await page.route('**/api/journal', tagQa);
const start = page.getByRole('button', { name: /^Start / });
const startRan = await start.count() > 0;
if (startRan) {
  const title = (await start.first().getAttribute('aria-label')).replace(/^Start /, '');
  await start.first().click();
  await page.getByRole('heading', { level: 1, name: 'Today', exact: true }).waitFor();
  await page.getByRole('heading', { level: 2, name: title, exact: true }).waitFor();
  await closeToday();
}
await page.unroute('**/api/journal', tagQa);
assert.equal(errors.length, 0, `Browser runtime errors: ${errors.join('; ')}`);
console.log(`PASS: ${startRan ? 'Start opens Today for a planned session, ' : ''}Log workout create options, profile offers import and export, plan calendar paging, exercise cards, Not planned yet, Nothing logged, latest change, pending entries on Plan, unsubmitted-input recovery, failed-save/reload/retry, exact saved actuals, completion blocking, four-tab navigation (Plan default), Plan/Forecast empty state, goals one at a time with chance and metric charts, forecast chart standard, undated predicted-week pill, cardio shows pace and long-run charts, tapping a muscle group switches the panel, mobile/desktop overflow and browser runtime errors`);
} finally {
  // Remove only the workout and goal IDs explicitly created by this run.
  try {
    if (page) {
      for (const sessionId of createdSessionIds) await page.request.post(`${base}/api/journal`, { headers: { Origin: base }, data: { action: 'deleteSession', sessionId, mutationId: crypto.randomUUID() } });
      for (const factId of createdFactIds) await page.request.post(`${base}/api/journal`, { headers: { Origin: base }, data: { action: 'deleteProfileFact', factId, mutationId: crypto.randomUUID() } });
    }
  } finally { await browser.close(); }
}
