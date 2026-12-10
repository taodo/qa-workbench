import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';

// Native rehearsal of the combined M4 + M5 UAT path in a REAL Chrome with the REAL side panel (production dist, no host grant):
// M4 capture -> change limit -> Authorize (real prompt) -> Send -> diff -> tab context; M5 same request -> scenario -> export JMX from
// the panel -> run JMeter on THAT downloaded file -> import the JTL -> read p95 / error rate / verdicts; the same for k6; summary after Stop.
// Toolbar and the permission prompt use real Windows input (tests/native/ui.ps1). Panel buttons are clicked with CDP mouse events.
const evidence = 'evidence/M5/ui';
const keep = path.join(evidence, 'native');
mkdirSync(keep, { recursive: true });
const PORT = 9337;
const TOOLS = process.env.QAW_PERF_TOOLS ?? 'D:/DevTools/perf';
const jmeterBat = path.resolve(TOOLS, 'apache-jmeter-5.6.3/bin/jmeter.bat');
const javaHome = path.resolve(TOOLS, 'jdk-21.0.13.1+2-jre');
const k6Exe = path.resolve(TOOLS, 'k6-v2.4.0-windows-amd64/k6.exe');
const engineEnv = { ...process.env, JAVA_HOME: javaHome, PATH: path.join(javaHome, 'bin') + path.delimiter + process.env.PATH, NO_PROXY: 'localhost,127.0.0.1', K6_NO_USAGE_REPORT: 'true', K6_NO_COLOR: 'true' };
const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-m4m5-'));
const downloads = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-dl-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const lines = ['# M4 + M5 native rehearsal (real Chrome, real side panel, real JMeter and k6 on the downloaded plans)', ''];
const failures = [];
const facts = {};
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(200); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1200)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const ui = (mode, extra = []) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/ui.ps1', '-ChromePid', String(chrome.pid), '-Mode', mode, ...extra];
  let run = spawnSync('powershell', args, { encoding: 'utf8' });
  for (let i = 0; i < 3 && run.status !== 0 && mode === 'action'; i++) { spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2']); run = spawnSync('powershell', args, { encoding: 'utf8' }); }
  if (run.status !== 0) throw new Error(`ui.ps1 ${mode} failed: ${run.stderr || run.stdout}`);
  return run.stdout.trim();
};
const shotNative = name => ui('shot', ['-Out', path.resolve(evidence, name)]);
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && this.pending.has(m.id)) { const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
  }; }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }); return new Cdp(ws); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async clickAt(box) { for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 }); }
  async clickSel(selector, nth = 0) {
    const box = await this.eval(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No clickable element for ${selector}[${nth}]`);
    await this.clickAt(box);
  }
  async clickWhere(predicateSource, tags = 'button, summary') {
    const box = await this.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(tags)})].find(${predicateSource}); if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No clickable element for ${predicateSource}`);
    await this.clickAt(box);
  }
  clickText(text, prefix = false) { return this.clickWhere(`b => b.tagName === 'BUTTON' && (${prefix} ? b.textContent.trim().startsWith(${JSON.stringify(text)}) : b.textContent.trim() === ${JSON.stringify(text)})`); }
  /** Real key input into the focused field: select existing text, then insert. */
  async fill(selector, value, nth = 0) {
    await this.eval(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; el.scrollIntoView({ block: 'center' }); el.focus(); el.select?.(); })()`);
    await this.send('Input.insertText', { text: value });
  }
  async setSelect(selector, value) {
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }
  text(sel) { return this.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`); }
  count(sel) { return this.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`); }
  async setFile(selector, file) {
    const { root } = await this.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    await this.send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(file)] });
  }
}

/* ---- independent computation from the engine's own result file ---- */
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
const runEngine = (command, cwd, label) => new Promise((resolve, reject) => {
  const child = spawn('cmd.exe', ['/d', '/s', '/c', '"' + command + '"'], { cwd, env: engineEnv, windowsHide: true, windowsVerbatimArguments: true });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  const timer = setTimeout(() => { child.kill(); reject(new Error(`${label} timed out`)); }, 120000);
  child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(`${label} exited ${code}: ${out.slice(-1500)}`)); });
});
const waitDownload = async (name) => { const f = path.join(downloads, name); await until(`download ${name}`, () => existsSync(f) && !existsSync(f + '.crdownload') && readFileSync(f).length > 0); return f; };

const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
let browser, panel;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  facts.chrome = version;
  lines.push(`Chrome product: ${version}`, `Production manifest: no host_permissions. Fixtures: ${fixture.urls.join(' , ')} (synthetic data).`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const bcdp = await browser.newBrowserCDPSession();
  await bcdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const ctx = browser.contexts()[0];
  const tab = (await ctx.pages())[0];
  await tab.goto(fixture.urls[0]);
  await tab.bringToFront();
  const flow = apiFlows[0];

  /* ================= M4 ================= */
  await step('M4-1 open the native panel, Start, capture the Flow D GET (limit=1)', async () => {
    ui('action');
    const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable'); await panel.send('DOM.enable');
    await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await tab.reload();
    await tab.locator('[data-case="list"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await until('row in panel', async () => (await panel.count('li[data-kind=network]')) >= 2);
    shotNative('native-m4m5-1-recording.png');
    return 'recording; the limit=1 request is in the timeline';
  });
  await step('M4-2 tab context line: recorded tab, another tab, back', async () => {
    const note = () => panel.text('[data-testid=tab-context-note]');
    await until('viewing recorded', async () => /You are viewing the recorded tab\./.test(await note()));
    const other = await ctx.newPage(); await other.goto(fixture.urls[1]); await other.bringToFront();
    await until('viewing other', async () => /Currently viewing: .*Recording remains attached to the original tab\./s.test(await note()));
    const otherLine = (await note()).replace(/\s+/g, ' ');
    shotNative('native-m4m5-2-context-other-tab.png');
    await panel.clickSel('[data-testid=return-to-recorded]');
    await until('back on recorded', async () => /You are viewing the recorded tab\./.test(await note()));
    await other.close(); await tab.bringToFront();
    return `recorded tab: "You are viewing the recorded tab."; other tab: "${otherLine}"; Return to recorded tab works`;
  });
  await step('M4-3 Open in API Workspace; Authorize shown; real Chrome prompt answered Allow', async () => {
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes(${JSON.stringify(flow.list)}) && el.textContent.includes('GET')`);
    await until('open button', async () => panel.count('[data-testid=ws-open]'));
    await panel.clickSel('[data-testid=ws-open]');
    await until('authorize button', async () => panel.count('[data-testid=authorize]'));
    await panel.clickSel('[data-testid=authorize]');
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'permission prompt not reachable:\n' + dump.slice(0, 600));
    ui('click', ['-Name', allow]);
    await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
    return `prompt answered "${allow}"; origin line: ${(await panel.text('[data-testid=origin-line]')).trim()}`;
  });
  await step('M4-4 change limit 1 → 2, fill masked values, Send once, read the diff', async () => {
    const rowIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === 'limit')`);
    assert.ok(rowIndex >= 0, 'limit row');
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '2', rowIndex);
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) {
      await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    }
    const before = fixture.requests.length;
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
    assert.equal(fixture.requests.length, before + 1, 'exactly one request sent');
    assert.deepEqual(fixture.requests.at(-1).query.find(([k]) => k === 'limit'), ['limit', '2']);
    // M5-UX2: the plain summary comes first; the detailed list sits in a "Detailed differences" disclosure.
    const plain = (await panel.text('[data-testid=cmp-summary]')).replace(/\s+/g, ' ');
    assert.match(plain, /items: 1 → 2 elements/); assert.match(plain, /HTTP status: 200 → 200 \(same\)/);
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.startsWith('Detailed differences')`);
    const cmp = (await panel.text('[data-testid=compare]')).replace(/\s+/g, ' ');
    assert.match(cmp, /Status 200 → 200/); assert.match(cmp, /Added/); assert.match(cmp, /items\.1/);
    assert.ok(!/PASS|FAIL/.test(await panel.text('[data-testid=compare]')), 'comparison is not a verdict');
    shotNative('native-m4m5-3-send-diff.png');
    return `limit=2 reached the fixture once; diff: ${cmp.slice(cmp.indexOf('Status'), cmp.indexOf('Status') + 110)}`;
  });
  await step('M4-5 save the request ("UAT list")', async () => {
    await panel.fill('[data-testid=save-name]', 'UAT list');
    await panel.clickSel('[data-testid=save-new]');
    await until('saved', async () => /Saved/.test(await panel.text('[data-testid=save-note]')));
    return await panel.text('[data-testid=save-note]');
  });

  /* ================= M5: JMeter ================= */
  const lab = {};
  await step('M5-1 same request → scenario: 2 VUs, 2 s ramp-up, 10 s, think 250 ms, p95 ≤ 1000 ms, error rate ≤ 5 %', async () => {
    await panel.clickSel('[data-testid=nav-perf]');
    await until('picker', async () => panel.count('[data-testid=pick-saved-add]'));
    await panel.clickSel('[data-testid=pick-saved-add]');
    await until('step', async () => panel.count('[data-testid=step]'));
    await panel.fill('[data-testid=step-think]', '250');
    await panel.fill('[data-testid=wl-vus]', '2'); await panel.fill('[data-testid=wl-ramp]', '2'); await panel.fill('[data-testid=wl-duration]', '10');
    await panel.fill('[data-testid=th-p95]', '1000'); await panel.fill('[data-testid=th-err]', '5');
    await until('validation ok', async () => panel.count('[data-testid=validation-ok]'));
    await until('autosaved', async () => /saved/.test(await panel.text('[data-testid=scn-note]')));
    lab.secrets = await panel.eval(`[...document.querySelectorAll('[data-testid=variable][data-secret=true] [data-testid=var-name]')].map(e => e.value)`);
    shotNative('native-m4m5-4-scenario.png');
    return `1 step (${await panel.eval(`document.querySelector('[data-testid=step-label]').value`)}); secret variables: ${lab.secrets.join(', ')}`;
  });
  let jmx, jtl, jmeterCommand;
  await step('M5-2 Export JMX from the panel: preview, command, Copy, download', async () => {
    await panel.clickSel('[data-testid=plan-generate]');
    await until('plan box', async () => panel.count('[data-testid=plan-box]'));
    const planText = await panel.eval(`document.querySelector('[data-testid=plan-text]').value`);
    jmeterCommand = (await panel.text('[data-testid=plan-command]')).trim();
    assert.match(planText, /jmeterTestPlan/); assert.match(jmeterCommand, /^jmeter -n -t \S+\.jmx -l \S+\.jtl/);
    assert.match(await panel.text('[data-testid=plan-format]'), /JTL CSV/);
    await panel.clickSel('[data-testid=plan-copy]');
    await until('copy note', async () => /copied|blocked/i.test(await panel.text('[data-testid=plan-note]')));
    const copyNote = (await panel.text('[data-testid=plan-note]')).trim();
    await panel.clickSel('[data-testid=plan-download]');
    const name = jmeterCommand.match(/-t (\S+\.jmx)/)[1];
    jmx = await waitDownload(name);
    for (const s of Object.values(fixtureSecrets)) assert.ok(!readFileSync(jmx, 'utf8').includes(s), 'plan has no fixture secret');
    shotNative('native-m4m5-5-export-jmx.png');
    facts.jmxSha = sha256(jmx);
    return `downloaded ${name} (${readFileSync(jmx).length} bytes, sha256 ${facts.jmxSha}); copy: ${copyNote}; command: ${jmeterCommand}; secrets to pass: ${lab.secrets.join(', ')}`;
  });
  await step('M5-3 run JMeter 5.6.3 non-GUI on THAT downloaded file against the local fixture', async () => {
    const resultName = jmeterCommand.match(/-l (\S+\.jtl)/)[1];
    const real = jmeterCommand.replace(/^jmeter\b/, `"${jmeterBat}"`).replace(/<value>/g, fixtureSecrets.replay);
    facts.jmeterVersion = (await runEngine(`"${jmeterBat}" -v`, downloads, 'jmeter -v')).match(/Apache ?JMeter[^\r\n]*|\d\.\d\.\d/g)?.join(' | ');
    facts.jmeterCommand = jmeterCommand + '   (run as: ' + jmeterCommand.replace(/^jmeter\b/, jmeterBat) + ', each <value> = synthetic fixture value, JAVA_HOME=' + javaHome + ')';
    const offset = fixture.requests.length;
    const out = await runEngine(real, downloads, 'jmeter');
    jtl = path.join(downloads, resultName);
    assert.ok(existsSync(jtl), out.slice(-800));
    const reached = fixture.requests.slice(offset);
    assert.ok(reached.length > 5, `fixture saw ${reached.length} requests`);
    assert.ok(reached.every(r => r.path === flow.list));
    assert.ok(reached.every(r => new URLSearchParams(r.query).get('limit') === '2'), 'the changed limit is in the engine request');
    assert.ok(reached.some(r => r.headers['x-api-key'] === fixtureSecrets.replay), 'secret passed at run time reached the server');
    const text = readFileSync(jtl, 'utf8');
    // KNOWN LIMITATION: the engine's own result file records the request URL, so a secret passed as a QUERY parameter appears there (local file only).
    facts.jtlContainsQuerySecret = text.includes(fixtureSecrets.replay);
    facts.jtlSha = sha256(jtl);
    facts.jmeterRequests = reached.length;
    return `${facts.jmeterVersion}; ${reached.length} requests reached the fixture, all with limit=2 and the runtime x-api-key; JTL sha256 ${facts.jtlSha}`;
  });
  await step('M5-4 import that JTL in the panel; read p95, error rate, verdicts; reconcile with an independent computation', async () => {
    await panel.setSelect('[data-testid=import-engine]', 'jmeter');
    await panel.setFile('[data-testid=import-file]', jtl);
    await until('run results', async () => panel.count('[data-testid=run-results]'));
    await until('jmeter run', async () => /Imported run · JMeter/.test(await panel.text('[data-testid=run-results]')));
    const m = await panel.eval(`Object.fromEntries([...document.querySelectorAll('[data-testid=metrics-overall] [data-m]')].map(e => [e.dataset.m, e.textContent]))`);
    const num = s => Number(s.replace(/[^0-9.\-]/g, ''));
    const ind = independentJtl(jtl);
    assert.equal(num(m.samples), ind.samples); assert.equal(num(m.errors), ind.errors);
    approx(num(m.errorRate), ind.ratePct, 4, 'error rate'); approx(num(m.p95), ind.p95, 3, 'p95'); approx(num(m.throughput), ind.throughput, 2, 'throughput');
    const verdicts = await panel.eval(`[...document.querySelectorAll('[data-testid=threshold-verdicts] li')].map(li => li.innerText.replace(/\\s+/g, ' '))`);
    assert.equal(verdicts.length, 2);
    const expectP = ind.p95 <= 1000 ? 'PASS' : 'FAIL', expectE = ind.ratePct <= 5 ? 'PASS' : 'FAIL';
    assert.match(verdicts.find(v => /p95/.test(v)), new RegExp(expectP)); assert.match(verdicts.find(v => /Error rate/.test(v)), new RegExp(expectE));
    const perStep = await panel.eval(`[...document.querySelectorAll('[data-testid=metrics-steps] > li')].map(li => [li.dataset.label, li.querySelector('[data-m=samples]').textContent])`);
    for (const [label, n] of perStep) assert.equal(num(n), ind.labels[label], `per-step samples for ${label}`);
    // The panel, the stored run and the run export must NOT carry the secret even though the engine's JTL does.
    assert.ok(!(await panel.eval('document.body.innerText + [...document.querySelectorAll("textarea")].map(t => t.value).join("")')).includes(fixtureSecrets.replay), 'panel text has no runtime secret');
    await panel.clickSel('[data-testid=export-json]');
    await until('run json', async () => /"performance-run"/.test(await panel.eval(`document.querySelector('[data-testid=sum-export-text]')?.value ?? ''`)));
    const runJson = await panel.eval(`document.querySelector('[data-testid=sum-export-text]').value`);
    assert.ok(!runJson.includes(fixtureSecrets.replay), 'run export has no runtime secret');
    facts.runExportSecretFree = true;
    facts.jmeter = { panel: m, independent: ind, verdicts, perStep };
    shotNative('native-m4m5-6-jmeter-result.png');
    return `panel: ${m.samples} samples, ${m.errors} errors, ${m.errorRate}, p95 ${m.p95}, ${m.throughput}; independent: ${ind.samples}/${ind.errors}/${ind.ratePct.toFixed(4)} %/p95 ${ind.p95} ms/${ind.throughput.toFixed(2)} per s; verdicts: ${verdicts.join(' | ')}`;
  });

  /* ================= M5: k6 ================= */
  await step('M5-5 k6: export from the panel, run k6 v2.4.0 on THAT file, import the CSV, reconcile', async () => {
    // k6 resolves "localhost" to IPv4 only, while the fixture (bound to "localhost") listens on ::1 here: point the scenario's Base URL at [::1].
    const port = new URL(fixture.urls[0]).port;
    await panel.fill('[data-testid=scn-base]', `http://[::1]:${port}`);
    await until('base saved', async () => (await panel.eval(`document.querySelector('[data-testid=scn-base]').value`)) === `http://[::1]:${port}` && await panel.count('[data-testid=validation-ok]'));
    await sleep(900);
    facts.k6BaseUrlWorkaround = `http://[::1]:${port}`;
    await panel.clickSel('[data-testid=engine-k6]');
    await panel.clickSel('[data-testid=plan-generate]');
    await until('k6 plan', async () => panel.eval(`document.querySelector('[data-testid=plan-box]')?.dataset.engine === 'k6'`));
    const command = (await panel.text('[data-testid=plan-command]')).trim();
    assert.match(command, /^k6 run --out csv=\S+\.csv/); assert.match(await panel.text('[data-testid=plan-format]'), /k6 --out csv/);
    await panel.clickSel('[data-testid=plan-download]');
    const name = command.match(/(\S+\.k6\.js)\s*$/)[1];
    const script = await waitDownload(name);
    facts.k6Sha = sha256(script);
    const csvName = command.match(/csv=(\S+)/)[1];
    const real = command.replace(/^k6\b/, `"${k6Exe}"`).replace(/<value>/g, fixtureSecrets.replay);
    facts.k6Version = (await runEngine(`"${k6Exe}" version`, downloads, 'k6 version')).trim();
    facts.k6Command = command + '   (run as: ' + command.replace(/^k6\b/, k6Exe) + ', each <value> = synthetic fixture value)';
    const offset = fixture.requests.length;
    await runEngine(real, downloads, 'k6');
    const reached = fixture.requests.slice(offset);
    facts.k6Requests = reached.length;
    assert.ok(reached.length > 5, `fixture saw ${reached.length} requests`); assert.ok(reached.some(r => r.headers['x-api-key'] === fixtureSecrets.replay), 'k6 header secret reached the server');
    const csv = path.join(downloads, csvName);
    facts.k6CsvContainsQuerySecret = readFileSync(csv, 'utf8').includes(fixtureSecrets.replay);
    facts.k6CsvSha = sha256(csv);
    await panel.setSelect('[data-testid=import-engine]', 'k6');
    await panel.setFile('[data-testid=import-file]', csv);
    await until('k6 run', async () => /Imported run · k6/.test(await panel.text('[data-testid=run-results]')));
    const m = await panel.eval(`Object.fromEntries([...document.querySelectorAll('[data-testid=metrics-overall] [data-m]')].map(e => [e.dataset.m, e.textContent]))`);
    const num = s => Number(s.replace(/[^0-9.\-]/g, ''));
    const ind = independentK6(csv);
    assert.equal(num(m.samples), ind.samples); assert.equal(num(m.errors), ind.errors);
    approx(num(m.errorRate), ind.ratePct, 4, 'k6 error rate'); approx(num(m.p95), ind.p95, 3, 'k6 p95'); approx(num(m.throughput), ind.throughput, 1, 'k6 throughput');
    const verdicts = await panel.eval(`[...document.querySelectorAll('[data-testid=threshold-verdicts] li')].map(li => li.innerText.replace(/\\s+/g, ' '))`);
    facts.k6 = { panel: m, independent: ind, verdicts };
    shotNative('native-m4m5-7-k6-result.png');
    return `${facts.k6Version.split('\n')[0]}; ${reached.length} requests reached the fixture; CSV sha256 ${facts.k6CsvSha}; panel ${m.samples}/${m.errors}/${m.errorRate}/p95 ${m.p95}/${m.throughput} = independent ${ind.samples}/${ind.errors}/${ind.ratePct.toFixed(4)} %/${ind.p95}/${ind.throughput.toFixed(2)}; verdicts: ${verdicts.join(' | ')}`;
  });

  /* ================= Stop → summary → export ================= */
  await step('Stop recording: issue summary appears; Export JSON from the summary equals the UI', async () => {
    await panel.clickSel('[data-testid=strip] button.primary');
    await until('Ended', async () => /Ended/.test(await panel.text('[role=status]')));
    await panel.clickWhere(`b => b.tagName === 'BUTTON' && b.textContent.trim() === 'Timeline'`);
    await until('summary', async () => panel.count('[data-testid=issue-summary]'));
    const groups = Number(await panel.text('[data-testid=sum-groups]')), occ = Number(await panel.text('[data-testid=sum-occurrences]'));
    const zero = await panel.text('[data-testid=sum-zero]');
    await panel.clickSel('[data-testid=export-json]');
    await until('json text', async () => /^\{/.test(await panel.eval(`document.querySelector('[data-testid=sum-export-text]')?.value ?? ''`)));
    const shown = await panel.eval(`document.querySelector('[data-testid=sum-export-text]').value`);
    await panel.clickSel('[data-testid=sum-export-download]');
    const before = readdirSync(downloads).filter(f => f.startsWith('web-session'));
    const file = await waitDownload((await until('web-session file', () => readdirSync(downloads).find(f => f.startsWith('web-session') && f.endsWith('.json')))));
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(readFileSync(file, 'utf8'), shown);
    assert.deepEqual([doc.summary.groups.length, doc.summary.totalOccurrences], [groups, occ]);
    for (const s of Object.values(fixtureSecrets)) assert.ok(!shown.includes(s));
    shotNative('native-m4m5-8-summary.png');
    void before;
    return `summary ${groups} groups / ${occ} occurrences${zero ? `; "${zero.slice(0, 80)}…"` : ''}; downloaded ${path.basename(file)} equals the shown JSON and the UI counts; no fixture secret`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  try {
    for (const f of readdirSync(downloads)) if (/\.(jmx|jtl|csv|js|json)$/.test(f) && !/crdownload/.test(f)) {
      // Keep plans, the k6 CSV and exports; do not keep a result file that echoes a (synthetic) runtime secret in its URL column.
      if (Object.values(fixtureSecrets).some(secret => readFileSync(path.join(downloads, f), 'utf8').includes(secret))) { writeFileSync(path.join(keep, f + '.omitted.txt'), 'Not kept: the engine result file records the synthetic runtime secret in its URL column. See native-m4m5.md for its SHA-256.'); continue; }
      copyFileSync(path.join(downloads, f), path.join(keep, f));
    }
  } catch {}
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); rmSync(downloads, { recursive: true, force: true }); } catch {}
}
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-m4m5.md'), report);
console.log(report);
if (failures.length) { console.error('native m4m5 failed'); process.exit(1); }
