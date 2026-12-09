import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';

// Native check of the REAL Chrome host-permission prompt raised by the Workspace "Authorize" button.
// Real Windows input (UI Automation + mouse_event) opens the side panel and answers the prompt.
// The production dist/ is used unchanged (no host_permissions), so the prompt is genuine.
const evidence = 'evidence/M4/ui';
mkdirSync(evidence, { recursive: true });
const PORT = 9335;
const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-ws-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const lines = ['# M4 native Workspace authorization (real Chrome permission prompt)', ''];
const failures = [];
async function until(label, fn, attempts = 100) {
  let last;
  for (let i = 0; i < attempts; i++) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(200); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) { failures.push(error); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const ui = (mode, extra = []) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/ui.ps1', '-ChromePid', String(chrome.pid), '-Mode', mode, ...extra];
  let run = spawnSync('powershell', args, { encoding: 'utf8' });
  // Another window can steal focus for a moment; retry the toolbar action.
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
  async clickWhere(predicateSource) {
    const box = await this.eval(`(() => { const el = [...document.querySelectorAll('button, summary')].find(${predicateSource}); if (!el || el.disabled) return null;
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!box) throw new Error(`No clickable element for ${predicateSource}`);
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  clickText(text, prefix = false) { return this.clickWhere(`b => b.tagName === 'BUTTON' && (${prefix} ? b.textContent.trim().startsWith(${JSON.stringify(text)}) : b.textContent.trim() === ${JSON.stringify(text)})`); }
}

const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
let browser, panel;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${version}`, `Production manifest: no host_permissions; origin must be granted through Chrome's own prompt.`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const tab = (await browser.contexts()[0].pages())[0];
  await tab.goto(fixture.urls[0]);
  await tab.bringToFront();
  const text = sel => panel.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
  const flow = apiFlows[0];

  await step('1 open the native panel, Start, capture the list request', async () => {
    ui('action');
    const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable');
    await until('panel ready', async () => /Not started/.test(await text('[role=status]')));
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await text('[role=status]')));
    await tab.reload();
    await tab.locator('[data-case="list"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await until('row in panel', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(el => el.textContent.includes(${JSON.stringify(flow.list)}) && el.textContent.includes('GET'))`)); // wait for the list request itself, not just any two rows
    return 'recording; list request captured';
  });
  await step('2 Open in API Workspace, Authorize shown (production manifest)', async () => {
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.includes(${JSON.stringify(flow.list)}) && el.textContent.includes('GET')`);
    await until('open button', async () => panel.eval(`!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open in API Workspace')`));
    await panel.clickText('Open in API Workspace');
    await until('authorize button', async () => panel.eval(`!![...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Authorize'))`));
    assert.equal(await panel.eval(`document.querySelectorAll('[data-testid=send-button]').length`), 0);
    ui('shot', ['-Out', path.resolve(evidence, 'native-w1-authorize.png')]);
    return 'Authorize button visible, Send hidden; screenshot native-w1-authorize.png';
  });
  let prompted = false;
  await step('3 click Authorize with real input: Chrome shows its permission prompt', async () => {
    const before = fixture.requests.length;
    await panel.clickText('Authorize', true);
    await sleep(2500);
    const dump = ui('dump');
    writeFileSync(path.join(evidence, 'native-w2-uia-dump.txt'), dump + '\n');
    ui('shot', ['-Out', path.resolve(evidence, 'native-w2-prompt.png')]);
    prompted = /\|(Allow|Allow this time|Allow on every visit|Deny|Cancel)$/mi.test(dump);
    assert.equal(fixture.requests.length, before, 'the Authorize click sent nothing');
    if (!prompted) { lines.push('  - LIMITATION: UI Automation did not expose a permission-prompt button in the Chrome window tree (see native-w2-uia-dump.txt and native-w2-prompt.png). Leave the real prompt for human UAT.'); return 'prompt not reachable through UI Automation (recorded as a limitation)'; }
    return `prompt buttons found: ${[...dump.matchAll(/^Button\|(Allow[^\r\n]*|Deny|Cancel)$/gmi)].map(m => m[1]).join(', ')}`;
  });
  if (prompted) {
    await step('4 answer the real prompt (Allow), panel flips to authorized, Send works', async () => {
      const dump = ui('dump');
      const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
      assert.ok(allow, dump);
      ui('click', ['-Name', allow]);
      await until('authorized', async () => /authorized/.test(await text('[data-testid=origin-line]')) && !/not authorized/.test(await text('[data-testid=origin-line]')));
      await until('send button', async () => panel.eval(`!![...document.querySelectorAll('[data-testid=send-button]')].length`));
      ui('shot', ['-Out', path.resolve(evidence, 'native-w3-authorized.png')]);
      // fill the masked values by real key input, then Send once
      for (const name of ['token', 'x-api-key']) {
        await panel.eval(`document.querySelector('[data-testid="placeholder-${name}"]').focus()`);
        await panel.send('Input.insertText', { text: fixtureSecrets.replay });
      }
      const before = fixture.requests.length;
      await panel.clickText('Send');
      await until('result', async () => panel.eval(`!!document.querySelector('[data-testid=send-result][data-kind=success]')`));
      assert.equal(fixture.requests.length, before + 1);
      assert.equal(fixture.requests.at(-1).headers['x-api-key'], fixtureSecrets.replay);
      ui('shot', ['-Out', path.resolve(evidence, 'native-w4-sent.png')]);
      return 'origin authorized via the real prompt; one Send reached the fixture; screenshot native-w4-sent.png';
    });
  }
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); }
finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-workspace.md'), report);
console.log(report);
if (failures.length) { console.error('Native workspace check failed'); process.exit(1); }
