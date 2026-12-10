import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { Cdp, makeUi, shotter, sleep, until } from './native/help-lib.mjs';
import { fakeSecret, secretHits } from './runner-helpers.mjs';

// M5-R phase 2: the whole "API result -> Test performance -> Run locally -> report" flow in a REAL Chrome (Chrome for Testing) with the
// REAL side panel, the production dist (optional nativeMessaging, no host grant), the REAL local runner installed with Sol's setup for THIS
// extension ID, real JMeter 5.6.3 and k6 v2.4.0, and the local Flow D fixture. The runner is installed into a temporary LOCALAPPDATA and
// uninstalled at the end; the test refuses to run if a native host is already registered (never clobbers a real install).
// Chrome's own permission prompts are answered with real Windows input (tests/native/ui.ps1). Panel buttons use CDP mouse events.
const evidence = 'evidence/M5/runner/ui';
const keep = path.join(evidence, 'native');
const helpImg = process.env.QAW_HELP_IMG ?? 'src/help/img';
const frames = process.env.QAW_FRAMES ?? path.join(evidence, 'frames');
try { rmSync(frames, { recursive: true, force: true }); } catch {}
for (const dir of [evidence, keep, helpImg, frames]) mkdirSync(dir, { recursive: true });
const PORT = 9347;
const LOCAL = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-runner-local-'));
const HOST = path.join(LOCAL, 'QAWorkbench', 'runner');
const env = { ...process.env, LOCALAPPDATA: LOCAL };
const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
const keys = ['Google\\Chrome', 'Chromium'].map(b => 'HKCU\\SOFTWARE\\' + b + '\\NativeMessagingHosts\\com.qaworkbench.runner');
const registered = (key, view) => { try { return execFileSync(reg, ['query', key, '/ve', '/reg:' + view], { windowsHide: true, stdio: 'pipe' }).toString(); } catch (e) { if (e.status === 1) return null; throw e; } };
const runSetup = (...args) => execFileSync(process.execPath, ['runner/setup.mjs', ...args], { env, encoding: 'utf8', windowsHide: true });
for (const key of keys) for (const view of ['32', '64']) if (registered(key, view)) { console.error('A native host is already registered (' + key + '). Refusing to touch it.'); process.exit(2); }

const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-runner-'));
const lines = ['# M5-R native run (real Chrome, real side panel, real runner, real JMeter and k6)', ''];
const failures = [];
const facts = {};
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
let frameNo = 0;
const frame = async (name) => { const file = path.join(frames, `${String(++frameNo).padStart(2, '0')}-${name}.png`); ui('shot', ['-Out', path.resolve(file)]); return path.basename(file); };
const shotNative = name => ui('shot', ['-Out', path.resolve(evidence, name)]);

/* ---- independent computation from the engine's own result file (in the run directory) ---- */
const parseCsv = text => {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.length > 1);
};
const p95Of = values => { const s = [...values].sort((a, b) => a - b); return s[Math.ceil(0.95 * s.length) - 1]; };
const independentJtl = file => {
  const [head, ...rows] = parseCsv(readFileSync(file, 'utf8')); const col = n => head.indexOf(n);
  const ts = rows.map(r => Number(r[col('timeStamp')])), el = rows.map(r => Number(r[col('elapsed')]));
  const errors = rows.filter(r => r[col('success')] !== 'true').length;
  const win = Math.max(...rows.map((r, i) => ts[i] + el[i])) - Math.min(...ts);
  const perLabel = {};
  rows.forEach((r, i) => { (perLabel[r[col('label')]] ??= []).push(el[i]); });
  return { samples: rows.length, errors, ratePct: errors / rows.length * 100, p95: p95Of(el), throughput: rows.length / (win / 1000), labels: Object.fromEntries(Object.entries(perLabel).map(([k, v]) => [k, v.length])) };
};
const independentK6 = file => {
  const [head, ...rows] = parseCsv(readFileSync(file, 'utf8')); const col = n => head.indexOf(n);
  const dur = rows.filter(r => r[col('metric_name')] === 'http_req_duration');
  const failed = rows.filter(r => r[col('metric_name')] === 'http_req_failed' && Number(r[col('metric_value')]) === 1).length;
  const ends = dur.map(r => Number(r[col('timestamp')]) * 1000), starts = dur.map((r, i) => ends[i] - Number(r[col('metric_value')]));
  const win = Math.max(...ends) - Math.min(...starts);
  return { samples: dur.length, errors: failed, ratePct: failed / dur.length * 100, p95: p95Of(dur.map(r => Number(r[col('metric_value')]))), throughput: dur.length / (win / 1000) };
};
const approx = (a, b, digits, label) => assert.ok(Math.abs(a - b) <= 0.5 * 10 ** -digits + 1e-9, `${label}: panel ${a} vs independent ${b}`);
const num = s => Number(String(s).replace(/[^0-9.\-]/g, ''));
const runsDir = path.join(HOST, 'runs');
const runDirs = () => existsSync(runsDir) ? readdirSync(runsDir) : [];

const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore', env });
const ui = makeUi(chrome.pid);
let browser, panel, installed = false;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  facts.distManifestSha256 = sha256(path.join(extension, 'manifest.json'));
  lines.push(`Chrome product: ${facts.chrome}`, `Fixture (synthetic): ${fixture.urls.join(' , ')}. Runner installed into a temporary LOCALAPPDATA and removed at the end.`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const tab = (await ctx.pages())[0];
  const flow = apiFlows[0];
  await tab.goto(fixture.urls[0]); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('DOM.enable'); await panel.send('Page.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  const extId = await panel.eval('chrome.runtime.id');
  facts.extensionId = extId;
  const native = await panel.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
  const helpShot = async (name, opts) => {
    await panel.send('Emulation.setDeviceMetricsOverride', { width: native.w, height: 1700, deviceScaleFactor: 2, mobile: false });
    try { await shotter(panel, helpImg, 2, s => lines.push('  ' + s))(name, opts); } finally { await panel.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const fullPanel = async name => { // the real panel render (viewport), for the evidence folder
    const { data } = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, name), Buffer.from(data, 'base64'));
  };
  const clickDouble = async selector => {
    const box = await panel.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(box, 'button not clickable');
    for (let i = 0; i < 2; i++) await panel.clickAt(box);   // two real mouse clicks in a row, no re-evaluation between them
  };
  const metrics = () => panel.eval(`Object.fromEntries([...document.querySelectorAll('[data-testid=run-results] [data-testid=metrics-overall] [data-m]')].map(e => [e.dataset.m, e.textContent]))`);
  const runIdOf = async () => (await panel.text('[data-testid=local-engine]')).match(/run (\S+)/)?.[1];
  const fillSecrets = async () => {
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=run-secret-]')].map(e => e.dataset.testid.replace('run-secret-', ''))`)) await panel.fill(`[data-testid="run-secret-${name}"]`, fakeSecret);
  };
  // The card resumes the last run when it is remounted, so "run-done" alone can belong to the PREVIOUS run: wait for a NEW run id.
  const infoId = async () => (await panel.text('[data-testid=run-info]')).match(/run (\S+)/)?.[1] ?? '';
  const waitRun = async (label, prev, ms = 150000) => {
    await until(label + ' (new run started)', async () => { const id = await infoId(); return id && id !== prev; }, 100);
    await until(label, async () => (await panel.count('[data-testid=run-done]')) > 0 && (await infoId()) !== prev, ms / 200);
  };
  const stateOf = () => panel.eval(`document.querySelector('[data-testid=run-progress]')?.dataset.state ?? ''`);
  const goLab = async () => { await panel.clickSel('[data-testid=nav-perf]'); await until('lab', async () => panel.count('[data-testid=run-local]')); };
  const restoreConfig = (() => { const p = path.join(HOST, 'config.json'); let original; return { save: () => { original = readFileSync(p, 'utf8'); }, patch: fn => { const c = JSON.parse(original); fn(c); writeFileSync(p, JSON.stringify(c) + '\n'); }, restore: () => writeFileSync(p, original) }; })();

  /* ============ first-time setup, as a QA sees it ============ */
  await step('N1 Performance Lab before setup: runner not connected, permission missing; exact extension ID and full setup command shown', async () => {
    await goLab();
    await until('runner status', async () => panel.count('[data-testid=runner-status]'));
    assert.equal(await panel.eval(`document.querySelector('[data-testid=runner-status]').dataset.connected`), 'false');
    assert.equal((await panel.text('[data-testid=runner-ext-id]')).trim(), extId);
    assert.equal((await panel.text('[data-testid=runner-setup-command]')).trim(), `npm run runner:setup -- --extension-id ${extId}`);
    assert.match(await panel.text('[data-testid=blockers]'), /Set up the local runner for this extension ID/);
    assert.equal(await panel.count('[data-testid=runner-connect]'), 0, 'no Connect runner button: nativeMessaging is a required permission');
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-local-button]').disabled`), true);
    await fullPanel('nr-1-not-connected.png');
    return `extension ID ${extId}; command "${(await panel.text('[data-testid=runner-setup-command]')).trim()}"; Run disabled`;
  });
  await step('N2 The production build already holds nativeMessaging (required permission): no prompt, hello says "not installed" before setup', async () => {
    assert.equal(await panel.eval(`chrome.permissions.contains({ permissions: ['nativeMessaging'] })`), true);
    const manifest = JSON.parse(readFileSync(path.join(extension, 'manifest.json'), 'utf8'));
    assert.ok(manifest.permissions.includes('nativeMessaging')); assert.equal(manifest.optional_permissions, undefined);
    const hello = await panel.eval(`chrome.runtime.sendMessage({ type: 'runner.hello' })`);
    assert.equal(hello.code, 'not-installed', JSON.stringify(hello));
    return `permission present in the manifest; hello: ${hello.code} - "${hello.message}"`;
  });
  await step('N3 Run the setup command for this extension ID (temporary install), Check again: Runner connected with engine versions', async () => {
    installed = true;
    facts.setupOutput = runSetup('setup', '--extension-id', extId).trim();
    restoreConfig.save();
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]')?.dataset.connected`)) === 'true');
    const engines = (await panel.text('[data-testid=runner-engines]')).replace(/\s+/g, ' ');
    assert.match(engines, /JMeter 5\.6\.3/); assert.match(engines, /k6 v2\.4\.0/);
    facts.allowed = (await panel.text('[data-testid=runner-targets]')).replace(/\s+/g, ' ');
    await fullPanel('nr-3-connected.png');
    return `${engines}; ${facts.allowed}`;
  });

  /* ============ Acceptance 1: Flow D, limit 1 -> 2, Send, Test performance ============ */
  const flowD = {};
  await step('1 Flow D: capture GET /inventory?limit=1, edit to limit=2, Send, edit to limit=3 UNSENT, Test performance: one step with limit=2, no Save', async () => {
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await panel.clickText('Timeline');
    await tab.reload();
    await tab.locator('[data-case="list"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await tab.locator('[data-case="error"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await until('rows', async () => (await panel.count('li[data-kind=network]')) >= 3);
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes('/inventory') && !el.textContent.includes('/inventory/')`);
    await until('open button', async () => panel.count('[data-testid=ws-open]'));
    flowD.eventId = await panel.eval(`document.querySelector('[data-testid=ws-open]').closest('li').dataset.eventId`);
    await panel.clickSel('[data-testid=ws-open]');
    await until('authorize button', async () => panel.count('[data-testid=authorize]'));
    flowD.originalLimit = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].map(r => r.querySelectorAll('input')[1].value)`);
    await panel.clickSel('[data-testid=authorize]');
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    ui('click', ['-Name', allow]);
    await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
    const rowIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === 'limit')`);
    assert.ok(rowIndex >= 0);
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '2', rowIndex);
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    const before = fixture.requests.length;
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
    assert.equal(fixture.requests.length, before + 1);
    assert.deepEqual(fixture.requests.at(-1).query.find(([k]) => k === 'limit'), ['limit', '2']);
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '3', rowIndex);   // edited, NOT sent
    await until('edited note', async () => panel.count('[data-testid=perf-edited-note]'));
    assert.match(await panel.text('[data-testid=perf-edited-note]'), /later edits are not included/);
    assert.match(await panel.text('[data-testid=perf-sent-line]'), /\/inventory\?limit=2&token=… · HTTP 200/);
    flowD.draftBefore = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].map(r => [...r.querySelectorAll('input')].map(i => i.value))`);
    await helpShot('aw-13-test-performance', { region: ['[data-testid=send-result] h3', '[data-testid=test-perf]'], pad: 6, marks: ['[data-testid=result-line]', '[data-testid=perf-edited-note]', '[data-testid=test-perf-button]'] });
    await frame('api-result-test-performance');
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab opened', async () => panel.count('[data-testid=perf-opened-note]'));
    assert.equal(fixture.requests.length, before + 1, 'no extra send');
    const scenario = await panel.eval(`chrome.runtime.sendMessage({ type: 'perf.getScenario' }).then(r => r.scenario)`);
    assert.equal(scenario.steps.length, 1);
    const q = scenario.steps[0].draft.query.find(x => x.name === 'limit');
    assert.equal(q.value, '2', 'the step uses the SENT value, not the unsent 3');
    assert.equal(scenario.steps[0].source.kind, 'sent');
    assert.deepEqual(scenario.workload, { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 });
    assert.equal((await panel.eval(`chrome.runtime.sendMessage({ type: 'workspace.listSaved' }).then(r => r.requests.length)`)), 0, 'nothing was saved');
    flowD.step1 = JSON.stringify(scenario.steps[0].draft);
    await frame('lab-opened');
    await fullPanel('nr-4-lab-opened.png');
    return `captured limit=${flowD.originalLimit.join(',')}; sent limit=2 (fixture saw ${fixture.requests.at(-1).path}?limit=2 once); unsent limit=3; scenario: 1 step "${scenario.steps[0].label}" limit=${q.value}, source sent, demo preset 2/2/10, base ${scenario.baseUrl}; saved requests: 0`;
  });
  await step('1b Set thresholds p95 ≤ 1000 ms and error rate ≤ 0 % (the demo preset has none)', async () => {
    await panel.fill('[data-testid=th-p95]', '1000'); await panel.fill('[data-testid=th-err]', '0');
    // The demo preset has think time 0: two users then send >1,000 requests/s to the single-threaded Node fixture, which on Windows ends in
    // connection errors from the fixture side (seen: 46 % k6, 17 % JMeter in repeat runs). A realistic 250 ms pause keeps the run clean.
    await panel.fill('[data-testid=step-think]', '250');
    await until('validation ok', async () => panel.count('[data-testid=validation-ok]'));
    await until('autosaved', async () => /saved/.test(await panel.text('[data-testid=scn-note]')));
    return 'thresholds set';
  });

  /* ============ Acceptance 2: JMeter, real run, double click, reconcile ============ */
  await step('2 Run locally with JMeter: pre-run confirmation, double click = ONE run, result in the panel with no download/import, reconciled with the run directory', async () => {
    await fillSecrets();
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    const pre = (await panel.text('[data-testid=prerun]')).replace(/\s+/g, ' ');
    assert.match(pre, /GET \/inventory\?limit=2/); assert.match(pre, /http:\/\/localhost:\d+/); assert.match(pre, /2 users/); assert.match(pre, /2 s/); assert.match(pre, /10 s/); assert.match(pre, /p95 ≤ 1000 ms · error rate ≤ 0 %/);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-engine-jmeter]').getAttribute('aria-pressed')`), 'true');
    await helpShot('pl-8-run-prerun', { region: ['[data-testid=runner-status]', '[data-testid=run-local-button]'], pad: 6,
      marks: ['[data-testid=runner-status]', '[data-testid=prerun-steps]', '[data-testid=prerun-facts]', '[data-testid=run-local-button]'] });
    await frame('pre-run');
    const dirsBefore = runDirs().length, hits = fixture.requests.length, prevRun = await infoId();
    await clickDouble('[data-testid=run-local-button]');
    await until('running', async () => ['running', 'preparing'].includes(await stateOf()));
    await sleep(2500);
    await frame('running');
    await waitRun('JMeter run to finish', prevRun);
    const dirs = runDirs();
    assert.equal(dirs.length - dirsBefore, 1, 'a double click created exactly one run directory');
    assert.equal(await panel.text('[data-testid=local-outcome]'), 'Completed');
    assert.equal((await panel.text('[data-testid=local-exit]')).trim(), '0');
    const runId = await runIdOf();
    const m = await metrics();
    const ind = independentJtl(path.join(runsDir, runId, 'result.jtl'));
    assert.equal(num(m.samples), ind.samples); assert.equal(num(m.errors), ind.errors);
    approx(num(m.errorRate), ind.ratePct, 4, 'error rate'); approx(num(m.p95), ind.p95, 3, 'p95'); approx(num(m.throughput), ind.throughput, 2, 'throughput');
    assert.equal(ind.errors, 0);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=local-verdict]').dataset.verdict`), 'PASS');
    assert.match(await panel.text('[data-testid=threshold-verdicts]'), /Expected ≤ 0 % · actual 0 %/);
    const reached = fixture.requests.slice(hits);
    assert.ok(reached.length >= ind.samples && reached.every(r => r.path === flow.list));
    assert.ok(reached.every(r => new URLSearchParams(r.query).get('limit') === '2'));
    assert.ok(reached.some(r => JSON.stringify(r.headers).includes(fakeSecret) || r.query.some(([, v]) => v === fakeSecret)), 'the runtime secret reached the server');
    assert.equal(await panel.count('[data-testid=import-file]') > 0, true, 'manual import still available');
    await helpShot('pl-9-run-result', { region: ['[data-testid=run-results] h3', '[data-testid=local-engine]'], pad: 6,
      marks: ['[data-testid=metrics-overall]', '[data-testid=local-verdict]', '[data-testid=local-engine]'] });
    await frame('result');
    shotNative('nr-5-jmeter-result.png');
    facts.jmeter = { runId, panel: m, independent: ind, runDirFiles: readdirSync(path.join(runsDir, runId)), fixtureRequests: reached.length };
    return `one run dir (${runId}); panel ${m.samples} samples / ${m.errors} errors / ${m.errorRate} / p95 ${m.p95} / ${m.throughput} = result.jtl ${ind.samples}/${ind.errors}/${ind.ratePct.toFixed(4)} %/${ind.p95} ms/${ind.throughput.toFixed(2)} per s; error rate 0 % PASSES ≤ 0 %; no download or import`;
  });

  /* ============ Acceptance 3: k6 with the actual target shown ============ */
  await step('3 k6: change the Base URL to http://[::1]:<port>, the pre-run screen shows that target, run, reconcile with result.csv', async () => {
    const port = new URL(fixture.urls[0]).port;
    await panel.fill('[data-testid=scn-base]', `http://[::1]:${port}`);
    await until('base applied', async () => /\[::1\]/.test(await panel.text('[data-testid=prerun-origin]')));
    await panel.clickSel('[data-testid=run-engine-k6]');
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-engine-k6]').getAttribute('aria-pressed')`), 'true');
    await fillSecrets();
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    assert.equal((await panel.text('[data-testid=prerun-origin]')).trim(), `http://[::1]:${port}`);
    await panelShotName('nr-6-k6-prerun.png');
    const dirsBefore = runDirs().length, prevRun = await infoId();
    await panel.clickSel('[data-testid=run-local-button]');
    await waitRun('k6 run to finish', prevRun);
    assert.equal(runDirs().length - dirsBefore, 1);
    assert.equal(await panel.text('[data-testid=local-outcome]'), 'Completed');
    assert.match(await panel.text('[data-testid=run-results] h3'), /k6/, 'run-done: ' + (await panel.text('[data-testid=run-done]')).replace(/\s+/g, ' ') + ' | progress: ' + (await panel.text('[data-testid=run-progress]')).replace(/\s+/g, ' '));
    const runId = await runIdOf();
    const m = await metrics();
    const ind = independentK6(path.join(runsDir, runId, 'result.csv'));
    assert.equal(num(m.samples), ind.samples); assert.equal(num(m.errors), ind.errors);
    approx(num(m.errorRate), ind.ratePct, 4, 'k6 error rate'); approx(num(m.p95), ind.p95, 3, 'k6 p95'); approx(num(m.throughput), ind.throughput, 1, 'k6 throughput');
    assert.match(await panel.text('[data-testid=local-targets]'), new RegExp(`\\[::1\\]:${port}`));
    shotNative('nr-7-k6-result.png');
    { const [head, ...rows] = parseCsv(readFileSync(path.join(runsDir, runId, 'result.csv'), 'utf8')); const col = n => head.indexOf(n); const codes = {};
      for (const r of rows) if (r[col('metric_name')] === 'http_req_failed' && Number(r[col('metric_value')]) === 1) { const k = `status=${r[col('status')]} error_code=${r[col('error_code')]}`; codes[k] = (codes[k] ?? 0) + 1; }
      facts.k6ErrorCodes = codes; }
    facts.k6 = { runId, panel: m, independent: ind, target: await panel.text('[data-testid=local-targets]') };
    return `target http://[::1]:${port} shown before Run and in the result; panel ${m.samples}/${m.errors}/${m.errorRate}/p95 ${m.p95}/${m.throughput} = result.csv ${ind.samples}/${ind.errors}/${ind.ratePct.toFixed(4)} %/${ind.p95.toFixed(3)}/${ind.throughput.toFixed(2)}`;
  });
  async function panelShotName(name) { await panel.eval(`document.querySelector('[data-testid=prerun]').scrollIntoView({ block: 'start' })`); await fullPanel(name); }

  /* ============ Acceptance 4: known-error route -> threshold FAIL + issue summary ============ */
  await step('4 Known-error route /inventory/error: Test performance asks Add/Cancel; Cancel changes nothing; Add appends; JMeter run gives threshold FAIL and an issue summary', async () => {
    await panel.clickText('Timeline');
    await until('timeline', async () => panel.count('li[data-kind=network]'));
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes('/inventory/error')`);
    await until('open button in that row', async () => panel.eval(`!![...document.querySelectorAll('li[data-kind=network]')].find(li => li.textContent.includes('/inventory/error'))?.querySelector('[data-testid=ws-open]')`));
    await panel.clickWhere(`b => b.dataset.testid === 'ws-open' && b.closest('li[data-kind=network]')?.textContent.includes('/inventory/error')`);
    await until('send', async () => panel.count('[data-testid=send-button]'));
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    await until('send enabled', async () => panel.eval(`document.querySelector('[data-testid=send-button]')?.disabled === false`));
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
    assert.match(await panel.text('[data-testid=result-line]'), /HTTP 500/);
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('ask', async () => panel.count('[data-testid=perf-append-ask]'));
    assert.match(await panel.text('[data-testid=perf-append]'), /Add to current scenario \(1 step\)/);
    const snapshot = () => panel.eval(`chrome.runtime.sendMessage({ type: 'perf.getScenario' }).then(r => JSON.stringify(r.scenario.steps))`);
    const before = await snapshot();
    await frame('append-ask');
    await panel.clickSel('[data-testid=perf-append-cancel]');
    assert.equal(await snapshot(), before, 'Cancel changed nothing');
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('ask again', async () => panel.count('[data-testid=perf-append]'));
    await panel.clickSel('[data-testid=perf-append]');
    await until('lab', async () => panel.count('[data-testid=perf-opened-note]'));
    const after = JSON.parse(await snapshot());
    assert.equal(after.length, 2);
    assert.equal(JSON.stringify(after[0].draft), flowD.step1, 'the previous step request is byte-identical');
    assert.match(JSON.stringify(after[1]), /\/inventory\/error/);
    await panel.fill('[data-testid=step-think]', '250', 1);
    await fillSecrets();
    await panel.clickSel('[data-testid=run-engine-jmeter]');
    await panel.fill('[data-testid=scn-base]', fixture.urls[0].replace(/\/$/, ''));
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    await until('previous run resumed by the remounted card', async () => infoId());
    const prevRun = await infoId();
    await panel.clickSel('[data-testid=run-local-button]');
    await waitRun('error run', prevRun);
    assert.equal(await panel.text('[data-testid=local-outcome]'), 'Completed');
    assert.equal(await panel.eval(`document.querySelector('[data-testid=local-verdict]').dataset.verdict`), 'FAIL', 'run-done: ' + (await panel.text('[data-testid=run-done]')).replace(/\s+/g, ' ') + ' | progress: ' + (await panel.text('[data-testid=run-progress]')).replace(/\s+/g, ' '));
    const m = await metrics();
    const runId = await runIdOf();
    const ind = independentJtl(path.join(runsDir, runId, 'result.jtl'));
    assert.equal(num(m.samples), ind.samples); assert.equal(num(m.errors), ind.errors); approx(num(m.errorRate), ind.ratePct, 4, 'error rate');
    assert.ok(ind.errors > 0);
    assert.match(await panel.text('[data-testid=threshold-verdicts]'), /FAIL[\s\S]*Expected ≤ 0 % · actual [\d.]+ %/);
    await until('issue summary', async () => panel.count('[data-testid=issue-summary]'));
    const summary = (await panel.text('[data-testid=issue-summary]')).replace(/\s+/g, ' ');
    assert.match(summary, /500/);
    await frame('threshold-fail');
    shotNative('nr-8-threshold-fail.png');
    facts.errorRun = { runId, panel: m, independent: ind, verdicts: await panel.eval(`[...document.querySelectorAll('[data-testid=threshold-verdicts] li')].map(li => li.innerText.replace(/\\s+/g, ' '))`) };
    return `Cancel left the scenario unchanged; Add made 2 steps with step 1 identical; ${m.samples} samples, ${m.errors} errors (${m.errorRate}) = result.jtl ${ind.samples}/${ind.errors}; thresholds FAIL; summary: ${summary.slice(0, 140)}`;
  });

  /* ============ Acceptance 5: error paths ============ */
  await step('5a Stop mid-run: Canceled, partial data range, engine processes gone', async () => {
    await fillSecrets();
    await panel.fill('[data-testid=wl-duration]', '30');
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    const prevRun = await infoId();
    await panel.clickSel('[data-testid=run-local-button]');
    await until('running', async () => (await stateOf()) === 'running');
    await sleep(4500);
    await frame('stop-mid-run');
    await panel.clickSel('[data-testid=run-stop]');
    await waitRun('canceled', prevRun);
    assert.equal(await panel.text('[data-testid=local-outcome]'), 'Canceled (stopped by you)');
    assert.match(await panel.text('[data-testid=local-partial]'), /Partial data/);
    const runId = await runIdOf();
    const status = JSON.parse(readFileSync(path.join(runsDir, runId, 'status.json'), 'utf8'));
    assert.equal(existsSync(path.join(runsDir, runId, 'stop')), true, 'stop marker');
    await until('engine gone', async () => { try { process.kill(status.enginePid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } }, 50);
    shotNative('nr-9-canceled-partial.png');
    facts.canceled = { runId, samples: (await metrics()).samples };
    return `Canceled with ${facts.canceled.samples} partial samples; stop marker present; engine pid ${status.enginePid} exited`;
  });
  await step('5b Engine fails (k6 path points to a program that exits non-zero): Failed, exit code, short message, no fabricated result', async () => {
    restoreConfig.patch(c => { c.paths.k6 = process.execPath; });
    await panel.fill('[data-testid=wl-duration]', '10');
    await panel.clickSel('[data-testid=run-engine-k6]');
    await fillSecrets();
    const prevRun = await infoId();
    await panel.clickSel('[data-testid=run-local-button]');
    await waitRun('failed run', prevRun, 60000);
    restoreConfig.restore();
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-done]').dataset.state`), 'failed');
    assert.match(await panel.text('[data-testid=run-no-data]'), /No samples were collected[\s\S]*Exit code \d+/);
    assert.ok((await panel.text('[data-testid=run-tail]')).length > 0);
    shotNative('nr-10-engine-failed.png');
    return `Failed: ${(await panel.text('[data-testid=run-no-data]')).replace(/\s+/g, ' ').slice(0, 200)}`;
  });
  await step('5c Engine missing: JMeter unavailable shows the fix; the engine selection moves to k6', async () => {
    restoreConfig.patch(c => { c.paths.java = path.join(LOCAL, 'no-java'); });
    // Check again is disabled while a check is in flight; wait for it (race seen in the lead's re-run).
    const recheckReady = () => until('Check again enabled', async () => await panel.eval(`!!document.querySelector('[data-testid=runner-recheck]') && !document.querySelector('[data-testid=runner-recheck]').disabled`));
    await recheckReady();
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('jmeter unavailable', async () => /JMeter not available/.test((await panel.text('[data-testid=runner-engines]')).replace(/\s+/g, ' ')));
    const text = (await panel.text('[data-testid=runner-engines]')).replace(/\s+/g, ' ');
    assert.match(text, /Java unavailable\. Run npm run runner:setup/);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-engine-jmeter]').disabled`), true);
    shotNative('nr-11-engine-missing.png');
    restoreConfig.restore();
    await recheckReady();
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('jmeter back', async () => /JMeter 5\.6\.3/.test((await panel.text('[data-testid=runner-engines]')).replace(/\s+/g, ' ')));
    return text;
  });
  await step('5d Target not allowed: a non-local Base URL is blocked before Run, with the exact runner:allow command; nothing is sent', async () => {
    const original = await panel.eval(`document.querySelector('[data-testid=scn-base]').value`);
    const sent = fixture.requests.length;
    await panel.fill('[data-testid=scn-base]', 'http://192.0.2.1:4713');
    await until('blocker', async () => /not an allowed load-test target/.test(await panel.text('[data-testid=blockers]')));
    const text = (await panel.text('[data-testid=blockers]')).replace(/\s+/g, ' ');
    assert.match(text, /npm run runner:allow -- http:\/\/192\.0\.2\.1:4713/);
    assert.match(text, /Sending a request from API Workspace does not allow it/);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-local-button]').disabled`), true);
    shotNative('nr-12-target-not-allowed.png');
    await panel.fill('[data-testid=scn-base]', original);
    await fillSecrets();
    await until('allowed again', async () => (await panel.count('[data-testid=blockers]')) === 0);
    assert.equal(fixture.requests.length, sent);
    return text.slice(0, 240);
  });

  /* ============ Acceptance 6: nothing changed behind the QA's back; secrets absent ============ */
  await step('6 Original capture, saved requests, earlier step unchanged; fake secrets absent from IndexedDB, exports, panel text and runner files', async () => {
    const detail = await panel.eval(`chrome.runtime.sendMessage({ type: 'workspace.getDetail', eventId: ${JSON.stringify(flowD.eventId)} }).then(r => r.detail)`);
    const q = detail.query.value.find(x => x.name === 'limit');
    assert.equal(q.value, '1', 'original capture still has the captured limit=1');
    assert.equal(await panel.eval(`chrome.runtime.sendMessage({ type: 'workspace.listSaved' }).then(r => r.requests.length)`), 0);
    const steps = await panel.eval(`chrome.runtime.sendMessage({ type: 'perf.getScenario' }).then(r => r.scenario.steps)`);
    assert.equal(JSON.stringify(steps[0].draft), flowD.step1);
    await panel.clickText('Performance Lab').catch(() => {});
    const exportText = async () => { await panel.clickSel('[data-testid=export-json]'); await until('json', async () => /^\{/.test(await panel.eval(`document.querySelector('[data-testid=sum-export-text]')?.value ?? ''`))); return panel.eval(`document.querySelector('[data-testid=sum-export-text]').value`); };
    const json = await exportText();
    const scan = await panel.eval(`(async (markers) => { const dbs = await indexedDB.databases(); const hits = {}; let stores = 0;
      for (const { name } of dbs) { const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        for (const store of db.objectStoreNames) { stores++; const all = await new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
          const text = JSON.stringify(all); for (const m of markers) if (text.includes(m)) hits[m] = (hits[m] ?? 0) + 1; } db.close(); }
      return { databases: dbs.length, stores, hits }; })(${JSON.stringify([fakeSecret, ...Object.values(fixtureSecrets)])})`);
    const markers = [fakeSecret, ...Object.values(fixtureSecrets)];
    assert.deepEqual(scan.hits, {}, 'secret found in IndexedDB: ' + JSON.stringify(scan.hits));
    const panelText = await panel.eval('document.body.innerText + [...document.querySelectorAll("textarea")].map(t => t.value).join("")');
    for (const m of markers) { assert.ok(!json.includes(m), 'export has no secret'); assert.ok(!panelText.includes(m), 'panel text has no secret'); }
    const files = await secretHits(HOST);
    assert.equal(files.hits, 0, 'runner directory has no fake secret');
    facts.secretScan = { indexedDb: scan, runnerFiles: files, exportBytes: json.length };
    return `capture limit=1 intact; 0 saved requests; step 1 byte-identical; IndexedDB ${scan.databases} DBs / ${scan.stores} stores: no ${fakeSecret}; export, panel text: none; runner dir ${files.files} files: ${files.hits} hits`;
  });

  /* ============ Acceptance 7: help ============ */
  await step('7 The guide opens from Performance Lab at the Run locally section (new screenshots are verified by native-help and help-ui)', async () => {
    const before = (await ctx.pages()).length;
    await panel.clickSel('[data-testid=help-performance-lab]');
    const help = await until('help tab', async () => (await ctx.pages()).find(p => /help\/index\.html/.test(p.url())));
    await help.waitForLoadState('load');
    const headings = await help.locator('#performance-lab h3').allInnerTexts();
    assert.ok(headings.some(h => /Run locally/.test(h)), headings.join(' | '));
    await help.close();
    void before;
    return `guide sections: ${headings.join(' | ')}`;
  });

  /* ============ runner missing, after uninstall ============ */
  await step('5e Runner removed (npm run runner:uninstall): panel says it is not connected and shows the setup step again; manual path still present', async () => {
    for (let attempt = 1; ; attempt++) {
      try { facts.uninstallOutput = runSetup('uninstall').trim(); facts.uninstallAttempts = attempt; break; }
      catch (e) { if (attempt >= 6) throw e; await sleep(2500); }
    }
    installed = false;
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('not connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]').dataset.connected`)) === 'false');
    assert.match(await panel.text('[data-testid=blockers]'), /Set up the local runner for this extension ID/);
    assert.ok(await panel.count('[data-testid=plan-panel]') > 0 && await panel.count('[data-testid=import-panel]') > 0);
    for (const key of keys) for (const view of ['32', '64']) assert.equal(registered(key, view), null);
    shotNative('nr-13-runner-removed.png');
    return 'registry keys removed; panel shows the setup step; Export plan and Import result still there';
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  if (installed) {
    // Our own temporary registration only (the test refused to start if any existed): stop the engine, then uninstall; fall back to deleting the keys.
    spawnSync('taskkill', ['/F', '/IM', 'java.exe', '/FI', 'WINDOWTITLE eq none']);
    try { runSetup('uninstall'); } catch (e) {
      console.error('cleanup uninstall failed (' + e.message + '); deleting our registry keys');
      for (const key of keys) for (const view of ['32', '64']) { try { execFileSync(reg, ['delete', key, '/f', '/reg:' + view], { stdio: 'pipe' }); } catch {} }
    }
  }
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); rmSync(LOCAL, { recursive: true, force: true }); } catch {}
}
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-runner.md'), report);
console.log(report);
if (failures.length) { console.error('native runner failed'); process.exit(1); }
