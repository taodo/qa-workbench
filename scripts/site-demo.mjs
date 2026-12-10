// Recorded end-to-end run on a website the OWNER authorized for a light load test (Tao, 2026-12-10: https://data-qa-lab.store/).
//   node scripts/site-demo.mjs [origin]      -> evidence/M5/site-run/scenes/*  (then: node scripts/render-video.mjs)
// Flow: record the home page -> the page's own GET /api/courses?language=ENG in the Timeline -> API Workspace, language ENG -> VIE,
// Send edited request, comparison -> Test performance -> Performance Lab (blocked until the origin is allowed) -> runner:allow (one time)
// -> What will run -> Run locally with JMeter -> report. Load: 2 virtual users, 2 s ramp-up, 10 s, 500 ms think time (read-only GET).
// Real Chrome (Chrome for Testing) + production dist; runner installed into a temporary LOCALAPPDATA and removed at the end.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { Cdp, makeUi, sleep, until } from '../tests/native/help-lib.mjs';

const SITE = new URL(process.argv[2] ?? 'https://data-qa-lab.store/').origin;
const HOSTNAME = new URL(SITE).host;
const out = 'evidence/M5/site-run';
const scenesDir = path.join(out, 'scenes');
rmSync(scenesDir, { recursive: true, force: true });
mkdirSync(scenesDir, { recursive: true });
const PORT = 9350;
const LOCAL = mkdtempSync(path.join(os.tmpdir(), 'qaw-site-local-'));
const env = { ...process.env, LOCALAPPDATA: LOCAL };
const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
const keys = ['Google\\Chrome', 'Chromium'].map(b => 'HKCU\\SOFTWARE\\' + b + '\\NativeMessagingHosts\\com.qaworkbench.runner');
const registered = (key, view) => { try { return execFileSync(reg, ['query', key, '/ve', '/reg:' + view], { windowsHide: true, stdio: 'pipe' }).toString(); } catch (e) { if (e.status === 1) return null; throw e; } };
const runSetup = (...args) => execFileSync(process.execPath, ['runner/setup.mjs', ...args], { env, encoding: 'utf8', windowsHide: true });
for (const key of keys) for (const view of ['32', '64']) if (registered(key, view)) { console.error('A native host is already registered (' + key + '). Refusing to touch it.'); process.exit(2); }

const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-site-'));
const lines = [`# QA Workbench end-to-end run on ${SITE} (owner-authorized)`, ''];
const facts = { site: SITE };
const failures = [];
async function step(label, run) {
  try { const r = await run(); lines.push(`- PASS ${label}${r ? ': ' + r : ''}`); console.log('PASS', label); }
  catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); throw error; }
}
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--window-size=1680,1020', '--window-position=0,0', '--lang=en-US', 'about:blank'], { stdio: 'ignore', env });
const ui = makeUi(chrome.pid);
let browser, panel, tab, installed = false, sceneNo = 0;
const oneLine = s => String(s).replace(/\s+/g, ' ').trim();

/** One video scene: the website (viewport), the side panel (2x, crisp) and highlight boxes (CSS px of each image). */
async function scene(title, say, { hl = [], pageHl = [], window = false, card } = {}) {
  const dir = path.join(scenesDir, String(++sceneNo).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const meta = { title, say };
  if (card) Object.assign(meta, { type: 'card', card });
  else if (window) { await sleep(300); ui('shot', ['-Out', path.resolve(dir, 'window.png')]); meta.type = 'window'; }
  else {
    meta.type = 'split';
    if (hl.length) await panel.eval(`document.querySelector(${JSON.stringify(hl[0])})?.scrollIntoView({ block: 'center' })`);
    await sleep(350);
    writeFileSync(path.join(dir, 'page.png'), await tab.screenshot());
    const vp = await panel.eval(`({ w: innerWidth, h: innerHeight })`);
    const { data } = await panel.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: vp.w, height: vp.h, scale: 2 } });
    writeFileSync(path.join(dir, 'panel.png'), Buffer.from(data, 'base64'));
    meta.panel = { ...vp, scale: 2 };
    meta.page = tab.viewportSize() ?? await tab.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    meta.hl = [];
    for (const sel of hl) {
      const r = await panel.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      if (r) meta.hl.push(r);
    }
    meta.pageHl = [];
    for (const sel of pageHl) { const b = await tab.locator(sel).first().boundingBox().catch(() => null); if (b) meta.pageHl.push({ x: b.x, y: b.y, w: b.width, h: b.height }); }
  }
  writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
}

try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  tab = (await ctx.pages())[0];
  await tab.goto(SITE + '/'); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('DOM.enable'); await panel.send('Page.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  const extId = await panel.eval('chrome.runtime.id');

  const authorize = async () => {
    const line = await until('origin checked', async () => { const t = await panel.text('[data-testid=origin-line]'); return /authorized/.test(t) && t; });
    if (!/not authorized/.test(line)) return 'already authorized';
    await scene('Allow re-sending to this site', `The site is not authorized yet. Click "Authorize ${HOSTNAME}" (one time per site).`, { hl: ['[data-testid=authorize]', '[data-testid=origin-line]'] });
    await panel.clickSel('[data-testid=authorize]');
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    await scene('Chrome asks for permission', `Chrome's own prompt: allow QA Workbench to send requests to ${HOSTNAME}. Click Allow.`, { window: true });
    ui('click', ['-Name', allow]);
    await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
    return allow;
  };
  const setQuery = async (name, value) => {
    const i = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === ${JSON.stringify(name)})`);
    assert.ok(i >= 0, 'query parameter ' + name + ' not found');
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', value, i);
    return i;
  };

  await step('1 Open the site, Start recording: the home page calls its own API and the Timeline captures each call', async () => {
    await scene('Open your website and the QA Workbench panel', `${HOSTNAME} in Chrome, QA Workbench open in the side panel. Nothing is recorded yet.`, { hl: ['[role=status]'] });
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await panel.clickText('Timeline');
    await tab.reload({ waitUntil: 'networkidle' });
    await until('api rows', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(s => /\\/api\\/courses/.test(s.textContent))`));
    await sleep(800);
    const rows = await panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].map(s => s.textContent.replace(/\\s+/g, ' ')).filter(t => /\\/api\\//.test(t))`);
    const id = await panel.eval(`(() => { const s = [...document.querySelectorAll('li[data-kind=network] summary')].filter(s => /GET/.test(s.textContent) && /\\/api\\/courses(?!\\/)/.test(s.textContent)).at(-1); const li = s.closest('li'); li.dataset.demoPick = '1'; return 1; })()`);
    void id;
    await scene('Recording: every API call of the page is listed', 'Recording this tab only. Reloading the home page shows its API calls in the Timeline, e.g. GET /api/courses.', { hl: ['li[data-demo-pick="1"]', '[role=status]'] });
    facts.timelineApiRows = rows;
    return rows.join(' | ');
  });

  await step('2 Open GET /api/courses?language=ENG in API Workspace, authorize the site, edit language ENG → VIE', async () => {
    await panel.clickSel('li[data-demo-pick="1"] summary');
    await until('open button', async () => panel.count('li[data-demo-pick="1"] [data-testid=ws-open]'));
    await scene('Inspect the captured request', 'Expand the row to see method, URL, status and timing. Then click "Open in API Workspace".', { hl: ['li[data-demo-pick="1"] [data-testid=ws-open]', 'li[data-demo-pick="1"]'] });
    await panel.clickSel('li[data-demo-pick="1"] [data-testid=ws-open]');
    await until('draft', async () => (await panel.eval(`document.querySelector('[data-testid=draft-url]')?.value ?? ''`)).includes(HOSTNAME));
    await scene('API Workspace: the captured request, ready to edit', 'URL, query (language=ENG) and headers are copied from the real call. Sensitive values stay masked.', { hl: ['[data-testid=draft-url]', '[data-testid=rows-query]'] });
    facts.permission = await authorize();
    await setQuery('language', 'VIE');
    await until('changes', async () => /language/.test(await panel.text('[data-testid=draft-changes]')));
    const changes = oneLine(await panel.text('[data-testid=draft-changes]'));
    const label = oneLine(await panel.text('[data-testid=send-button]'));
    assert.match(label, /Send edited request/);
    await scene('Edit one value: language ENG → VIE', 'Before sending, the panel lists exactly what changed. The button now says "Send edited request".', { hl: ['[data-testid=draft-changes]', '[data-testid=send-button]'] });
    return `permission ${facts.permission}; "${changes}"; button "${label}"`;
  });

  await step('3 Send: HTTP result and plain comparison with the original response', async () => {
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'), 200);
    await sleep(600);
    const line = oneLine(await panel.text('[data-testid=result-line]'));
    const summary = oneLine(await panel.text('[data-testid=cmp-summary]'));
    assert.match(line, /HTTP 200/);
    await scene('Result: the server answered HTTP 200', 'Sent once from the extension. The result comes first, before headers.', { hl: ['[data-testid=result-line]'] });
    await scene('What the server returned differently', 'Original (ENG) vs re-sent (VIE): same number of courses, translated fields differ. Expand "Detailed differences" for every field.', { hl: ['[data-testid=cmp-summary]'] });
    facts.send = { line, summary };
    return `${line}; ${summary}`;
  });

  await step('4 Test performance → Performance Lab with the request as sent; blocked until the origin is allowed', async () => {
    await scene('Next: Test performance', 'Uses this request exactly as it was sent (language=VIE). Nothing is sent again here.', { hl: ['[data-testid=test-perf]'] });
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab opened', async () => panel.count('[data-testid=run-local]'));
    installed = true;
    runSetup('setup', '--extension-id', extId);
    await until('Check again enabled', async () => panel.eval(`!!document.querySelector('[data-testid=runner-recheck]') && !document.querySelector('[data-testid=runner-recheck]').disabled`));
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]')?.dataset.connected`)) === 'true');
    await until('blocked', async () => panel.eval(`[...document.querySelectorAll('[data-testid=blocker]')].some(b => b.dataset.code === 'target-not-allowed')`));
    facts.blocker = oneLine(await panel.eval(`[...document.querySelectorAll('[data-testid=blocker]')].find(b => b.dataset.code === 'target-not-allowed').innerText`));
    await scene('Safety check: load is blocked by default', `The runner only loads this computer until you allow a site. Sending one request does not allow load. The fix is shown.`, { hl: ['[data-testid=blockers]'] });
    return facts.blocker;
  });

  await step('5 One-time: allow the owner\'s site, Check again, set think time, What will run', async () => {
    const allowOut = runSetup('allow', SITE).trim();
    facts.allowOutput = allowOut;
    await scene('One time only: allow your own site', 'Run this once in PowerShell, in the QA Workbench folder:', { card: { command: `npm run runner:allow -- ${SITE}`, output: allowOut.split('\n').slice(0, 6) } });
    await until('Check again enabled', async () => panel.eval(`!document.querySelector('[data-testid=runner-recheck]').disabled`));
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('unblocked', async () => !(await panel.eval(`[...document.querySelectorAll('[data-testid=blocker]')].some(b => b.dataset.code === 'target-not-allowed')`)));
    await panel.fill('[data-testid=step-think]', '500');
    await until('validation ok', async () => panel.count('[data-testid=validation-ok]'));
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    const pre = oneLine(await panel.text('[data-testid=prerun]'));
    assert.match(pre, /language=VIE/); assert.match(pre, new RegExp(HOSTNAME.replace(/\./g, '\\.')));
    facts.prerun = pre;
    await scene('Check "What will run" before starting', 'GET /api/courses?language=VIE on your site, JMeter, 2 users, 2 s ramp-up, 10 s, 500 ms pause, thresholds p95 ≤ 1000 ms and errors ≤ 5 %.', { hl: ['[data-testid=prerun]', '[data-testid=run-local-button]'] });
    return pre;
  });

  await step('6 Run locally (JMeter): running, then the report with threshold verdicts, reconciled with the result file', async () => {
    await panel.clickSel('[data-testid=run-local-button]');
    await until('running', async () => ['running', 'preparing'].includes(await panel.eval(`document.querySelector('[data-testid=run-progress]')?.dataset.state ?? ''`)));
    await sleep(3500);
    await scene('Running on this computer with JMeter', 'Progress and elapsed time update live. Stop is available at any time.', { hl: ['[data-testid=run-progress]'] });
    await sleep(5000);
    if (await panel.count('[data-testid=run-elapsed]')) {
      facts.elapsedMidRun = oneLine(await panel.text('[data-testid=run-elapsed]'));
      assert.ok(Number(facts.elapsedMidRun.match(/Elapsed (\d+) s/)?.[1]) >= 5, 'the elapsed clock ticks while recording: ' + facts.elapsedMidRun);
    }
    if (await panel.count('[data-testid=run-progress]')) await scene('Still running…', 'Two virtual users send the request, pause 500 ms, and repeat for 10 seconds.', { hl: ['[data-testid=run-progress]'] });
    await until('done', async () => (await panel.count('[data-testid=run-done]')) > 0, 900);
    await sleep(800);
    const metrics = await panel.eval(`Object.fromEntries([...document.querySelectorAll('[data-testid=run-results] [data-testid=metrics-overall] [data-m]')].map(e => [e.dataset.m, e.textContent]))`);
    const verdict = await panel.eval(`document.querySelector('[data-testid=local-verdict]')?.dataset.verdict`);
    const outcome = await panel.text('[data-testid=local-outcome]');
    const verdicts = oneLine(await panel.text('[data-testid=threshold-verdicts]'));
    const runId = (await panel.text('[data-testid=local-engine]')).match(/run (\S+)/)?.[1];
    const jtl = path.join(LOCAL, 'QAWorkbench', 'runner', 'runs', runId ?? '-', 'result.jtl');
    if (existsSync(jtl)) {
      const [head, ...rows] = readFileSync(jtl, 'utf8').trim().split(/\r?\n/);
      const ok = head.split(',').indexOf('success'), code = head.split(',').indexOf('responseCode');
      const codes = {}; for (const r of rows) { const c = r.split(','); codes[c[code]] = (codes[c[code]] ?? 0) + 1; }
      facts.resultFile = { samples: rows.length, errors: rows.filter(r => r.split(',')[ok] !== 'true').length, responseCodes: codes };
      assert.equal(Number(metrics.samples), rows.length, 'panel samples = result file rows');
    }
    facts.run = { outcome, metrics, verdict, verdicts, runId };
    await scene('Report: the numbers', `${outcome}. ${metrics.samples} requests, ${metrics.errors} errors (${metrics.errorRate}), p95 ${metrics.p95}, ${metrics.throughput}.`, { hl: ['[data-testid=metrics-overall]'] });
    await scene(`Verdict: thresholds ${verdict}`, 'Each threshold shows expected vs actual. "Engine finished" is separate: finishing is not a PASS.', { hl: ['[data-testid=threshold-verdicts]', '[data-testid=local-verdict]'] });
    return `${outcome}; ${JSON.stringify(metrics)}; ${verdict}; ${verdicts}; result file ${JSON.stringify(facts.resultFile)}`;
  });
} catch (error) { if (!failures.includes(error)) { failures.push(error); lines.push(`- ERROR: ${error.message}`); } console.error(error); }
finally {
  if (installed) { try { runSetup('uninstall'); } catch { await sleep(2500); try { runSetup('uninstall'); } catch { for (const key of keys) for (const view of ['32', '64']) { try { execFileSync(reg, ['delete', key, '/f', '/reg:' + view], { stdio: 'pipe' }); } catch {} } } } }
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); rmSync(LOCAL, { recursive: true, force: true }); } catch {}
}
for (const key of keys) for (const view of ['32', '64']) if (registered(key, view)) lines.push(`- WARNING registry key left: ${key}`);
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
writeFileSync(path.join(out, 'report.md'), lines.join('\n') + '\n');
writeFileSync(path.join(scenesDir, 'facts.json'), JSON.stringify(facts, null, 2));
console.log(lines.join('\n'));
void readdirSync;
if (failures.length) process.exit(1);
