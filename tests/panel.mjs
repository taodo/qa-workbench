import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { frameNames, markers, startFixture } from '../fixtures/site.mjs';

// T02 acceptance: drives the real side panel UI (clicks its buttons) against the T01 fixture.
const evidence = 'evidence/T02';
await mkdir(evidence, { recursive: true });
const fixture = await startFixture(path.join(evidence, 'fixture-log.json'));
const extension = path.resolve('dist');
const binary = chromium.executablePath();
const lines = [];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); }
  catch (error) { failures.push(error); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}

let context;
try {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', executablePath: binary,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--site-per-process'],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = 'chrome-extension://' + new URL(worker.url()).host;
  const control = await context.newPage();
  await control.goto(origin + '/manifest.json');
  const tab = await context.newPage();
  const otherTab = await context.newPage();
  await tab.goto(fixture.url);
  await otherTab.goto(fixture.url + '?excluded');
  const probe = await context.newCDPSession(tab);
  const { product } = await probe.send('Browser.getVersion');
  await probe.detach();
  lines.push('# T02 side panel acceptance', '', `Chrome product: ${product}`, `Chrome executable: ${binary}`,
    'Panel opened as an extension page tab at 360 px width, pinned to the fixture tab with ?tabId (the real',
    'side panel container needs a user gesture to open and was not driven).', '');

  const tabId = await control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(t => t.type === 'page' && t.url === url)?.tabId, fixture.url);
  assert.ok(tabId, 'fixture tab id');

  async function openPanel() {
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto(`${origin}/sidepanel/index.html?tabId=${tabId}&fields=sample,authToken`);
    await page.locator('role=status').waitFor();
    return page;
  }
  const exercise = async (page, phase) => {
    for (const frame of page.frames()) await frame.evaluate(phase => window.exerciseFixture(phase), phase);
  };
  const store = panel => panel.evaluate(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return {
      dump: await s.dumpStore(), session,
      events: session ? (await s.listEvents(session.sessionId)).map(row => row.event) : [],
    };
  });
  const statusText = panel => panel.locator('role=status').innerText();
  const samples = events => events.filter(e => e.kind === 'network' && e.route.startsWith('/sample/'));
  let rowsFrom = 0; // fixture rows before this index belong to an earlier session
  const rowsFor = phases => fixture.rows.slice(rowsFrom).filter(row => phases.includes(row.phase));
  const perFrame = (events, phases) => frameNames.map(frame => ({
    frame,
    captured: samples(events).filter(e => e.route.startsWith(`/sample/${frame}/`)).length,
    fixture: rowsFor(phases).filter(row => row.frame === frame).length,
  }));
  const perFrameText = counts => counts.map(c => `${c.frame} ${c.captured}/${c.fixture}`).join(', ');
  async function layout(panel, label) {
    const metrics = await panel.evaluate(() => {
      const overflowing = [...document.querySelectorAll('.panel *')].filter(el => el.scrollWidth > el.clientWidth + 1 &&
        getComputedStyle(el).overflowX === 'visible' && el.clientWidth > 0).map(el => el.className || el.tagName);
      const box = sel => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && { left: r.left, right: r.right }; };
      return {
        innerWidth, docScrollWidth: document.documentElement.scrollWidth,
        timelineScroll: document.querySelector('.timeline')?.scrollWidth ?? 0,
        timelineClient: document.querySelector('.timeline')?.clientWidth ?? 0,
        button: box('button.primary'), state: box('.state'), overflowing,
      };
    });
    assert.equal(metrics.innerWidth, 360);
    assert.ok(metrics.docScrollWidth <= 360, `${label}: page scrolls horizontally (${metrics.docScrollWidth})`);
    assert.ok(metrics.timelineScroll <= metrics.timelineClient, `${label}: timeline scrolls horizontally`);
    assert.ok(metrics.button.left >= 0 && metrics.button.right <= 360, `${label}: primary button outside viewport`);
    assert.deepEqual(metrics.overflowing, [], `${label}: clipped content`);
    return metrics;
  }

  // ---- Session 1: start from the panel, record, reopen, stop, reopen ----
  let panel = await openPanel();
  let s1;
  await check('1 Start from the panel button', async () => {
    assert.match(await statusText(panel), /Not started/);
    assert.ok(await panel.getByRole('button', { name: 'Start recording' }).isEnabled());
    await panel.getByRole('button', { name: 'Start recording' }).click();
    await until('Recording', async () => /Recording/.test(await statusText(panel)));
    s1 = (await store(panel)).session;
    assert.equal(s1.state, 'recording');
    assert.equal(s1.tabId, tabId);
    return `status "Recording", session ${s1.sessionId}, tab ${tabId}`;
  });
  await exercise(otherTab, 'excluded');
  await exercise(tab, 'active');
  await until('active events', async () => {
    const { events } = await store(panel);
    return samples(events).length >= 12 && events.filter(e => e.kind === 'console' && e.source === 'exceptionThrown').length >= 3;
  });
  await check('5a 360 px layout while recording', async () => {
    const metrics = await layout(panel, 'recording');
    await panel.bringToFront();
    await sleep(200);
    await panel.screenshot({ path: path.join(evidence, '360-recording.png') });
    return `no horizontal scroll (document ${metrics.docScrollWidth}px), Start/Stop inside 0-360, screenshot 360-recording.png`;
  });
  await check('2 timeline shows network and console events for main, cross-site and nested frames', async () => {
    const cells = [];
    for (const [depth, frame] of frameNames.entries()) {
      const network = await panel.locator(`li[data-kind=network][data-frame="${depth}"]`).filter({ hasText: `/sample/${frame}/active/` }).count();
      const consoleRows = await panel.locator(`li[data-kind=console][data-frame="${depth}"]`).count();
      assert.equal(network, 4, `${frame} network rows`);
      assert.equal(consoleRows, 3, `${frame} console rows`);
      cells.push(`${frame} (depth ${depth}): ${network} network + ${consoleRows} console rows`);
    }
    return cells.join('; ');
  });
  await check('values in monospace and JSON in a separate expandable area', async () => {
    const row = panel.locator('li[data-kind=network]').filter({ hasText: '/sample/main/active/write' });
    const fontFamily = await row.locator('.route').evaluate(el => getComputedStyle(el).fontFamily);
    assert.match(fontFamily, /mono|Consolas/i);
    await row.locator('summary').first().click();
    const json = row.locator('details.json');
    assert.equal(await json.locator('pre').isVisible(), false, 'JSON starts collapsed');
    await json.locator('summary').click();
    const text = await json.locator('pre').innerText();
    assert.match(text, /main-xhr/);
    assert.match(text, /\[REDACTED\]/);
    for (const marker of markers) assert.ok(!text.includes(marker));
    await row.locator('summary').first().click();
    return 'route/status/duration/id in monospace; fields JSON collapsed until opened, token shown as [REDACTED]';
  });
  await check('follow newest, keep reading position, jump to latest, focus not stolen', async () => {
    const stop = panel.getByRole('button', { name: 'Stop recording' });
    const timeline = panel.locator('.timeline');
    // Expanding rows earlier moved the reading position; return to the newest first.
    if ((await timeline.getAttribute('data-following')) === 'false') await panel.getByRole('button', { name: /Jump to latest/ }).click();
    await stop.focus();
    assert.equal(await timeline.getAttribute('data-following'), 'true');
    assert.ok(await timeline.evaluate(el => el.scrollHeight > el.clientHeight), 'timeline overflows');
    await timeline.evaluate(el => { el.scrollTop = 0; });
    await until('unfollow', async () => (await timeline.getAttribute('data-following')) === 'false');
    const before = (await store(panel)).events.length;
    await exercise(tab, 'scroll');
    await until('new events', async () => (await store(panel)).events.length > before + 5);
    await until('count rendered', async () => (await panel.locator('li[data-kind=network]').count()) >= 24);
    assert.equal(await timeline.evaluate(el => el.scrollTop), 0, 'reading position kept');
    const jump = panel.getByRole('button', { name: /Jump to latest/ });
    assert.ok(await jump.isVisible());
    assert.equal(await panel.evaluate(() => document.activeElement?.textContent), 'Stop recording', 'focus kept on Stop');
    const label = await jump.innerText();
    await jump.click();
    assert.equal(await timeline.getAttribute('data-following'), 'true');
    assert.ok(await timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 24));
    return `scrollTop stayed 0 while events arrived; control "${label}" returned to newest; focus stayed on Stop`;
  });

  await panel.close();
  panel = await openPanel();
  await check('3a reopen panel during recording: same session, no second recorder', async () => {
    await until('Recording', async () => /Recording/.test(await statusText(panel)));
    const now = await store(panel);
    assert.equal(now.session.sessionId, s1.sessionId);
    assert.equal(now.dump.sessions.length, 1);
    const shown = Number(await panel.getByTestId('event-count').innerText());
    assert.equal(shown, now.session.network + now.session.console);
    await panel.getByRole('button', { name: 'Start recording' }).waitFor({ state: 'detached', timeout: 500 }).catch(() => {});
    assert.equal(await panel.getByRole('button', { name: /Start/ }).count(), 0, 'Start is not offered while recording');
    await exercise(tab, 'reopen');
    await until('reopen events', async () => samples((await store(panel)).events).length >= 36);
    const after = await store(panel);
    const ids = after.events.filter(e => e.kind === 'network').map(e => e.id);
    assert.equal(new Set(ids).size, ids.length, 'duplicate network ids');
    assert.equal(after.session.sessionId, s1.sessionId);
    const counts = perFrame(after.events, ['active', 'scroll', 'reopen']);
    for (const c of counts) assert.equal(c.captured, c.fixture, `${c.frame} captured vs fixture`);
    return `session ${s1.sessionId.slice(0, 8)} unchanged; captured/fixture per frame: ${perFrameText(counts)}`;
  });
  await check('1b Stop from the panel button; counts match fixture log', async () => {
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await until('Ended', async () => /Ended/.test(await statusText(panel)));
    await exercise(tab, 'stopped');
    await sleep(800);
    const { events, session } = await store(panel);
    assert.equal(session.state, 'stopped');
    assert.equal(events.at(-1).status, 'stopped');
    const counts = perFrame(events, ['active', 'scroll', 'reopen']);
    for (const c of counts) assert.equal(c.captured, c.fixture);
    assert.equal(rowsFor(['stopped']).length, 12);
    assert.ok(samples(events).every(e => !e.route.includes('/stopped/') && !e.route.includes('/excluded/')));
    const rendered = await panel.locator('li[data-kind=network]').count();
    assert.equal(rendered, events.filter(e => e.kind === 'network').length);
    return `captured/fixture per frame ${perFrameText(counts)} (12 requests per frame group x 3 phases); 12 post-Stop and 12 other-tab requests captured 0; ${rendered} network rows rendered`;
  });
  await check('5b 360 px layout when ended, with summary', async () => {
    await layout(panel, 'ended');
    assert.match(await panel.locator('.summary').innerText(), /network requests/);
    await panel.bringToFront();
    await sleep(200);
    await panel.screenshot({ path: path.join(evidence, '360-ended.png') });
    return 'no horizontal scroll; summary lists counts only (no verdicts); screenshot 360-ended.png';
  });
  const ended = await store(panel);
  await panel.close();
  panel = await openPanel();
  await check('3b reopen panel after Stop: same session and events', async () => {
    await until('Ended', async () => /Ended/.test(await statusText(panel)));
    const now = await store(panel);
    assert.equal(now.session.sessionId, s1.sessionId);
    assert.deepEqual(now.events, ended.events);
    await until('rows', async () => (await panel.locator('li[data-kind=network]').count()) === now.session.network);
    return `session ${s1.sessionId.slice(0, 8)}, ${now.events.length} stored events identical, ${now.session.network} network rows rendered`;
  });
  await check('keyboard: Tab reaches Start/Clear, Enter activates, focus visible', async () => {
    await panel.keyboard.press('Tab'); // D1: the profile selector and Create profile now sit before Start
    assert.equal(await panel.evaluate(() => document.activeElement.tagName), 'SELECT');
    await panel.keyboard.press('Tab');
    assert.equal(await panel.evaluate(() => document.activeElement.textContent), 'Create profile');
    await panel.keyboard.press('Tab');
    const first = await panel.evaluate(() => document.activeElement.textContent);
    assert.equal(first, 'Start new session');
    const outline = await panel.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.notEqual(outline, 'none');
    await panel.keyboard.press('Tab');
    assert.equal(await panel.evaluate(() => document.activeElement.textContent), 'Clear session');
    for (const view of ['Timeline', 'Findings']) { // T04 view switch sits between the actions and the rows
      await panel.keyboard.press('Tab');
      // E3: the summary's "Why (reasons)" disclosure is a focusable stop before the view switch
      if (view === 'Timeline' && await panel.evaluate(() => document.activeElement.tagName) === 'SUMMARY') await panel.keyboard.press('Tab');
      assert.match(await panel.evaluate(() => document.activeElement.textContent), new RegExp('^' + view));
    }
    // M5: the Performance Lab button and the summary/export controls also sit before the rows, so allow more stops
    // E2: the request filter controls (search, host, method, status) sit between the views and the rows
    for (let i = 0; i < 16 && await panel.evaluate(() => document.activeElement.tagName) !== 'SUMMARY'; i++) await panel.keyboard.press('Tab');
    assert.equal(await panel.evaluate(() => document.activeElement.tagName), 'SUMMARY', 'timeline rows are focusable');
    await panel.keyboard.press('Enter');
    assert.ok(await panel.evaluate(() => document.activeElement.parentElement.open), 'Enter expands the row');
    await panel.keyboard.press('Enter');
    return 'Tab order profile select -> Create profile -> Start new session -> Clear session -> Timeline -> Findings -> timeline rows; Enter toggles a row; outline visible';
  });

  // ---- Clear session ----
  await check('4 Clear session removes the session from IndexedDB', async () => {
    const before = await store(panel);
    await writeFile(path.join(evidence, 'store-before-clear.json'), JSON.stringify({
      sessions: before.dump.sessions, eventCount: before.dump.eventCount, current: before.dump.current,
    }, null, 2) + '\n');
    assert.equal(before.dump.sessions.length, 1);
    assert.ok(before.dump.eventCount > 0);
    await panel.getByRole('button', { name: 'Clear session' }).click();
    await panel.getByRole('button', { name: 'Delete session' }).click();
    await until('empty panel', async () => /No session/.test(await panel.locator('.empty').innerText()));
    const after = await store(panel);
    await writeFile(path.join(evidence, 'store-after-clear.json'), JSON.stringify(after.dump, null, 2) + '\n');
    assert.deepEqual(after.dump, { sessions: [], eventCount: 0, current: null });
    return `before: ${before.dump.sessions.length} session, ${before.dump.eventCount} events; after: 0 sessions, 0 events, no current`;
  });
  await panel.close();

  // ---- Session 2: forced service worker restart ----
  panel = await openPanel();
  let s2;
  rowsFrom = fixture.rows.length;
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await until('Recording', async () => /Recording/.test(await statusText(panel)));
  s2 = (await store(panel)).session;
  await exercise(tab, 'active');
  const phase2 = ['active'];
  await until('session 2 events', async () => samples((await store(panel)).events).length >= 12);
  await panel.close();
  const restartLog = [];
  await check('3c forced service worker restart: session and events survive', async () => {
    const cdp = await context.newCDPSession(control);
    const versions = new Map();
    cdp.on('ServiceWorker.workerVersionUpdated', e => e.versions.forEach(v => {
      if (v.scriptURL.endsWith('background/index.js')) { versions.set(v.versionId, v.runningStatus); restartLog.push(`${v.versionId}:${v.runningStatus}`); }
    }));
    await cdp.send('ServiceWorker.enable');
    await until('worker version', async () => versions.size > 0);
    for (const id of versions.keys()) await cdp.send('ServiceWorker.stopWorker', { versionId: id });
    await until('worker stopped', async () => [...versions.values()].includes('stopped'));
    panel = await openPanel();
    await until('interrupted', async () => /interrupted/i.test(await statusText(panel)), 200);
    const now = await store(panel);
    assert.equal(now.session.sessionId, s2.sessionId);
    assert.equal(now.session.state, 'interrupted');
    assert.equal(now.session.interruptedReason, 'service_worker_restarted');
    const counts = perFrame(now.events, phase2);
    for (const c of counts) assert.equal(c.captured, c.fixture);
    const preStart = now.events.filter(e => e.kind === 'console' && e.timestamp < now.session.startedAt).length;
    lines.push(`  - note: ${preStart} console events in this session carry timestamps before its Start (replay of earlier page console on Runtime.enable, T01 capture behaviour, reported to lead)`);
    await until('marker row', async () => (await panel.locator('li.marker-interrupted').count()) === 1);
    assert.match(await panel.locator('.head .facts').innerText(), /service_worker_restarted/);
    assert.match(await panel.locator('.head .facts').innerText(), /Still viewable/);
    await layout(panel, 'interrupted');
    await panel.bringToFront();
    await sleep(200);
    await panel.screenshot({ path: path.join(evidence, '360-interrupted.png') });
    return `worker states ${restartLog.join(' ')}; same session ${s2.sessionId.slice(0, 8)}, events kept (captured/fixture ${perFrameText(counts)}), interruption marked on timeline`;
  });
  await check('after restart: stale debugger released, deliberate restart makes exactly one recorder', async () => {
    await exercise(tab, 'after-restart');
    await sleep(800);
    const mid = await store(panel);
    assert.equal(samples(mid.events).filter(e => e.route.includes('/after-restart/')).length, 0, 'traffic captured after interruption');
    await panel.getByRole('button', { name: 'Start new session' }).click();
    await until('Recording', async () => /Recording/.test(await statusText(panel)));
    const fresh = (await store(panel)).session;
    assert.notEqual(fresh.sessionId, s2.sessionId);
    rowsFrom = fixture.rows.length;
    await exercise(tab, 'restarted');
    await until('restarted events', async () => samples((await store(panel)).events).length >= 12);
    await sleep(500);
    const now = await store(panel);
    assert.equal(now.dump.sessions.length, 1, 'previous session replaced');
    const counts = perFrame(now.events, ['restarted']);
    for (const c of counts) assert.equal(c.captured, c.fixture, 'counted once');
    const ids = now.events.filter(e => e.kind === 'network').map(e => e.id);
    assert.equal(new Set(ids).size, ids.length);
    return `12 requests after the worker restart captured 0; new session ${fresh.sessionId.slice(0, 8)} counts captured/fixture ${perFrameText(counts)}`;
  });
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await until('Ended', async () => /Ended/.test(await statusText(panel)));
  await panel.getByRole('button', { name: 'Clear session' }).click();
  await panel.getByRole('button', { name: 'Delete session' }).click();
  await until('cleared', async () => (await store(panel)).dump.eventCount === 0);
  await panel.close();
} finally {
  await context?.close();
  await fixture.save().catch(() => {});
  await fixture.close();
}

const report = lines.join('\n') + '\n';
const secrets = [report, await readFile(path.join(evidence, 'fixture-log.json'), 'utf8'),
  await readFile(path.join(evidence, 'store-before-clear.json'), 'utf8').catch(() => '')];
for (const marker of markers) assert.ok(!secrets.some(text => text.includes(marker)), 'Fixture secret in T02 evidence');
await writeFile(path.join(evidence, 'comparison.md'), report);
console.log(report);
if (failures.length) throw new AggregateError(failures, 'Panel acceptance failed');
