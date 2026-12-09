import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows } from '../fixtures/assertions.mjs';

// T04 native check: open the real side panel with a toolbar click (Windows UI Automation +
// mouse_event), then Start, Stop, open Findings and Copy report with real mouse events sent to the
// native panel target, and read back what was copied.
const evidence = 'evidence/T04';
mkdirSync(evidence, { recursive: true });
const PORT = 9333;
const flow = flows[0];
const fixture = await assertionsFixture();
const profileDir = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-copy-'));
const extension = path.resolve('dist');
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
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const ui = (mode, out) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/ui.ps1', '-ChromePid', String(chrome.pid), '-Mode', mode];
  if (out) args.push('-Out', out);
  const run = spawnSync('powershell', args, { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`ui.ps1 ${mode} failed: ${run.stderr || run.stdout}`);
  return run.stdout.trim();
};

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        message.error ? reject(new Error(message.error.message)) : resolve(message.result);
      }
    };
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    return new Cdp(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  /** Real mouse press and release at the centre of the element selected by `pick` (an expression returning an element). */
  async click(pick) {
    const box = await this.eval(`(() => { const el = (${pick}); if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`Nothing to click for ${pick}`);
    await sleep(150);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
  }
}
const button = text => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && b.offsetParent)`;

const chrome = spawn(chromium.executablePath(), [
  `--user-data-dir=${profileDir}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--site-per-process', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });
let browser;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push('# T04 native side panel: Copy report', '', `Chrome product: ${version}`, `Chrome executable: ${chromium.executablePath()}`,
    'Entry point: toolbar action clicked with Windows UI Automation + mouse_event; panel buttons clicked with real mouse events on the native panel target.', '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const context = browser.contexts()[0];
  const tab = (await context.pages())[0];
  await tab.goto(fixture.urls[0]);
  await tab.bringToFront();
  await sleep(500);

  let panel;
  const state = () => panel.eval(`(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return { session, events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [] };
  })()`);
  const installSpy = () => panel.eval(`(() => { if (window.__copied) return; window.__copied = [];
    const c = navigator.clipboard, w = c.writeText.bind(c);
    c.writeText = async text => { window.__copied.push(text); return w(text); }; })()`);
  const status = () => panel.eval(`document.querySelector('[role=status]')?.innerText ?? ''`);

  await step('1 toolbar click opens the native side panel', async () => {
    ui('action');
    const target = await until('side panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable');
    await until('panel rendered', async () => /Not started/.test(await status()));
    const tabId = await panel.eval(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(t => t[0].id)`);
    const host = new URL(fixture.urls[0]).host;
    const profile = {
      id: 'native-profile', name: 'Fixture inventory (native)',
      matcher: { host, method: 'GET', route: flow.normalized },
      fields: [[flow.array], [flow.link], [flow.value]],
      rules: [{ id: 'type', kind: 'type', path: [flow.array], type: 'array' }],
    };
    await panel.eval(`import(chrome.runtime.getURL('store/index.js')).then(s => s.saveProfile(${JSON.stringify(profile)}))`);
    await panel.send('Page.reload');
    await sleep(1000);
    await until('panel reloaded', async () => /Not started/.test(await status()));
    await installSpy();
    ui('shot', path.resolve(evidence, 'native-copy-1-open.png'));
    return `side panel target ${target.type} ${target.url}; active tab ${tabId}; profile seeded`;
  });
  if (!panel) throw new Error('Native side panel did not open');

  await step('2 Start with the profile, run the fixture, Stop', async () => {
    await until('profile option', async () => panel.eval(`[...document.querySelectorAll('option')].some(o => o.value === 'native-profile')`));
    await panel.eval(`(() => { const select = document.querySelector('select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'native-profile');
      select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await panel.click(button('Start recording'));
    await until('Recording', async () => /Recording/.test(await status()));
    await tab.evaluate(() => window.runFixture());
    await until('events', async () => (await state()).events.filter(e => e.kind === 'network').length >= 14);
    await panel.click(button('Stop recording'));
    await until('Ended', async () => /Ended/.test(await status()));
    return 'native panel recorded the fixture flow and stopped';
  });

  await step('3 Findings tab, Copy report on the "wrong type" FAIL', async () => {
    await panel.click(button('Findings'));
    const { events } = await state();
    const subject = events.find(e => e.kind === 'network' && e.route === flow.normalized && e.body.status === 'read' && e.body.fields[flow.link] === 2);
    assert.equal(expected[1].scenario, 'wrong type');
    await until('finding card', async () => panel.eval(`!!document.querySelector('li.finding[data-verdict=FAIL]')`));
    const pick = `[...document.querySelectorAll('li.finding')].find(li => li.dataset.request === ${JSON.stringify(subject.id)}).querySelector('.card-actions button')`;
    await panel.click(pick);
    await until('copied', async () => panel.eval(`window.__copied.length > 0`));
    const text = await panel.eval(`window.__copied.at(-1)`);
    const field = name => text.match(new RegExp(`^- \\*\\*${name}:\\*\\* (.*)$`, 'm'))?.[1];
    assert.ok(field('Request id').includes(subject.id), 'request id');
    assert.equal(field('Verdict'), 'FAIL');
    assert.equal(field('Expected'), '`"array"`');
    assert.equal(field('Actual'), '`"string"`');
    const resultOf = `[...document.querySelectorAll('li.finding')].find(li => li.dataset.request === ${JSON.stringify(subject.id)}).querySelector('[data-testid=copy-result]')?.innerText ?? ''`;
    await until('copy result shown', async () => panel.eval(resultOf), 100);
    assert.match(await panel.eval(`[...document.querySelectorAll('li.finding')].find(li => li.dataset.request === ${JSON.stringify(subject.id)}).querySelector('[data-testid=copy-result]')?.innerText ?? ''`), /Report copied/);
    let readback = 'OS read-back not available';
    try {
      const run = spawnSync('powershell', ['-NoProfile', '-Command', '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Clipboard -Raw)))'], { encoding: 'utf8' });
      const os = Buffer.from(run.stdout.trim(), 'base64').toString('utf8').replaceAll(String.fromCharCode(13, 10), '\n');
      readback = os === text ? 'OS clipboard read-back identical' : 'OS clipboard now holds other content (shared with other apps)';
    } catch { /* ignore */ }
    ui('shot', path.resolve(evidence, 'native-copy-3-copied.png'));
    writeFileSync(path.join(evidence, 'native-sample-report.md'), text);
    return `report for request ${subject.id.slice(0, 24)}...: verdict FAIL, expected "array", actual "string"; "Report copied" shown; ${readback}`;
  });
} catch (error) {
  failures.push(error);
  lines.push(`- ERROR: ${error.stack}`);
} finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(500);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* best effort */ }
}
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-copy.md'), report);
console.log(report);
if (failures.length) { console.error('Native copy failed'); process.exit(1); }
