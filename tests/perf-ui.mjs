import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// M5 phase 1: Performance Lab + M5-S summary/export UI at 360 px against STUBBED worker replies
// (`perf.*`, `summary.*`, `export.*`, `workspace.*`). The stub lives only here (addInitScript); production code has no stub.
const evidence = 'evidence/M5/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M5 Performance Lab and summary UI (Playwright, 360 px, stubbed worker)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SECRET = 'TYPED_SECRET_Q77';

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"orders":[{"id":1}],"count":1}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Orders app</title><body>orders</body>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const stubScript = `(() => {
  const BASE = ${JSON.stringify(base)};
  const NL = String.fromCharCode(10);
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  const stub = window.__stub = { calls: [], saved: [], detailIds: new Set(), scenario: null, run: null, webSummary: null, fail: {} };
  try { Object.assign(stub, JSON.parse(sessionStorage.getItem('stubInit') || '{}')); } catch {}
  const draft = () => ({ method: 'GET', url: BASE + '/api/orders', query: [{ name: 'page', value: '1' }], headers: [{ name: 'authorization', value: '{{redacted:authorization}}' }], body: null });
  window.__draft = draft;
  const detail = id => ({ eventId: id, sessionId: 's1', method: 'GET', url: part('captured', { value: BASE + '/api/orders' }), query: part('captured', { value: [{ name: 'page', value: '1' }] }),
    headers: part('redacted', { value: [{ name: 'authorization', value: '{{redacted:authorization}}' }] }), body: part('unsupported', { contentType: 'none' }),
    response: { status: 200, durationMs: 42, headers: part('unavailable', { reason: 'n/a' }), body: part('captured', { value: { format: 'json', contentType: 'application/json', text: '{}' } }) } });
  const m = (n, e, p, t) => ({ samples: n, errors: e, errorRatePct: n ? e / n * 100 : null, p95Ms: p, throughputPerSec: n ? t : null });
  const goodRun = (engine, id) => ({ id, scenarioId: 'default', scenarioName: 'Orders flow', engine, resultFormat: engine === 'jmeter' ? 'jmeter-jtl-csv' : 'k6-csv', fileName: 'result', importedAt: 1,
    workload: { virtualUsers: 5, rampUpSeconds: 10, durationSeconds: 60 }, thresholds: { p95Ms: 800, errorRatePct: 5 },
    overall: m(1200, 36, 912, 19.8), perStep: [{ label: 'List orders', metrics: m(600, 4, 420, 9.9) }, { label: 'Create order', metrics: m(600, 32, 1105, 9.9) }],
    verdicts: [{ metric: 'p95Ms', status: 'FAIL', expected: '≤ 800 ms', actual: '912 ms', samples: 1200 }, { metric: 'errorRatePct', status: 'PASS', expected: '≤ 5 %', actual: '3 %', samples: 1200 }],
    errorSamples: [{ index: 7, timestamp: 1, label: 'Create order', responseCode: '500', message: 'Internal Server Error', url: BASE + '/api/orders' }, { index: 19, timestamp: 2, label: 'Create order', responseCode: '503', message: 'Service Unavailable' }], errorSamplesTotal: 36 });
  const emptyRun = id => ({ ...goodRun('jmeter', id), overall: m(0, 0, null, null), perStep: [], errorSamples: [], errorSamplesTotal: 0,
    verdicts: [{ metric: 'p95Ms', status: 'NOT_EVALUATED', reason: 'no samples in the result file' }, { metric: 'errorRatePct', status: 'NOT_EVALUATED', reason: 'not configured' }] });
  const runSum = run => ({ scope: { kind: 'performance-run', runId: run.id }, totalOccurrences: 37, groups: [
    { key: 'p1', source: 'performance', kind: 'threshold-fail', title: 'p95 above limit', code: 'p95Ms', occurrences: 1, expected: '≤ 800 ms', actual: '912 ms', metric: { name: 'p95Ms', samples: 1200 }, evidenceRefs: ['run'] },
    { key: 'p2', source: 'performance', kind: 'sample-error', title: 'Create order: HTTP 500', label: 'Create order', code: '500', occurrences: 36, evidenceRefs: ['7', '19'] }],
    notConcluded: [], checks: { ran: ['Threshold p95 (ms)', 'Threshold error rate (%)', 'Failed samples'], notRun: [], notDefects: [] } });
  const handle = async mm => {
    stub.calls.push(JSON.parse(JSON.stringify(mm)));
    if (stub.fail[mm.type]) return { ok: false, error: stub.fail[mm.type] };
    switch (mm.type) {
      case 'workspace.getDetail': return { ok: true, detail: stub.detailIds.has(mm.eventId) ? detail(mm.eventId) : null };
      case 'workspace.listSaved': return { ok: true, requests: stub.saved };
      case 'perf.buildScenario': {
        // Mirrors the real scenarioFromRequests: absolute URL -> relative + baseUrl; masked placeholders -> secret variable reference.
        const r = mm.requests[0]; let d, label, source;
        if (r.kind === 'saved') { const sv = stub.saved.find(x => x.id === r.id); d = structuredClone(sv.draft); label = sv.name; source = { kind: 'saved', savedId: sv.id }; }
        else { d = { ...draft(), sourceEventId: r.id }; label = 'GET /api/orders'; source = { kind: 'captured', eventId: r.id }; }
        const variables = []; let text = JSON.stringify(d);
        text = text.replace(/{{redacted:([^}]+)}}/g, (_, n) => { if (!variables.some(v => v.name === n)) variables.push({ name: n, secret: true }); return '$' + '{' + n + '}'; });
        d = JSON.parse(text); let baseUrl = '';
        try { const u = new URL(d.url); baseUrl = u.origin; d.url = d.url.slice(u.origin.length); } catch {}
        return { ok: true, scenario: { id: 'built', name: 'Performance scenario', baseUrl, variables, steps: [{ id: 's-' + stub.calls.length, label, source, draft: d, thinkTimeMs: 0, extractions: [] }],
          workload: { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 }, thresholds: {}, createdAt: 1, updatedAt: 1 } }; }
      case 'perf.getScenario': return { ok: true, scenario: stub.scenario };
      case 'perf.saveScenario': stub.scenario = mm.scenario; return { ok: true, scenario: mm.scenario };
      case 'perf.latestRun': return { ok: true, run: stub.run };
      case 'perf.exportPlan': {
        const sec = mm.scenario.variables.filter(v => v.secret).map(v => v.name);
        const jm = mm.engine === 'jmeter';
        const steps = mm.scenario.steps.map(s => s.label).join(' | ');
        return { ok: true, plan: { engine: mm.engine, fileName: 'orders.' + (jm ? 'jmx' : 'k6.js'),
          content: jm ? '<jmeterTestPlan>' + NL + '  <!-- ' + steps + ' -->' + NL + '</jmeterTestPlan>' : 'export default function () {}' + NL + '// steps: ' + steps,
          command: jm ? 'jmeter -n -t orders.jmx -l result.jtl' + sec.map(n => ' -J' + n + '=<value>').join('') : 'k6 run --out csv=result.csv ' + sec.map(n => '-e ' + n + '=<value> ').join('') + 'orders.k6.js',
          resultFormat: jm ? 'jmeter-jtl-csv' : 'k6-csv', secretVariables: sec } }; }
      case 'perf.importResult': {
        if (mm.text.startsWith('BROKEN')) return { ok: true, result: { ok: false, error: 'missing column "elapsed"', line: 1 } };
        const run = mm.text.startsWith('NOSAMPLES') ? emptyRun('run2') : goodRun(mm.engine, 'run1');
        run.fileName = mm.fileName; stub.run = run; return { ok: true, result: { ok: true, run } };
      }
      case 'summary.web': return { ok: true, summary: stub.webSummary };
      case 'summary.run': return { ok: true, summary: mm.runId === 'run2'
        ? { scope: { kind: 'performance-run', runId: 'run2' }, groups: [], totalOccurrences: 0, notConcluded: [{ kind: 'threshold-not-evaluated', title: 'p95 threshold', count: 1, reason: 'no samples in the result file', evidenceRefs: ['run'] }], checks: { ran: ['Failed samples'], notRun: ['Threshold p95 (ms): not evaluated (no samples)'], notDefects: [] } }
        : runSum({ id: mm.runId }) };
      case 'export.document': return { ok: true, file: { fileName: mm.kind + '.' + (mm.format === 'json' ? 'json' : 'md'), mime: mm.format === 'json' ? 'application/json' : 'text/markdown',
        text: mm.format === 'json' ? JSON.stringify({ schemaVersion: 1, kind: mm.kind, id: mm.id, scope: mm.scope, visibleEventIds: mm.visibleEventIds ?? null }, null, 2) : '# Export of ' + mm.id + NL + 'Scope: ' + mm.scope.kind } };
    }
  };
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (mm, ...rest) => mm && typeof mm.type === 'string' && /^(workspace|perf|summary|export)\./.test(mm.type) ? handle(mm) : real(mm, ...rest);
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-perf-'));
const files = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-perf-files-'));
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
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name), fullPage: false });
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
};
const noOverflow = async sel => {
  const bad = await panel.evaluate(s => [...document.querySelectorAll(`${s} input, ${s} select, ${s} textarea, ${s} button, ${s} pre`)]
    .filter(el => el.getBoundingClientRect().right > 360.5 || el.getBoundingClientRect().left < -0.5).map(el => el.outerHTML.slice(0, 90)), sel);
  assert.deepEqual(bad, []);
};
const panelShot = async (locator, name) => { await locator.scrollIntoViewIfNeeded(); await shot(name); };
const setStub = (key, value) => panel.evaluate(([k, v]) => { window.__stub[k] = v; }, [key, value]);
const fileOf = async (name, text) => { const p = path.join(files, name); await writeFile(p, text); return p; };

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 }, acceptDownloads: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const tab = await context.newPage(); await tab.goto(base + '/');
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.addInitScript(stubScript);
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);

  // Lab with NO session at all: the lab and saved requests must work without a recording.
  await panel.evaluate(() => {
    window.__stub.saved = [
      { id: 'sv1', name: 'List orders', draft: window.__draft(), createdAt: 1, updatedAt: 1 },
      { id: 'sv2', name: 'Create order', draft: { method: 'POST', url: '/api/orders', query: [], headers: [{ name: 'content-type', value: 'application/json' }], body: '{"sku":"${sku}"}' }, createdAt: 1, updatedAt: 1 },
    ];
  });
  await check('Lab opens next to API Workspace; empty scenario lists what blocks export', async () => {
    await T('nav-perf').click();
    await T('perf-lab').waitFor();
    assert.equal(await T('nav-workspace').count(), 1);
    assert.match(await T('steps-empty').innerText(), /No steps yet/);
    assert.match(await T('validation-count').innerText(), /issue/);
    assert.match(await T('export-blocked').innerText(), /blocked/);
    assert.equal(await T('plan-generate').isDisabled(), true);
    const text = await T('workload').innerText();
    for (const unit of ['users', 'ms', '%', 'Ramp-up', 'Duration', 'Virtual users']) assert.ok(text.includes(unit), `unit ${unit}`);
    assert.equal(await panel.locator('[data-testid=workload] .unit').evaluateAll(els => els.map(e => e.textContent).join(',')), 'users,s,s,ms,%');
    await shot('m5-1-lab-empty.png');
    return 'no session needed; units users / s / s / ms / % visible; export blocked with reason';
  });

  await check('pick from Saved requests: copies, secret variable auto-declared, base URL suggested', async () => {
    const items = T('pick-saved'); assert.equal(await items.count(), 2);
    await items.nth(0).getByTestId('pick-saved-add').click();
    await items.nth(1).getByTestId('pick-saved-add').click();
    assert.equal(await T('step').count(), 2);
    assert.equal(await T('scn-base').inputValue(), base);
    const vars = await T('variable').evaluateAll(els => els.map(e => [e.querySelector('[data-testid=var-name]').value, e.dataset.secret]));
    assert.deepEqual(vars, [['authorization', 'true']]);
    assert.match(await T('var-secret-note').innerText(), /provided at run time, never saved/);
    return 'two steps; variable authorization secret: "provided at run time, never saved"';
  });

  await check('validation names the missing variable (sku) and blocks export; declaring it clears', async () => {
    assert.match(await T('validation-missing').innerText(), /sku/);
    assert.match(await T('validation-issues').innerText(), /Missing variable "sku"/);
    assert.equal(await T('plan-generate').isDisabled(), true);
    await panelShot(T('validation'), 'm5-2-validation-missing.png');
    await T('var-add').click();
    await T('variable').nth(1).getByTestId('var-name').fill('sku');
    await T('variable').nth(1).getByTestId('var-default').fill('A-100');
    await T('validation-ok').waitFor();
    assert.equal(await T('plan-generate').isDisabled(), false);
    return 'missing sku listed by name, then declared with a default: no issues';
  });

  await check('order up/down, rename, remove, think time; edits never touch the saved request', async () => {
    const labels = async () => T('step').evaluateAll(els => els.map(e => e.dataset.label));
    assert.deepEqual(await labels(), ['List orders', 'Create order']);
    await T('step').nth(1).getByTestId('step-up').click();
    assert.deepEqual(await labels(), ['Create order', 'List orders']);
    assert.equal(await T('step').nth(0).getByTestId('step-up').isDisabled(), true);
    assert.equal(await T('step').nth(1).getByTestId('step-down').isDisabled(), true);
    await T('step').nth(0).getByTestId('step-label').fill('Place order');
    await T('step').nth(0).getByTestId('step-think').fill('1500');
    assert.deepEqual(await labels(), ['Place order', 'List orders']);
    await T('step').nth(1).getByTestId('step-label').fill('Place order');
    assert.match(await T('validation-issues').innerText(), /Step labels must be unique/);
    await T('step').nth(1).getByTestId('step-label').fill('List orders');
    await T('step').nth(1).getByTestId('step-remove').click();
    assert.deepEqual(await labels(), ['Place order']);
    assert.equal(await T('step').nth(0).getByTestId('step-think').inputValue(), '1500');
    assert.equal((await stubGet('saved'))[1].name, 'Create order', 'saved request unchanged');
    assert.equal((await calls('workspace.updateSaved')).length, 0);
    return 'up/down, rename, duplicate label flagged, remove, think time 1500 ms; saved request intact';
  });

  await check('captured picker explains an empty session', async () => {
    assert.match(await T('pick-tab-captured').innerText(), /\(0\)/);
    await T('pick-tab-captured').click();
    assert.match(await T('pick-captured-empty').innerText(), /No captured Fetch\/XHR/);
    return 'empty state explains why';
  });

  // record a real session for the captured picker and the ended-screen summary
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  await tab.evaluate(() => fetch('/api/orders?page=1').then(r => r.text()));
  const store = () => control.evaluate(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return { session, events: (await s.listEvents(session.sessionId)).map(r => r.event).filter(e => e.kind === 'network') };
  });
  let rec;
  for (let i = 0; i < 100; i++) { rec = await store(); if (rec.events.some(e => e.route.includes('/api/orders') && (e.resourceType === 'Fetch' || e.resourceType === 'XHR'))) break; await sleep(100); }
  const api = rec.events.find(e => e.route.includes('/api/orders'));
  assert.ok(api, 'captured api event');
  await panel.evaluate(id => window.__stub.detailIds.add(id), api.id);

  await check('captured picker adds a copy of a Fetch/XHR row only; declared secret is not duplicated', async () => {
    await T('nav-perf').click();
    await T('pick-tab-captured').click();
    assert.equal(await T('pick-captured').count(), 1, 'Document row is not listed');
    await T('pick-captured-add').click();
    assert.equal(await T('step').count(), 2);
    assert.equal(await T('variable').count(), 2);
    const label = await T('step').nth(1).getByTestId('step-label').inputValue();
    assert.match(label, /GET .*\/api\/orders/);
    return `added "${label}"`;
  });

  await check('explicit extraction mapping: path → variable; undeclared variable blocks export', async () => {
    const step = T('step').nth(0);
    await step.getByTestId('ext-add').click();
    await step.getByTestId('ext-path').fill('data.token');
    await step.getByTestId('ext-var').fill('authToken');
    assert.match(await T('validation-issues').innerText(), /Invalid extraction for variable: authToken/);
    await panelShot(step, 'm5-3-extraction.png');
    await T('var-add').click();
    await T('variable').nth(2).getByTestId('var-name').fill('authToken');
    await T('validation-ok').waitFor();
    return 'data.token → authToken; blocked until the variable is declared';
  });

  await check('workload, thresholds, autosave (no secret in saved scenario)', async () => {
    await T('wl-vus').fill('20'); await T('wl-ramp').fill('30'); await T('wl-duration').fill('120');
    await T('th-p95').fill('800'); await T('th-err').fill('1.5');
    await T('wl-vus').fill('0');
    assert.match(await T('validation-issues').innerText(), /Use positive whole VUs/);
    await T('wl-vus').fill('20');
    await panel.waitForFunction(() => window.__stub.scenario?.workload.virtualUsers === 20 && window.__stub.scenario?.thresholds.errorRatePct === 1.5);
    const scn = await stubGet('scenario');
    assert.deepEqual(scn.workload, { virtualUsers: 20, rampUpSeconds: 30, durationSeconds: 120 });
    assert.deepEqual(scn.thresholds, { p95Ms: 800, errorRatePct: 1.5 });
    assert.equal(scn.variables.find(v => v.name === 'authorization').defaultValue, undefined);
    assert.ok(!JSON.stringify(scn).includes(SECRET));
    await panelShot(T('workload'), 'm5-4-workload.png');
    await noOverflow('[data-testid=perf-lab]');
    return 'users/s/s and ms/% fields; invalid value flagged; scenario autosaved with no secret value';
  });

  await check('export JMX: preview, command + Copy, result format, secrets to pass, download', async () => {
    await T('plan-generate').click();
    const box = T('plan-box'); await box.waitFor();
    assert.equal(await box.getAttribute('data-engine'), 'jmeter');
    assert.match(await T('plan-text').inputValue(), /<jmeterTestPlan>/);
    assert.equal(await T('plan-command').innerText(), 'jmeter -n -t orders.jmx -l result.jtl -Jauthorization=<value>');
    assert.match(await T('plan-format').innerText(), /JTL CSV/);
    assert.match(await T('plan-secrets').innerText(), /authorization/);
    await panel.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = async t => { window.__copied.push(t); }; });
    await T('plan-copy').click(); await T('plan-note').waitFor();
    assert.equal((await panel.evaluate(() => window.__copied))[0], await T('plan-command').innerText());
    const [dl] = await Promise.all([panel.waitForEvent('download'), T('plan-download').click()]);
    assert.equal(dl.suggestedFilename(), 'orders.jmx');
    const f = path.join(evidence, 'm5-plan.jmx'); await dl.saveAs(f);
    assert.ok(!(await readFile(f, 'utf8')).includes(SECRET));
    await panelShot(box, 'm5-5-export-jmx.png');
    await noOverflow('[data-testid=plan-panel]');
    return 'plan text shown before download; command copied; "JTL CSV"; secret authorization named';
  });

  await check('export k6: command and "k6 --out csv"; editing the scenario clears the stale preview', async () => {
    await T('engine-k6').click();
    await T('plan-box').waitFor({ state: 'detached' });
    await T('plan-generate').click(); await T('plan-box').waitFor();
    assert.match(await T('plan-command').innerText(), /^k6 run --out csv=result\.csv -e authorization=<value>/);
    assert.match(await T('plan-format').innerText(), /k6 --out csv/);
    await T('th-p95').fill('900');
    await T('plan-box').waitFor({ state: 'detached' });
    await T('engine-jmeter').click();
    return 'k6 command shown; preview cleared when the scenario changes';
  });

  await check('worker failure on export is shown, not swallowed', async () => {
    await setStub('fail', { 'perf.exportPlan': 'plan builder crashed' });
    await T('plan-generate').click();
    assert.match(await T('plan-error').innerText(), /plan builder crashed/);
    await setStub('fail', {});
    return 'error visible';
  });

  const jtl = await fileOf('orders.jtl', 'JMETER-OK\n');
  await check('import: engine must be chosen first; JMeter result shows overall, per step, thresholds', async () => {
    await T('import-panel').scrollIntoViewIfNeeded();
    await T('import-file').setInputFiles(jtl);
    assert.match(await T('import-error').innerText(), /Choose the engine first/);
    await T('import-engine').selectOption('jmeter');
    await T('import-file').setInputFiles(jtl);
    await T('run-results').waitFor();
    const m = k => T('metrics-overall').locator(`[data-m=${k}]`).innerText();
    assert.equal(await m('samples'), '1,200'); assert.equal(await m('errors'), '36');
    assert.equal(await m('errorRate'), '3 %'); assert.equal(await m('p95'), '912 ms'); assert.match(await m('throughput'), /19\.8 samples\/s/);
    assert.equal(await T('metrics-steps').locator('li').count(), 2);
    assert.match(await T('metrics-steps').locator('li[data-label="Create order"]').innerText(), /1,105 ms/);
    assert.equal((await calls('perf.importResult')).at(-1).engine, 'jmeter');
    const v = T('threshold-verdicts').locator('li');
    assert.equal(await v.nth(0).getAttribute('data-status'), 'FAIL');
    assert.match(await v.nth(0).innerText(), /✗ FAIL[\s\S]*Expected ≤ 800 ms · actual 912 ms · 1,200 samples/);
    assert.equal(await v.nth(1).getAttribute('data-status'), 'PASS');
    await panelShot(T('run-results'), 'm5-6-run-results.png');
    await noOverflow('[data-testid=run-results]');
    return 'samples 1,200 · errors 36 · 3 % · p95 912 ms · 19.8/s; per step; p95 FAIL with expected/actual/samples, error rate PASS';
  });

  await check('NOT EVALUATED shows its reason; zero-sample run does not pass anything', async () => {
    await T('import-file').setInputFiles(await fileOf('empty.jtl', 'NOSAMPLES\n'));
    await T('threshold-verdicts').locator('li[data-status=NOT_EVALUATED]').first().waitFor();
    const txt = await T('threshold-verdicts').innerText();
    assert.match(txt, /NOT EVALUATED/); assert.match(txt, /no samples in the result file/); assert.match(txt, /not configured/);
    assert.match(await T('metrics-overall').innerText(), /n\/a/);
    await T('sum-zero').waitFor();
    assert.match(await T('not-concluded').innerText(), /p95 threshold[\s\S]*no samples/);
    assert.match(await T('sum-zero').innerText(), /No issues found by: Failed samples/);
    await panelShot(T('issue-summary'), 'm5-7-run-summary-notevaluated.png');
    return 'NOT EVALUATED + reason; n/a metrics; summary lists it under not concluded, zero-issue wording stays inside the checks that ran';
  });

  await check('import error: bad file shows the line; k6 import works', async () => {
    await T('import-file').setInputFiles(await fileOf('bad.csv', 'BROKEN\n'));
    assert.match(await T('import-error').innerText(), /Import failed at line 1: missing column "elapsed"/);
    await T('import-engine').selectOption('k6');
    await T('import-file').setInputFiles(await fileOf('k6.csv', 'K6-OK\n'));
    await T('run-results').waitFor();
    await panel.waitForFunction(() => /Imported run · k6/.test(document.querySelector('[data-testid=run-results]')?.textContent ?? ''));
    assert.match(await T('run-results').innerText(), /k6 --out csv/);
    assert.equal(await T('import-error').count(), 0, 'error cleared after a good import');
    return 'line number reported; k6 run labelled with its format';
  });

  await check('run summary: groups, evidence opens the error sample or the run metrics', async () => {
    await T('sum-groups').waitFor();
    assert.equal(await T('sum-groups').innerText(), '2'); assert.equal(await T('sum-occurrences').innerText(), '37');
    assert.match(await T('checks-ran').innerText(), /Threshold p95 \(ms\)/);
    await T('group-open').nth(1).click();
    assert.match(await T('group-body').innerText(), /Create order/);
    await T('evidence-open').filter({ hasText: '#19' }).click();
    const focused = panel.locator('[data-testid=error-sample][data-focused]');
    assert.equal(await focused.getAttribute('data-index'), '19');
    assert.match(await focused.innerText(), /503 · Service Unavailable/);
    await T('group-open').nth(0).click();
    assert.match(await T('group-body').innerText(), /Expected\s*≤ 800 ms/);
    assert.match(await T('group-body').innerText(), /p95Ms over 1200 samples/);
    await T('evidence-open').filter({ hasText: 'run metrics' }).click();
    assert.equal(await T('run-results').getAttribute('data-focused'), 'true');
    await shot('m5-8-run-summary.png');
    return '2 groups / 37 occurrences; sample #19 highlighted; run metrics highlighted; threshold shows expected, actual, samples';
  });

  await check('export run: JSON and Markdown, copy and download', async () => {
    await T('export-json').click();
    const doc = JSON.parse(await T('sum-export-text').inputValue());
    assert.equal(doc.schemaVersion, 1); assert.equal(doc.kind, 'performance-run'); assert.deepEqual(doc.scope, { kind: 'all' });
    assert.match(await T('sum-export-scope').innerText(), /whole run/);
    await panel.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = async t => { window.__copied.push(t); }; });
    await T('sum-export-copy').click(); await panel.getByText('Copied to clipboard.').waitFor();
    const [dl] = await Promise.all([panel.waitForEvent('download'), T('sum-export-download').click()]);
    assert.equal(dl.suggestedFilename(), 'performance-run.json'); await dl.saveAs(path.join(evidence, 'm5-export-run.json'));
    await T('export-md').click();
    assert.match(await T('sum-export-text').inputValue(), /^# Export of run1/);
    const [dl2] = await Promise.all([panel.waitForEvent('download'), T('sum-export-download').click()]);
    assert.equal(dl2.suggestedFilename(), 'performance-run.md');
    await T('export-session').scrollIntoViewIfNeeded(); await shot('m5-9-export-run.png');
    await noOverflow('[data-testid=export-session]');
    return 'JSON schemaVersion 1 + Markdown; both downloaded; JSON copied';
  });

  // ---- web session summary ----
  const webSummary = {
    scope: { kind: 'web-session', sessionId: rec.session.sessionId }, totalOccurrences: 4,
    groups: [
      { key: 'g1', source: 'technical', kind: 'http-5xx', title: 'HTTP 5xx on GET /api/orders', method: 'GET', host: new URL(base).host, route: '/api/orders', code: '500', occurrences: 3, evidenceRefs: [api.id, 'gone-event-id'] },
      { key: 'g2', source: 'assertion', kind: 'FAIL', title: 'orders.count must equal 2', code: 'rule-1', occurrences: 1, expected: 'count = 2', actual: 'count = 1', evidenceRefs: [api.id] },
    ],
    notConcluded: [{ kind: 'assertion-inconclusive', title: 'Assertion INCONCLUSIVE', count: 2, reason: 'response body was not JSON', evidenceRefs: [api.id] }],
    checks: { ran: ['Technical detectors: HTTP 4xx/5xx, network failure, console error, uncaught exception', 'Custom assertions against profile Orders'], notRun: ['Performance thresholds: no run imported'],
      notDefects: [{ label: 'skipped requests', count: 5 }, { label: 'canceled requests', count: 1 }] },
  };
  await setStub('webSummary', webSummary);
  await check('right after Stop: issue summary on the ended screen (groups, not concluded, ran / not run, not defects)', async () => {
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByText('Ended').first().waitFor();
    await panel.getByRole('button', { name: 'Timeline', exact: true }).click();
    await T('issue-summary').waitFor();
    assert.equal(await T('sum-groups').innerText(), '2'); assert.equal(await T('sum-occurrences').innerText(), '4');
    assert.match(await T('sum-nc-count').innerText(), /1/);
    assert.match(await T('not-concluded').innerText(), /Assertion INCONCLUSIVE[\s\S]*× 2[\s\S]*Reason: response body was not JSON/);
    assert.match(await T('checks-ran').innerText(), /Ran: Technical detectors/);
    assert.match(await T('checks-notrun').innerText(), /Did not run: Performance thresholds/);
    assert.match(await T('not-defects').innerText(), /5 skipped requests/);
    assert.equal(await T('group').count(), 2);
    assert.match(await T('sum-filter-note').innerText(), /Filters do not change these totals/);
    assert.deepEqual((await calls('summary.web')).map(c => c.sessionId), [rec.session.sessionId]);
    await panelShot(T('issue-summary'), 'm5-10-session-summary.png'); await noOverflow('[data-testid=issue-summary]');
    return '2 groups / 4 occurrences / 1 not concluded with reason; ran and not run listed; not-defects counts';
  });

  await check('group → evidence: opens the timeline row, with Mark Bug and Copy report still there', async () => {
    await T('group-open').nth(0).click();
    assert.match(await T('group-body').innerText(), /GET .*\/api\/orders/);
    await T('evidence-open').nth(0).click();
    const row = panel.locator(`li[data-kind=network][data-event-id=${JSON.stringify(api.id)}]`);
    await row.waitFor();
    await panel.waitForFunction(id => [...document.querySelectorAll('li[data-event-id]')].find(l => l.dataset.eventId === id)?.querySelector('details')?.open, api.id);
    assert.equal(await row.getAttribute('data-evidence'), 'true');
    assert.ok(await row.getByRole('button', { name: /bug/i }).count() > 0, 'Mark Bug');
    assert.ok(await row.getByRole('button', { name: /copy report/i }).count() > 0, 'Copy report');
    await shot('m5-11-evidence-row.png');
    await T('group-open').nth(0).scrollIntoViewIfNeeded();
    await T('evidence-open').nth(1).click();
    await T('evidence-missing').waitFor();
    return 'row opened and highlighted; Mark Bug + Copy report present; an id that is no longer drawn is reported, not silent';
  });

  await check('assertion group can open Findings', async () => {
    await T('group-open').nth(1).click();
    await T('evidence-findings').click();
    await panel.locator('.findings-wrap').waitFor();
    await panel.getByRole('button', { name: 'Timeline', exact: true }).click();
    return 'Open in Findings switches to the Findings view';
  });

  await check('filters do not change summary totals; export states the scope', async () => {
    const before = [await T('sum-groups').innerText(), await T('sum-occurrences').innerText()];
    assert.match(await T('export-scope').innerText(), /Scope: whole session/);
    await panel.getByLabel('Search endpoint or host').fill('zzz-no-match');
    await T('no-visible').waitFor();
    assert.deepEqual([await T('sum-groups').innerText(), await T('sum-occurrences').innerText()], before);
    assert.equal((await calls('summary.web')).length, 1, 'summary not recomputed by a filter');
    await T('export-scope-note').waitFor();
    assert.match(await T('export-scope-note').innerText(), /A timeline filter is active \(0 of \d+ requests shown\)[\s\S]*still contains all events/);
    await T('export-json').click();
    const doc = JSON.parse(await T('sum-export-text').inputValue());
    assert.equal(doc.scope.kind, 'all'); assert.match(doc.scope.description, /^UI filter .*zzz-no-match.* was active; export contains all events$/);
    assert.equal(doc.visibleEventIds, null);
    assert.match(await T('sum-export-scope').innerText(), /export contains all events/);
    await panelShot(T('export-session'), 'm5-12-export-filtered.png'); await noOverflow('[data-testid=export-session]');
    await panel.getByRole('button', { name: 'Clear filters' }).first().click();
    await T('export-scope').waitFor();
    return 'totals unchanged by a filter; default scope all; active filter is noted, export stays whole';
  });

  await check('Markdown export of the session: download', async () => {
    await T('export-md').click();
    const [dl] = await Promise.all([panel.waitForEvent('download'), T('sum-export-download').click()]);
    assert.equal(dl.suggestedFilename(), 'web-session.md');
    return 'web-session.md';
  });

  await check('clean session / monitoring-only wording; worker error is visible', async () => {
    const clean = { scope: webSummary.scope, groups: [], totalOccurrences: 0, notConcluded: [], checks: { ran: ['Technical detectors: HTTP 4xx/5xx, network failure, console error, uncaught exception'], notRun: ['Custom assertions: not run (no profile selected)'], notDefects: [] } };
    await panel.evaluate(c => sessionStorage.setItem('stubInit', JSON.stringify({ webSummary: c })), clean);
    await panel.reload();
    await panel.getByRole('button', { name: 'Timeline', exact: true }).click();
    await T('sum-zero').waitFor();
    const txt = await T('sum-zero').innerText();
    assert.match(txt, /^No issues found by: Technical detectors/); assert.ok(!/all good|passed/i.test(txt));
    assert.match(await T('checks-notrun').innerText(), /Custom assertions: not run \(no profile selected\)/);
    assert.equal(await T('group').count(), 0);
    assert.ok(await T('export-json').isEnabled(), 'clean / monitoring-only session can still be exported');
    await panelShot(T('issue-summary'), 'm5-13-zero-issues.png');
    await panel.evaluate(() => sessionStorage.setItem('stubInit', JSON.stringify({ fail: { 'summary.web': 'summary builder crashed' } }))); await panel.reload();
    await panel.getByRole('button', { name: 'Timeline', exact: true }).click();
    await T('web-summary-error').waitFor();
    assert.match(await T('web-summary-error').innerText(), /summary builder crashed/);
    return 'zero issues says "No issues found by: …" and lists what did not run; export still available; summary error visible';
  });

  await check('sticky strip and M4-T context line stay while the lab is open', async () => {
    await T('nav-perf').click();
    const strip = T('strip');
    assert.match(await strip.innerText(), /Ended|Recording/);
    assert.equal(await T('tab-context').count(), 1);
    const box = await strip.boundingBox(); assert.ok(box.height < 140, `strip height ${box.height}`);
    const secretInStore = JSON.stringify(await control.evaluate(async () => (await import(chrome.runtime.getURL('store/index.js'))).dumpStore()));
    assert.ok(!secretInStore.includes(SECRET));
    await shot('m5-14-strip-lab.png');
    return `strip + tab-context present (${Math.round(box.height)} px tall); lab view reachable after Stop`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await context?.close().catch(() => {});
  server.close();
  await sleep(300);
  await rm(userData, { recursive: true, force: true }).catch(() => {});
  await rm(files, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'perf-ui.md'), report);
console.log(report);
if (failures.length) { console.error('perf UI failed'); process.exit(1); }
