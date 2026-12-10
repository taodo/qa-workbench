import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { mkDetail, suiteStubScript } from './suite-stub.mjs';

// AR-U + M6-U: Add to suite, Suites view, run result, baseline and compare at 360 px against STUBBED `suite.*` + `workspace.*` replies.
// The stub lives only in tests/suite-stub.mjs; production code has no stub.
const evidence = 'evidence/AR/ui';
const evidenceM6 = 'evidence/M6/ui';
await mkdir(evidence, { recursive: true }); await mkdir(evidenceM6, { recursive: true });
const lines = ['# AR-U + M6-U suites UI (Playwright, 360 px, stubbed worker)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SECRET = 'QAW_FAKE_SECRET_9902';

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/gone')) { res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"gone"}'); return; }
  if (req.url.startsWith('/api/')) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('[{"id":1}]'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Courses app</title><body>courses</body>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-suite-'));
const extension = path.resolve('dist');
let context, panel;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const stubGet = key => panel.evaluate(k => window.__stub[k], key);
const calls = async type => (await stubGet('calls')).filter(c => c.type === type);
const noOverflow = async () => {
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
  const bad = await panel.evaluate(() => [...document.querySelectorAll('input, select, textarea, button')].filter(el => el.offsetParent && (el.getBoundingClientRect().right > 360.5 || el.getBoundingClientRect().left < -0.5)).map(el => el.outerHTML.slice(0, 80)));
  assert.deepEqual(bad, []);
};
const shot = async (name, dir = evidence) => { await noOverflow(); await panel.screenshot({ path: path.join(dir, name) }); };
const shotEl = async (loc, name, dir = evidence) => { await noOverflow(); await loc.screenshot({ path: path.join(dir, name) }); };
const setStub = (fn, arg) => panel.evaluate(fn, arg);
const goSuites = async () => { await T('nav-suites').click(); await T('suites').waitFor(); };
const reopen = async () => { if (await T('suite-back').count()) await T('suite-back').click(); else await goSuites(); await panel.locator('[data-testid=suite-item]').first().getByTestId('suite-open').click(); await T('suite-detail').waitFor(); };
const openSuite = async name => { await goSuites(); await panel.locator('[data-testid=suite-item]').filter({ hasText: name }).getByTestId('suite-open').click(); await T('suite-detail').waitFor(); };

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const tab = await context.newPage(); await tab.goto(base + '/');
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.addInitScript(suiteStubScript(base));
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await tab.bringToFront();
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  await tab.evaluate(async () => {
    await fetch('/api/courses?page=1').then(r => r.text()); await fetch('/api/orders', { method: 'POST', body: '{}' }).then(r => r.text());
    await fetch('/api/gone').then(r => r.text()); await fetch('/api/me').then(r => r.text());
  });
  const store = () => control.evaluate(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return (await s.listEvents(session.sessionId)).map(r => r.event).filter(e => e.kind === 'network');
  });
  let events = [];
  for (let i = 0; i < 100; i++) { events = await store(); if (['/api/courses', '/api/orders', '/api/gone', '/api/me'].every(r => events.some(e => e.route.includes(r)))) break; await sleep(100); }
  const ev = r => events.find(e => e.route.includes(r));
  assert.ok(ev('/api/courses') && ev('/api/orders') && ev('/api/gone') && ev('/api/me'), events.map(e => e.route).join());
  await panel.evaluate(([a, b, c, d]) => { window.__stub.details[a.id] = a.detail; window.__stub.details[b.id] = b.detail; window.__stub.details[c.id] = c.detail; window.__stub.details[d.id] = d.detail; }, [
    { id: ev('/api/courses').id, detail: mkDetail({ eventId: ev('/api/courses').id, url: base + '/api/courses', query: [{ name: 'page', value: '1' }], body: '[{"id":1,"title":"Intro"}]' }) },
    { id: ev('/api/orders').id, detail: mkDetail({ eventId: ev('/api/orders').id, method: 'POST', url: base + '/api/orders', body: '{"ok":true}' }) },
    { id: ev('/api/gone').id, detail: mkDetail({ eventId: ev('/api/gone').id, url: base + '/api/gone', status: 404, body: '{"error":"gone"}' }) },
    { id: ev('/api/me').id, detail: mkDetail({ eventId: ev('/api/me').id, url: base + '/api/me', body: '{"name":"Ada","courses":[],"settings":{}}', cookie: true }) },
  ]);
  await tab.bringToFront();
  const row = r => panel.locator('li[data-kind=network]').filter({ hasText: ev(r).route }).first();
  const openRow = async r => { if (!(await row(r).locator('details').first().evaluate(d => d.open))) await row(r).locator('summary').first().click(); await row(r).getByTestId('ws-open').waitFor(); return row(r); };

  /* ---------- A + B ---------- */
  await check('A Timeline: Add to suite sits next to Open in API Workspace for a GET', async () => {
    const r = await openRow('/api/courses');
    await r.getByTestId('tl-add-to-suite').waitFor();
    return 'GET row shows both buttons';
  });
  await check('A non-GET (POST) shows why instead of a button', async () => {
    const r = await openRow('/api/orders');
    const why = await r.getByTestId('tl-add-to-suite-why').innerText();
    assert.match(why, /GET requests only.*this request is POST/);
    assert.equal(await r.getByTestId('tl-add-to-suite').count(), 0);
    return why;
  });
  await check('B sheet: name prefilled, Will send, suggested checks in words, first-suite name suggested; Save creates the suite', async () => {
    const r = row('/api/courses');
    await r.getByTestId('tl-add-to-suite').click();
    const sheet = r.getByTestId('suite-sheet');
    await sheet.waitFor();
    assert.equal(await sheet.getByTestId('step-name').inputValue(), 'GET /api/courses');
    assert.equal(await sheet.getByTestId('will-send').innerText(), `Will send: GET ${base}/api/courses?page=1`);
    const labels = await sheet.locator('.suite-check-row label').allInnerTexts();
    assert.deepEqual(labels.map(l => l.trim()), ['Expect HTTP 200', 'Response is a list']);
    assert.deepEqual(await sheet.locator('.suite-check-row input[type=checkbox]').evaluateAll(els => els.map(e => e.checked)), [true, true]);
    assert.match(await sheet.getByTestId('new-suite-name').inputValue(), /^127\.0\.0\.1:\d+ regression$/);
    assert.equal(await sheet.getByTestId('suite-picker').inputValue(), '__new');
    await sheet.getByTestId('new-suite-name').fill('Courses smoke');
    await sheet.scrollIntoViewIfNeeded(); await shot('ar-1-add-to-suite-sheet.png');
    await sheet.getByTestId('sheet-save').click();
    await r.getByTestId('suite-added').waitFor();
    const saved = (await calls('suite.save')).at(-1).suite;
    assert.equal(saved.name, 'Courses smoke'); assert.equal(saved.baseline, null);
    const step = saved.steps[0];
    assert.deepEqual(step.checks.map(c => c.label), ['Expect HTTP 200', 'Response is a list']);
    assert.equal(step.draft.url, base + '/api/courses'); assert.deepEqual(step.draft.query, [{ name: 'page', value: '1' }]);
    assert.deepEqual(step.source, { kind: 'captured', eventId: ev('/api/courses').id });
    assert.ok(step.id && !step.warnings);
    return `suite "${saved.name}" saved with 2 checks, source captured`;
  });
  await check('B non-2xx sample: Save stays disabled until the QA confirms the expected status', async () => {
    const r = await openRow('/api/gone');
    await r.getByTestId('tl-add-to-suite').click();
    const sheet = r.getByTestId('suite-sheet'); await sheet.waitFor();
    assert.equal(await sheet.getByTestId('suite-picker').inputValue() !== '__new', true, 'picker defaults to the existing suite');
    assert.equal(await sheet.getByTestId('sheet-save').isDisabled(), true);
    assert.match(await sheet.getByTestId('sheet-problem').innerText(), /returned HTTP 404.*Confirm the status you expect/);
    assert.match(await sheet.getByTestId('non2xx-note').innerText(), /not a success/);
    await sheet.getByTestId('suggested-checks').locator('input[type=checkbox]').first().check();
    assert.equal(await sheet.getByTestId('sheet-save').isDisabled(), false);
    await sheet.scrollIntoViewIfNeeded(); await shot('ar-2-non2xx-confirm.png');
    await sheet.getByTestId('sheet-save').click(); await r.getByTestId('suite-added').waitFor();
    const saved = (await calls('suite.save')).at(-1).suite;
    assert.equal(saved.steps.length, 2);
    assert.deepEqual(saved.steps[1].checks.map(c => c.label), ['Expect HTTP 404', 'Response is an object']);
    assert.deepEqual(saved.steps[1].checks[0].values, [404]);
    return 'added to the existing suite with "Expect HTTP 404" only after the confirm tick';
  });
  await check('B session-cookie warning shown in the sheet and kept on the step', async () => {
    const r = await openRow('/api/me');
    await r.getByTestId('tl-add-to-suite').click();
    const sheet = r.getByTestId('suite-sheet'); await sheet.waitFor();
    assert.match(await sheet.getByTestId('cookie-warning').innerText(), /session cookie.*without page cookies/);
    const labels = (await sheet.locator('.suite-check-row label').allInnerTexts()).map(l => l.trim());
    assert.deepEqual(labels, ['Expect HTTP 200', 'Response is an object', 'courses is a list', 'settings is an object']);
    await sheet.getByLabel('courses is a list').check();
    await sheet.getByTestId('sheet-save').click(); await r.getByTestId('suite-added').waitFor();
    const step = (await calls('suite.save')).at(-1).suite.steps.at(-1);
    assert.deepEqual(step.warnings, ['session-cookie']);
    assert.ok(step.checks.some(c => c.label === 'courses is a list'));
    return 'warning + warnings:["session-cookie"] + optional field check';
  });

  /* ---------- API Workspace ---------- */
  await check('A Workspace: Add to suite uses the request exactly as sent, even if the draft was edited afterwards', async () => {
    const r = await openRow('/api/courses');
    await r.getByTestId('ws-open').click(); await T('send').waitFor();
    assert.match(await T('suite-entry').innerText(), /send the request once first/);
    await setStub(() => { window.__stub.nextSend = { kind: 'success', response: { status: 200, durationMs: 40,
      headers: { status: 'captured', truncated: false, value: [{ name: 'content-type', value: 'application/json' }] },
      body: { status: 'captured', truncated: false, value: { format: 'json', contentType: 'application/json', text: '[{"id":9}]' } } } }; });
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
    await panel.locator('[data-testid=rows-query] .ws-row input').nth(1).fill('2');
    assert.match(await T('suite-edited-note').innerText(), /as it was sent/);
    const box = T('ws-add-to-suite-box');
    await T('ws-add-to-suite').click();
    const sheet = box.getByTestId('suite-sheet'); await sheet.waitFor();
    assert.match(await sheet.getByTestId('will-send').innerText(), /page=1$/);
    assert.notEqual(await sheet.getByTestId('suite-picker').inputValue(), '__new');
    await sheet.getByTestId('step-name').fill('Course list (as sent)');
    await sheet.getByTestId('sheet-save').click(); await box.getByTestId('suite-added').waitFor();
    const step = (await calls('suite.save')).at(-1).suite.steps.at(-1);
    assert.deepEqual(step.draft.query, [{ name: 'page', value: '1' }]);
    assert.equal(step.source.kind, 'sent');
    await T('suite-entry').scrollIntoViewIfNeeded();
    await shotEl(T('suite-entry'), 'ar-3-workspace-add-to-suite.png');
    return 'draft edited to page=2 after the Send; step stored page=1';
  });
  /* ---------- C: Suites view ---------- */
  await check('C Suites view: list, open, steps with request + checks, masked value inputs and Run disabled until filled', async () => {
    await goSuites();
    assert.match(await panel.locator('[data-testid=suite-item]').first().innerText(), /Courses smoke.*4 steps.*No baseline/s);
    await shot('ar-4-suite-list.png');
    await panel.locator('[data-testid=suite-item]').first().getByTestId('suite-open').click();
    await T('suite-detail').waitFor();
    const reqs = await panel.locator('[data-testid=step-request]').allInnerTexts();
    assert.equal(reqs[0], `GET ${base}/api/courses?page=1`);
    assert.match(await panel.locator('[data-testid=suite-step]').nth(2).innerText(), /Captured with a session cookie/);
    // a step with a masked header value
    await setStub(() => { const s = window.__stub.suites[0]; s.steps[0].draft.headers = [{ name: 'Authorization', value: 'Bearer {{redacted:authorization}}' }]; });
    await reopen();
    assert.match(await T('run-values').innerText(), /Value for authorization/);
    assert.equal(await T('run-suite').isDisabled(), true);
    assert.match(await T('run-missing').innerText(), /Fill in authorization to run/);
    await T('suite-steps').scrollIntoViewIfNeeded();
    await shot('ar-5-suite-steps.png');
    return 'steps list = the requests Run sends; masked header needs a value first';
  });
  await check('C rename suite and step, edit query and expected status, remove a step (confirm)', async () => {
    await T('suite-rename').click(); await T('suite-rename-input').fill('Courses regression'); await panel.getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal(await T('suite-name').innerText(), 'Courses regression');
    const first = panel.locator('[data-testid=suite-step]').first();
    await first.getByTestId('step-edit').click();
    await T('edit-step-name').fill('Course list');
    await panel.getByLabel('Query value 1').fill('1');
    await T('edit-status').fill('200');
    await T('edit-save').click();
    await panel.locator('[data-testid=step-title]').first().filter({ hasText: 'Course list' }).waitFor();
    const last = panel.locator('[data-testid=suite-step]').last();
    await last.getByTestId('step-remove').click(); await last.getByTestId('step-remove-confirm').click();
    await panel.waitForFunction(() => document.querySelectorAll('[data-testid=suite-step]').length === 3);
    const saved = (await calls('suite.save')).at(-1).suite;
    assert.equal(saved.steps.length, 3); assert.equal(saved.name, 'Courses regression');
    // keep a simple, secret-free suite for the run checks: step ids stay stable
    assert.ok(saved.steps.every(s => s.id));
    return 'renamed, edited, removed; ids unchanged';
  });
  await check('C Run needs host access: the origin is listed, Authorize is one click, Run is disabled until then', async () => {
    await setStub(() => { window.__stub.granted = false; window.__stub.perm = []; });
    await reopen();
    await panel.locator('[data-testid=authorize-run]').first().waitFor();
    assert.equal(await T('run-suite').isDisabled(), true);
    assert.match(await panel.locator('[data-testid=run-origin]').first().innerText(), /not authorized/);
    await T('run-origins').scrollIntoViewIfNeeded();
    await shotEl(T('suite-run-card'), 'ar-5b-authorize-origin.png');
    await panel.locator('[data-testid=authorize-run]').first().click();
    await panel.locator('[data-testid=run-origin][data-granted=true]').first().waitFor();
    const perm = await stubGet('perm'); assert.equal(perm.length, 1); assert.match(perm[0].origins[0], /^http:\/\/127\.0\.0\.1:\d+\/\*$/);
    assert.equal(await T('run-suite').isDisabled(), true, 'still waiting for the masked value');
    await T('run-value-authorization').fill('x');
    assert.equal(await T('run-suite').isDisabled(), false);
    return 'permissions.request(' + JSON.stringify(perm[0]) + ') then Run enabled';
  });
  await check('C Run: one click is one run (double click), Stop shows done vs remaining, results are distinct states', async () => {
    await setStub(() => { const s = window.__stub.suites[0]; s.steps[0].draft.headers = []; window.__stub.stepDelay = 700; window.__stub.outcomes = { 'Course list': 'fail' }; });
    await reopen();
    await T('run-suite').dblclick();
    await panel.locator('[data-testid=stop-run]').waitFor();
    assert.equal(await T('run-suite').isDisabled(), true);
    await panel.waitForFunction(() => [...document.querySelectorAll('[data-testid=suite-step]')].length > 0);
    await sleep(900);
    await T('stop-run').click();
    await panel.locator('[data-testid=run-result][data-run-state=stopped]').waitFor();
    const runs1 = await calls('suite.run'); assert.equal(runs1.length, 1, 'double click = exactly one suite.run');
    const head = await T('run-headline').innerText();
    assert.match(head, /^Stopped: \d of 3 done, \d not run$/);
    const states = await panel.locator('[data-testid=step-state]').evaluateAll(els => els.map(e => e.dataset.state));
    assert.ok(states.includes('not-run') && states.some(s => s !== 'not-run'), states.join());
    await shot('ar-6-stopped.png');
    return `${head} · states ${states.join(',')} · suite.run called once`;
  });
  await check('C Run result: first failure + reason first, expected/actual per check, evidence collapsed, HTTP 200 never PASS by itself', async () => {
    await setStub(() => { window.__stub.stepDelay = 0; window.__stub.outcomes = { 'Course list': 'fail', 'GET /api/gone': 'blocked' }; });
    await T('run-suite').click();
    await panel.locator('[data-testid=run-result][data-run-state=completed]').waitFor();
    assert.equal(await T('first-failure-reason').innerText(), 'Expected a list, received an object. HTTP 200.');
    assert.match(await T('first-failure').innerText(), /First failure: Course list/);
    const states = await panel.locator('[data-testid=step-state]').evaluateAll(els => els.map(e => e.dataset.state));
    assert.deepEqual(states, ['failed', 'blocked', 'passed']);
    const texts = await panel.locator('[data-testid=step-state]').allInnerTexts();
    assert.deepEqual(texts.map(t => t.replace(/^\S+\s/, '')), ['FAIL', 'BLOCKED', 'PASS']);
    const failStep = panel.locator('[data-testid=result-step]').first();
    const checks = await failStep.locator('[data-testid=check-result]').allInnerTexts();
    assert.ok(checks.some(c => /PASS.*Expect HTTP 200/s.test(c)) && checks.some(c => /FAIL.*Response is a list.*Expected\s+array.*Actual\s+object/s.test(c)), checks.join('|'));
    assert.equal(await failStep.getByTestId('evidence').evaluate(e => e.open), false, 'evidence is collapsed');
    await failStep.getByTestId('evidence').locator('summary').click();
    assert.match(await failStep.getByTestId('evidence').innerText(), /HTTP 200.*Response headers.*authorization: \[REDACTED\]/s);
    await panel.locator('[data-testid=run-result]').scrollIntoViewIfNeeded();
    await shotEl(T('run-result'), 'ar-7-run-result.png');
    return 'first failure "Expected a list, received an object. HTTP 200."; FAIL/BLOCKED/PASS';
  });
  await check('C masked values: used for one run only, cleared after, never saved', async () => {
    await setStub(() => { const s = window.__stub.suites[0]; s.steps[0].draft.headers = [{ name: 'Authorization', value: 'Bearer {{redacted:authorization}}' }]; window.__stub.outcomes = {}; });
    await reopen();
    await T('run-value-authorization').fill(SECRET);
    await T('run-suite').click();
    await panel.locator('[data-testid=run-result][data-run-state=completed]').waitFor();
    const run = (await calls('suite.run')).at(-1);
    assert.deepEqual(run.replacements, { authorization: SECRET });
    assert.equal(await T('run-value-authorization').inputValue(), '', 'cleared after the run');
    const rest = JSON.stringify((await stubGet('calls')).filter(c => c.type !== 'suite.run'));
    assert.ok(!rest.includes(SECRET), 'secret appears only in the suite.run message');
    assert.ok(!(await panel.content()).includes(SECRET), 'secret not in the panel DOM');
    const stored = JSON.stringify(await control.evaluate(async () => (await import(chrome.runtime.getURL('store/index.js'))).dumpStore()));
    assert.ok(!stored.includes(SECRET));
    return 'replacements only on suite.run; field cleared; absent from other messages, DOM and IndexedDB';
  });

  /* ---------- M6 ---------- */
  await runBaselineChecks();
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await context?.close().catch(() => {});
  server.close();
  await sleep(300);
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'suite-ui.md'), report);
console.log(report);
if (failures.length) { console.error('suite UI failed'); process.exit(1); }


async function runBaselineChecks() {
  const shotM6 = (name) => shot(name, evidenceM6);
  const runNow = async () => { await T('run-suite').click(); await panel.locator('[data-testid=run-result][data-run-state=completed]').first().waitFor(); await T('run-suite').waitFor(); await panel.waitForFunction(() => !document.querySelector('[data-testid=stop-run]')); };
  const outcomes = o => setStub(x => { window.__stub.outcomes = x; window.__stub.stepDelay = 0; }, o);
  await check('M6 setup: a fresh two-step suite, first Good run has no comparison and offers Set as baseline', async () => {
    await setStub(() => {
      const mk = (id, name, url, checks) => ({ id, name, draft: { method: 'GET', url, query: [], headers: [], body: null }, checks, source: { kind: 'sent' } });
      window.__stub.suites = [{ id: 'su-m6', name: 'Course API', baseline: null, createdAt: 1, updatedAt: 1, steps: [
        mk('st-courses', 'Course list', 'http://127.0.0.1/courses', [{ id: 'k-s', label: 'Expect HTTP 200', kind: 'status', values: [200] }, { id: 'k-l', label: 'Response is a list', kind: 'type', path: [], type: 'array' }]),
        mk('st-profile', 'Profile', 'http://127.0.0.1/profile', [{ id: 'k-p', label: 'Expect HTTP 200', kind: 'status', values: [200] }]),
      ] }];
      window.__stub.runs = []; window.__stub.calls = [];
    });
    await openSuite('Course API');
    assert.match(await T('baseline-line').innerText(), /No baseline yet/);
    await outcomes({});
    await runNow();
    assert.equal(await T('comparison').count(), 0);
    assert.match(await T('run-headline').innerText(), /^All 2 steps passed their checks$/);
    await T('set-baseline').scrollIntoViewIfNeeded();
    await shotEl(T('run-result'), 'm6-1-good-run-set-baseline.png', evidenceM6);
    return 'Good run: 2 PASS, "Set as baseline" offered, no comparison';
  });
  await check('M6 D: Set as baseline is explicit; header shows "Baseline: <time>"; the run says it is the baseline', async () => {
    assert.equal((await calls('suite.setBaseline')).length, 0, 'nothing set automatically');
    await T('set-baseline').click();
    await T('is-baseline').waitFor();
    assert.match(await T('baseline-line').innerText(), /^Baseline: \d{1,2} [A-Z][a-z]{2} \d\d:\d\d:\d\d$/);
    assert.equal((await calls('suite.setBaseline')).length, 1);
    await T('suite-header').scrollIntoViewIfNeeded();
    await shotM6('m6-2-baseline-set.png');
    return 'baseline set on the click only';
  });
  await check('M6 E: Changed run shows exactly one New failure first, with baseline vs current expected/actual and both evidence', async () => {
    await outcomes({ 'Course list': 'fail' });
    await runNow();
    assert.equal(await T('cmp-headline').innerText(), '1 new failure');
    assert.equal(await T('cmp-failing-line').innerText(), 'Course list · Expected a list, received an object. HTTP 200.');
    const groups = await panel.locator('[data-testid=cmp-group]').evaluateAll(els => els.map(e => e.dataset.label));
    assert.deepEqual(groups, ['new-failure']);
    assert.match(await T('cmp-unchanged').innerText(), /2 unchanged/);
    const item = panel.locator('[data-testid=cmp-item]').first();
    await item.locator('summary').first().click();
    const sides = await item.locator('.cmp-side > p > strong').allInnerTexts();
    assert.deepEqual(sides.slice(0, 2), ['This run', 'Baseline'], 'current first');
    const base = await item.getByTestId('cmp-baseline').innerText(), cur = await item.getByTestId('cmp-current').innerText();
    assert.match(base, /PASS.*Response is a list.*Expected\s+array.*Actual\s+array/s);
    assert.match(cur, /FAIL.*Response is a list.*Expected\s+array.*Actual\s+object.*Expected a list, received an object\. HTTP 200\./s);
    await item.getByTestId('cmp-baseline').getByTestId('evidence').locator('summary').click();
    await item.getByTestId('cmp-current').getByTestId('evidence').locator('summary').click();
    assert.match(await item.getByTestId('cmp-baseline').innerText(), /"id":1/);
    assert.match(await item.getByTestId('cmp-current').innerText(), /"error":"not a list"/);
    await T('comparison').scrollIntoViewIfNeeded();
    await shotEl(T('run-result'), 'm6-3-new-failure.png', evidenceM6);
    return 'headline "1 new failure" + "Course list · Expected a list, received an object. HTTP 200."; Profile step stays PASS (unchanged)';
  });
  await check('M6 E: Reset run shows "Matches baseline · No new failures" and no Fixed group', async () => {
    await outcomes({});
    await runNow();
    assert.equal(await T('cmp-headline').innerText(), 'Matches baseline · No new failures');
    assert.equal(await panel.locator('[data-testid=cmp-group]').count(), 0);
    assert.ok(!(await T('comparison').innerText()).includes('Fixed'));
    await shotEl(T('comparison'), 'm6-4-matches-baseline.png', evidenceM6);
    return 'matches baseline, nothing marked Fixed';
  });
  await check('M6 D: replacing an existing baseline asks once; Fixed is shown when a failing baseline turns passing', async () => {
    await outcomes({ 'Course list': 'fail' });
    await runNow();
    await T('set-baseline').click();
    await T('baseline-confirm').waitFor();
    assert.match(await T('baseline-confirm').innerText(), /Replace the baseline from .* with this run\?/);
    assert.equal((await calls('suite.setBaseline')).length, 1, 'not replaced before the QA confirms');
    await shotEl(T('baseline-confirm'), 'm6-5-replace-baseline-ask.png', evidenceM6);
    await T('baseline-confirm-yes').click(); await T('is-baseline').waitFor();
    assert.equal((await calls('suite.setBaseline')).length, 2);
    await outcomes({});
    await runNow();
    assert.equal(await T('cmp-headline').innerText(), '1 fixed');
    assert.deepEqual(await panel.locator('[data-testid=cmp-group]').evaluateAll(els => els.map(e => e.dataset.label)), ['fixed']);
    await shotEl(T('comparison'), 'm6-6-fixed.png', evidenceM6);
    return 'one confirm to replace; Good after a failing baseline = "1 fixed"';
  });
  await check('M6 E: editing a step\'s expected check shows Changed for that step on the next run', async () => {
    await panel.locator('[data-testid=suite-step]').first().getByTestId('step-edit').click();
    await T('edit-status').fill('201'); await T('edit-save').click();
    await panel.locator('[data-testid=suite-step]').first().getByTestId('step-checks').getByText('Expect HTTP 201').waitFor();
    await runNow();
    const groups = await panel.locator('[data-testid=cmp-group]').evaluateAll(els => els.map(e => e.dataset.label));
    assert.deepEqual(groups, ['fixed', 'changed'], 'the list check is Fixed (baseline was failing); the edited status check is Changed');
    const item = panel.locator('[data-testid=cmp-item][data-label=changed]');
    assert.match(await item.locator('summary').first().innerText(), /Course list · Expect HTTP 201 · Check changed since the baseline/);
    await T('comparison').scrollIntoViewIfNeeded();
    await shotEl(T('comparison'), 'm6-7-changed.png', evidenceM6);
    return 'Changed with the reason, not a failure';
  });
  await check('M6: after leaving and reopening the suite, the baseline is still shown', async () => {
    await reopen();
    assert.match(await T('baseline-line').innerText(), /^Baseline: /);
    assert.equal(await panel.locator('[data-testid=run-result]').count(), 1, 'latest run is shown again');
    return 'baseline line and latest run restored from the stored suite and runs';
  });
}
