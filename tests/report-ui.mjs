import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertDisabled, assertFocusRing, assertHover, assertRecognisable } from './native/button-styles.mjs';

// RI-U2 (+ the panel part of RI-U1): Session report, Investigate failure, mode setting and the finding-card buttons at 360 px.
// REAL extension build, real recorder and store for the session; the RI worker routes (ui.*, report.*, investigate.*) are STUBBED here
// (the stub lives only in this test, installed with addInitScript). workspace.getDetail/originInfo are stubbed so Open in API Workspace and Add to suite show.
const evidence = 'evidence/report/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# Session report UI (Playwright, 360 px, real extension, stubbed RI worker)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TYPED = 'QAW_TYPED_SECRET_7710';

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"boom"}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Shop</title><body>shop</body>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const stubScript = `(() => {
  const BASE = ${JSON.stringify(base)};
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  const stub = window.__stub = { calls: [], mode: 'full', intent: null, finishing: 0, report: null, plans: {}, runs: {}, results: [], delay: 0, granted: false, perm: [], detailIds: new Set(), reportError: null };
  const detail = id => ({ eventId: id, sessionId: 's1', method: 'GET', url: part('captured', { value: BASE + '/api/orders' }), query: part('captured', { value: [] }),
    headers: part('captured', { value: [{ name: 'accept', value: 'application/json' }] }), body: part('unsupported', { contentType: '' }),
    response: { status: 200, durationMs: 42, headers: part('unavailable', { reason: 'n/a' }), body: part('captured', { value: { format: 'json', contentType: 'application/json', text: '[{"id":1}]' } }) } });
  const save = () => sessionStorage.setItem('stubState', JSON.stringify({ mode: stub.mode, granted: stub.granted, results: stub.results, clean: stub.clean, reportError: stub.reportError, intent: stub.intent }));
  stub.save = save;
  try { Object.assign(stub, JSON.parse(sessionStorage.getItem('stubState') || '{}')); } catch {}
  const handle = async m => {
    stub.calls.push(JSON.parse(JSON.stringify(m)));
    switch (m.type) {
      case 'ui.getMode': return { ok: true, mode: stub.mode };
      case 'ui.setMode': stub.mode = m.mode; save(); return { ok: true };
      case 'ui.status': { const finishing = stub.finishing > 0; if (finishing) stub.finishing--; return { ok: true, status: { recording: false, finishing } }; }
      case 'ui.takeIntent': { const intent = stub.intent; stub.intent = null; save(); return { ok: true, intent }; }
      case 'report.get': { if (stub.reportError) return { ok: false, error: stub.reportError }; const r = stub.report(m.sessionId); if (stub.clean) Object.assign(r, { summary: { ...r.summary, groups: [], totalOccurrences: 0 }, groupCount: 0, occurrenceCount: 0, investigable: {} }); return { ok: true, report: r }; }
      case 'investigate.plan': { if (!stub.plans[m.groupKey]) return { ok: false, error: 'unknown group' }; const plan = stub.plans[m.groupKey](m.sessionId); if (stub.granted) delete plan.needsOrigin; return { ok: true, plan }; }
      case 'investigate.run': {
        if (stub.delay) await new Promise(r => setTimeout(r, stub.delay));
        const make = stub.runs[m.groupKey]; if (!make) return { ok: false, error: 'unknown group' };
        const result = make(m); stub.results.push(result); save(); return { ok: true, result };
      }
      case 'investigate.list': return { ok: true, results: stub.results.filter(r => r.sessionId === m.sessionId) };
      case 'workspace.getDetail': return { ok: true, detail: stub.detailIds.has(m.eventId) ? detail(m.eventId) : null };
      case 'workspace.originInfo': { const u = new URL(m.url.replace(/{{redacted:[^}]+}}/g, 'x')); return { ok: true, info: { origin: u.origin, permissionPattern: u.origin + '/*', granted: stub.granted } }; }
    }
  };
  window.__applySetup = ([sid, ordersId, keys, base]) => {
    const s = window.__stub;
    s.detailIds.add(ordersId);
    const g = (key, over = {}) => ({ key, source: 'technical', kind: 'http-5xx', title: 'HTTP 500', method: 'GET', host: '127.0.0.1', route: '/api/orders', code: '500', occurrences: 8, evidenceRefs: [ordersId], ...over });
    const groups = [g(keys.orders),
      g(keys.note, { source: 'assertion', kind: 'FAIL', title: 'Response is a list', route: '/api/items', code: 'rule-list', occurrences: 2, expected: 'an array', actual: 'an object' }),
      g(keys.console, { kind: 'console-error', title: 'Console error: Cannot read properties of undefined', method: undefined, host: undefined, route: undefined, occurrences: 1 })];
    const plan = (key, over) => sessionId => ({ sessionId, groupKey: key, replayable: true, eventId: ordersId, checks: [{ id: 'status', label: 'HTTP status is not 5xx' }],
      draft: { method: 'GET', url: base + '/api/orders/{{redacted:path-3}}', query: [{ name: 'page', value: '1' }], headers: [], body: null }, ...over });
    s.plans[keys.orders] = plan(keys.orders, { needsOrigin: base, needsValues: ['path-3'] });
    s.plans[keys.note] = plan(keys.note, {});
    s.plans[keys.console] = sessionId => ({ sessionId, groupKey: keys.console, replayable: false, reason: 'console', explanation: 'A console error has no request to repeat.', eventId: ordersId, checks: [] });
    const result = (m, over) => ({ id: 'r-' + m.requestId, sessionId: m.sessionId, groupKey: m.groupKey, originalEventId: ordersId, requestId: m.requestId, at: Date.now(), requestsSent: 1, checks: [], ...over });
    s.runs[keys.orders] = m => result(m, { verdict: 'not-reproduced', headline: 'Not reproduced on this attempt', explanation: 'The request returned HTTP 200 this time and the related check passed; the original was HTTP 500.',
      original: { status: 500, summary: 'GET /api/orders returned HTTP 500' }, replay: { status: 200, durationMs: 41, excerpt: '[{"id":1,"token":"[REDACTED]"}]' },
      checks: [{ checkId: 'status', label: 'HTTP status is not 5xx', checkFingerprint: 'http-class:5xx', verdict: 'FAIL', expected: '5xx', actual: 200, reason: '' }] });
    s.runs[keys.note] = m => result(m, { verdict: 'reproduced', headline: 'Reproduced', explanation: 'The response is still an object instead of a list.',
      original: { status: 200, summary: 'GET /api/items: expected an array, got an object' }, replay: { status: 200, durationMs: 30 },
      checks: [{ checkId: 'rule-list', label: 'Response is a list', checkFingerprint: 'g', verdict: 'FAIL', expected: 'an array', actual: 'an object', reason: 'Unexpected field type.' }] });
    s.runs[keys.console] = m => result(m, { requestsSent: 0, verdict: 'not-replayed', headline: 'Not replayed', explanation: 'A console error has no request to repeat. Nothing was sent.', original: { summary: 'Console error' } });
    s.report = sessionId => ({ sessionId, tab: { title: 'Shop', host: '127.0.0.1', url: '/' }, startedAt: Date.now() - 98000, endedAt: Date.now(),
      summary: { scope: { kind: 'web-session', sessionId }, groups, totalOccurrences: 11, notConcluded: [], checks: { ran: [], notRun: [], notDefects: [] } }, groupCount: 3, occurrenceCount: 11,
      checked: [{ id: 'technical', label: 'Technical checks (HTTP 4xx/5xx, network failures, console errors)', ran: true }, { id: 'assertions', label: 'Custom assertions did not run', ran: false, detail: 'no profile was selected before Start' }],
      investigable: Object.fromEntries(groups.map(x => [x.key, s.plans[x.key](sessionId)])) });
  };
  try { const a = sessionStorage.getItem('stubSetup'); if (a) window.__applySetup(JSON.parse(a)); } catch {}
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  const mine = m => m && typeof m.type === 'string' && (/^(ui|report|investigate)\\./.test(m.type) || m.type === 'workspace.getDetail' || m.type === 'workspace.originInfo');
  chrome.runtime.sendMessage = (m, ...rest) => mine(m) ? handle(m) : real(m, ...rest);
  chrome.permissions.request = async req => { stub.perm.push(req); stub.granted = true; save(); return true; };
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-report-'));
const extension = path.resolve('dist');
let context, panel, tab, control;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const stubGet = key => panel.evaluate(k => window.__stub[k], key);
const calls = async type => (await stubGet('calls')).filter(c => c.type === type);
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
};
const storeInfo = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return { id: session?.sessionId, events: session ? (await s.listEvents(session.sessionId)).map(r => r.event).filter(e => e.kind === 'network') : [] };
});

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', sw.url()).href;
  tab = await context.newPage(); await tab.goto(base + '/');
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.addInitScript(stubScript);
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);

  await check('M1 Mode choice under the title: two radios (Full panel / Quick popup (Lite)), one click, one set only, hint line, no Settings disclosure; Lite then Full sent as ui.setMode; kept after reload', async () => {
    await panel.waitForFunction(() => document.querySelector('[data-testid=mode-full]')?.checked === true);
    assert.equal(await panel.locator('input[type=radio]').count(), 2, 'exactly one radio set in the whole panel');
    assert.equal(await T('settings').count(), 0, 'no Settings disclosure');
    const place = await panel.evaluate(() => { const h = document.querySelector('h1').getBoundingClientRect(), r = document.querySelector('[data-testid=mode-choice]').getBoundingClientRect(), hint = document.querySelector('[data-testid=mode-hint]').getBoundingClientRect(); return { h1: h.bottom, radios: [r.top, r.bottom], hint: hint.top, right: Math.max(r.right, hint.right) }; });
    assert.ok(place.radios[0] >= place.h1 - 2 && place.radios[0] - place.h1 < 40, `radios right under the title ${JSON.stringify(place)}`);
    assert.ok(place.hint >= place.radios[1] - 2 && place.hint - place.radios[1] < 12, 'the hint is directly under the radios');
    assert.ok(place.right <= 360, 'wraps inside 360 px');
    assert.equal((await T('mode-hint').innerText()).trim(), 'You can close the full panel while recording.');
    assert.deepEqual(await panel.locator('[data-testid=mode-choice] label').allInnerTexts(), ['Full panel', 'Quick popup (Lite)']);
    await T('mode-lite').check();
    assert.deepEqual((await calls('ui.setMode')).map(c => c.mode), ['lite']);
    await shot('01-mode-choice-lite.png');
    await T('mode-full').check();
    assert.deepEqual((await calls('ui.setMode')).map(c => c.mode), ['lite', 'full']);
    await T('mode-lite').check();
    await panel.reload();
    await panel.waitForFunction(() => document.querySelector('[data-testid=mode-lite]')?.checked === true);
    await T('mode-full').check();
    return 'two radios under the title, hint below, one set; Lite and Full sent as ui.setMode; the stored choice is shown after reload';
  });

  /* Record a real session with a failing request so the panel has a session */
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  for (let i = 0; i < 3; i++) await tab.evaluate(() => fetch('/api/orders?page=1').then(r => r.text()));
  let info;
  for (let i = 0; i < 100; i++) { info = await storeInfo(); if (info.events.filter(e => e.route.includes('/api/orders')).length >= 3) break; await sleep(100); }
  const orders = info.events.find(e => e.route.includes('/api/orders'));
  assert.ok(orders, 'captured the failing request');
  const sessionId = info.id;
  const keys = { orders: 'technical|http-5xx|GET|127.0.0.1|/api/orders|500', note: 'assertion|FAIL|GET|127.0.0.1|/api/items|rule-list', console: 'technical|console-error||||' };
  await panel.evaluate(args => { sessionStorage.setItem('stubSetup', JSON.stringify(args)); window.__applySetup(args); }, [sessionId, orders.id, keys, base]);

  await check('R1 Stop in Full lands on the report of the session just stopped; "Finishing…" while the worker flushes, then the report', async () => {
    await panel.evaluate(() => { window.__stub.finishing = 3; });
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await T('report-groups-list').waitFor();
    assert.equal(await T('nav-report').getAttribute('aria-pressed'), 'true');
    assert.equal((await calls('report.get')).at(-1).sessionId, sessionId);
    assert.match(await T('report-site').innerText(), /Shop · 127\.0\.0\.1/);
    assert.match(await T('report-time').innerText(), /^Recorded \d\d:\d\d:\d\d – \d\d:\d\d:\d\d \(1:\d\d\)$/);
    assert.match(await T('report-counts').innerText(), /3 issue groups · 11 occurrences/);
    assert.ok((await calls('ui.status')).length >= 3, 'polled ui.status while finishing');
    return 'report for the stopped session; site, time, "3 issue groups · 11 occurrences"';
  });
  await check('R2 Each group: error, endpoint, Investigate failure (primary), View timeline, Open evidence; "Custom assertions did not run" listed', async () => {
    const first = T('report-group').first();
    assert.match(await first.getByTestId('group-error').innerText(), /HTTP 500/);
    assert.match(await first.getByTestId('group-endpoint').innerText(), /GET 127\.0\.0\.1\/api\/orders/);
    assert.match(await first.getByTestId('group-count').innerText(), /× 8/);
    assert.equal(await first.getByTestId('investigate').getAttribute('class'), 'primary');
    for (const id of ['view-timeline', 'open-evidence']) assert.equal(await first.getByTestId(id).count(), 1);
    assert.match(await T('group-expected').innerText(), /Expected an array, actual an object/);
    assert.match(await T('report-checked').innerText(), /Custom assertions did not run/);
    assert.equal(await T('report-copy').count(), 1); assert.equal(await T('export-session').count(), 1);
    await shot('02-report-groups.png');
    return 'buttons present; Copy report and export kept';
  });
  await check('R3 Investigate (origin + value needed): plan first, Send disabled until authorized and typed; double click = ONE investigate.run; typed value not kept', async () => {
    await panel.evaluate(() => { window.__stub.delay = 600; });
    const card = T('report-group').first();
    await card.getByTestId('investigate').click();
    await T('inv-plan').waitFor();
    assert.match(await T('inv-will-send').innerText(), /Will send once: GET .*\/api\/orders\/…\?page=1/);
    assert.equal(await T('inv-send').isDisabled(), true);
    await shot('03-plan-needs.png');
    await T('inv-authorize').click();
    await T('inv-origin-ok').waitFor();
    assert.equal(await T('inv-send').isDisabled(), true, 'still needs the typed value');
    assert.equal(await T('inv-value-path-3').getAttribute('type'), 'password');
    await T('inv-value-path-3').fill(TYPED);
    assert.equal(await T('inv-send').isDisabled(), false);
    await T('inv-send').scrollIntoViewIfNeeded();
    const box = await T('inv-send').boundingBox();
    await panel.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await panel.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await T('investigate-result').waitFor();
    const runs = await calls('investigate.run');
    assert.equal(runs.length, 1, 'double click sent one run');
    assert.deepEqual([runs[0].sessionId, runs[0].groupKey], [sessionId, keys.orders]);
    assert.deepEqual(runs[0].replacements, { 'path-3': TYPED });
    assert.ok(runs[0].requestId.length > 8);
    assert.equal(await T('inv-value-path-3').count(), 0, 'the value field is gone after the run');
    assert.equal((await panel.content()).includes(TYPED), false, 'typed value is nowhere in the page');
    const dump = await control.evaluate(async () => JSON.stringify(await (await import(chrome.runtime.getURL('store/index.js'))).dumpStore()));
    assert.equal(dump.includes(TYPED), false);
    return 'plan shows needs; authorize + value enable Send; one run call with the sessionId + groupKey captured at render; typed value not stored';
  });
  await check('R4 Verdict card: Not reproduced on this attempt; original and this attempt separate; masked excerpt; checks; Open in API Workspace and Add to suite', async () => {
    const card = T('report-group').first().getByTestId('investigate-result');
    assert.equal(await card.getAttribute('data-verdict'), 'not-reproduced');
    assert.equal(await card.getAttribute('data-requests-sent'), '1');
    assert.match(await card.getByTestId('inv-headline').innerText(), /Not reproduced on this attempt/);
    assert.match(await card.getByTestId('inv-original').innerText(), /HTTP 500/);
    assert.match(await card.getByTestId('inv-replay').innerText(), /HTTP 200 · 41 ms/);
    assert.match(await card.getByTestId('inv-excerpt').innerText(), /\[REDACTED\]/);
    assert.match(await card.getByTestId('inv-checks').innerText(), /Same failure as the original: no[\s\S]*HTTP 200, original HTTP 500/);
    assert.equal(await card.getByTestId('inv-open-workspace').count(), 1);
    await card.getByTestId('inv-add-to-suite').waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot('04-verdict-not-reproduced.png');
    return 'headline, original vs this attempt, excerpt, PASS check, Open in API Workspace, Add to suite';
  });
  await check('R5 Reproduced (assertion): expected, actual and the check that ran; no origin or value asked', async () => {
    const card = T('report-group').nth(1);
    await card.getByTestId('investigate').click();
    await T('inv-send').waitFor();
    assert.equal(await T('inv-authorize').count(), 0); assert.equal(await T('inv-values').count(), 0);
    await T('inv-send').click();
    const res = card.getByTestId('investigate-result');
    await res.waitFor();
    assert.equal(await res.getAttribute('data-verdict'), 'reproduced');
    assert.match(await res.getByTestId('inv-checks').innerText(), /Response is a list: FAIL[\s\S]*expected "an array", actual "an object"/);
    await res.scrollIntoViewIfNeeded();
    await shot('05-verdict-reproduced.png');
    return 'FAIL with expected "an array" / actual "an object"';
  });
  await check('R6 Not replayed (console): one click, 0 requests sent, reason, Open evidence', async () => {
    const card = T('report-group').nth(2);
    await card.getByTestId('investigate').click();
    const res = card.getByTestId('investigate-result');
    await res.waitFor();
    assert.equal(await res.getAttribute('data-verdict'), 'not-replayed');
    assert.equal(await res.getAttribute('data-requests-sent'), '0');
    assert.match(await res.getByTestId('inv-sent').innerText(), /0 requests sent/);
    assert.equal(await res.getByTestId('inv-open-evidence').count(), 1);
    assert.equal((await calls('investigate.run')).length, 3);
    await res.scrollIntoViewIfNeeded();
    await shot('06-verdict-not-replayed.png');
    return '"0 requests sent" and Open evidence';
  });
  await check('R7 Inconclusive: the authentication sentence is shown as given', async () => {
    await panel.evaluate(([key]) => { const s = window.__stub; s.runs[key] = m => ({ id: 'r2', sessionId: m.sessionId, groupKey: m.groupKey, requestId: m.requestId, at: Date.now() + 5, requestsSent: 1, checks: [],
      verdict: 'inconclusive', headline: 'Inconclusive', explanation: 'Replay was blocked by authentication (HTTP 401); the original failure was HTTP 500.', original: { status: 500, summary: 'GET /api/orders returned HTTP 500' }, replay: { status: 401, durationMs: 20 } }); }, [keys.orders]);
    const card = T('report-group').first();
    await card.getByTestId('investigate').click();
    await T('inv-send').waitFor();
    await T('inv-value-path-3').fill(TYPED);
    await T('inv-send').click();
    await panel.waitForFunction(() => document.querySelector('[data-testid=report-group] [data-testid=inv-headline]')?.textContent === 'Inconclusive');
    assert.match(await card.getByTestId('inv-explanation').innerText(), /blocked by authentication \(HTTP 401\)/);
    assert.equal(await card.getByTestId('investigate-result').getAttribute('data-verdict'), 'inconclusive');
    return 'auth sentence shown';
  });
  await check('R8 Reopening the panel shows the earlier verdicts again (investigate.list)', async () => {
    await sleep(500);
    await panel.reload();
    await T('report-group').first().waitFor();
    assert.equal(await T('investigate-result').count(), 3);
    return '3 stored verdicts shown after reload';
  });
  await check('R9 Open evidence leaves the report for the Timeline; the Report tab returns', async () => {
    await T('report-group').first().getByTestId('open-evidence').click();
    await panel.locator('li[data-kind=network]').first().waitFor();
    assert.equal(await T('nav-report').getAttribute('aria-pressed'), 'false');
    await T('nav-report').click();
    await T('report').waitFor();
    return 'timeline row opened; Report tab returns';
  });
  await check('R10 Clean session: "No issues found by the checks that ran" and the list of what was checked', async () => {
    await panel.evaluate(() => { window.__stub.clean = true; window.__stub.save(); });
    await sleep(500);   // the panel stores the open view per session; let that write finish before reloading
    await panel.reload();
    await T('report-clean').waitFor();
    assert.match(await T('report-clean').innerText(), /No issues found by the checks that ran/);
    assert.match(await T('report-counts').innerText(), /0 issue groups · 0 occurrences/);
    assert.match(await T('report-checked').innerText(), /Technical checks[\s\S]*Custom assertions did not run/);
    await shot('07-report-clean.png');
    return 'clean message + checked list';
  });
  await check('R11 Lite intent: the panel opens on the report of the intent session (ui.takeIntent)', async () => {
    await panel.getByRole('button', { name: 'Timeline' }).click();
    await panel.evaluate(sid => { window.__stub.intent = { view: 'report', sessionId: sid, at: Date.now() }; }, sessionId);
    await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
    await T('report').waitFor();
    assert.equal(await T('nav-report').getAttribute('aria-pressed'), 'true');
    return 'report shown from the intent';
  });
  await check('R12 Report error is explained with a retry (no blank panel)', async () => {
    await panel.evaluate(() => { window.__stub.reportError = 'This session is no longer stored.'; });
    await panel.getByRole('button', { name: 'Timeline' }).click(); await T('nav-report').click();
    await T('report-error').waitFor();
    assert.match(await T('report-error').innerText(), /no longer stored/);
    await panel.evaluate(() => { window.__stub.reportError = null; });
    await panel.getByRole('button', { name: 'Try again' }).click();
    await T('report-clean').waitFor();
    return 'error text + Try again';
  });

  /* ---- Finding-card buttons: recognisable before hover, one primary, hover without layout shift, focus ring, disabled ---- */
  await check('B1 Report finding card: Investigate failure (the one primary), View timeline, Open evidence, Copy report, Open in API Workspace, Add to suite are recognisable before hover (text >= 4.5:1, border >= 3:1, fill differs); hover changes colour only; focus ring; Send disabled looks disabled', async () => {
    await panel.evaluate(() => { window.__stub.clean = false; window.__stub.save(); });
    await sleep(500); await panel.reload();
    await T('report-group').first().waitFor();
    const out = [];
    const g = T('report-group').first();
    for (const grp of await T('report-group').all()) assert.equal(await grp.locator('button.primary').count(), 1, 'exactly one primary button per finding card');
    out.push(await assertRecognisable(g.getByTestId('investigate'), 'Investigate failure', 'primary'));
    out.push(await assertRecognisable(g.getByTestId('view-timeline'), 'View timeline'));
    out.push(await assertRecognisable(g.getByTestId('open-evidence'), 'Open evidence'));
    out.push(await assertRecognisable(T('report-copy'), 'Copy report'));
    const verdict = g.getByTestId('investigate-result');
    out.push(await assertRecognisable(verdict.getByTestId('inv-open-workspace'), 'Open in API Workspace'));
    out.push(await assertRecognisable(verdict.getByTestId('inv-add-to-suite'), 'Add to suite'));
    out.push(await assertHover(panel, g.getByTestId('investigate'), 'Investigate failure'));
    out.push(await assertHover(panel, g.getByTestId('view-timeline'), 'View timeline'));
    out.push(await assertHover(panel, verdict.getByTestId('inv-add-to-suite'), 'Add to suite'));
    out.push(await assertFocusRing(panel, g.getByTestId('view-timeline'), 'View timeline'));
    await g.getByTestId('investigate').click();
    await T('inv-send').waitFor();
    out.push(await assertDisabled(panel, T('inv-send'), T('report-copy'), 'Send (needs a value)'));
    await shot('08-finding-buttons.png');
    return out.join('; ');
  });
  await check('B2 Timeline row buttons: Open in API Workspace, Take screenshot, Copy report, Add to suite, Map this request (when present) are recognisable and keep their box on hover', async () => {
    await panel.locator('nav.views').getByRole('button', { name: 'Timeline', exact: true }).click();
    await panel.locator('li[data-kind=network]', { hasText: '/api/orders' }).first().locator('summary').first().click();
    await T('ws-open').first().waitFor();
    const row = panel.locator('li[data-kind=network]', { hasText: '/api/orders' }).first();
    const out = [];
    for (const name of ['Open in API Workspace', 'Take screenshot', 'Copy report', 'Add to suite', 'Map this request']) {
      const b = row.getByRole('button', { name, exact: true }).first();
      if (!(await b.count())) { out.push(`${name}: not on this row`); continue; }
      out.push(await assertRecognisable(b, name));
      out.push(await assertHover(panel, b, name));
    }
    assert.ok(out.filter(x => /text \d/.test(x)).length >= 3, out.join('; '));
    await row.scrollIntoViewIfNeeded();
    await shot('09-row-buttons.png');
    return out.join('; ');
  });
  await check('B3 Dark theme: the same buttons keep text >= 4.5:1 and border >= 3:1, hover changes colour only', async () => {
    await panel.emulateMedia({ colorScheme: 'dark' }); await sleep(400);
    const row = panel.locator('li[data-kind=network]', { hasText: '/api/orders' }).first();
    const out = [];
    for (const name of ['Open in API Workspace', 'Take screenshot', 'Copy report', 'Add to suite']) {
      const b = row.getByRole('button', { name, exact: true }).first();
      out.push(await assertRecognisable(b, name)); out.push(await assertHover(panel, b, name));
    }
    await row.scrollIntoViewIfNeeded();
    await shot('10-row-buttons-dark.png');
    await panel.emulateMedia({ colorScheme: 'light' });
    return out.join('; ');
  });
} finally {
  await writeFile(path.join(evidence, 'report-ui.md'), lines.join('\n') + '\n');
  await context?.close();
  server.close();
}
console.log(lines.join('\n'));
if (failures.length) { console.error('report UI failed'); process.exit(1); }
