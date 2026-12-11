import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// M5-R phase 1: "Test performance" (API Workspace) and "Run locally" (Performance Lab) at 360 px against STUBBED worker
// replies (`runner.*`, `perf.*`, `workspace.*`, `summary.*`, `export.*`). The stub lives only here; production code has none.
const evidence = 'evidence/M5/runner/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M5-R UI phase 1 (Playwright, 360 px, stubbed worker)', ''];
const failures = [];
const SECRET = 'QAW_FAKE_SECRET_7781';

const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Inventory</title><body>inventory</body>'); }).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const stubScript = `(() => {
  const NL = String.fromCharCode(10);
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  const stub = window.__stub = { calls: [], order: [], saved: [], scenario: null, run: null, perm: false, granted: true,
    hello: null, startReply: null, statuses: [], collectReply: null, current: { ok: true, current: null }, stopReply: null, fail: {} };
  try { Object.assign(stub, JSON.parse(sessionStorage.getItem('stubInit') || '{}')); } catch {}
  const connected = (over = {}) => ({ ok: true, hostVersion: '1.0.0', protocol: 1, engines: [{ engine: 'jmeter', available: true, version: '5.6.3' }, { engine: 'k6', available: true, version: 'v2.4.0' }],
    allowedTargets: ['loopback'], limits: { maxVirtualUsers: 20, maxRampUpSeconds: 60, maxDurationSeconds: 120, runTimeoutSeconds: 300 }, allowCommand: 'npm run runner:allow -- https://staging.example.test', ...over });
  window.__connected = connected;
  const st = (state, over = {}) => ({ runId: 'run-1', state, engine: 'jmeter', engineVersion: '5.6.3', startedAt: Date.now() - 3000, partial: false, resultBytes: 0, ...over });
  window.__st = st;
  const m = (n, e, p, t) => ({ samples: n, errors: e, errorRatePct: n ? e / n * 100 : null, p95Ms: p, throughputPerSec: n ? t : null });
  window.__localRun = (over = {}) => ({ id: 'local-1', scenarioId: 'default', scenarioName: 'Inventory', engine: 'jmeter', resultFormat: 'jmeter-jtl-csv', fileName: 'result.jtl', importedAt: 1,
    workload: { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 }, thresholds: { p95Ms: 800, errorRatePct: 0 }, overall: m(40, 0, 12, 4), perStep: [{ label: 'GET /inventory', metrics: m(40, 0, 12, 4) }],
    verdicts: [{ metric: 'p95Ms', status: 'PASS', expected: '≤ 800 ms', actual: '12 ms', samples: 40 }, { metric: 'errorRatePct', status: 'PASS', expected: '≤ 0 %', actual: '0 %', samples: 40 }],
    errorSamples: [], errorSamplesTotal: 0,
    local: { runId: 'run-1', engineVersion: '5.6.3', outcome: 'completed', exitCode: 0, partial: false, targets: ['GET http://[::1]:4713/inventory?limit=2'], startedAt: 1000, endedAt: 13000 }, ...over });
  const scenario = (over = {}) => ({ id: 'default', name: 'Inventory', baseUrl: 'http://[::1]:4713', variables: [],
    steps: [{ id: 's1', label: 'GET /inventory', source: { kind: 'sent' }, draft: { method: 'GET', url: '/inventory', query: [{ name: 'limit', value: '2' }], headers: [], body: null }, thinkTimeMs: 0, extractions: [] }],
    workload: { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 }, thresholds: { p95Ms: 800, errorRatePct: 0 }, createdAt: 1, updatedAt: 1, ...over });
  // Declared secrets are only asked for when a step uses them, so the fixture steps reference each declared secret in a header.
  window.__scenario = (over = {}) => {
    const base = scenario(over);
    for (const v of base.variables) if (v.secret && !JSON.stringify(base.steps).includes(String.fromCharCode(36) + '{' + v.name + '}')) base.steps[0]?.draft.headers.push({ name: 'x-' + v.name, value: String.fromCharCode(36) + '{' + v.name + '}' });
    return base;
  };
  const handle = async mm => {
    stub.calls.push(JSON.parse(JSON.stringify(mm))); stub.order.push(mm.type);
    if (stub.fail[mm.type]) return { ok: false, error: stub.fail[mm.type] };
    switch (mm.type) {
      case 'workspace.listSaved': return { ok: true, requests: stub.saved };
      case 'workspace.getSaved': return { ok: true, request: stub.saved.find(r => r.id === mm.id) ?? null };
      case 'workspace.getDetail': return { ok: true, detail: null };
      case 'workspace.originInfo': { const u = new URL(mm.url.replace(/{{redacted:[^}]+}}/g, 'x')); return { ok: true, info: { origin: u.origin, permissionPattern: u.origin + '/*', granted: true } }; }
      case 'workspace.send': return { ok: true, result: { kind: 'success', response: { status: 200, durationMs: 31, headers: part('captured', { value: [] }), body: part('captured', { value: { format: 'json', contentType: 'application/json', text: '{"items":[]}' } }) } } };
      case 'perf.getScenario': return { ok: true, scenario: stub.scenario };
      case 'perf.saveScenario': stub.scenario = mm.scenario; return { ok: true, scenario: mm.scenario };
      case 'perf.latestRun': return { ok: true, run: stub.run };
      case 'perf.addSentRequest': {
        const d = mm.draft; const u = new URL(d.url);
        const step = { id: 'sent-' + stub.calls.length, label: d.method + ' ' + u.pathname, source: { kind: 'sent' }, draft: { ...d, url: u.pathname }, thinkTimeMs: 0, extractions: [] };
        stub.scenario = mm.mode === 'append' && stub.scenario ? { ...stub.scenario, steps: [...stub.scenario.steps, step] } : scenario({ baseUrl: u.origin, steps: [step] });
        return { ok: true, scenario: stub.scenario }; }
      case 'summary.run': return { ok: true, summary: { scope: { kind: 'performance-run', runId: mm.runId }, groups: [], totalOccurrences: 0, notConcluded: [], checks: { ran: ['Failed samples'], notRun: [], notDefects: [] } } };
      case 'export.document': return { ok: true, file: { fileName: 'run.json', mime: 'application/json', text: '{}' } };
      case 'runner.hello': return stub.hello ?? connected();
      case 'runner.start': return typeof stub.startReply === 'function' ? stub.startReply(mm) : stub.startReply ?? { ok: true, runId: 'run-1', requestId: mm.requestId, targets: ['GET http://[::1]:4713/inventory?limit=2'], engine: mm.engine, engineVersion: mm.engine === 'jmeter' ? '5.6.3' : 'v2.4.0' };
      case 'runner.status': { const next = stub.statuses.length > 1 ? stub.statuses.shift() : stub.statuses[0]; return { ok: true, status: next ?? st('running') }; }
      case 'runner.stop': return stub.stopReply ?? { ok: true, status: st('canceled', { partial: true, endedAt: Date.now(), resultBytes: 500 }) };
      case 'runner.collect': return stub.collectReply ?? { ok: true, status: st('completed', { endedAt: Date.now(), resultBytes: 900 }), run: window.__localRun() };
      case 'runner.current': return stub.current;
    }
  };
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (mm, ...rest) => mm && typeof mm.type === 'string' && /^(workspace|perf|summary|export|runner)\\./.test(mm.type) ? handle(mm) : real(mm, ...rest);
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-runner-'));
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
const panelShot = async (locator, name) => { await locator.scrollIntoViewIfNeeded(); await shot(name); };
const init = async (obj, extra) => {
  await panel.evaluate(o => sessionStorage.setItem('stubInit', JSON.stringify(o)), obj);
  await panel.reload();
  if (extra) await extra();
};
const openLab = async () => { await T('nav-perf').click(); await T('run-local').waitFor(); };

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
  await panel.addInitScript(stubScript);
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  const extId = new URL(origin).host;

  const scenarioJson = '(window.__scenario())';
  const notInstalled = { ok: false, code: 'not-installed', message: 'Specified native messaging host not found.' };

  /* ---------- Performance Lab: runner not installed ---------- */
  await check('runner not installed: exact fix with extension ID and the full setup command; Run blocked; no permission button', async () => {
    await init({ hello: notInstalled, scenario: await panel.evaluate(`${scenarioJson}`) });
    await openLab();
    assert.equal(await T('runner-status').getAttribute('data-connected'), 'false');
    assert.equal(await T('runner-ext-id').innerText(), extId);
    assert.equal(await T('runner-setup-command').innerText(), `npm run runner:setup -- --extension-id ${extId}`);
    assert.equal(await T('run-local-button').isDisabled(), true);
    assert.match(await T('blockers').innerText(), /Specified native messaging host not found/);
    assert.match(await T('blockers').innerText(), /Check again/);
    assert.equal(await T('runner-connect').count(), 0, 'nativeMessaging is a required permission: no Connect button');
    await panelShot(T('run-local'), 'rl-1-runner-missing.png');
    return 'ext id + setup command shown; Run disabled with fix';
  });

  await check('permission-missing fallback (extension not reloaded): shows the reload hint, Run blocked', async () => {
    await init({ hello: { ok: false, code: 'permission-missing', message: 'Native Messaging is not available to the extension. Reload QA Workbench in chrome://extensions, then Check again.' }, scenario: await panel.evaluate(`${scenarioJson}`) });
    await openLab();
    assert.match(await T('blockers').innerText(), /Reload QA Workbench in chrome:\/\/extensions/);
    assert.equal(await T('run-local-button').isDisabled(), true);
    return 'reload hint shown';
  });

  /* ---------- connected, pre-run confirmation ---------- */
  await check('connected: engines/versions, allowed targets and limits; pre-run lists method, host, route, actual target [::1], VU/ramp/duration/think/thresholds', async () => {
    await init({ scenario: await panel.evaluate(`${scenarioJson}`) });
    await openLab();
    assert.equal(await T('runner-status').getAttribute('data-connected'), 'true');
    assert.match(await T('runner-engines').innerText(), /JMeter\s+5\.6\.3[\s\S]*k6\s+v2\.4\.0/);
    assert.match(await T('runner-targets').innerText(), /this computer only[\s\S]*limit|Limits: 20 users/);
    const step = await T('prerun-step').innerText();
    assert.match(step, /GET\s+\/inventory\?limit=2/); assert.match(step, /\[::1\]:4713/);
    assert.equal(await T('prerun-origin').innerText(), 'http://[::1]:4713');
    assert.equal(await T('prerun-vus').innerText(), '2 users');
    assert.equal(await T('prerun-ramp').innerText(), '2 s');
    assert.equal(await T('prerun-duration').innerText(), '10 s');
    assert.equal(await T('prerun-think').innerText(), '0 ms');
    assert.equal(await T('prerun-thresholds').innerText(), 'p95 ≤ 800 ms · error rate ≤ 0 %');
    assert.equal(await T('run-engine-jmeter').getAttribute('aria-pressed'), 'true');
    assert.equal(await T('run-local-button').isDisabled(), false);
    assert.equal(await T('blockers').count(), 0);
    await panelShot(T('run-local'), 'rl-2-prerun.png');
    return 'actual target http://[::1]:4713 shown; JMeter default; Run enabled';
  });

  await check('k6 selectable only when available', async () => {
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), hello: await panel.evaluate(`window.__connected({ engines: [{ engine: 'jmeter', available: true, version: '5.6.3' }, { engine: 'k6', available: false, problem: 'k6 not found: run npm run runner:setup -- --k6 <exe>' }] })`) });
    await openLab();
    assert.equal(await T('run-engine-k6').isDisabled(), true);
    assert.match(await T('runner-engines').innerText(), /k6 not available[\s\S]*--k6/);
    return 'k6 disabled with its fix';
  });

  await check('blockers with fixes: target not allowed (+ runner:allow command), over limit, missing secret, engine missing, no steps', async () => {
    const sc = await panel.evaluate(`(window.__scenario({ baseUrl: 'https://staging.example.test', variables: [{ name: 'api_token', secret: true }],
      workload: { virtualUsers: 50, rampUpSeconds: 2, durationSeconds: 10 } }))`);
    await init({ scenario: sc, hello: await panel.evaluate(`window.__connected({ engines: [{ engine: 'jmeter', available: false, problem: 'Java not found: run npm run runner:setup -- --java <dir>' }, { engine: 'k6', available: false, problem: 'k6 not found' }] })`) });
    await openLab();
    const text = await T('blockers').innerText();
    assert.match(text, /JMeter is not available[\s\S]*--java/);
    assert.equal(await T('run-engine-jmeter').isDisabled(), true);
    assert.match(text, /50 virtual users \(limit 20\)/);
    assert.match(text, /staging\.example\.test is not an allowed load-test target/);
    assert.match(text, /npm run runner:allow -- https:\/\/staging\.example\.test/);
    assert.match(text, /Value needed for: api_token/);
    assert.equal(await T('run-local-button').isDisabled(), true);
    assert.equal(await T('run-secret-api_token').getAttribute('type'), 'password');
    await panelShot(T('blockers'), 'rl-3-blockers.png');
    // empty scenario
    await init({ scenario: await panel.evaluate(`(window.__scenario({ steps: [] }))`) });
    await openLab();
    assert.match(await T('blockers').innerText(), /The scenario has no steps/);
    return 'every blocker listed with its fix; Run disabled';
  });

  /* ---------- run flow ---------- */
  await check('Run locally: double click makes ONE job; Preparing → Running (Stop, elapsed) → Analyzing → Completed; result first; secret cleared', async () => {
    const sc = await panel.evaluate(`(window.__scenario({ variables: [{ name: 'api_token', secret: true }] }))`);
    const running = await panel.evaluate(`window.__st('running')`);
    await init({ scenario: sc, statuses: [running], startReply: null });
    await openLab();
    await T('run-secret-api_token').fill(SECRET);
    assert.equal(await T('run-local-button').isDisabled(), false);
    await T('run-local-button').dblclick();
    await T('run-stop').waitFor();
    assert.equal((await calls('runner.start')).length, 1, 'exactly one runner.start');
    const start = (await calls('runner.start'))[0];
    assert.deepEqual(start.secrets, { api_token: SECRET }); assert.equal(start.engine, 'jmeter'); assert.equal(start.scenarioId, 'default'); assert.ok(start.requestId.length > 8);
    assert.equal(await T('run-local-button').isDisabled(), true);
    assert.equal(await T('run-secret-api_token').inputValue(), '', 'secret cleared once handed over');
    assert.equal(await T('run-progress').getAttribute('data-state'), 'preparing', 'until the first status reply');
    await panel.waitForFunction(() => document.querySelector('[data-testid=run-progress]')?.dataset.state === 'running');
    assert.match(await T('run-elapsed').innerText(), /Elapsed \d+ s of about 12 s/);
    // The clock must actually tick (it stayed at 0 s when the parent re-rendered every second and reset the poll).
    await panel.waitForFunction(() => Number(document.querySelector('[data-testid=run-elapsed]')?.textContent.match(/Elapsed (\d+) s/)?.[1]) >= 2, null, { timeout: 8000 });
    assert.match(await T('run-targets').innerText(), /\[::1\]:4713\/inventory\?limit=2/);
    assert.ok((await stubGet('order')).indexOf('perf.saveScenario') < (await stubGet('order')).indexOf('runner.start'), 'scenario saved before start');
    await panelShot(T('run-progress'), 'rl-4-running.png');
    // engine finishes
    await panel.evaluate(() => { window.__stub.statuses = [window.__st('completed', { endedAt: Date.now(), resultBytes: 900 })]; });
    await T('run-results').waitFor();
    const root = T('run-results');
    assert.match(await root.innerText(), /Local run result · JMeter/);
    assert.equal(await T('local-outcome').innerText(), 'Completed');
    assert.equal(await T('local-exit').innerText(), '0');
    assert.equal(await T('local-verdict').getAttribute('data-verdict'), 'PASS');
    assert.equal(await root.locator('[data-m=samples]').first().innerText(), '40');
    assert.equal(await root.locator('[data-m=errorRate]').first().innerText(), '0 %');
    assert.match(await T('local-verdict').innerText(), /Thresholds PASS/);
    assert.match(await T('threshold-verdicts').innerText(), /Expected ≤ 0 % · actual 0 %/);
    // result is placed right under the Run locally card, above the manual export path
    const order = await panel.evaluate(() => [...document.querySelectorAll('[data-testid=run-local],[data-testid=run-results],[data-testid=plan-panel],[data-testid=import-panel]')].map(e => e.dataset.testid));
    assert.deepEqual(order, ['run-local', 'run-results', 'plan-panel', 'import-panel']);
    assert.equal(await T('export-json').count() + await panel.getByRole('button', { name: /Export JSON/i }).count() >= 1, true);
    assert.match(await T('blockers').innerText(), /Value needed for: api_token/, 'a rerun needs the secret again (memory only)');
    await T('run-secret-api_token').fill('again'); assert.equal(await T('run-local-button').isDisabled(), false);
    await panelShot(T('run-results'), 'rl-5-result.png');
    assert.ok(!(await panel.content()).includes(SECRET), 'secret not in the DOM');
    return 'one start; stages shown; result first with PASS ≤ 0 %; export bar present; secret not in DOM';
  });

  await check('threshold FAIL with expected/actual and the engine outcome kept separate (engine failed with exit code 1)', async () => {
    const run = await panel.evaluate(`window.__localRun({ overall: { samples: 40, errors: 5, errorRatePct: 12.5, p95Ms: 30, throughputPerSec: 4 },
      verdicts: [{ metric: 'p95Ms', status: 'PASS', expected: '≤ 800 ms', actual: '30 ms', samples: 40 }, { metric: 'errorRatePct', status: 'FAIL', expected: '≤ 0 %', actual: '12.5 %', samples: 40 }],
      errorSamples: [{ index: 3, timestamp: 1, label: 'GET /inventory', responseCode: '500', message: 'Internal Server Error' }], errorSamplesTotal: 5 })`);
    const sc = await panel.evaluate(`${scenarioJson}`);
    await init({ scenario: sc, statuses: [await panel.evaluate(`window.__st('completed', { endedAt: Date.now(), resultBytes: 900 })`)], collectReply: { ok: true, status: await panel.evaluate(`window.__st('completed', { endedAt: Date.now(), resultBytes: 900 })`), run } });
    await openLab();
    await T('run-local-button').click();
    await T('run-results').waitFor();
    assert.equal(await T('local-verdict').getAttribute('data-verdict'), 'FAIL');
    assert.equal(await T('local-engine').getAttribute('data-outcome'), 'completed');
    assert.match(await T('threshold-verdicts').innerText(), /FAIL[\s\S]*Expected ≤ 0 % · actual 12\.5 %/);
    assert.match(await T('error-samples').innerText(), /500/);
    await panelShot(T('local-verdict'), 'rl-6-threshold-fail.png');
    return 'engine Completed (exit 0) next to Thresholds FAIL with expected ≤ 0 % / actual 12.5 %';
  });

  await check('Stop: Canceled + partial data range stated; stop is one call', async () => {
    const running = await panel.evaluate(`window.__st('running')`);
    const partial = await panel.evaluate(`window.__localRun({ overall: { samples: 12, errors: 0, errorRatePct: 0, p95Ms: 9, throughputPerSec: 4 },
      local: { runId: 'run-1', engineVersion: '5.6.3', outcome: 'canceled', exitCode: null, partial: true, targets: ['GET http://[::1]:4713/inventory?limit=2'], startedAt: 1000, endedAt: 4000 } })`);
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), statuses: [running],
      collectReply: { ok: true, status: await panel.evaluate(`window.__st('canceled', { partial: true, endedAt: Date.now(), resultBytes: 500 })`), run: partial } });
    await openLab();
    await T('run-local-button').click();
    await T('run-stop').click();
    await T('run-results').waitFor();
    assert.equal((await calls('runner.stop')).length, 1);
    assert.equal(await T('run-end').innerText(), '● Canceled');
    assert.equal(await T('local-engine').getAttribute('data-outcome'), 'canceled');
    assert.match(await T('local-partial').innerText(), /Partial data[\s\S]*12 samples[\s\S]*Thresholds are judged on that part only/);
    await panelShot(T('local-partial'), 'rl-7-canceled-partial.png');
    return 'Canceled + "Partial data … 12 samples" + exit code n/a';
  });

  await check('engine fails with no samples: Failed, exit code and redacted tail, no run shown', async () => {
    const failed = await panel.evaluate(`window.__st('failed', { endedAt: Date.now(), exitCode: 1, partial: true, resultBytes: 0, messageTail: ['Error: Java heap space', 'Non-zero exit code 1'] })`);
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), statuses: [failed], collectReply: { ok: true, status: failed, run: null } });
    await openLab();
    await T('run-local-button').click();
    await T('run-no-data').waitFor();
    assert.match(await T('run-no-data').innerText(), /No samples were collected[\s\S]*Exit code 1/);
    assert.match(await T('run-tail').innerText(), /Java heap space/);
    assert.equal(await T('run-end').innerText(), '● Failed');
    assert.equal(await T('run-results').count(), 0);
    await panelShot(T('run-progress'), 'rl-8-engine-failed.png');
    return 'Failed, exit code 1, tail shown, no fabricated result';
  });

  await check('start refused by the runner (target-not-allowed, busy, missing-secret) is explained with the fix; Run is enabled again', async () => {
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), startReply: { ok: false, code: 'target-not-allowed', message: 'Target not allowed.', details: ['http://[::1]:4713'] } });
    await openLab();
    await T('run-local-button').click();
    const e = await T('run-start-error').innerText();
    assert.match(e, /did not start[\s\S]*Target not allowed[\s\S]*\[::1\]:4713[\s\S]*npm run runner:allow -- http:\/\/\[::1\]:4713/);
    assert.equal(await T('run-local-button').isDisabled(), false);
    await panel.evaluate(() => { window.__stub.startReply = { ok: false, code: 'busy', message: 'A run is active.' }; });
    await T('run-local-button').click();
    assert.match(await T('run-start-error').innerText(), /already active/);
    return 'refusals shown with details and fix; nothing left running';
  });

  await check('panel reopened mid-run resumes via runner.current; a finished run that was already collected shows its result', async () => {
    const running = await panel.evaluate(`window.__st('running')`);
    const start = { ok: true, runId: 'run-1', requestId: 'r', targets: ['GET http://[::1]:4713/inventory?limit=2'], engine: 'jmeter', engineVersion: '5.6.3' };
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), statuses: [running], current: { ok: true, current: { start, status: running, scenarioId: 'default' } } });
    await openLab();
    await T('run-stop').waitFor();
    assert.equal(await T('run-progress').getAttribute('data-state'), 'running');
    assert.equal(await T('run-local-button').isDisabled(), true);
    assert.equal((await calls('runner.start')).length, 0);
    // finished + collected earlier: the stored run is shown
    const done = await panel.evaluate(`window.__st('completed', { endedAt: Date.now(), resultBytes: 900 })`);
    const run = await panel.evaluate(`window.__localRun()`);
    await init({ scenario: await panel.evaluate(`${scenarioJson}`), run, current: { ok: true, current: { start, status: done, scenarioId: 'default', collectedRunId: 'local-1' } } });
    await openLab();
    await T('run-results').waitFor();
    assert.equal((await calls('runner.collect')).length, 0, 'no second collect');
    assert.equal(await T('local-outcome').innerText(), 'Completed');
    return 'running run resumed with Stop; collected run shown without a second collect';
  });

  /* ---------- API Workspace: Test performance ---------- */
  const sent = { method: 'GET', url: `${base}/inventory`, query: [{ name: 'limit', value: '2' }], headers: [{ name: 'authorization', value: '{{redacted:authorization}}' }], body: null };
  const savedItem = { id: 'sv1', name: 'Inventory', draft: { ...sent, query: [{ name: 'limit', value: '1' }] }, createdAt: 1, updatedAt: 1 };
  const openSaved = async () => { await T('nav-workspace').click(); await T('saved-open').first().click(); await T('send-button').waitFor(); };

  await check('Flow D: edit limit=2, Send, edit to 3 unsent, Test performance → step is limit=2 (as sent), note says later edits are not included; empty scenario → new', async () => {
    await init({ saved: [savedItem], scenario: null });
    await openSaved();
    assert.match(await T('perf-nosend').innerText(), /Not sent yet/);
    await panel.getByLabel('Query parameter value 1').fill('2');
    await T('placeholder-authorization').fill(SECRET);
    await T('send-button').click(); await T('result-line').waitFor();
    assert.match(await T('perf-same-note').innerText(), /exactly as sent/);
    await panel.getByLabel('Query parameter value 1').fill('3');
    assert.match(await T('perf-edited-note').innerText(), /later edits are not included/);
    await panelShot(T('test-perf'), 'rl-9-test-performance.png');
    await T('test-perf-button').click();
    await T('perf-opened-note').waitFor();
    const add = (await calls('perf.addSentRequest'));
    assert.equal(add.length, 1); assert.equal(add[0].mode, 'new');
    assert.deepEqual(add[0].draft.query, [{ name: 'limit', value: '2' }]);
    assert.equal(JSON.stringify(add[0]).includes(SECRET), false, 'typed replacement value is not in the snapshot');
    assert.equal(add[0].draft.headers[0].value, '{{redacted:authorization}}');
    assert.equal((await calls('workspace.send')).length, 1, 'no extra send');
    assert.match(await T('perf-opened-note').innerText(), /Edits made in API Workspace after that send are not included/);
    assert.equal(await T('scn-base').inputValue(), base);
    assert.match(await T('step').innerText(), /GET \/inventory/);
    assert.match(await T('step').innerText(), /as it was sent/);
    assert.equal(await T('wl-vus').inputValue(), '2'); assert.equal(await T('wl-ramp').inputValue(), '2'); assert.equal(await T('wl-duration').inputValue(), '10');
    assert.equal((await calls('workspace.updateSaved')).length + (await calls('workspace.createSaved')).length, 0, 'saved request untouched');
    // back: the editor still has the unsent limit=3 draft? (workspace state is kept by the panel while switching views only if mounted: assert the saved request is unchanged)
    assert.equal((await stubGet('saved'))[0].draft.query[0].value, '1');
    await panelShot(T('perf-opened-note'), 'rl-10-lab-opened.png');
    return 'step uses limit=2; secret value absent from the snapshot; one send only; demo preset 2 VU / 2 s / 10 s';
  });

  await check('scenario already has steps: ask Add / Cancel; Cancel changes nothing; Add appends', async () => {
    await init({ saved: [savedItem], scenario: await panel.evaluate(`${scenarioJson}`) });
    await openSaved();
    await T('placeholder-authorization').fill('x');
    await T('send-button').click(); await T('result-line').waitFor();
    await T('test-perf-button').click();
    await T('perf-append-ask').waitFor();
    assert.match(await T('perf-append').innerText(), /Add to current scenario \(1 step\)/);
    assert.equal((await calls('perf.addSentRequest')).length, 0);
    await panelShot(T('perf-append-ask'), 'rl-11-append-ask.png');
    await T('perf-append-cancel').click();
    assert.equal((await calls('perf.addSentRequest')).length, 0);
    assert.equal((await stubGet('scenario')).steps.length, 1);
    await T('test-perf-button').click(); await T('perf-append').click(); await T('perf-opened-note').waitFor();
    const add = await calls('perf.addSentRequest');
    assert.equal(add.length, 1); assert.equal(add[0].mode, 'append');
    assert.equal((await T('step').count()), 2);
    return 'Cancel = no call; Add = append, existing step kept';
  });

  await check('never sent: one check send through the existing Send flow (missing values block it), then Test performance', async () => {
    await init({ saved: [savedItem], scenario: null });
    await openSaved();
    await T('test-perf-send-first').click();
    assert.equal((await calls('workspace.send')).length, 0, 'blocked by the missing masked value');
    await T('placeholder-authorization').fill('x');
    await T('test-perf-send-first').click();
    await T('result-line').waitFor();
    assert.equal((await calls('workspace.send')).length, 1);
    assert.match(await T('perf-sent-ready').innerText(), /Check the response above/);
    assert.equal((await calls('perf.addSentRequest')).length, 0, 'not added before the QA clicks Test performance');
    await T('test-perf-button').click(); await T('perf-opened-note').waitFor();
    assert.equal((await calls('workspace.send')).length, 1);
    return 'sent once, result visible, then added; no second send';
  });
} catch (error) {
  failures.push(error); console.error(error); lines.push(`- FAIL setup: ${error.message}`);
} finally {
  await context?.close(); server.close();
}
lines.push('', failures.length ? `RESULT: ${failures.length} failure(s)` : 'RESULT: all checks passed');
await writeFile(path.join(evidence, 'runner-ui-phase1.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
if (failures.length) process.exit(1);
