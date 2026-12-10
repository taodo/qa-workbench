import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startSuiteFixture } from '../fixtures/suite.mjs';
import { Cdp, makeUi, shotter, sleep, until } from './native/help-lib.mjs';

// AR-U + M6-U acceptance: the "section 8" story in a REAL Chrome (Chrome for Testing) with the REAL side panel, the production dist and the
// REAL suite core, against fixtures/suite.mjs (Good / Changed / Reset). Same extension build, same suite throughout.
// Chrome's own host-permission prompt is answered with real Windows input (tests/native/ui.ps1). Panel buttons use CDP mouse events.
const SECRET = 'QAW_FAKE_SECRET_9902';
const evidence = 'evidence/M6/ui';
const evidenceAr = 'evidence/AR/ui';
const helpImg = process.env.QAW_HELP_IMG ?? 'src/help/img';
const frames = process.env.QAW_FRAMES ?? path.join(evidence, 'frames');
try { rmSync(frames, { recursive: true, force: true }); } catch {}
for (const dir of [evidence, evidenceAr, helpImg, frames, path.join(evidence, 'native')]) mkdirSync(dir, { recursive: true });
const PORT = 9352;

const fixture = await startSuiteFixture(0);
const origin = fixture.origin;
const slowHits = [];
const slow = createServer((req, res) => { slowHits.push(req.url); setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end('[]'), 1500); });
await new Promise(r => slow.listen(0, '127.0.0.1', r));
const slowOrigin = 'http://127.0.0.1:' + slow.address().port;
const setState = async state => { const r = await fetch(origin + '/__state', { method: 'POST', body: JSON.stringify({ state }) }); assert.equal(r.status, 200); };
const hitsOf = (pathname) => fixture.received.filter(r => r.path === pathname && r.method === 'GET').length;

const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-suite-'));
const lines = ['# AR-U + M6-U native acceptance (real Chrome, real side panel, real suite core, local fixture)', ''];
const failures = [];
const facts = {};
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
let frameNo = 0;
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });
const ui = makeUi(chrome.pid);
const scenesDir = path.join(evidence, 'scenes');
try { rmSync(scenesDir, { recursive: true, force: true }); } catch {}
mkdirSync(scenesDir, { recursive: true });
let sceneNo = 0;
/** A real Windows screenshot of the Chrome window. With a title (and a sentence) it is also one scene of the clip (tests/native/render-suite-clip.mjs). */
const frame = (name, title, say = '') => {
  const file = path.join(frames, `${String(++frameNo).padStart(2, '0')}-${name}.png`); ui('shot', ['-Out', path.resolve(file)]);
  if (title) {
    const dir = path.join(scenesDir, String(++sceneNo).padStart(2, '0')); mkdirSync(dir, { recursive: true });
    ui('shot', ['-Out', path.resolve(dir, 'window.png')]);
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ type: 'window', title, say }));
  }
  return file;
};
let browser, panel, tab;

try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${facts.chrome}`, `Fixture: ${origin} (fixtures/suite.mjs). Slow origin for Stop: ${slowOrigin}.`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  tab = (await ctx.pages())[0];
  await tab.goto(origin + '/'); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('DOM.enable'); await panel.send('Page.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  facts.extensionId = await panel.eval('chrome.runtime.id');
  const native = await panel.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
  facts.panel = native;
  const helpShot = async (name, opts) => {
    await panel.send('Emulation.setDeviceMetricsOverride', { width: native.w, height: 1700, deviceScaleFactor: 2, mobile: false });
    try { await shotter(panel, helpImg, 2, s => lines.push('  ' + s))(name, opts); } finally { await panel.send('Emulation.clearDeviceMetricsOverride'); }
  };
  const fullPanel = async name => { // the real panel render, for the evidence folders
    const { data } = await panel.send('Page.captureScreenshot', { format: 'png' });
    for (const dir of [evidence]) writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
  };
  const call = message => panel.eval(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
  const states = () => panel.eval(`[...document.querySelectorAll('[data-testid=result-step]')].map(e => e.dataset.state)`);
  const runId = () => panel.eval(`document.querySelector('[data-testid=run-result]')?.dataset.runId ?? ''`);
  const runState = () => panel.eval(`document.querySelector('[data-testid=run-result]')?.dataset.runState ?? ''`);
  const compareLabels = () => panel.eval(`[...document.querySelectorAll('[data-testid=cmp-group]')].map(e => e.dataset.label)`);
  const clickDouble = async selector => {
    const box = await panel.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(box, 'button not clickable');
    for (let i = 0; i < 2; i++) await panel.clickAt(box);
  };
  const allowPrompt = async () => {
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    ui('click', ['-Name', allow]);
  };
  const authorizeAll = async () => {
    for (let i = 0; i < 4 && (await panel.count('[data-testid=authorize-run]')) > 0; i++) {
      await panel.clickSel('[data-testid=authorize-run]'); await allowPrompt(); await sleep(800);
    }
    await until('authorized', async () => (await panel.count('[data-testid=authorize-run]')) === 0 && (await panel.count('[data-testid=run-origin]')) > 0);
  };
  const goSuite = async name => {
    await panel.clickSel('[data-testid=nav-suites]');
    await until('suite list', async () => panel.count('[data-testid=suite-item]'));
    const index = await panel.eval(`[...document.querySelectorAll('[data-testid=suite-item]')].findIndex(e => e.innerText.includes(${JSON.stringify(name)}))`);
    assert.ok(index >= 0, 'suite not listed: ' + name);
    await panel.clickSel('[data-testid=suite-open]', index);
    await until('suite detail', async () => panel.count('[data-testid=suite-detail]'));
    await until('origins', async () => panel.count('[data-testid=run-origin]'));
  };
  /** One click = one run. Resolves with the new, finished run. */
  const runSuite = async (opts = {}) => {
    const prev = await runId();
    if (opts.double) await clickDouble('[data-testid=run-suite]'); else await panel.clickSel('[data-testid=run-suite]');
    await until('run finished', async () => { const id = await runId(); return id && id !== prev && ['completed', 'stopped'].includes(await runState()); }, 150);
    if (!opts.valueNeeded) await until('run button back', async () => !(await panel.eval(`document.querySelector('[data-testid=run-suite]').disabled`)), 50);
    return runId();
  };
  const openTimelineRow = async path => {
    await panel.clickSel('nav[aria-label=Views] button');
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes(${JSON.stringify(path)}) && !el.closest('[data-testid=suite-sheet]')`);
    await until('row buttons', async () => panel.count('[data-testid=tl-add-to-suite]'), 60);
  };
  /** Click a button inside one Timeline row, chosen by its route text. */
  const clickInRow = async (route, selector) => {
    const box = await until(`${selector} in row ${route}`, async () => panel.eval(`(() => { const li = [...document.querySelectorAll('li[data-kind=network]')].find(l => l.innerText.includes(${JSON.stringify(route)}));
      const el = li?.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), 60);
    await panel.clickAt(box);
  };
  const suiteNamed = async name => (await call({ type: 'suite.list' })).suites.find(x => x.name === name);
  const fetchesOf = async urlPath => fixture.received.filter(r => r.path === urlPath);

  /* ====== 1. Create the suite in the panel from two independent GETs ====== */
  await step('1 Record two independent GETs (/courses, /profile) and a private one; Timeline shows them with Add to suite', async () => {
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await tab.reload();
    await tab.evaluate(async secret => {
      await (await fetch('/courses')).text(); await (await fetch('/profile')).text();
      await (await fetch('/private', { headers: { 'X-Api-Key': secret } })).text();
    }, SECRET);
    await until('rows', async () => (await panel.count('li[data-kind=network]')) >= 3);
    frame('recorded-requests', 'Record the requests', 'Use the page as usual. The GET requests appear in the Timeline.');
    return `${await panel.count('li[data-kind=network]')} rows`;
  });
  await step('1a /courses: Add to suite sheet shows the exact request, checks in plain words, "Response is a list" ticked; new suite "Course API"', async () => {
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes('/courses')`);
    await until('add button', async () => panel.count('[data-testid=tl-add-to-suite]'));
    assert.equal(await panel.count('[data-testid=ws-open]'), 1);
    await panel.clickSel('[data-testid=tl-add-to-suite]');
    await until('sheet', async () => panel.count('[data-testid=suite-sheet]'));
    await until('suites loaded', async () => panel.count('[data-testid=new-suite-name]'));
    assert.equal((await panel.text('[data-testid=will-send]')).trim(), `Will send: GET ${origin}/courses`);
    const labels = (await panel.eval(`[...document.querySelectorAll('[data-testid=suggested-checks] label')].map(l => l.innerText.trim())`));
    assert.deepEqual(labels, ['Expect HTTP 200', 'Response is a list']);
    assert.deepEqual(await panel.eval(`[...document.querySelectorAll('[data-testid=suggested-checks] input[type=checkbox]')].map(e => e.checked)`), [true, true]);
    await panel.fill('[data-testid=step-name]', 'Course list');
    await panel.fill('[data-testid=new-suite-name]', 'Course API');
    await helpShot('su-1-add-to-suite', { region: '[data-testid=suite-sheet]', pad: 6, unclip: ['.timeline', '.timeline-host'],
      marks: ['[data-testid=step-name]', '[data-testid=will-send]', '[data-testid=suggested-checks]', '[data-testid=suite-picker], [data-testid=new-suite-name]', '[data-testid=sheet-save]'] });
    await fullPanel('m6-n1-add-to-suite.png');
    frame('add-to-suite-sheet', 'Add to suite', 'The sheet shows the exact request that will be sent and the checks in plain words. Response is a list is ticked.');
    await panel.clickSel('[data-testid=sheet-save]');
    await until('added', async () => panel.count('[data-testid=suite-added]'));
    return 'sheet shows Will send + 2 ticked checks; saved as new suite';
  });
  await step('1b /profile: added to the same suite (picker defaults to it)', async () => {
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes('/profile')`);
    await clickInRow('/profile', '[data-testid=tl-add-to-suite]');
    await until('sheet', async () => panel.count('[data-testid=suite-sheet]'));
    await until('suites loaded', async () => panel.count('[data-testid=suite-picker]'));
    assert.notEqual(await panel.eval(`document.querySelector('[data-testid=suite-picker]').value`), '__new');
    await panel.fill('[data-testid=step-name]', 'Profile');
    await panel.clickSel('[data-testid=sheet-save]');
    const suite = await until('suite has 2 steps', async () => { const x = await suiteNamed('Course API'); return x?.steps.length === 2 ? x : null; });
    facts.suiteId = suite.id;
    assert.deepEqual(suite.steps.map(s => s.checks.map(c => c.label)), [['Expect HTTP 200', 'Response is a list'], ['Expect HTTP 200', 'Response is an object']]);
    return `suite "${suite.name}": ${suite.steps.map(s => s.name).join(' + ')}`;
  });
  await step('1c Suites view: the exact requests Run will send; Authorize the origin once (real Chrome prompt)', async () => {
    await goSuite('Course API');
    const reqs = await panel.eval(`[...document.querySelectorAll('[data-testid=step-request]')].map(e => e.innerText)`);
    assert.deepEqual(reqs, [`GET ${origin}/courses`, `GET ${origin}/profile`]);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-suite]').disabled`), true, 'Run waits for the origin');
    await authorizeAll();
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-suite]').disabled`), false);
    await helpShot('su-2-suite-steps-run', { region: ['[data-testid=suite-header]', '[data-testid=suite-run-card]'], pad: 6,
      marks: ['[data-testid=suite-steps]', '[data-testid=run-origins]', '[data-testid=run-suite]'] });
    await fullPanel('m6-n2-suite.png');
    frame('suite-steps', 'The suite: what Run will send', 'Two GET requests, each with its checks. Authorize the origin once, then Run suite.');
    return 'steps: ' + reqs.join(' | ');
  });

  /* ====== 2. Good run -> baseline ====== */
  await step('2 Good: 2 PASS, requests sent once each without cookies; Set as baseline (explicit)', async () => {
    await setState('Good');
    const before = [hitsOf('/courses'), hitsOf('/profile')];
    await runSuite();
    assert.deepEqual(await states(), ['passed', 'passed']);
    assert.equal(hitsOf('/courses') - before[0], 1); assert.equal(hitsOf('/profile') - before[1], 1);
    assert.ok(fixture.received.filter(r => r.method === 'GET' && ['/courses', '/profile'].includes(r.path)).slice(-2).every(r => !r.cookiePresent), 'no cookie sent');
    assert.match(await panel.text('[data-testid=run-headline]'), /^All 2 steps passed their checks$/);
    assert.equal((await call({ type: 'suite.get', id: facts.suiteId })).suite.baseline, null, 'no automatic baseline');
    await helpShot('su-3-run-pass', { region: '[data-testid=run-result]', pad: 6, marks: ['[data-testid=run-headline]', '[data-testid=result-step]', '[data-testid=set-baseline]'] });
    await fullPanel('m6-n3-good-run.png');
    frame('good-run', 'Run suite (server in the Good state)', 'Both steps PASS because their checks passed, not because of HTTP 200 alone.');
    await panel.clickSel('[data-testid=set-baseline]');
    await until('baseline set', async () => panel.count('[data-testid=is-baseline]'));
    assert.match(await panel.text('[data-testid=baseline-line]'), /^Baseline: /);
    await helpShot('su-4-baseline-set', { region: ['[data-testid=suite-header]', '[data-testid=run-result]'], pad: 6, marks: ['[data-testid=baseline-line]', '[data-testid=is-baseline]'] });
    frame('baseline-set', 'Set as baseline', 'You choose the run you trust. Nothing becomes a baseline by itself.');
    return '2 PASS; 1 GET each; no cookie; baseline set only after the click';
  });

  /* ====== 3. Changed -> exactly one New failure ====== */
  await step('3 Changed (/courses returns an object, still HTTP 200): exactly one New failure with expected/actual and evidence; /profile PASS', async () => {
    await setState('Changed');
    await runSuite();
    assert.deepEqual(await states(), ['failed', 'passed']);
    assert.equal((await panel.text('[data-testid=cmp-headline]')).trim(), '1 new failure');
    assert.equal((await panel.text('[data-testid=cmp-failing-line]')).trim(), 'Course list · Expected a list, received an object. HTTP 200.');
    assert.deepEqual(await compareLabels(), ['new-failure']);
    assert.equal(await panel.count('[data-testid=cmp-item]'), 1);
    assert.match(await panel.text('[data-testid=first-failure]'), /First failure: Course list/);
    assert.match(await panel.text('[data-testid=first-failure-reason]'), /Expected a list, received an object\. HTTP 200\./);
    await panel.clickSel('[data-testid=cmp-item] > summary');
    assert.deepEqual(await panel.eval(`[...document.querySelectorAll('[data-testid=cmp-item] .cmp-side > p > strong')].map(e => e.textContent)`), ['This run', 'Baseline'], 'current first');
    assert.equal(await panel.eval(`[...document.querySelectorAll('[data-testid=cmp-item] [data-testid=evidence]')].some(e => e.open)`), false, 'evidence collapsed by default');
    const base = await panel.text('[data-testid=cmp-baseline]'), cur = await panel.text('[data-testid=cmp-current]');
    assert.match(base, /PASS.*Response is a list.*Expected\s+array.*Actual\s+array/s);
    assert.match(cur, /FAIL.*Response is a list.*Expected\s+array.*Actual\s+object/s);
    for (const side of ['cmp-baseline', 'cmp-current']) await panel.clickWhere(`el => el.tagName === 'SUMMARY' && /evidence/i.test(el.textContent) && el.closest('[data-testid=${side}]')`, 'summary');
    assert.match(await panel.text('[data-testid=cmp-baseline] [data-testid=evidence]'), /"id":1/);
    assert.match(await panel.text('[data-testid=cmp-current] [data-testid=evidence]'), /"items":\[\]/);
    await helpShot('su-5-new-failure', { region: '[data-testid=comparison]', pad: 6, marks: ['[data-testid=cmp-headline]', '[data-testid=cmp-group]', '[data-testid=cmp-baseline]', '[data-testid=cmp-current]'] });
    await fullPanel('m6-n4-new-failure.png');
    frame('new-failure', 'Server changed: exactly one new failure', '/courses now returns an object but still answers HTTP 200. The check Response is a list fails; /profile still passes.');
    return 'headline "1 new failure" + "Course list · Expected a list, received an object. HTTP 200."; baseline array vs current object; evidence of both runs; GET /profile PASS';
  });

  /* ====== 4. Reset -> matches baseline ====== */
  await step('4 Reset: "Matches baseline · No new failures", no Fixed', async () => {
    await setState('Reset');
    await runSuite();
    assert.deepEqual(await states(), ['passed', 'passed']);
    assert.equal((await panel.text('[data-testid=cmp-headline]')).trim(), 'Matches baseline · No new failures');
    assert.ok(!(await panel.text('[data-testid=comparison]')).includes('Fixed'));
    await helpShot('su-6-matches-baseline', { region: '[data-testid=comparison]', pad: 6, marks: ['[data-testid=cmp-headline]'] });
    await fullPanel('m6-n5-matches-baseline.png');
    frame('matches-baseline', 'Reset the server and run again', 'Matches baseline. No new failures.');
    return 'matches baseline; nothing labelled Fixed';
  });

  /* ====== 5. Edit a step's query -> Changed ====== */
  await step('5 Edit the /profile step (add a query value): next compare shows Changed for that step, not a failure', async () => {
    await panel.clickSel('[data-testid=step-edit]', 1);
    await until('editor', async () => panel.count('[data-testid=step-editor]'));
    await panel.clickWhere(`b => b.textContent.trim() === 'Add query'`);
    await panel.fill('[aria-label="Query name 1"]', 'v'); await panel.fill('[aria-label="Query value 1"]', '1');
    await panel.clickSel('[data-testid=edit-save]');
    await until('saved', async () => (await panel.eval(`[...document.querySelectorAll('[data-testid=step-request]')].map(e => e.innerText)`))[1]?.endsWith('?v=1'));
    await runSuite();
    assert.deepEqual(await compareLabels(), ['changed']);
    const items = await panel.eval(`[...document.querySelectorAll('[data-testid=cmp-item] > summary')].map(e => e.innerText)`);
    assert.ok(items.every(t => /Profile/.test(t) && /changed since the baseline/i.test(t)), items.join('|'));
    await fullPanel('m6-n6-changed.png');
    frame('changed-step');
    return 'Changed for ' + items.join(' ; ');
  });

  /* ====== 6. Fixed (baseline on a Changed run, then Good), double click, reload ====== */
  await step('6 Fixed: baseline on a Changed run (asks once to replace), then a Good run shows "1 fixed"; double click sends once', async () => {
    // Restore the /profile step so only /courses differs between the two runs.
    await panel.clickSel('[data-testid=step-edit]', 1);
    await until('editor', async () => panel.count('[data-testid=step-editor]'));
    await panel.clickSel('[aria-label="Remove query 1"]');
    await panel.clickSel('[data-testid=edit-save]');
    await until('saved', async () => !(await panel.eval(`[...document.querySelectorAll('[data-testid=step-request]')].map(e => e.innerText)`))[1]?.includes('?v=1'));
    await setState('Changed');
    await runSuite();
    await panel.clickSel('[data-testid=set-baseline]');
    await until('replace ask', async () => panel.count('[data-testid=baseline-confirm]'));
    assert.match(await panel.text('[data-testid=baseline-confirm]'), /Replace the baseline from .* with this run\?/);
    await fullPanel('m6-n7-replace-baseline.png');
    await panel.clickSel('[data-testid=baseline-confirm-yes]');
    await until('replaced', async () => panel.count('[data-testid=is-baseline]'));
    await setState('Good');
    const before = hitsOf('/courses');
    await runSuite({ double: true });
    assert.equal(hitsOf('/courses') - before, 1, 'a double click sent each request once (one run)');
    assert.equal((await panel.text('[data-testid=cmp-headline]')).trim(), '1 fixed');
    assert.deepEqual(await compareLabels(), ['fixed']);
    await fullPanel('m6-n8-fixed.png');
    frame('fixed');
    const { runs } = await call({ type: 'suite.listRuns', suiteId: facts.suiteId });
    facts.runCount = runs.length;
    return 'one confirm to replace the baseline; Good after a failing baseline: "1 fixed"; double click = 1 request per step';
  });
  await step('6b Reload the panel: suite, baseline and last run persist', async () => {
    await panel.send('Page.reload');
    await until('panel ready', async () => /Recording|Ended|Not started/.test(await panel.text('[role=status]')), 100);
    await goSuite('Course API');
    assert.match(await panel.text('[data-testid=baseline-line]'), /^Baseline: /);
    await until('last run', async () => panel.count('[data-testid=run-result]'));
    assert.equal(await panel.count('[data-testid=suite-step]'), 2);
    assert.equal((await panel.text('[data-testid=cmp-headline]')).trim(), '1 fixed');
    return 'baseline line, steps and the latest result with its comparison are back';
  });

  /* ====== 7. Stop: done vs remaining ====== */
  await step('7 Stop: a slow 3-step suite; Stop shows done vs remaining, the rest NOT RUN', async () => {
    const now = Date.now();
    const mk = i => ({ id: 'slow-' + i, name: 'Slow ' + i, draft: { method: 'GET', url: `${slowOrigin}/slow/${i}`, query: [], headers: [], body: null },
      checks: [{ id: 'slow-c' + i, label: 'Expect HTTP 200', kind: 'status', values: [200] }], source: { kind: 'sent' } });
    const saved = await call({ type: 'suite.save', suite: { id: 'slow-suite', name: 'Slow demo', steps: [mk(1), mk(2), mk(3)], baseline: null, createdAt: now, updatedAt: now } });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    await goSuite('Slow demo');
    await authorizeAll();
    const prev = await runId();
    await panel.clickSel('[data-testid=run-suite]');
    await until('stop enabled', async () => (await panel.count('[data-testid=stop-run]')) > 0 && !(await panel.eval(`document.querySelector('[data-testid=stop-run]').disabled`)), 100);
    await until('first step done', async () => (await panel.eval(`document.querySelectorAll('[data-testid=result-step][data-state=passed]').length`)) >= 1, 100);
    frame('running');
    await panel.clickSel('[data-testid=stop-run]');
    await until('stopped', async () => { const id = await runId(); return id && id !== prev && (await runState()) === 'stopped'; }, 100);
    const head = (await panel.text('[data-testid=run-headline]')).trim();
    assert.match(head, /^Stopped: [12] of 3 done, [12] not run$/, head);
    const st = await states();
    assert.ok(st.includes('not-run') && st.includes('passed'), st.join());
    assert.equal(await panel.count('[data-testid=set-baseline]'), 0, 'a stopped run cannot be the baseline');
    await fullPanel('m6-n9-stopped.png');
    frame('stopped');
    return `${head} · ${st.join(',')} · slow server saw ${slowHits.length} request(s)`;
  });

  /* ====== 8. Secret masking ====== */
  await step('8 Masked secret: filled for one run only, never in IndexedDB, panel after the run or the session export', async () => {
    await panel.clickSel('nav[aria-label=Views] button');
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes('/private')`);
    await clickInRow('/private', '[data-testid=tl-add-to-suite]');
    await until('sheet', async () => panel.count('[data-testid=suite-sheet]'));
    await until('suites loaded', async () => panel.count('[data-testid=suite-picker]'));
    await panel.setSelect('[data-testid=suite-picker]', '__new');
    await until('new name', async () => panel.count('[data-testid=new-suite-name]'));
    await panel.fill('[data-testid=new-suite-name]', 'Private API');
    assert.ok(!(await panel.text('[data-testid=will-send]')).includes(SECRET));
    await panel.clickSel('[data-testid=sheet-save]');
    await until('private suite saved', async () => suiteNamed('Private API'));
    await goSuite('Private API');
    const name = await panel.eval(`document.querySelector('[data-testid^=run-value-]')?.dataset.testid.replace('run-value-', '') ?? ''`);
    assert.ok(name, 'a masked value is requested before the run');
    assert.equal(await panel.eval(`document.querySelector('[data-testid=run-suite]').disabled`), true);
    await panel.fill(`[data-testid="run-value-${name}"]`, SECRET);
    await runSuite({ valueNeeded: true });
    assert.deepEqual(await states(), ['passed']);
    assert.ok(fixture.received.some(r => r.path === '/private' && r.authorized), 'the fixture accepted the key typed for this run');
    assert.equal(await panel.eval(`document.querySelector('[data-testid="run-value-${name}"]').value`), '', 'field cleared after the run');
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && /evidence/i.test(el.textContent)`, 'summary');
    await fullPanel('m6-n10-secret-run.png');
    const saved = (await call({ type: 'suite.list' })).suites.find(s => s.name === 'Private API');
    assert.ok(!JSON.stringify(saved).includes(SECRET), 'suite has no secret');
    const scan = await panel.eval(`(async (marker) => { const dbs = await indexedDB.databases(); let hits = 0, stores = 0;
      for (const { name } of dbs) { const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        for (const store of db.objectStoreNames) { stores++; const all = await new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
          if (JSON.stringify(all).includes(marker)) hits++; } db.close(); }
      return { databases: dbs.length, stores, hits }; })(${JSON.stringify(SECRET)})`);
    assert.equal(scan.hits, 0, 'secret found in IndexedDB: ' + JSON.stringify(scan));
    const panelText = await panel.eval('document.documentElement.innerHTML + [...document.querySelectorAll("textarea,input")].map(t => t.value).join("")');
    assert.ok(!panelText.includes(SECRET), 'panel (after the run, evidence open) has no secret');
    await panel.clickText('Stop recording').catch(() => {});
    await until('ended', async () => /Ended/.test(await panel.text('[role=status]')));
    await panel.clickSel('nav[aria-label=Views] button');
    await until('export', async () => panel.count('[data-testid=export-json]'));
    await panel.clickSel('[data-testid=export-json]');
    await until('json', async () => /^\{/.test(await panel.eval(`document.querySelector('[data-testid=sum-export-text]')?.value ?? ''`)));
    const json = await panel.eval(`document.querySelector('[data-testid=sum-export-text]').value`);
    assert.ok(!json.includes(SECRET), 'session export has no secret');
    facts.secretScan = { indexedDb: scan, exportBytes: json.length };
    return `IndexedDB ${scan.databases} DBs / ${scan.stores} stores: 0 hits; saved suite, panel HTML + inputs, session export (${json.length} chars): none; the fixture still accepted the key (authorized request seen)`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close().catch(() => {});
  slow.close();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
facts.fixtureRequests = fixture.received.length;
writeFileSync(path.join(scenesDir, 'facts.json'), JSON.stringify({ site: origin, summary: [
  'Suite "Course API": Course list = GET /courses (Expect HTTP 200, Response is a list) + GET /profile',
  'Good run: 2 PASS, set as baseline',
  'Changed run: 1 new failure (Course list), /courses returned an object with HTTP 200',
  'Reset run: Matches baseline · No new failures',
  'Real Chrome, real side panel, real suite core, local synthetic fixture'] }));
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
for (const dir of [evidence, evidenceAr]) writeFileSync(path.join(dir, 'native-suite.md'), report);
console.log(report);
if (failures.length) { console.error('native suite failed'); process.exit(1); }
