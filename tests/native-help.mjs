import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { Cdp, makeUi, sleep, until } from './native/help-lib.mjs';

// M5-H in a REAL Chrome with the REAL side panel (production dist, no host grant, real permission prompt).
// Opening the guide from API Workspace and from Performance Lab must leave recording, the recorded tab, the Timeline filter,
// the open Workspace draft and the Performance scenario exactly as they were, and closing it must return to the previous tab.
const evidence = 'evidence/M5/help/ui';
mkdirSync(evidence, { recursive: true });
const PORT = 9343;
const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-help-'));
const lines = ['# M5-H native check (real Chrome, real side panel, real permission prompt)', ''];
const failures = [];
const facts = {};
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const ui = makeUi(chrome.pid);
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const helpTargets = async () => (await targets()).filter(t => t.type === 'page' && t.url.includes('/help/index.html'));
let browser, panel, help;
/** The panel's CDP screenshot (the side panel itself, no browser chrome around it). */
const panelShot = async name => { const { data } = await panel.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(evidence, name), Buffer.from(data, 'base64')); };
const helpShot = async name => { const { data } = await help.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(evidence, name), Buffer.from(data, 'base64')); };
const state = () => panel.eval(`(() => {
  const q = s => document.querySelector(s);
  return {
    recording: /Recording/.test(q('[role=status]')?.innerText ?? ''),
    sessionTab: q('[data-testid=session-tab]')?.innerText ?? null,
    rows: document.querySelectorAll('li[data-kind=network]').length,
    events: q('[data-testid=event-count]')?.innerText ?? null,
    chips: (q('[data-testid=active-filters]')?.innerText ?? '').replace(/\\s+/g, ' '),
    visible: q('[data-testid=visible-count]')?.innerText ?? null,
    tabNote: (q('[data-testid=tab-context-note]')?.innerText ?? '').replace(/\\s+/g, ' '),
    mode: q('[data-testid=mode]')?.innerText ?? null,
  }; })()`);
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${facts.chrome}`, `Production manifest: no host_permissions. Fixtures: ${fixture.urls.join(' , ')} (synthetic data).`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const tab = (await browser.contexts()[0].pages())[0];
  const flow = apiFlows[0];
  await tab.goto(fixture.urls[0]); await tab.bringToFront();
  const call = async name => { await tab.locator(`[data-case="${name}"]`).click(); await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent)); };
  const activeUrl = () => panel.eval(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(t => t[0]?.url ?? null)`);

  await step('0 open the native panel; Start recording on Flow D; capture the list and a 404', async () => {
    ui('action');
    const target = await until('panel target', async () => (await targets()).find(t => t.url.includes('/sidepanel/index.html')));
    panel = await Cdp.connect(target.webSocketDebuggerUrl);
    await panel.send('Runtime.enable'); await panel.send('Page.enable'); await panel.send('DOM.enable');
    await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
    facts.panel = await panel.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
    assert.equal(await panel.count('[data-testid^=help-]'), 1, 'one header "How to use" button before recording');
    assert.equal(await panel.eval(`document.querySelector('nav.views [data-testid^=help-]').dataset.testid`), 'help-getting-started');
    await panel.clickText('Start recording');
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
    await tab.reload();
    await call('list'); await call('missing'); await call('error');
    await until('rows', async () => (await panel.count('li[data-kind=network]')) >= 4);
    return `native side panel ${facts.panel.w}x${facts.panel.h} CSS px (dpr ${facts.panel.dpr}); recording; list, 404 and 500 captured`;
  });

  await step('1 Performance scenario configured (name, base URL, 7 users, ramp-up 3 s, duration 20 s, p95 900 ms, error rate 2 %)', async () => {
    await panel.clickSel('[data-testid=nav-perf]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    await panel.fill('[data-testid=scn-name]', 'Help guide scenario');
    await panel.fill('[data-testid=scn-base]', fixture.urls[0].replace(/\/$/, ''));
    await panel.fill('[data-testid=wl-vus]', '7'); await panel.fill('[data-testid=wl-ramp]', '3'); await panel.fill('[data-testid=wl-duration]', '20');
    await panel.fill('[data-testid=th-p95]', '900'); await panel.fill('[data-testid=th-err]', '2');
    await panel.clickSel('[data-testid=pick-tab-captured]');
    await panel.clickSel('[data-testid=pick-captured-add]', 0);
    await until('step added', async () => panel.count('[data-testid=step]'));
    await until('autosaved', async () => /saved in this browser/.test(await panel.text('[data-testid=scn-note]')));
    facts.scenario = await scenario();
    return JSON.stringify(facts.scenario);
  });
  async function scenario() {
    return panel.eval(`(() => { const v = id => document.querySelector('[data-testid=' + id + ']')?.value; return { name: v('scn-name'), base: v('scn-base'), vus: v('wl-vus'), ramp: v('wl-ramp'), duration: v('wl-duration'), p95: v('th-p95'), err: v('th-err'), steps: document.querySelectorAll('[data-testid=step]').length }; })()`);
  }

  await step('2 Timeline filter set (search "inventory" + Method GET)', async () => {
    await panel.clickText('Timeline');
    await panel.fill('.filter-bar input[type=search]', 'inventory');
    await panel.setSelect('.filter-selects label:nth-child(2) select', 'GET');
    await until('filter chips', async () => panel.count('[data-testid=active-filters]'));
    facts.before = await state();
    assert.ok(/inventory/.test(facts.before.chips) && /GET/.test(facts.before.chips), facts.before.chips);
    return `${facts.before.chips} (${facts.before.visible} shown)`;
  });

  await step('3 open the list request in API Workspace, authorize (real Chrome prompt), change limit 1 → 2, type the masked values', async () => {
    await until('list row visible', async () => panel.eval(`[...document.querySelectorAll('li[data-kind=network] .route')].some(e => e.textContent === ${JSON.stringify(flow.list)})`));
    await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.querySelector('.route')?.textContent === ${JSON.stringify(flow.list)}`);
    await until('open button', async () => panel.count('[data-testid=ws-open]'));
    await panel.clickSel('[data-testid=ws-open]');
    await until('authorize', async () => panel.count('[data-testid=authorize]'));
    await panel.clickSel('[data-testid=authorize]');
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'permission prompt not reachable:\n' + dump.slice(0, 500));
    ui('click', ['-Name', allow]);
    await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
    const rowIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === 'limit')`);
    await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '2', rowIndex);
    for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) {
      await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
    }
    await until('changes', async () => panel.count('[data-testid=changes-list]'));
    facts.draftBefore = await draft();
    assert.equal(facts.draftBefore.limit, '2'); assert.deepEqual(facts.draftBefore.changes, ['Query limit: 1 → 2']);
    assert.ok(facts.draftBefore.maskedFilled >= 2);
    return `prompt "${allow}"; draft: ${JSON.stringify({ ...facts.draftBefore, maskedFilled: `${facts.draftBefore.maskedFilled} password fields filled` })}`;
  });
  async function draft() {
    return panel.eval(`(() => { const rows = [...document.querySelectorAll('[data-testid=rows-query] .ws-row')];
      const limit = rows.find(r => r.querySelector('input').value === 'limit')?.querySelectorAll('input')[1]?.value ?? null;
      const masked = [...document.querySelectorAll('[data-testid^=placeholder-]')];
      return { limit, changes: [...document.querySelectorAll('[data-testid=changes-list] li')].map(li => li.textContent),
        maskedFilled: masked.filter(i => i.value === ${JSON.stringify(fixtureSecrets.replay)} && i.type === 'password').length, masked: masked.length,
        origin: document.querySelector('[data-testid=origin-line]')?.innerText ?? null, button: document.querySelector('[data-testid=send-button]')?.innerText ?? null }; })()`);
  }
  const openFrom = async (selector, expectHash) => {
    const before = (await helpTargets()).length;
    await panel.clickSel(selector);
    const target = await until(`help tab ${expectHash}`, async () => (await helpTargets()).find(t => t.url.endsWith('#' + expectHash)));
    if (help) help.ws.close();
    help = await Cdp.connect(target.webSocketDebuggerUrl);
    await help.send('Runtime.enable'); await help.send('Page.enable');
    await until('section visible', async () => (await help.eval(`document.querySelector('.guide-section.on')?.id`)) === expectHash);
    return { before, after: (await helpTargets()).length, url: target.url };
  };
  const closeHelp = async () => {
    await help.eval(`document.getElementById('close-guide').getBoundingClientRect().toJSON()`).then(async box => help.clickAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 }));
    await until('help closed', async () => (await helpTargets()).length === 0);
    help.ws.close(); help = null;
  };

  await step('4 API Workspace "How to use API Workspace" → guide tab on #api-workspace; recording stays on the recorded tab; panel unchanged', async () => {
    // the Workspace view must be showing (clicking the nav keeps the open draft: it is still mounted here)
    assert.ok(await panel.count('.view-head [data-testid=help-api-workspace]'), 'Workspace entry present');
    const pre = await state();
    const opened = await openFrom('.view-head [data-testid=help-api-workspace]', 'api-workspace');
    assert.equal(opened.after, opened.before + 1, 'exactly one new guide tab');
    await sleep(900);
    const during = await state();
    facts.during = during;
    assert.ok(during.recording, 'still recording');
    assert.equal(during.sessionTab, pre.sessionTab, 'recorded tab unchanged');
    assert.match(during.tabNote, /Currently viewing: .*Recording remains attached to the original tab\./);
    assert.equal(during.rows, pre.rows, 'no row came from the guide');
    assert.equal(during.events, pre.events, 'no new event while the guide opened');
    // browse the guide: still no events
    await help.eval(`document.querySelector('.help-nav a[href="#performance-lab"]').click()`); await sleep(500);
    await help.eval(`location.hash = '#api-workspace'`); await sleep(500);
    const hosts = await panel.eval(`[...new Set([...document.querySelectorAll('li[data-kind=network] dd.mono')].map(e => e.textContent))].length`);
    const after = await state();
    assert.equal(after.rows, pre.rows); assert.equal(after.events, pre.events);
    assert.match(await activeUrl(), /help\/index\.html#/, 'the guide is the active tab, the recorded tab is in the background');
    const d = await draft();
    assert.deepEqual(d, facts.draftBefore, 'draft intact while the guide is open');
    await panelShot('native-help-1-workspace-entry-panel.png'); await helpShot('native-help-2-guide-api-workspace.png');
    return `new guide tab ${opened.url.split('/').slice(-2).join('/')}; tab line: "${during.tabNote}"; session tab ${during.sessionTab}; rows ${pre.rows} → ${after.rows}, events ${pre.events} → ${after.events} (browsing the guide adds none); draft intact (limit=${d.limit}, ${d.maskedFilled}/${d.masked} masked fields)`;
  });

  await step('5 close the guide (Close guide): back on the recorded tab; panel unchanged; Workspace draft intact; recording continues (new request)', async () => {
    await closeHelp();
    await until('recorded tab active again', async () => (await activeUrl()) === fixture.urls[0]);
    await until('tab line', async () => /You are viewing the recorded tab/.test((await state()).tabNote));
    const d = await draft();
    assert.deepEqual(d, facts.draftBefore, 'draft intact after closing');
    const before = await state();
    await call('missing'); await call('missing');
    await until('new request', async () => (await state()).rows >= before.rows + 2);
    const after = await state();
    assert.ok(after.recording);
    assert.equal(after.sessionTab, before.sessionTab);
    await panelShot('native-help-3-after-close-workspace-draft.png');
    return `recorded tab active again (chrome.tabs); tab line "${after.tabNote}"; draft limit=${d.limit}, "${d.changes[0]}", ${d.maskedFilled}/${d.masked} masked fields still filled, origin "${d.origin}"; rows ${before.rows} → ${after.rows}; still recording`;
  });

  await step('6 Timeline filter survives the guide round trip (set before the Workspace draft)', async () => {
    await panel.clickText('Timeline');
    const s = await state();
    assert.equal(s.chips, facts.before.chips); assert.match(s.chips, /inventory/); assert.match(s.chips, /GET/);
    return `${s.chips}; ${s.visible} requests shown (before the guide: "${facts.before.chips}", ${facts.before.visible})`;
  });

  await step('7 documented limitation: leaving the Workspace view inside the panel reloads the request and drops unsaved edits (unchanged behaviour); the guide round trips above did not', async () => {
    await panel.clickText('API Workspace');
    await until('draft reloaded', async () => panel.count('[data-testid=draft]'));
    const d = await draft();
    facts.viewSwitch = d;
    assert.equal(d.limit, '1', 'limit is back to the captured value');
    assert.equal(d.maskedFilled, 0, 'typed masked values are gone');
    assert.deepEqual(d.changes, []);
    return `Timeline → API Workspace re-opens the same request with a fresh draft: limit=${d.limit}, typed masked fields filled ${d.maskedFilled}/${d.masked}, no changes listed`;
  });

  await step('8 Performance Lab "How to use Performance Lab" → guide tab on #performance-lab; scenario intact', async () => {
    await panel.clickSel('[data-testid=nav-perf]');
    await until('lab', async () => panel.count('[data-testid=perf-lab]'));
    const sc = await scenario();
    assert.deepEqual(sc, facts.scenario, 'scenario survives leaving the Lab view (autosaved)');
    const pre = await state();
    const opened = await openFrom('.view-head [data-testid=help-performance-lab]', 'performance-lab');
    assert.equal(opened.after, 1, 'exactly one guide tab');
    await sleep(900);
    const during = await state();
    assert.ok(during.recording && during.sessionTab === pre.sessionTab && during.rows === pre.rows && during.events === pre.events);
    assert.match(during.tabNote, /Currently viewing: .*Recording remains attached to the original tab\./);
    assert.deepEqual(await scenario(), facts.scenario);
    await panelShot('native-help-4-perf-entry-panel.png'); await helpShot('native-help-5-guide-performance-lab.png');
    await closeHelp();
    await until('recorded tab active', async () => (await activeUrl()) === fixture.urls[0]);
    assert.deepEqual(await scenario(), facts.scenario, 'scenario intact after closing');
    await panelShot('native-help-6-after-close-scenario.png');
    return `guide on #performance-lab; tab line "${during.tabNote}"; scenario intact before, during and after: ${JSON.stringify(facts.scenario)}`;
  });

  await step('9 recording kept the whole time; the header button opens the guide for the current view; reopening reuses one tab', async () => {
    const s = await state();
    assert.ok(s.recording);
    const a = await openFrom('nav.views [data-testid^=help-]', 'performance-lab');
    // from a view that is open: header button is view-aware; now go to Timeline and use it again: must move the SAME tab
    await panel.clickText('Timeline');
    await panel.clickSel('nav.views [data-testid^=help-]');
    await until('same tab, new section', async () => { const t = await helpTargets(); return t.length === 1 && t[0].url.endsWith('#live-capture'); });
    await closeHelp();
    await until('recorded tab active', async () => (await activeUrl()) === fixture.urls[0]);
    const filter = await state();
    assert.equal(filter.chips, facts.before.chips); assert.ok(filter.recording);
    return `Performance Lab → #performance-lab, Timeline → same tab moved to #live-capture (guides open: 1); after closing: filter "${filter.chips}", recording ${filter.recording}`;
  });

  await step('10 Stop recording at the end', async () => {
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
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-help.md'), report);
console.log(report);
if (failures.length) { console.error('Native help check failed'); process.exit(1); }
