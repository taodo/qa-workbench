// Recorded demo (not part of npm test): the whole QA Workbench flow on REAL public websites, in real Chrome (Chrome for Testing) with the
// real side panel and the production dist.
//   Part A  dummyjson.com: the page's own "Try it yourself" call is captured, opened in API Workspace, edited (limit=2), sent, compared,
//           then Test performance -> Performance Lab shows the public host BLOCKED for load (runner allow-list = this computer only).
//   Part B  en.wikipedia.org: typing in the search box makes the page call its search API; captured, limit 10 -> 3, sent, compared.
//   Part C  the load-test half on the project's LOCAL fixture (public sites are never load-tested): capture, edit, Send, Test performance,
//           Run locally with real JMeter, report, Export.
// Public sites receive only what a person would cause: page loads, the page's own calls, and ONE re-sent request each. No load.
// The runner is installed into a temporary LOCALAPPDATA and removed at the end; refuses to start if a native host is already registered.
// Output: evidence/M5/real-sites/ (frames/, real-sites-flow.gif via scripts/frames-to-gif.mjs, report.md).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, fixtureSecrets } from '../fixtures/api.mjs';
import { Cdp, makeUi, sleep, until } from '../tests/native/help-lib.mjs';
import { fakeSecret } from '../tests/runner-helpers.mjs';

const out = 'evidence/M5/real-sites';
const frames = path.join(out, 'frames');
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });
const PORT = 9348;
const LOCAL = mkdtempSync(path.join(os.tmpdir(), 'qaw-real-sites-local-'));
const env = { ...process.env, LOCALAPPDATA: LOCAL };
const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
const keys = ['Google\\Chrome', 'Chromium'].map(b => 'HKCU\\SOFTWARE\\' + b + '\\NativeMessagingHosts\\com.qaworkbench.runner');
const registered = (key, view) => { try { return execFileSync(reg, ['query', key, '/ve', '/reg:' + view], { windowsHide: true, stdio: 'pipe' }).toString(); } catch (e) { if (e.status === 1) return null; throw e; } };
const runSetup = (...args) => execFileSync(process.execPath, ['runner/setup.mjs', ...args], { env, encoding: 'utf8', windowsHide: true });
for (const key of keys) for (const view of ['32', '64']) if (registered(key, view)) { console.error('A native host is already registered (' + key + '). Refusing to touch it.'); process.exit(2); }

const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-real-sites-'));
const lines = ['# QA Workbench on real websites (recorded run)', ''];
const failures = [];
async function step(label, run) {
  try { const r = await run(); lines.push(`- PASS ${label}${r ? ': ' + r : ''}`); console.log('PASS', label); }
  catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const caption = [];
let frameNo = 0;
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--window-size=1680,1020', '--window-position=0,0', '--lang=en-US', 'about:blank'], { stdio: 'ignore', env });
const ui = makeUi(chrome.pid);
const frame = async (name, text, hold = 1) => { await sleep(400); const file = `${String(++frameNo).padStart(2, '0')}-${name}.png`; ui('shot', ['-Out', path.resolve(frames, file)]); caption.push({ file, text, hold }); };
let browser, panel, installed = false;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const product = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome: ${product}. Fresh profile (no sign-in, no cookies). Run ${new Date().toISOString()}.`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const tab = (await ctx.pages())[0];
  await tab.goto('https://dummyjson.com/'); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('DOM.enable'); await panel.send('Page.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  const extId = await panel.eval('chrome.runtime.id');
  const oneLine = s => s.replace(/\s+/g, ' ').trim();

  const authorize = async origin => {
    const line = await until('origin checked', async () => { const t = await panel.text('[data-testid=origin-line]'); return /authorized/.test(t) && t; });
    if (!/not authorized/.test(line)) return 'already authorized';
    await panel.clickSel('[data-testid=authorize]');
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    await frame('permission-' + new URL(origin).hostname.split('.')[0], `Chrome asks to allow ${new URL(origin).host} for re-sending (once per site)`, 2);
    ui('click', ['-Name', allow]);
    await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
    return allow;
  };
  // Expand the LAST Timeline row whose summary matches `pattern` (a regex literal as source text); returns a click() for ITS
  // "Open in API Workspace" button that waits until the Workspace shows that request.
  const openRow = async (pattern, host) => {
    await panel.clickText('Timeline');
    const id = await until('row ' + pattern, async () => panel.eval(`(() => { const all = [...document.querySelectorAll('li[data-kind=network] summary')].filter(s => ${pattern}.test(s.textContent));
      const s = all.at(-1); if (!s) return null; s.scrollIntoView({ block: 'center' }); const li = s.closest('li'); li.dataset.demoPick = String(Date.now()); return li.dataset.demoPick; })()`));
    const sel = `li[data-demo-pick="${id}"]`;
    if (!(await panel.count(sel + ' [data-testid=ws-open]'))) await panel.clickSel(sel + ' summary');
    await until('open button', async () => panel.count(sel + ' [data-testid=ws-open]'));
    return async () => {
      await panel.clickSel(sel + ' [data-testid=ws-open]');
      await until('draft for ' + host, async () => (await panel.eval(`document.querySelector('[data-testid=draft-url]')?.value ?? ''`)).includes(host));
    };
  };
  const setQuery = async (name, value) => {
    let i = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === ${JSON.stringify(name)})`);
    if (i < 0) {
      await panel.clickWhere(`b => b.tagName === 'BUTTON' && b.textContent.trim() === 'Add query parameter'`);
      i = (await panel.count('[data-testid=rows-query] .ws-row')) - 1;
      await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(1)', name, i);
    }
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', value, i);
  };
  const sendAndRead = async () => {
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'), 200);
    await sleep(600);
    await panel.eval(`document.querySelector('[data-testid=send-result]').scrollIntoView({ block: 'start' })`);
    return { line: oneLine(await panel.text('[data-testid=result-line]')), summary: oneLine(await panel.text('[data-testid=cmp-summary]')) };
  };

  /* ===================== Part A: dummyjson.com ===================== */
  await step('A1 dummyjson.com: Start recording, the page\'s own "Try it yourself → products" call is captured in the Timeline', async () => {
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await panel.clickText('Timeline');
    await tab.reload({ waitUntil: 'load' });
    await frame('dummyjson-recording', 'Real site dummyjson.com, recording this tab only', 1);
    await tab.locator('section.try-yourself').scrollIntoViewIfNeeded();
    await tab.locator('.resource-selector-el').click();   // open the resource picker, then pick "products" (the page fetches /products?limit=3)
    await sleep(700);
    await frame('dummyjson-picker', 'A person picks "products" in the "Try it yourself" box of the page', 1);
    await tab.locator('label[for=products]').click();
    await tab.waitForFunction(() => /"products"/.test(document.querySelector('.try-yourself .json-code')?.textContent ?? ''), null, { timeout: 20000 });
    await until('row', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(s => /GET/.test(s.textContent) && /\\/products/.test(s.textContent))`));
    await frame('dummyjson-captured', 'The page calls GET /products; the Timeline captures it', 2);
    return 'row "GET …/products" in the Timeline';
  });
  await step('A2 Open in API Workspace, allow the site, edit limit 3 → 5: the changes box shows it and the button reads "Send edited request"', async () => {
    const openIt = await openRow(String.raw`/GET.*\/products/`, 'dummyjson.com');
    await frame('dummyjson-row-open', 'Request details, then "Open in API Workspace"', 1);
    await openIt();
    const allowed = await authorize('https://dummyjson.com');
    await setQuery('limit', '5');
    await until('changes', async () => /limit/.test(await panel.text('[data-testid=draft-changes]')));
    const changes = oneLine(await panel.text('[data-testid=draft-changes]'));
    const label = oneLine(await panel.text('[data-testid=send-button]'));
    assert.match(label, /Send edited request/);
    await panel.eval(`document.querySelector('[data-testid=draft-changes]').scrollIntoView({ block: 'center' })`);
    await frame('dummyjson-edited', 'Edited limit 3 → 5: shown before sending; button says "Send edited request"', 2);
    return `permission: ${allowed}; changes: "${changes}"; button: "${label}"`;
  });
  await step('A3 Send: result and plain comparison first (products 3 → 5)', async () => {
    const r = await sendAndRead();
    assert.match(r.line, /HTTP 200/);
    await frame('dummyjson-result', `Sent once. ${r.summary.slice(0, 90)}`, 3);
    return `${r.line}; summary: "${r.summary}"`;
  });
  await step('A4 Test performance → Performance Lab: the step uses the sent request; Run locally is BLOCKED because dummyjson.com is a public host', async () => {
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab opened', async () => panel.count('[data-testid=run-local]'));
    installed = true;
    runSetup('setup', '--extension-id', extId);
    await until('Check again enabled', async () => panel.eval(`!!document.querySelector('[data-testid=runner-recheck]') && !document.querySelector('[data-testid=runner-recheck]').disabled`));
    await panel.clickSel('[data-testid=runner-recheck]');
    await until('connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]')?.dataset.connected`)) === 'true');
    await until('blocked', async () => panel.eval(`[...document.querySelectorAll('[data-testid=blocker]')].some(b => b.dataset.code === 'target-not-allowed')`));
    const blocker = oneLine(await panel.eval(`[...document.querySelectorAll('[data-testid=blocker]')].find(b => b.dataset.code === 'target-not-allowed').innerText`));
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-local-button]').disabled`), true);
    const pre = oneLine(await panel.text('[data-testid=prerun]'));
    await panel.eval(`document.querySelector('[data-testid=blockers]').scrollIntoView({ block: 'center' })`);
    await frame('dummyjson-blocked', 'Load on a public site is blocked: runner allows this computer only', 3);
    return `pre-run: "${pre.slice(0, 200)}"; blocker: "${blocker}"; Run locally disabled`;
  });

  /* ===================== Part B: en.wikipedia.org ===================== */
  await step('B1 en.wikipedia.org: typing in the search box makes the page call its search API (captured)', async () => {
    await tab.goto('https://en.wikipedia.org/wiki/Software_testing', { waitUntil: 'load' });
    const box = tab.locator('#searchInput, input[name=search]').first();
    if (!(await box.isVisible().catch(() => false))) await tab.locator('a.search-toggle, #p-search a').first().click().catch(() => {});
    await box.click();
    await box.pressSequentially('software', { delay: 120 });
    await until('search row', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(s => /search\\/title/.test(s.textContent))`), 150);
    await sleep(1200);
    await frame('wikipedia-search', 'Real site en.wikipedia.org: the search box calls /rest.php/v1/search/title', 2);
    return 'search/title request in the Timeline';
  });
  await step('B2 Open the last search call, limit 10 → 3, Send, comparison', async () => {
    await (await openRow(String.raw`/search\/title/`, 'en.wikipedia.org'))();
    const allowed = await authorize('https://en.wikipedia.org');
    await setQuery('limit', '3');
    const changes = oneLine(await panel.text('[data-testid=draft-changes]'));
    await panel.eval(`document.querySelector('[data-testid=draft-changes]').scrollIntoView({ block: 'center' })`);
    await frame('wikipedia-edited', 'limit 10 → 3 shown before sending', 2);
    const r = await sendAndRead();
    assert.match(r.line, /HTTP 200/);
    await frame('wikipedia-result', `Sent once. ${r.summary.slice(0, 90)}`, 3);
    return `permission: ${allowed}; changes: "${changes}"; ${r.line}; summary: "${r.summary}"`;
  });

  /* ===================== Part C: load test on the LOCAL fixture ===================== */
  await step('C1 Local fixture (this computer): capture GET /inventory?limit=1, edit to limit=2, Send', async () => {
    await panel.clickSel('[data-testid=nav-perf]');
    await until('lab', async () => panel.count('[data-testid=run-local]'));
    while (await panel.count('[data-testid=step-remove]')) { await panel.clickSel('[data-testid=step-remove]'); await sleep(400); }
    await tab.goto(fixture.urls[0], { waitUntil: 'load' });
    await tab.locator('[data-case="list"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await panel.clickText('Timeline');
    await until('row', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(s => /\\/inventory/.test(s.textContent) && !/\\/inventory\\//.test(s.textContent))`));
    await frame('local-captured', 'Part C, load test: the project\'s local test API (never a public site)', 1);
    await (await openRow(String.raw`/GET.*\/inventory(?!\/)/`, new URL(fixture.urls[0]).host))();
    await authorize(fixture.urls[0]);
    await setQuery('limit', '2');
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    const r = await sendAndRead();
    await frame('local-result', `Sent once. ${r.summary.slice(0, 90)}`, 2);
    return `${r.line}; summary: "${r.summary}"`;
  });
  await step('C2 Test performance → check What will run → Run locally (JMeter) → report with verdicts', async () => {
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab opened', async () => panel.count('[data-testid=run-local]'));
    await panel.fill('[data-testid=step-think]', '250');
    await until('validation ok', async () => panel.count('[data-testid=validation-ok]'));
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=run-secret-]')].map(e => e.dataset.testid.replace('run-secret-', ''))`)) await panel.fill(`[data-testid="run-secret-${name}"]`, fakeSecret);
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0);
    const pre = oneLine(await panel.text('[data-testid=prerun]'));
    await panel.eval(`document.querySelector('[data-testid=prerun]').scrollIntoView({ block: 'start' })`);
    await frame('local-prerun', 'What will run: GET /inventory?limit=2 on localhost, 2 users, 10 s, thresholds', 3);
    await panel.clickSel('[data-testid=run-local-button]');
    await until('running', async () => ['running', 'preparing'].includes(await panel.eval(`document.querySelector('[data-testid=run-progress]')?.dataset.state ?? ''`)));
    await sleep(4000);
    await frame('local-running', 'Running locally with JMeter (Stop is available)', 1);
    await until('done', async () => (await panel.count('[data-testid=run-done]')) > 0, 750);
    await sleep(800);
    await panel.eval(`document.querySelector('[data-testid=run-results]').scrollIntoView({ block: 'start' })`);
    const metrics = await panel.eval(`Object.fromEntries([...document.querySelectorAll('[data-testid=run-results] [data-testid=metrics-overall] [data-m]')].map(e => [e.dataset.m, e.textContent]))`);
    const verdict = await panel.eval(`document.querySelector('[data-testid=local-verdict]')?.dataset.verdict`);
    const outcome = await panel.text('[data-testid=local-outcome]');
    const verdicts = oneLine(await panel.text('[data-testid=threshold-verdicts]'));
    await frame('local-report', `Report: ${outcome}, ${metrics.samples} samples, ${metrics.errors} errors, p95 ${metrics.p95} → ${verdict}`, 4);
    return `pre-run: "${pre.slice(0, 220)}"; outcome ${outcome}; ${JSON.stringify(metrics)}; verdict ${verdict}; ${verdicts}`;
  });
  await step('C3 No secret in stored data', async () => {
    const hits = await panel.eval(`(async () => { const dbs = await indexedDB.databases(); let n = 0; for (const { name } of dbs) { const db = await new Promise(r => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
      for (const s of db.objectStoreNames) { const all = await new Promise(r => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); }); if (JSON.stringify(all).includes(${JSON.stringify(fakeSecret)})) n++; } db.close(); } return n; })()`);
    assert.equal(hits, 0);
    return 'fake run secret: 0 stores contain it';
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  if (installed) { try { runSetup('uninstall'); } catch (e) { await sleep(2500); try { runSetup('uninstall'); } catch { for (const key of keys) for (const view of ['32', '64']) { try { execFileSync(reg, ['delete', key, '/f', '/reg:' + view], { stdio: 'pipe' }); } catch {} } } } }
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); rmSync(LOCAL, { recursive: true, force: true }); } catch {}
}
for (const key of keys) for (const view of ['32', '64']) if (registered(key, view)) lines.push(`- WARNING registry key left: ${key}`);
writeFileSync(path.join(frames, 'captions.json'), JSON.stringify(caption, null, 2));
const report = lines.join('\n') + '\n';
writeFileSync(path.join(out, 'report.md'), report);
console.log(report);
if (failures.length) process.exit(1);
