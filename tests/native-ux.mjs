import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';

// M5-UX1 + M5-UX2 in a REAL Chrome with the REAL side panel (production dist, no host grant, real permission prompt).
// UX2 first (Flow D GET list, limit 1): what differs / what is missing / what the server returned differently.
// UX1 second: Expand / Collapse with many rows, measured in the native panel. Frames of the panel are saved for the clip.
const evidence = 'evidence/M5/ui';
const framesDir = process.env.QAW_FRAMES ?? mkdtempSync(path.join(os.tmpdir(), 'qaw-ux-frames-'));
mkdirSync(evidence, { recursive: true }); mkdirSync(framesDir, { recursive: true });
const PORT = 9339;
const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-ux-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const lines = ['# M5-UX1 + M5-UX2 native check (real Chrome, real side panel, real permission prompt)', ''];
const failures = [];
const facts = { frames: [] };
async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(200); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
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
  clickText(text) { return this.clickWhere(`b => b.tagName === 'BUTTON' && b.textContent.trim() === ${JSON.stringify(text)}`); }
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
}
/** A frame of the side panel for the clip. Secrets typed into password fields render as dots; the DOM text is checked separately. */
let frameNo = 0;
async function frame(label, scrollSel) {
  if (scrollSel) await panel.eval(`document.querySelector(${JSON.stringify(scrollSel)})?.scrollIntoView({ block: 'start' })`);
  await sleep(250);
  const { data } = await panel.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(framesDir, `${String(++frameNo).padStart(2, '0')}-${label}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  facts.frames.push(file);
}
const noSecret = async label => {
  // Visible text only (typed values sit in password inputs and render as dots); every masked-value input must be type=password.
  const html = await panel.eval(`document.body.innerText`);
  assert.equal(await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].every(i => i.type === 'password')`), true, label + ': placeholder inputs are password fields');
  for (const secret of Object.values(fixtureSecrets)) assert.ok(!html.includes(secret), `${label}: a fixture secret is visible in the panel`);
};

const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
let browser, panel;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${facts.chrome}`, `Production manifest: no host_permissions. Fixtures: ${fixture.urls.join(' , ')} (synthetic data).`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const tab = (await browser.contexts()[0].pages())[0];
  await tab.goto(fixture.urls[0]); await tab.bringToFront();
  const flow = apiFlows[0];
  const fire = (n, route, from = 0) => tab.evaluate(async ([count, r, start]) => { for (let i = 0; i < count; i++) await fetch(r + (r.includes('?') ? '&' : '?') + 'n=' + (start + i)).then(x => x.text()); }, [n, route, from]);

  await step('0 open the native panel, Start, capture the Flow D GET list (limit=1)', async () => {
    ui('action');
    const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable'); await panel.send('Page.enable');
    await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
    facts.panelSize = await panel.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await tab.reload();
    await tab.locator('[data-case="list"]').click();
    await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    await until('list row in panel', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] summary')].some(el => el.textContent.includes(${JSON.stringify(flow.list)}) && el.textContent.includes('GET'))`));
    return `native side panel viewport ${facts.panelSize.w}x${facts.panelSize.h} CSS px (dpr ${facts.panelSize.dpr}); recording; the list request is in the timeline`;
  });

  /* ============ UX2 ============ */
  await step('UX2-1 open the captured list request in API Workspace and authorize (real Chrome prompt)', async () => {
    await frame('timeline-recording');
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
    return `prompt answered "${allow}"`;
  });
  let missingText;
  await step('UX2-(a0)(b) before any edit: "Same as the original request"; the missing masked values are named next to Send; each link focuses its exact input', async () => {
    await until('send button', async () => panel.count('[data-testid=send-button]'));
    assert.match(await panel.text('[data-testid=changes-none]'), /^Same as the original request\.$/);
    assert.match(await panel.text('[data-testid=send-button]'), /^Send request again$/);
    missingText = (await panel.text('[data-testid=unfilled-note]')).replace(/\s+/g, ' ');
    assert.match(missingText, /^Fill in before sending: /);
    const names = await panel.eval(`[...document.querySelectorAll('[data-testid=unfilled-note] button')].map(b => ({ label: b.textContent.trim(), testid: b.dataset.testid.replace('fill-', '') }))`);
    assert.ok(names.length >= 2, JSON.stringify(names));
    const reached = [];
    for (const n of names) {
      await panel.eval(`document.querySelector('[data-testid=send]').scrollIntoView({ block: 'start' })`);
      await panel.clickSel(`[data-testid="fill-${n.testid}"]`);
      await sleep(150);
      const info = await panel.eval(`(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return { id: a.dataset.testid, type: a.type, inView: r.top >= 0 && r.bottom <= innerHeight }; })()`);
      assert.equal(info.id, 'placeholder-' + n.testid); assert.equal(info.type, 'password'); assert.ok(info.inView, 'input scrolled into view');
      reached.push(`"${n.label}" → ${info.id}`);
      if (n === names[0]) await frame('fill-link-focus');
    }
    await frame('send-card-unchanged', '[data-testid=send]');
    shotNative('native-ux2-1-before-send.png');
    return `"${missingText}"; links: ${reached.join(', ')}`;
  });
  let changeLines;
  await step('UX2-(a) change limit 1 → 2: the Send card shows "Query limit: 1 → 2" and the button says "Send edited request"; no typed value is shown', async () => {
    const rowIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === 'limit')`);
    assert.ok(rowIndex >= 0, 'limit row');
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '2', rowIndex);
    await until('changes list', async () => panel.count('[data-testid=changes-list]'));
    changeLines = await panel.eval(`[...document.querySelectorAll('[data-testid=changes-list] li')].map(li => li.textContent)`);
    assert.deepEqual(changeLines, ['Query limit: 1 → 2']);
    assert.match(await panel.text('[data-testid=send-button]'), /^Send edited request$/);
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) {
      await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    }
    await until('nothing missing', async () => (await panel.count('[data-testid=unfilled-note]')) === 0);
    assert.deepEqual(await panel.eval(`[...document.querySelectorAll('[data-testid=changes-list] li')].map(li => li.textContent)`), ['Query limit: 1 → 2'], 'filling masked values is not a "change"');
    await noSecret('before send');
    await frame('send-card-edited', '[data-testid=send]');
    shotNative('native-ux2-2-edited-before-send.png');
    return `changes: ${changeLines.join(' | ')}; button "Send edited request"; both masked values filled (password inputs), list shows no value`;
  });
  await step('UX2-(c) Send once: the result and a plain-language comparison come BEFORE response headers/body', async () => {
    const before = fixture.requests.length;
    await panel.clickSel('[data-testid=send-button]');
    await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
    assert.equal(fixture.requests.length, before + 1, 'exactly one request sent');
    assert.deepEqual(fixture.requests.at(-1).query.find(([k]) => k === 'limit'), ['limit', '2']);
    const summary = await panel.eval(`[...document.querySelectorAll('[data-testid=cmp-summary] li')].map(li => li.textContent)`);
    assert.ok(summary.some(l => l === 'HTTP status: 200 → 200 (same)'), summary.join(' | '));
    assert.ok(summary.some(l => l === `${flow.collection}: 1 → 2 elements`), summary.join(' | '));
    const sides = (await panel.text('[data-testid=cmp-sides]')).replace(/\s+/g, ' ');
    assert.match(sides, /Original \(captured in the browser\) HTTP 200/); assert.match(sides, /Re-sent from Workbench \(this send\) HTTP 200/);
    const order = await panel.eval(`['result-line', 'compare', 'cmp-summary', 'part-replay-headers', 'part-replay-body'].map(id => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect().top + scrollY)`);
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'order result < comparison < summary < headers < body: ' + order);
    assert.equal(await panel.eval(`document.activeElement?.dataset.testid`), 'outcome', 'focus moved to the outcome');
    assert.ok(!/PASS|FAIL/.test(await panel.text('[data-testid=compare]')), 'comparison is not a verdict');
    await noSecret('after send');
    await frame('after-send-summary', '[data-testid=outcome]');
    shotNative('native-ux2-3-after-send.png');
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.startsWith('Detailed differences')`);
    const detail = await panel.eval(`document.querySelector('[data-testid=cmp-list]')?.innerText ?? ''`);
    assert.match(detail, /items\.1|workItems\.1/);
    await frame('detailed-differences');
    facts.summary = summary;
    return `${sides}; summary: ${summary.join(' | ')}; detailed list still available (${detail.replace(/\s+/g, ' ').slice(0, 70)})`;
  });

  /* ============ UX1 ============ */
  await step('UX1-0 back to the Timeline; generate many rows (30 × 200, 12 × 404)', async () => {
    await panel.clickWhere(`b => b.tagName === 'BUTTON' && b.textContent.trim() === 'Timeline'`);
    await fire(30, flow.list + '?limit=1');
    await fire(12, flow.root + '/missing?x=1');
    await until('rows arrived', async () => (await panel.count('li[data-kind=network]')) >= 44);
    return `${await panel.count('li[data-kind=network]')} network rows in the timeline`;
  });
  const measure = () => panel.eval(`(async () => {
    const main = document.querySelector('.panel'), box = document.querySelector('.timeline');
    main.scrollTop = main.scrollHeight; await new Promise(r => setTimeout(r, 120));
    const b = box.getBoundingClientRect(), lo = Math.max(b.top, 0), hi = Math.min(b.bottom, innerHeight);
    const rows = [...box.querySelectorAll('li[data-kind=network]')];
    const fully = rows.filter(li => { const r = li.getBoundingClientRect(); return r.top >= lo - 1 && r.bottom <= hi + 1; });
    return { fully: fully.length, listPx: Math.round(hi - lo), rowPx: Math.round(fully[0]?.getBoundingClientRect().height ?? 0), viewport: innerWidth + 'x' + innerHeight };
  })()`);
  const topRow = () => panel.eval(`(() => { const box = document.querySelector('.timeline'), t = box.getBoundingClientRect().top;
    const li = [...box.querySelectorAll('li[data-event-id]')].find(el => el.getBoundingClientRect().bottom > t + 1);
    return { id: li?.dataset.eventId ?? null, atBottom: box.scrollHeight - box.scrollTop - box.clientHeight < 24 }; })()`);
  const stop = () => panel.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=strip] button')].find(x => x.textContent.trim() === 'Stop recording');
    if (!b) return null; const r = b.getBoundingClientRect(); return { inView: r.top >= 0 && r.bottom <= innerHeight, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b }; })()`);
  await step('UX1-1 row counts in the native panel: Collapsed vs Expanded; Stop reachable in both', async () => {
    const collapsed = await measure(); const s1 = await stop();
    assert.ok(s1?.inView && s1.hit, 'Stop reachable collapsed');
    shotNative('native-ux1-1-collapsed.png');
    await panel.clickSel('[data-testid=timeline-expand]'); await sleep(300);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=timeline-expand]').getAttribute('aria-expanded')`), 'true');
    const expanded = await measure(); const s2 = await stop();
    assert.ok(s2?.inView && s2.hit, 'Stop reachable expanded');
    assert.equal(await panel.eval(`document.querySelector('.panel').scrollTop`), 0, 'no panel scrolling needed to reach Stop');
    shotNative('native-ux1-2-expanded.png');
    facts.rows = { collapsed, expanded };
    assert.ok(expanded.fully >= collapsed.fully * 2 && expanded.fully - collapsed.fully >= 3, `collapsed ${collapsed.fully} vs expanded ${expanded.fully}`);
    return `viewport ${collapsed.viewport}: Collapsed ${collapsed.fully} rows (list ${collapsed.listPx} px) → Expanded ${expanded.fully} rows (list ${expanded.listPx} px); Stop visible + hit-testable in both`;
  });
  await step('UX1-2 filter, opened row and reading position survive Collapse ⇄ Expand (real clicks); recording continues', async () => {
    await panel.clickSel('[data-testid=timeline-expand]'); await sleep(300); // collapsed
    await panel.setSelect('.filter-selects label:nth-child(3) select', '4xx');
    await until('filter applied', async () => panel.count('[data-testid=active-filters]'));
    const chips = (await panel.text('[data-testid=active-filters]')).replace(/\s+/g, ' ');
    const shown = await panel.text('[data-testid=visible-count]');
    await panel.clickSel('.timeline li[data-kind=network] > details > summary', 3);
    await panel.eval(`document.querySelector('.timeline').scrollTop = 40`); await sleep(200);
    const before = await topRow();
    const total0 = await panel.count('li[data-kind=network]');
    for (let i = 0; i < 4; i++) {
      await panel.clickSel('[data-testid=timeline-expand]'); await sleep(300);
      assert.equal((await panel.text('[data-testid=active-filters]')).replace(/\s+/g, ' '), chips, 'filters kept');
      // rows keep arriving (2 more 404s after the first toggle), so only the shape and the filter itself are compared
      assert.match(await panel.text('[data-testid=visible-count]'), /^[0-9]+ of [0-9]+$/);
      assert.equal(await panel.eval(`document.querySelectorAll('.timeline li[data-kind=network] > details')[3].open`), true, 'opened row kept');
      assert.equal((await topRow()).id, before.id, 'reading position kept (same top row)');
      if (i === 0) await fire(2, flow.root + '/missing?x=2', 100);
    }
    await until('new rows while toggling', async () => (await panel.count('li[data-kind=network]')) >= total0 + 2);
    await panel.clickSel('[data-testid=timeline-expand]'); await sleep(300); // expanded again for the stop check
    const s = await stop(); assert.ok(s?.inView && s.hit, 'Stop reachable after toggling');
    await panel.clickSel('[data-testid=timeline-expand]'); await sleep(300); // leave collapsed
    return `filter "${chips}" (${shown}), 4th row stayed open, top row unchanged across 5 toggles; 2 new rows arrived during the toggles; Stop reachable`;
  });
  await step('Stop recording', async () => {
    await panel.clickText('Stop recording');
    await until('ended', async () => /Ended/.test(await panel.text('[role=status]')));
    return 'session ended';
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); }
finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
if (facts.rows) lines.push('', '## Row counts (native side panel)', '', '| State | Rows fully visible | List px | Row px |', '|---|---|---|---|',
  `| Collapsed | ${facts.rows.collapsed.fully} | ${facts.rows.collapsed.listPx} | ${facts.rows.collapsed.rowPx} |`,
  `| Expanded | ${facts.rows.expanded.fully} | ${facts.rows.expanded.listPx} | ${facts.rows.expanded.rowPx} |`);
lines.push('', '## Facts', '', '```json', JSON.stringify({ ...facts, frames: facts.frames.map(f => path.basename(f)), framesDir }, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-ux.md'), report);
console.log(report);
if (failures.length) { console.error('Native UX check failed'); process.exit(1); }
