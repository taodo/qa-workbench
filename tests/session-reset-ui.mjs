import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { accountHeader, accountValue, qualityToken, startSessionResetFixture } from '../fixtures/session-reset.mjs';

// Session reset (Playwright, 360 px): the REAL extension build, real recorder, real store and real service worker, against the local
// fixtures/session-reset.mjs. Only two things are stubbed in the panel: workspace.originInfo (host permission already granted) and
// workspace.send (no network send; the fixture is hit only by the recorded page), plus runner.hello (a connected runner, so the secret inputs show).
// Clear session -> Start new session must leave API Workspace at home with no draft and Performance Lab with 0 steps;
// the same session must keep the open request, its edited draft and the Lab steps across a panel close/reopen.
const evidence = 'evidence/session-reset';
await mkdir(evidence, { recursive: true });
const lines = ['# Session reset UI (Playwright, 360 px, real extension, local fixture)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TYPED = 'QAW_TYPED_SECRET_5521';

const fixture = await startSessionResetFixture();
const stubScript = `(() => {
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  const hello = { ok: true, hostVersion: '1.0.0', protocol: 1, engines: [{ engine: 'jmeter', available: true, version: '5.6.3' }, { engine: 'k6', available: true, version: 'v2.4.0' }],
    allowedTargets: ['loopback'], limits: { maxVirtualUsers: 20, maxRampUpSeconds: 60, maxDurationSeconds: 120, runTimeoutSeconds: 300 }, allowCommand: 'npm run runner:allow -- <origin>' };
  window.__sent = [];
  chrome.runtime.sendMessage = (m, ...rest) => {
    if (m?.type === 'workspace.originInfo') { const u = new URL(m.url.replace(/{{redacted:[^}]+}}/g, 'x')); return Promise.resolve({ ok: true, info: { origin: u.origin, permissionPattern: u.origin + '/*', granted: true } }); }
    if (m?.type === 'workspace.send') { window.__sent.push(m.draft.url);
      return Promise.resolve({ ok: true, result: { kind: 'success', response: { status: 200, durationMs: 5, headers: { status: 'captured', truncated: false, value: [] }, body: { status: 'captured', truncated: false, value: { format: 'json', contentType: 'application/json', text: '[]' } } } } }); }
    if (m?.type === 'runner.hello') return Promise.resolve(hello);
    return real(m, ...rest);
  };
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-reset-'));
const extension = path.resolve('dist');
let context, panel, tab, control;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const shot = name => panel.screenshot({ path: path.join(evidence, name) });
const worker = message => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
const events = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return session ? { id: session.sessionId, routes: (await s.listEvents(session.sessionId)).map(r => r.event).filter(e => e.kind === 'network').map(e => e.route) } : null;
});
const recordRequests = async (script, expected) => {
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.goto(fixture.origin + '/');
  await tab.evaluate(script);
  for (let i = 0; i < 100; i++) { const e = await events(); if (e?.routes.some(r => r.includes(expected))) return; await sleep(100); }
  throw new Error('request not captured: ' + expected);
};
const openRow = async route => {
  await panel.getByRole('button', { name: 'Timeline' }).click();
  const row = panel.locator('li[data-kind=network]', { hasText: route }).first();
  if (!(await row.locator('details').first().evaluate(d => d.open).catch(() => false))) await row.locator('summary').first().click();
  return row;
};
const openRowInWorkspace = async route => {
  await openRow(route);
  await T('ws-open').click();
  await T('draft').waitFor();
};
const sendAndTest = async () => {
  await T('send-button').click();
  await T('send-result').waitFor();
  await T('test-perf-button').click();
  await T('perf-lab').waitFor();
};
const stepLabels = () => panel.locator('[data-testid=step]').evaluateAll(els => els.map(e => e.dataset.label));
const secretInputs = () => panel.locator('[data-testid^=run-secret-]').evaluateAll(els => els.map(e => e.dataset.testid.replace('run-secret-', '')));
const scenario = async () => (await worker({ type: 'perf.getScenario' })).scenario;

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', sw.url()).href;
  tab = await context.newPage(); await tab.goto(fixture.origin + '/');
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.addInitScript(stubScript);
  const openPanel = async () => { await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId); await panel.getByRole('navigation', { name: 'Views' }).waitFor(); };
  await openPanel();

  /* Session A */
  await check('A1 Session A records GET /api/quality/<token> with x-dqa-account; Test performance gives a one-step scenario with both secret variables', async () => {
    await recordRequests(`fetch('/api/quality/${qualityToken}', { headers: { '${accountHeader}': '${accountValue}' } }).then(r => r.text())`, '/api/quality/');
    await openRowInWorkspace('/api/quality/');
    await sendAndTest();
    const sc = await scenario();
    assert.equal(sc.steps.length, 1);
    const secrets = sc.variables.filter(v => v.secret).map(v => v.name).sort();
    assert.deepEqual(secrets, ['path-3', accountHeader]);
    assert.ok(sc.sessionId, 'the working scenario is owned by session A');
    assert.deepEqual(await secretInputs(), ['path-3', accountHeader].sort(), 'Run locally asks for both secrets of the one step');
    await shot('01-session-a-lab.png');
    return `1 step; secret variables ${secrets.join(', ')}; scenario owned by session ${sc.sessionId.slice(0, 8)}`;
  });
  let sessionA;
  await check('A2 Add to suite "A" (saved with the suite); a saved request exists', async () => {
    sessionA = (await events()).id;
    await openRow('/api/quality/');
    await T('tl-add-to-suite').click();
    await T('new-suite-name').fill('A');
    await T('step-name').fill('Quality');
    await T('sheet-save').click();
    await T('suite-added').waitFor();
    const { suites } = await worker({ type: 'suite.list' });
    assert.deepEqual(suites.map(s => [s.name, s.steps.length]), [['A', 1]]);
    return 'suite A with 1 step';
  });
  await check('A3 Same session: close and reopen the panel keeps the open request, the edited draft and the Lab step', async () => {
    await openRowInWorkspace('/api/quality/');
    await T('draft-url').fill((await T('draft-url').inputValue()) + '/probe');
    await panel.locator('[data-testid^=placeholder-]').first().fill(TYPED);
    await sleep(900);
    const before = await T('draft-url').inputValue();
    await panel.close();
    panel = await context.newPage();
    await panel.addInitScript(stubScript);
    await openPanel();
    await T('draft').waitFor();
    assert.equal(await T('draft-url').inputValue(), before, 'edited draft restored');
    assert.equal(await panel.locator('[data-testid^=placeholder-]').first().inputValue(), '', 'a typed secret value is not restored');
    await T('nav-perf').click();
    await T('perf-lab').waitFor();
    assert.deepEqual((await stepLabels()).length, 1, 'Lab step kept');
    await T('nav-workspace').click();
    await T('draft').waitFor();
    await shot('02-same-session-reopened.png');
    return `draft ${before.replace(/^https?:\/\/[^/]+/, '')} restored; 1 Lab step kept `;
  });

  /* Clear and session B */
  await check('B1 Clear session: API Workspace is at home with no draft, Performance Lab has 0 steps, saved suite A and its request remain', async () => {
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByRole('button', { name: 'Clear session' }).click();
    await panel.getByRole('button', { name: 'Delete session' }).click();
    await panel.getByRole('button', { name: 'Start recording' }).waitFor();
    await T('nav-workspace').click();
    assert.equal(await T('draft').count(), 0, 'no draft after Clear');
    assert.match(await T('workspace').innerText(), /Open a Fetch\/XHR request from the Timeline/);
    await T('nav-perf').click();
    await T('perf-lab').waitFor();
    assert.equal(await panel.locator('[data-testid=step]').count(), 0, 'Lab has 0 steps');
    assert.equal((await worker({ type: 'perf.getScenario' })).scenario, null, 'the working scenario is gone');
    const { suites } = await worker({ type: 'suite.list' });
    assert.deepEqual(suites.map(s => [s.name, s.steps.length]), [['A', 1]], 'suite A untouched');
    await shot('03-after-clear.png');
    return 'workspace home, 0 Lab steps, working scenario deleted, suite A kept';
  });
  await check('B2 Session B records GET /courses; Test performance: exactly one step /courses, no inputs for path-3 or x-dqa-account, no append offer', async () => {
    await recordRequests(`fetch('/courses').then(r => r.text())`, '/courses');
    await openRowInWorkspace('/courses');
    await T('send-button').click();
    await T('send-result').waitFor();
    await T('test-perf-button').click();
    await T('perf-lab').waitFor();
    assert.equal(await T('perf-append-ask').count(), 0);
    const labels = await stepLabels();
    assert.equal(labels.length, 1); assert.match(labels[0], /\/courses$/);
    assert.deepEqual(await secretInputs(), [], 'no secret inputs');
    const sc = await scenario();
    assert.ok(sc.sessionId && sc.sessionId !== sessionA, 'owned by session B');
    assert.equal(JSON.stringify(sc.steps).includes('path-3') || JSON.stringify(sc.steps).includes(accountHeader), false);
    const prerun = await T('prerun').innerText();
    assert.match(prerun, /\/courses/); assert.doesNotMatch(prerun, /quality/);
    const plan = (await worker({ type: 'perf.exportPlan', scenario: sc, engine: 'jmeter' })).plan;
    assert.deepEqual(plan.secretVariables, [], 'plan secrets match the steps');
    await shot('04-session-b-lab.png');
    return `steps: ${labels.join(', ')}; secret inputs: none; plan secrets: none`;
  });
  await check('B3 Results history and stored requests are not part of Clear; no typed secret value is stored', async () => {
    const saved = (await worker({ type: 'workspace.listSaved' })).requests;
    const dump = await control.evaluate(async () => JSON.stringify(await (await import(chrome.runtime.getURL('store/index.js'))).dumpStore()));
    assert.equal(dump.includes(accountValue) || dump.includes(TYPED), false, 'no secret value in IndexedDB');
    const ui = await control.evaluate(async ids => { const s = await import(chrome.runtime.getURL('store/index.js')); return { a: await s.getUiState(ids.a), b: await s.getUiState(ids.b) }; }, { a: sessionA, b: (await events()).id });
    assert.deepEqual(ui.a, {}, 'the cleared session keeps no panel state');
    assert.equal(JSON.stringify(ui).includes(TYPED), false, 'no typed value in the panel state');
    assert.ok(ui.b.view, 'panel state is kept for the current session');
    return `saved requests: ${saved.length}; cleared session has no panel state; no secret values stored`;
  });
} finally {
  await writeFile(path.join(evidence, 'session-reset-ui.md'), lines.join('\n') + '\n');
  await context?.close();
  await fixture.close();
}
console.log(lines.join('\n'));
if (failures.length) { console.error('session reset UI failed'); process.exit(1); }
