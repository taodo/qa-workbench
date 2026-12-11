import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { accountHeader, accountValue, qualityToken, startSessionResetFixture } from '../fixtures/session-reset.mjs';
import { Cdp, makeUi, sleep, until } from './native/help-lib.mjs';

// Session reset acceptance in a REAL Chrome (Chrome for Testing): real side panel, production dist, the real local runner (temporary
// LOCALAPPDATA install, real JMeter) and a local fixture that counts the requests per path.
//   Session A: GET /api/quality/<token> + header x-dqa-account -> Test performance, Add to suite "A".
//   Same session: panel reload keeps the open request, its edited draft and the Lab step.
//   Clear session -> API Workspace at home, Lab 0 steps. Session B: GET /courses -> Test performance -> ONE step, no inputs for path-3 /
//   x-dqa-account, running locally reaches the fixture only on /courses. Then suite "A" still runs.
// Chrome's host-permission prompt is answered with real Windows input (tests/native/ui.ps1). Panel buttons use CDP mouse events.
const evidence = 'evidence/session-reset';
mkdirSync(evidence, { recursive: true });
const PORT = 9353;
const LOCAL = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-reset-local-'));
const HOST = path.join(LOCAL, 'QAWorkbench', 'runner');
const env = { ...process.env, LOCALAPPDATA: LOCAL };
const runnerEnv = process.env;
const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
const keys = ['Google\\Chrome', 'Chromium'].map(b => 'HKCU\\SOFTWARE\\' + b + '\\NativeMessagingHosts\\com.qaworkbench.runner');
const registered = (key, view) => { try { return execFileSync(reg, ['query', key, '/ve', '/reg:' + view], { windowsHide: true, stdio: 'pipe' }).toString(); } catch (e) { if (e.status === 1) return null; throw e; } };
const runSetup = (...args) => execFileSync(process.execPath, ['runner/setup.mjs', ...args], { env, encoding: 'utf8', windowsHide: true });
// A runner that is already registered on this computer is only USED (never installed over, changed or removed); otherwise a temporary one is installed.
const reuse = keys.some(key => ['32', '64'].some(view => registered(key, view)));

const fixture = await startSessionResetFixture();
const origin = fixture.origin;
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-reset-'));
const lines = ['# Session reset native acceptance (real Chrome, real side panel, real runner, local fixture)', ''];
const failures = [];
const facts = {};
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--lang=en-US', 'about:blank'], { stdio: 'ignore', env: reuse ? runnerEnv : env });
const ui = makeUi(chrome.pid);
let browser, panel, tab, installed = false;
const hits = pathname => fixture.received.filter(r => r.path === pathname).length;
const qualityHits = () => fixture.received.filter(r => r.path.startsWith('/api/quality/')).length;

try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${facts.chrome}`, `Fixture: ${origin} (fixtures/session-reset.mjs).`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  tab = (await browser.contexts()[0].pages())[0];
  await tab.goto(origin + '/'); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('DOM.enable'); await panel.send('Page.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  const extId = await panel.eval('chrome.runtime.id');
  facts.extensionId = extId;
  const shotPanel = async name => { const { data } = await panel.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(evidence, name), Buffer.from(data, 'base64')); };
  const shotWindow = name => ui('shot', ['-Out', path.resolve(evidence, name)]);
  const call = message => panel.eval(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
  const stepLabels = () => panel.eval(`[...document.querySelectorAll('[data-testid=step]')].map(e => e.dataset.label)`);
  const secretInputs = () => panel.eval(`[...document.querySelectorAll('[data-testid^=run-secret-]')].map(e => e.dataset.testid.replace('run-secret-', '')).sort()`);
  const allowPrompt = async () => {
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    ui('click', ['-Name', allow]);
  };
  const goTimeline = () => panel.clickSel('nav[aria-label=Views] button');
  const openRow = async route => {
    await goTimeline();
    await until('row ' + route, async () => panel.eval(`!![...document.querySelectorAll('li[data-kind=network]')].find(l => l.innerText.includes(${JSON.stringify(route)}))`), 60);
    const open = await panel.eval(`(() => { const li = [...document.querySelectorAll('li[data-kind=network]')].find(l => l.innerText.includes(${JSON.stringify(route)})); return li.querySelector('details')?.open ?? li.matches('details[open]'); })()`);
    if (!open) await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes('GET') && el.textContent.includes(${JSON.stringify(route)}) && !el.closest('[data-testid=suite-sheet]')`);
  };
  const openInWorkspace = async route => {
    await openRow(route);
    await until('open button', async () => panel.count('[data-testid=ws-open]'), 60);
    await panel.clickSel('[data-testid=ws-open]');
    await until('draft', async () => panel.count('[data-testid=draft]'));
  };
  const sendFromWorkspace = async () => {
    await until('origin known', async () => /Origin: http/.test(await panel.text('[data-testid=origin-line]')), 60);
    if (await panel.count('[data-testid=authorize]')) { await panel.clickSel('[data-testid=authorize]'); await allowPrompt(); await until('authorized', async () => (await panel.count('[data-testid=authorize]')) === 0 && (await panel.count('[data-testid=send-button]')) > 0); }
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) await panel.fill(`[data-testid="placeholder-${name}"]`, accountValue);
    await until('send enabled', async () => panel.eval(`document.querySelector('[data-testid=send-button]')?.disabled === false`), 60)
      .catch(async e => { throw new Error(e.message + ' | ' + (await panel.eval(`document.querySelector('[data-testid=draft]')?.closest('.ws-editor')?.innerText.replace(/\\s+/g, ' ').slice(-900)`))); });
    await panel.clickSel('[data-testid=send-button]');
    await sleep(400);
    if (await panel.count('[data-testid=confirm-send-button]')) await panel.clickSel('[data-testid=confirm-send-button]');
    await until('send result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
  };
  const startRecording = async () => {
    await panel.clickWhere(`el => el.tagName === 'BUTTON' && /^(Start recording|Start new session)$/.test(el.textContent.trim())`);
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
  };

  /* ---- runner setup (temporary install) ---- */
  await step('0 Local runner available (an existing registered runner is reused, otherwise a temporary one is installed and removed)', async () => {
    if (reuse) { facts.runner = 'existing registered runner reused (not modified)'; return facts.runner; }
    installed = true;
    runSetup('setup', '--extension-id', extId);
    facts.runner = 'temporary runner installed and removed afterwards';
    return facts.runner;
  });

  /* ---- Session A ---- */
  await step('A1 Session A: record GET /api/quality/<token> with x-dqa-account, Send, Test performance: one step, secret variables path-3 and x-dqa-account', async () => {
    await startRecording();
    await tab.goto(origin + '/');
    await tab.evaluate(([token, header, value]) => fetch('/api/quality/' + token, { headers: { [header]: value } }).then(r => r.text()), [qualityToken, accountHeader, accountValue]);
    await openInWorkspace('/api/quality/');
    await sendFromWorkspace();
    const before = qualityHits();
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    const sc = (await call({ type: 'perf.getScenario' })).scenario;
    assert.equal(sc.steps.length, 1);
    assert.deepEqual(sc.variables.filter(v => v.secret).map(v => v.name).sort(), ['path-3', accountHeader]);
    assert.deepEqual(await secretInputs(), ['path-3', accountHeader]);
    facts.sessionA = sc.sessionId;
    await shotPanel('n1-session-a-lab.png');
    return `1 step "${sc.steps[0].label}"; secret inputs path-3 + ${accountHeader}; fixture quality hits so far ${before}`;
  });
  await step('A2 Add to suite "A" from the Timeline', async () => {
    await openRow('/api/quality/');
    await until('add to suite', async () => panel.count('[data-testid=tl-add-to-suite]'), 60);
    await panel.clickSel('[data-testid=tl-add-to-suite]');
    await until('sheet', async () => panel.count('[data-testid=new-suite-name]'));
    await panel.fill('[data-testid=new-suite-name]', 'A');
    await panel.fill('[data-testid=step-name]', 'Quality');
    await panel.clickSel('[data-testid=sheet-save]');
    await until('added', async () => panel.count('[data-testid=suite-added]'));
    const suites = (await call({ type: 'suite.list' })).suites;
    assert.deepEqual(suites.map(s => [s.name, s.steps.length]), [['A', 1]]);
    return 'suite A, 1 step';
  });
  await step('A3 Same session: reopening the panel keeps the open request with its edited draft and the Lab step; typed secret values are not kept', async () => {
    await openInWorkspace('/api/quality/');
    const url = await panel.eval(`document.querySelector('[data-testid=draft-url]').value`);
    await panel.fill('[data-testid=draft-url]', url + '/probe');
    await panel.fill(`[data-testid^=placeholder-]`, accountValue);
    await sleep(900);
    await panel.send('Page.reload');
    await until('panel reloaded', async () => (await panel.count('[data-testid=draft]')) > 0, 100);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=draft-url]').value`), url + '/probe', 'edited draft restored');
    assert.equal(await panel.eval(`document.querySelector('[data-testid^=placeholder-]')?.value ?? ''`), '', 'typed secret not restored');
    await shotPanel('n2-same-session-reopened.png');
    await panel.clickSel('[data-testid=nav-perf]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    assert.equal((await stepLabels()).length, 1);
    return 'draft ' + url.replace(/^https?:\/\/[^/]+/, '') + '/probe restored; Lab step kept';
  });

  /* ---- Clear and session B ---- */
  await step('B1 Clear session: API Workspace is at home with no draft, Performance Lab has 0 steps', async () => {
    await panel.clickWhere(`el => el.tagName === 'BUTTON' && el.textContent.trim() === 'Stop recording'`);
    await until('stopped', async () => !/Recording/.test(await panel.text('[role=status]')));
    await panel.clickWhere(`el => el.tagName === 'BUTTON' && el.textContent.trim() === 'Clear session'`);
    await panel.clickWhere(`el => el.tagName === 'BUTTON' && el.textContent.trim() === 'Delete session'`);
    await until('cleared', async () => /Not started/.test(await panel.text('[role=status]')));
    await panel.clickSel('[data-testid=nav-workspace]');
    assert.equal(await panel.count('[data-testid=draft]'), 0);
    assert.match(await panel.text('[data-testid=workspace]'), /Open a Fetch\/XHR request from the Timeline/);
    await shotPanel('n3-workspace-after-clear.png');
    await panel.clickSel('[data-testid=nav-perf]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    assert.equal((await stepLabels()).length, 0);
    assert.equal((await call({ type: 'perf.getScenario' })).scenario, null);
    await shotPanel('n4-lab-after-clear.png');
    return 'workspace home (no draft), Lab: 0 steps, working scenario gone';
  });
  await step('B2 Session B: record GET /courses, Send, Test performance: What will run lists only /courses; no inputs for path-3 or x-dqa-account', async () => {
    await startRecording();
    await tab.goto(origin + '/');
    await tab.evaluate(() => fetch('/courses').then(r => r.text()));
    await openInWorkspace('/courses');
    await sendFromWorkspace();
    await panel.clickSel('[data-testid=test-perf-button]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    assert.equal(await panel.count('[data-testid=perf-append-ask]'), 0);
    const labels = await stepLabels();
    assert.equal(labels.length, 1); assert.match(labels[0], /\/courses$/);
    await until('runner connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]')?.dataset.connected`)) === 'true', 80).catch(async () => {
      await panel.clickSel('[data-testid=runner-recheck]');
      await until('runner connected', async () => (await panel.eval(`document.querySelector('[data-testid=runner-status]')?.dataset.connected`)) === 'true', 80);
    });
    assert.deepEqual(await secretInputs(), [], 'no secret inputs');
    const prerun = (await panel.text('[data-testid=prerun]')).replace(/\s+/g, ' ');
    assert.match(prerun, /GET \/courses/); assert.doesNotMatch(prerun, /quality|path-3|x-dqa-account/);
    const sc = (await call({ type: 'perf.getScenario' })).scenario;
    assert.notEqual(sc.sessionId, facts.sessionA);
    await shotPanel('n5-session-b-what-will-run.png');
    shotWindow('n5-session-b-window.png');
    return `steps: ${labels.join(', ')}; secret inputs: none; What will run: "${prerun.slice(0, 120)}"`;
  });
  await step('B3 Run locally (JMeter): the fixture receives only /courses', async () => {
    const quality = qualityHits(), courses = hits('/courses');
    await panel.fill('[data-testid=step-think]', '250');
    await until('no blockers', async () => (await panel.count('[data-testid=blockers]')) === 0, 80);
    await panel.clickSel('[data-testid=run-local-button]');
    await until('run done', async () => (await panel.count('[data-testid=run-done]')) > 0, 600)
      .catch(async e => { throw new Error(e.message + ' | ' + (await panel.eval(`document.querySelector('[data-testid=prerun]')?.closest('section')?.parentElement?.innerText.replace(/\\s+/g, ' ').slice(0, 1200)`))); });
    assert.equal(qualityHits(), quality, 'the fixture got no /api/quality request from the run');
    assert.ok(hits('/courses') > courses, 'the fixture got /courses requests');
    facts.runReached = { courses: hits('/courses') - courses, quality: qualityHits() - quality };
    await shotPanel('n6-run-result.png');
    return `fixture received ${facts.runReached.courses} /courses and ${facts.runReached.quality} /api/quality requests during the run`;
  });
  await step('C Suite "A" from Suites still opens and runs after Clear', async () => {
    await panel.clickSel('[data-testid=nav-suites]');
    await until('suite list', async () => panel.count('[data-testid=suite-item]'));
    await panel.clickSel('[data-testid=suite-open]', 0);
    await until('suite detail', async () => panel.count('[data-testid=suite-detail]'));
    await until('origins', async () => panel.count('[data-testid=run-origin]'));
    for (let i = 0; i < 4 && (await panel.count('[data-testid=authorize-run]')) > 0; i++) { await panel.clickSel('[data-testid=authorize-run]'); await allowPrompt(); await sleep(800); }
    const name = await panel.eval(`document.querySelector('[data-testid^=run-value-]')?.dataset.testid.replace('run-value-', '') ?? ''`);
    for (const input of await panel.eval(`[...document.querySelectorAll('[data-testid^=run-value-]')].map(e => e.dataset.testid)`)) await panel.fill(`[data-testid="${input}"]`, accountValue);
    const before = qualityHits();
    await until('run button', async () => !(await panel.eval(`document.querySelector('[data-testid=run-suite]').disabled`)), 60);
    await panel.clickSel('[data-testid=run-suite]');
    await until('run finished', async () => ['completed', 'stopped'].includes(await panel.eval(`document.querySelector('[data-testid=run-result]')?.dataset.runState ?? ''`)), 150);
    assert.ok(qualityHits() > before, 'suite A reached /api/quality');
    const states = await panel.eval(`[...document.querySelectorAll('[data-testid=result-step]')].map(e => e.dataset.state)`);
    assert.deepEqual(states, ['passed']);
    await shotPanel('n7-suite-a-run.png');
    return `suite A ran after Clear (${states.join(',')}); ${name ? 'asked for the masked value' : 'no value asked'}`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  if (installed) {
    for (let attempt = 1; attempt <= 6; attempt++) { try { runSetup('uninstall'); break; } catch (e) { if (attempt === 6) { for (const key of keys) for (const view of ['32', '64']) { try { execFileSync(reg, ['delete', key, '/f', '/reg:' + view], { stdio: 'pipe' }); } catch {} } } else await sleep(2500); } }
  }
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close().catch(() => {});
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); rmSync(LOCAL, { recursive: true, force: true }); } catch {}
}
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-session-reset.md'), report);
console.log(report);
if (failures.length) { console.error('native session reset failed'); process.exit(1); }
