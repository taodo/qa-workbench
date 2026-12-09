import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { frameNames, markers, startFixture } from '../fixtures/site.mjs';

// Native side panel smoke: the toolbar action is clicked with real Windows UI input (UI Automation
// locates the control, mouse_event clicks it). Panel buttons are clicked with real input events
// dispatched through CDP on the side panel target.
const evidence = 'evidence/M4/ui';
mkdirSync(evidence, { recursive: true });
const PORT = 9333;
const fixture = await startFixture(path.join(evidence, 'native-fixture-log.json'));
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const lines = [];
const failures = [];

async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await sleep(200);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); }
  catch (error) { failures.push(error); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const ui = (mode, out) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/ui.ps1', '-ChromePid', String(chrome.pid), '-Mode', mode];
  if (out) args.push('-Out', out);
  let run = spawnSync('powershell', args, { encoding: 'utf8' });
  // Another window can steal focus for a moment; the action is idempotent until the panel exists, so retry.
  for (let i = 0; i < 3 && run.status !== 0 && mode === 'action'; i++) { spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2']); run = spawnSync('powershell', args, { encoding: 'utf8' }); }
  if (run.status !== 0) throw new Error(`ui.ps1 ${mode} failed: ${run.stderr || run.stdout}`);
  return run.stdout.trim();
};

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
  async click(selectorOrText) {
    const box = await this.eval(`(() => { const el = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(selectorOrText)} && !b.disabled);
      if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`Enabled button "${selectorOrText}" not found`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
  }
}

const chrome = spawn(chromium.executablePath(), [
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--site-per-process', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });
let browser;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push('# T02 native side panel smoke', '', `Chrome product: ${version}`, `Chrome executable: ${chromium.executablePath()}`,
    'Entry point: toolbar action clicked via Windows UI Automation + mouse_event (Extensions menu > QA Workbench).', '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const context = browser.contexts()[0];
  const tabA = (await context.pages())[0];
  await tabA.goto(fixture.url);
  const tabB = await context.newPage();
  await tabB.goto(fixture.url + '?tabB');
  await tabA.bringToFront();
  await sleep(500);
  const exercise = async (page, phase) => { for (const frame of page.frames()) await frame.evaluate(phase => window.exerciseFixture(phase), phase); };
  const samples = events => events.filter(e => e.kind === 'network' && e.route.startsWith('/sample/'));
  const rowsFor = phase => fixture.rows.filter(row => row.phase === phase);

  let panel;
  let tabIds;
  const state = () => panel.eval(`(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return { session, dump: await s.dumpStore(), events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [] };
  })()`);
  const text = sel => panel.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);

  await step('1 toolbar click opens the native side panel on tab A', async () => {
    lines.push(`  - action click output: ${ui('action')}`);
    const target = await until('side panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable');
    await until('panel rendered', async () => /Not started/.test(await text('[role=status]')));
    assert.ok(!target.url.includes('tabId='), 'native panel is not pinned by a ?tabId override');
    tabIds = await panel.eval(`chrome.tabs.query({}).then(tabs => Object.fromEntries(tabs.filter(t => t.url?.startsWith('http')).map(t => [t.url, t.id])))`);
    tabIds.a = tabIds[fixture.url]; tabIds.b = tabIds[fixture.url + '?tabB'];
    assert.ok(tabIds.a && tabIds.b && tabIds.a !== tabIds.b);
    await until('panel host', async () => (await text('.facts')).includes('localhost'));
    ui('shot', path.resolve(evidence, 'native-1-panel-open.png'));
    return `side panel target ${target.type} ${target.url}; status "Not started"; selected tab shown: ${(await text('.facts')).replace(/\s+/g, ' ')} (tab A id ${tabIds.a}, tab B id ${tabIds.b}); screenshot native-1-panel-open.png`;
  });
  if (!panel) throw new Error('Native side panel did not open; remaining steps skipped');

  await step('2 Start in the native panel, then a fixture request on tab A', async () => {
    await panel.click('Start recording');
    await until('Recording', async () => /Recording/.test(await text('[role=status]')));
    await exercise(tabA, 'smoke-a');
    await until('tab A events', async () => samples((await state()).events).length >= 12);
    const { session } = await state();
    assert.equal(session.tabId, tabIds.a);
    await until('context line on tab A', async () => /You are viewing the recorded tab\./.test(await text('[data-testid=tab-context-note]')));
    const line = await text('[data-testid=tab-recording]');
    assert.match(line, /^Recording: .+ · Host: localhost/);
    ui('shot', path.resolve(evidence, 'native-2-context-tab-a.png'));
    return `Recording; session ${session.sessionId.slice(0, 8)} bound to tab ${session.tabId}; 12 requests on tab A captured; context line "${line}" + "You are viewing the recorded tab."; screenshot native-2-context-tab-a.png`;
  });

  await step('3 switch to tab B and make a distinguishable request', async () => {
    await tabB.bringToFront();
    await sleep(500);
    await exercise(tabB, 'smoke-b');
    await until('panel notices tab B', async () => /Recording remains attached to the original tab/.test(await text('[data-testid=tab-context-note]')));
    ui('shot', path.resolve(evidence, 'native-3-context-tab-b.png'));
    return `tab B active; fixture server saw ${rowsFor('smoke-b').length} smoke-b requests; screenshot native-3-context-tab-b.png`;
  });

  await step('4 session stays on tab A, panel says so, tab B absent from capture and IndexedDB', async () => {
    await sleep(1000);
    const now = await state();
    assert.equal(now.session.tabId, tabIds.a);
    assert.equal(now.session.state, 'recording');
    const sessionTab = await text('[data-testid=session-tab]');
    const note = (await text('[data-testid=tab-context-note]')).replace(/\s+/g, ' ');
    assert.ok(sessionTab.includes(`#${tabIds.a}`), `panel shows ${sessionTab}`);
    assert.match(note, /^Currently viewing: .+\. Recording remains attached to the original tab\.$/);
    assert.equal(await panel.eval(`!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Return to recorded tab')`), true);
    assert.match(await text('.facts'), /Recording tab/);
    assert.equal(rowsFor('smoke-b').length, 12, 'fixture log tab B rows');
    const captured = samples(now.events);
    assert.equal(captured.filter(e => e.route.includes('/smoke-b/')).length, 0);
    assert.equal(captured.filter(e => e.route.includes('/smoke-a/')).length, rowsFor('smoke-a').length);
    return `IndexedDB session.tabId ${now.session.tabId} == A; panel: "${sessionTab}" / "${note}"; smoke-b fixture 12, captured 0; smoke-a fixture ${rowsFor('smoke-a').length}, captured ${captured.length}`;
  });

  await step('5 Stop in the panel (tab B selected), then more requests: 0 new events', async () => {
    await panel.click('Stop recording');
    await until('Ended', async () => /Ended/.test(await text('[role=status]')));
    const before = await state();
    assert.equal(before.session.state, 'stopped');
    assert.equal(before.session.tabId, tabIds.a);
    await exercise(tabA, 'smoke-after');
    await tabB.bringToFront();
    await exercise(tabB, 'smoke-after-b');
    await sleep(1000);
    const after = await state();
    assert.deepEqual(after.events, before.events);
    assert.equal(rowsFor('smoke-after').length + rowsFor('smoke-after-b').length, 24);
    ui('shot', path.resolve(evidence, 'native-5-ended.png'));
    return `session stopped on tab A (${before.events.length} events); 24 post-Stop server requests, 0 new events; screenshot native-5-ended.png`;
  });
  const leaked = JSON.stringify(await state());
  for (const marker of markers) assert.ok(!leaked.includes(marker), 'fixture secret in store');
} catch (error) {
  failures.push(error);
  lines.push(`- ERROR: ${error.message}`);
} finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.save().catch(() => {});
  await fixture.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-smoke-m4t.md'), report);
console.log(report);
if (failures.length) { console.error('Native smoke failed'); process.exit(1); }
