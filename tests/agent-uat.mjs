import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows, secrets } from '../fixtures/assertions.mjs';

// T05 AGENT SELF-CHECK (not UAT). One build, native side panel opened from the toolbar, two flows,
// profiles created from samples inside the panel, profile switch without reload/rebuild.
const evidence = 'evidence/T05';
mkdirSync(evidence, { recursive: true });
const PORT = 9333;
const fixture = await assertionsFixture();
const profileDir = mkdtempSync(path.join(os.tmpdir(), 'qaw-agent-uat-'));
const extension = path.resolve('dist');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const lines = [];
const failures = [];
const copiedAll = [];
const noteToken = 'FIXTURE_T05_NOTE_TOKEN_8M3P';
const markers = [...secrets, noteToken];

function distHash() {
  const files = [];
  const walk = dir => { for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    statSync(full).isDirectory() ? walk(full) : files.push(full);
  } };
  walk(extension);
  const hash = createHash('sha256');
  for (const file of files) hash.update(path.relative(extension, file).replaceAll('\\', '/')).update(readFileSync(file));
  return `${hash.digest('hex')} (${files.length} files)`;
}
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim();
const buildSha = git('rev-parse', 'HEAD');
const dirty = git('status', '--short', '--', 'src', 'build.mjs', 'manifest.json', 'package.json');
const hashBefore = distHash();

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
  /** Real mouse press and release at the centre of the element returned by the `pick` expression. */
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
let panel;
let tab;
const pageButton = async selector => { await tab.bringToFront(); await tab.click(selector); await tab.waitForFunction(() => /^Done|^Failed/.test(document.getElementById('fx-status').textContent) && !document.querySelector('#fx-sample').disabled && !document.querySelector('#fx-run').disabled); assert.match(await tab.textContent('#fx-status'), /^Done/); };
const J = JSON.stringify;
const view = async name => { if (await panel.eval(`!!(${button(name)})`)) await panel.click(button(name)); };
const button = (text, root = 'document') => `[...${root}.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${J(text)}) && b.offsetParent)`;
const label = (text, root = 'document') => `window.__q.control(${root}, ${J(text)})`;
const row = normalized => `[...document.querySelectorAll('li[data-kind=network]')].find(li => li.textContent.includes(${J(normalized)}))`;
const cardSel = (id, rule) => `[...document.querySelectorAll('li.finding')].find(li => li.dataset.request === ${J(id)} && li.dataset.rule === ${J(rule)})`;

const chrome = spawn(chromium.executablePath(), [
  `--user-data-dir=${profileDir}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--site-per-process', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });
let browser;
const flowResults = [];
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push('# T05 AGENT SELF-CHECK (not UAT)', '',
    'This is an automated pre-UAT run by an agent. It is not Tao\'s acceptance; UAT is PENDING (Tao).', '',
    `Build SHA: ${buildSha}${dirty ? ` (uncommitted product changes: ${dirty.replaceAll('\n', '; ')})` : ' (no uncommitted product files)'}`,
    `dist/ hash before run: ${hashBefore}`,
    `Chrome product: ${version}`, `Chrome executable: ${chromium.executablePath()}`,
    'Entry: native side panel opened with a toolbar click (Windows UI Automation + mouse_event); buttons and checkboxes clicked with real mouse events on the panel target; text and select values set with the native value setter + input/change events (no typing simulation).',
    'Page steps use the on-page fixture buttons ("1. Sample", "2. Run fixture", "3. After Stop"), clicked with Playwright, no DevTools Console.',
    'One Chrome launch, one build for both flows; the profile is switched in the panel, the extension is never rebuilt or reloaded.', '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  tab = (await browser.contexts()[0].pages())[0];
  await tab.goto(fixture.urls[0]);
  await tab.bringToFront();
  await sleep(500);

  const state = () => panel.eval(`(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return { session, profiles: await s.listProfiles(), dump: await s.dumpStore(), extras: await s.dumpExtras(),
      events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [] };
  })()`);
  const status = () => panel.eval(`document.querySelector('[role=status]')?.innerText ?? ''`);
  const shot = name => ui('shot', path.resolve(evidence, name));
  const setLabel = (text, value) => panel.eval(`window.__q.set(${label(text)}, ${J(value)})`);
  const selectLabel = (text, value) => panel.eval(`window.__q.select(${label(text)}, ${J(value)})`);

  await step('0 toolbar click opens the native side panel', async () => {
    ui('action');
    const target = await until('side panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
      .find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable');
    await until('panel rendered', async () => /Not started/.test(await status()));
    await panel.eval(`(() => {
      window.__copied = [];
      const c = navigator.clipboard, w = c.writeText.bind(c);
      c.writeText = async text => { window.__copied.push(text); return w(text); };
      const setter = (proto, prop) => Object.getOwnPropertyDescriptor(proto, prop).set;
      window.__q = {
        control(root, text) {
          const l = [...root.querySelectorAll('label')].find(l =>
            ([...l.childNodes].find(n => n.nodeType === 3)?.textContent ?? '').trim() === text);
          return l?.querySelector('select, input, textarea');
        },
        set(el, value) {
          if (!el) throw new Error('no control');
          setter(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        },
        select(el, value) {
          if (!el) throw new Error('no select');
          const option = [...el.options].find(o => o.value === value || o.textContent.trim() === value);
          if (!option) throw new Error('no option ' + value + ' in ' + [...el.options].map(o => o.value + '|' + o.textContent));
          setter(HTMLSelectElement.prototype, 'value').call(el, option.value);
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return option.value;
        },
      };
    })()`);
    shot('00-panel-open.png');
    return `side panel target ${target.type} ${target.url}`;
  });
  if (!panel) throw new Error('Native side panel did not open');

  for (const [index, flow] of flows.entries()) {
    const tag = index === 0 ? 'A' : 'B';
    const url = fixture.urls[index];
    const result = { flow: flow.name, tag, checks: [] };
    flowResults.push(result);
    lines.push('', `## Flow ${tag}: ${flow.name} (${url})`, '');
    const wasEvents = () => fixture.requests.filter(r => r.flow === flow.name && r.phase === 'active').length;
    let subjects, byKey, counterparts, copiedKey2, copiedKey7, ruleIds = {};
    const rid = kind => ruleIds[kind];

    await step(`${tag}.1 create the profile from a sample in the panel`, async () => {
      await tab.goto(url);
      await tab.bringToFront();
      await sleep(500);
      await selectLabel('Capture profile', '');
      await view('Timeline');
      assert.equal(await panel.eval(`document.querySelector('[data-testid=mode]').innerText`), 'Monitoring only: no assertions run');
      await panel.click(button('Start'));
      await until('Recording', async () => /Recording/.test(await status()));
      await pageButton('#fx-sample');
      await until('2 sample requests', async () => (await state()).events.filter(e => e.kind === 'network').length >= 2);
      await panel.click(button('Stop recording'));
      await until('Ended', async () => /Ended/.test(await status()));
      await view('Findings');
      assert.match(await panel.eval(`document.querySelector('[data-testid=no-assertions]').innerText`), /No assertions ran: monitoring only/);
      await view('Timeline');
      assert.equal(await panel.eval(`!!${row(flow.normalized)}.querySelector('button.map')`), true, 'Map action visible on the row without expanding');
      await panel.click(button('Create profile'));
      const entry = `[...document.querySelectorAll('section[aria-label="Create profile"] li')].find(li => li.textContent.includes(${J(flow.normalized)}))`;
      await until('create list entry', async () => panel.eval(`!!${entry}`));
      shot(`${tag}-1-create-list.png`);
      await panel.click(`${entry}.querySelector('button')`);
      await until('profile editor', async () => panel.eval(`!!${label('Profile name')}`));
      await setLabel('Profile name', flow.name);
      if (flow.pattern) await setLabel('Route', flow.pattern);
      const check = async (name, type) => {
        const pick = `[...document.querySelectorAll('label.field-choice')].find(l => l.textContent.trim() === ${J(`${name} (${type})`)}).querySelector('input')`;
        await panel.click(pick);
        assert.equal(await panel.eval(`${pick}.checked`), true, `${name} not checked`);
      };
      await check(flow.array, 'array'); await check(flow.link, 'number'); await check(flow.value, 'number');
      assert.equal(await panel.eval(`[...document.querySelectorAll('label.field-choice')].some(l => /authToken/.test(l.textContent))`), false, 'secret field offered');
      const add = async () => { await panel.click(button('Add assertion')); await sleep(250); };
      await selectLabel('Assertion', 'type'); await selectLabel('Assertion field', J([flow.array]));
      await selectLabel('Expected type', 'array'); await add();
      await selectLabel('Assertion', 'required'); await selectLabel('Assertion field', J([flow.array])); await add();
      await selectLabel('Assertion', 'compare');
      await selectLabel('Counterpart sample', 'GET ' + flow.counterpart);
      await selectLabel('Link field', J([flow.link])); await selectLabel('Counterpart link field', J([flow.otherLink]));
      await selectLabel('Value field', J([flow.value])); await selectLabel('Counterpart value field', J([flow.otherValue]));
      await add();
      shot(`${tag}-1-profile-editor.png`);
      await panel.click(button('Save profile'));
      await until('profile saved', async () => (await state()).profiles.some(p => p.name === flow.name && p.fields.length === 3 && p.rules.length === 3));
      return `profile "${flow.name}" saved from the sample: 3 mapped fields, 3 assertions (type, required, compare vs GET ${flow.counterpart})`;
    });

    await step(`${tag}.2 select the profile (no reload), Start, run the flow, see verdicts`, async () => {
      await view('Timeline');
      await selectLabel('Capture profile', flow.name);
      assert.match(await panel.eval(`document.querySelector('[data-testid=mode]').innerText`),
        new RegExp(`^Validating: profile ${flow.name} · 3 assertions · matches GET [^ ]+${flow.pattern ?? flow.normalized}$`));
      await panel.click(button('Start'));
      await until('Recording', async () => /Recording/.test(await status()));
      const before = wasEvents();
      await pageButton('#fx-run');
      const active = wasEvents() - before;
      await until('requests captured', async () => (await state()).events.filter(e => e.kind === 'network').length >= active);
      await sleep(1500);
      const data = await state();
      const session = data.session.sessionId;
      const events = data.events.filter(e => e.kind === 'network' && e.sessionId === session);
      ruleIds = Object.fromEntries(data.profiles.find(p => p.name === flow.name).rules.map(r => [r.kind, r.id]));
      subjects = events.filter(e => e.route === flow.normalized);
      counterparts = events.filter(e => e.route === flow.counterpart);
      assert.equal(subjects.length, 7, '7 same-route requests');
      assert.equal(new Set(subjects.map(e => e.id)).size, 7);
      byKey = new Map(subjects.map(e => [e.body.status === 'read' ? e.body.fields[flow.link] : 5, e]));
      assert.equal(byKey.size, 7);
      const actual = await panel.eval(`Object.fromEntries([...document.querySelectorAll('.verdicts [data-request]')].map(r =>
        [r.dataset.request, [...r.querySelectorAll('[data-verdict]')].map(v => v.dataset.verdict)]))`);
      const rows = [];
      for (const [position, item] of expected.entries()) {
        const event = byKey.get(position + 1);
        assert.ok(event, 'request for ' + item.scenario);
        assert.deepEqual(actual[event.id], item.outcomes, `${item.scenario}: ${J(actual[event.id])}`);
        rows.push({ scenario: item.scenario, expected: item.outcomes, actual: actual[event.id], id: event.id });
      }
      result.rows = rows;
      for (const [name, value] of [['checked', '7 checked'], ['failed', '3 FAIL'], ['skipped', '7 skipped']]) {
        assert.equal(await panel.eval(`document.querySelector('[data-testid=${name}]').innerText`), value);
      }
      shot(`${tag}-2-verdicts.png`);
      return `7 same-route requests with 7 distinct ids; every verdict triple equals the fixture table; panel shows ${'7 checked / 3 FAIL / 7 skipped'}`;
    });

    await step(`${tag}.3 Findings: Mark Bug with a note on "wrong type", screenshot preview + Attach`, async () => {
      await view('Findings');
      const id = byKey.get(2).id;
      assert.equal(expected[1].scenario, 'wrong type');
      await until('finding card', async () => panel.eval(`!!${cardSel(id, rid('type'))}`));
      await panel.click(`${cardSel(id, rid('type'))}.querySelector('summary')`);
      const card = cardSel(id, rid('type'));
      await panel.eval(`window.__q.set(${label('What did you do? (short note)', card)}, ${J(`Opened the list, clicked save. token=${noteToken}`)})`);
      await panel.click(button('Mark as bug', card));
      await until('bug note', async () => panel.eval(`!!${card}.querySelector('[data-testid=bug-note]')`));
      await panel.click(button('Take screenshot', card));
      await until('preview', async () => panel.eval(`!!${card}.querySelector('[data-testid=shot-preview]')`), 150);
      assert.equal(await panel.eval(`${card}.querySelector('img[alt="Screenshot preview"]').naturalWidth > 0`), true);
      const mid = (await state()).extras.attachments.length;
      assert.equal(mid, 0, 'nothing stored while previewing');
      shot(`${tag}-3-preview.png`);
      await panel.click(button('Attach screenshot', card));
      await until('attached', async () => panel.eval(`!!${card}.querySelector('[data-testid=shot-attached]')`));
      const att = (await state()).extras.attachments;
      assert.equal(att.length, 1);
      shot(`${tag}-3-attached.png`);
      return `note stored masked; preview shown (0 stored), Attach stored exactly 1 (${att[0].name}, ${att[0].byteLength ?? '?'} bytes)`;
    });

    await step(`${tag}.4 Copy report points at the exact request among 7 siblings`, async () => {
      const copy = async (key, rule) => {
        const id = byKey.get(key).id;
        const card = cardSel(id, rule);
        if (!(await panel.eval(`${card}.querySelector('details').open`))) await panel.click(`${card}.querySelector('summary')`);
        const n = await panel.eval('window.__copied.length');
        await panel.click(button('Copy report', card));
        await until('copied', async () => panel.eval(`window.__copied.length > ${n}`));
        await until('copy result', async () => panel.eval(`!!${card}.querySelector('[data-testid=copy-result]')`), 100);
        const text = await panel.eval('window.__copied.at(-1)');
        copiedAll.push(text);
        return { id, text };
      };
      const field = (text, name) => text.match(new RegExp(`^- \\*\\*${name}:\\*\\* (.*)$`, 'm'))?.[1];
      const code = v => v?.match(/^`+ ?(.*?) ?`+/)?.[1];
      const a = await copy(2, rid('type'));
      copiedKey2 = a.text;
      assert.equal(code(field(a.text, 'Request id')), a.id);
      assert.equal(field(a.text, 'Verdict'), 'FAIL');
      assert.equal(code(field(a.text, 'Expected')), '"array"');
      assert.equal(code(field(a.text, 'Actual')), '"string"');
      assert.match(a.text, /^> Opened the list, clicked save\. token=\[REDACTED\]$/m);
      assert.ok(field(a.text, 'Screenshot'), 'screenshot line');
      for (const s of subjects.filter(e => e.id !== a.id)) assert.ok(!a.text.includes(s.id), 'sibling id in report');
      shot(`${tag}-4-copied.png`);
      const b = await copy(7, rid('compare'));
      copiedKey7 = b.text;
      const partner = counterparts.find(e => e.body.fields[flow.otherLink] === 7);
      assert.equal(code(field(b.text, 'Request id')), b.id);
      assert.equal(field(b.text, 'Verdict'), 'FAIL');
      assert.ok(field(b.text, 'Counterpart').includes(partner.id), 'counterpart id');
      assert.equal(code(field(b.text, 'Expected')), '{"relation":"eq","value":8}');
      assert.equal(code(field(b.text, 'Actual')), '12');
      for (const s of subjects.filter(e => e.id !== b.id)) assert.ok(!b.text.includes(s.id), 'sibling id in comparison report');
      writeFileSync(path.join(evidence, `${tag}-report-wrong-type.md`), a.text);
      writeFileSync(path.join(evidence, `${tag}-report-comparison.md`), b.text);
      return `wrong-type report names request ${a.id.slice(0, 24)}... (FAIL, expected "array", actual "string", masked note, screenshot line, 0 of 6 sibling ids); comparison report names ${b.id.slice(0, 24)}... with counterpart ${partner.id.slice(0, 24)}... (expected value 8, actual 12)`;
    });

    await step(`${tag}.5 Stop adds nothing; a request after Stop is not recorded`, async () => {
      await panel.click(button('Stop recording'));
      await until('Ended', async () => /Ended/.test(await status()));
      const before = (await state()).events;
      await pageButton('#fx-after');
      await sleep(1500);
      const after = (await state()).events;
      assert.equal(fixture.requests.filter(r => r.flow === flow.name && r.phase === 'after-stop').length, 1, 'after-stop request reached the server');
      assert.equal(after.length, before.length, 'event count changed after Stop');
      assert.deepEqual(after.map(e => e.id), before.map(e => e.id));
      shot(`${tag}-5-stopped.png`);
      return `${before.length} events before and after the post-Stop request; fixture server saw that request (1), the store added 0`;
    });
    result.done = true;
  }

  await step('X no fake token in IndexedDB or copied reports', async () => {
    const now = await state();
    const { extras, ...rest } = now;
    const everything = J({ ...rest, annotations: extras.annotations, attachmentNames: extras.attachments.map(a => a.name) });
    const reports = copiedAll.join('\n');
    const hits = markers.filter(m => everything.includes(m) || reports.includes(m));
    assert.deepEqual(hits, []);
    return `${markers.length} markers (2 fixture response tokens, 1 typed into notes) x IndexedDB + ${copiedAll.length} copied reports: 0 hits`;
  });
  await step('Y profile switch needed no rebuild/reload', async () => {
    const hashAfter = distHash();
    assert.equal(hashAfter, hashBefore, 'dist changed during the run');
    return `dist/ hash unchanged after the run (${hashAfter}); both profiles present: ${(await state()).profiles.map(p => p.name).join(', ')}`;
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
for (const result of flowResults) {
  if (!result.rows) continue;
  lines.push('', `### Flow ${result.tag} verdicts, expected vs actual [type, required, compare]`, '',
    '| # | Scenario | Expected | Actual | Match |', '|---|---|---|---|---|');
  result.rows.forEach((r, i) => lines.push(`| ${i + 1} | ${r.scenario} | ${r.expected.join(', ')} | ${r.actual.join(', ')} | ${J(r.expected) === J(r.actual) ? 'yes' : 'NO'} |`));
}
lines.push('', failures.length ? `RESULT: ${failures.length} failure(s)` : 'RESULT: all steps passed (agent self-check only; UAT PENDING (Tao))');
const report = lines.join('\n') + '\n';
for (const marker of markers) assert.ok(!report.includes(marker), 'marker in report');
writeFileSync(path.join(evidence, 'agent-run.md'), report);
console.log(report);
if (failures.length) { console.error('Agent run failed'); process.exit(1); }
