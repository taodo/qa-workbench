import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows } from '../fixtures/api.mjs';

// M5-UX1: Timeline Expand / Collapse at a laptop-sized side panel (400 px wide). Real extension, real capture, real fixture traffic.
// Measures how many request rows are fully visible in each state, and proves filters, the opened row, the reading position
// and live recording survive the toggle, and that the status strip with Stop stays reachable.
const evidence = 'evidence/M5/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M5-UX1 Timeline Expand / Collapse (Playwright, 400 px wide side panel, real extension)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixture = await apiFixture({ ports: [0, 0] });
const flow = apiFlows[0];
const base = fixture.urls[0];
const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-ux1-'));
const extension = path.resolve('dist');
const WIDTH = 400;
const HEIGHTS = [700, 620]; // 700: tall laptop panel; 620: 1366x768 window minus browser chrome
let context, panel, tab, control;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const shot = async name => { await panel.screenshot({ path: path.join(evidence, name) }); };
const storeCount = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return session ? (await s.listEvents(session.sessionId)).filter(r => r.event.kind === 'network').length : 0;
});
const waitStore = async n => { for (let i = 0; i < 200 && (await storeCount()) < n; i++) await sleep(100); assert.ok((await storeCount()) >= n, `store has ${n} requests`); };
const fire = (n, route = flow.list + '?limit=1', start = 0) => tab.evaluate(async ([count, r, from]) => {
  for (let i = 0; i < count; i++) await fetch(r + '&n=' + (from + i)).then(x => x.text());
}, [n, route, start]);
/** Rows fully inside both the list box and the window, best case for the reader: panel scrolled so the list is as high as it can be. */
const visibleRows = () => panel.evaluate(async () => {
  const main = document.querySelector('.panel');
  const box = document.querySelector('.timeline');
  main.scrollTop = main.scrollHeight; // collapsed layout: reader scrolls the panel down to the list
  await new Promise(r => setTimeout(r, 100));
  const b = box.getBoundingClientRect();
  const lo = Math.max(b.top, 0), hi = Math.min(b.bottom, innerHeight);
  const rows = [...box.querySelectorAll('li[data-kind=network]')];
  const fully = rows.filter(li => { const r = li.getBoundingClientRect(); return r.top >= lo - 1 && r.bottom <= hi + 1; });
  const strip = document.querySelector('[data-testid=strip]').getBoundingClientRect();
  return { fully: fully.length, listHeight: Math.round(hi - lo), rowHeight: Math.round(fully[0]?.getBoundingClientRect().height ?? 0), total: rows.length, stripTop: Math.round(strip.top), panelScroll: Math.round(main.scrollTop) };
});
const topRow = () => panel.evaluate(() => {
  const box = document.querySelector('.timeline'); const t = box.getBoundingClientRect().top;
  const li = [...box.querySelectorAll('li[data-event-id]')].find(el => el.getBoundingClientRect().bottom > t + 1);
  return { id: li?.dataset.eventId, scrollTop: Math.round(box.scrollTop), atBottom: box.scrollHeight - box.scrollTop - box.clientHeight < 24 };
});
const stopReachable = async label => {
  const info = await panel.evaluate(() => {
    const b = [...document.querySelectorAll('[data-testid=strip] button')].find(x => x.textContent.trim() === 'Stop recording');
    if (!b) return null;
    const r = b.getBoundingClientRect(), main = document.querySelector('.panel');
    return { top: r.top, bottom: r.bottom, innerHeight, scrolled: main.scrollTop, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b };
  });
  assert.ok(info, `${label}: Stop button exists`);
  assert.ok(info.top >= 0 && info.bottom <= info.innerHeight && info.hit, `${label}: Stop visible and clickable ${JSON.stringify(info)}`);
  return info;
};
const toggleLabel = () => T('timeline-expand').innerText();

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: WIDTH, height: HEIGHTS[0] },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  tab = await context.newPage(); await tab.goto(base);
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await tab.bringToFront();
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  await fire(25);                                   // 200s
  await fire(15, flow.root + '/missing?x=1', 0);     // 404s (filter target)
  await waitStore(40);
  await panel.bringToFront(); // a hidden page gets no scroll events; the real side panel is always visible
  await T('timeline-count').waitFor();

  await check('toggle: Expand button beside the Timeline heading, keyboard reachable, aria-expanded + label switch', async () => {
    const head = await panel.evaluate(() => { const h = document.querySelector('[data-testid=timeline-count]').getBoundingClientRect(), b = document.querySelector('[data-testid=timeline-expand]').getBoundingClientRect();
      return { sameRow: Math.abs((h.top + h.height / 2) - (b.top + b.height / 2)) < 30, right: b.left >= h.left }; });
    assert.ok(head.sameRow, 'toggle sits on the Timeline heading row');
    assert.equal(await toggleLabel(), 'Expand');
    assert.equal(await T('timeline-expand').getAttribute('aria-expanded'), 'false');
    await T('timeline-expand').focus();
    assert.equal(await panel.evaluate(() => document.activeElement?.dataset.testid), 'timeline-expand');
    await panel.keyboard.press('Enter');
    assert.notEqual(await panel.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none', 'focus outline visible (keyboard focus)');
    assert.equal(await T('timeline-expand').getAttribute('aria-expanded'), 'true');
    assert.equal(await toggleLabel(), 'Collapse');
    assert.equal(await panel.evaluate(() => document.activeElement?.dataset.testid), 'timeline-expand', 'focus stays on the toggle');
    await panel.keyboard.press('Space');
    assert.equal(await T('timeline-expand').getAttribute('aria-expanded'), 'false');
    return 'Enter expands, Space collapses; label Expand/Collapse; focus stays on the button; outline visible';
  });

  const counts = {};
  for (const height of HEIGHTS) {
    await panel.setViewportSize({ width: WIDTH, height });
    await sleep(150);
    await check(`row counts at ${WIDTH}x${height}: Expanded shows clearly more request rows than Collapsed`, async () => {
      const collapsed = await visibleRows();
      await shot(`ux1-${WIDTH}x${height}-collapsed.png`);
      await stopReachable(`collapsed ${height}`);
      await T('timeline-expand').click();
      await sleep(250);
      assert.equal(await toggleLabel(), 'Collapse');
      const expanded = await visibleRows();
      await shot(`ux1-${WIDTH}x${height}-expanded.png`);
      const stop = await stopReachable(`expanded ${height}`);
      assert.equal(stop.scrolled, 0, 'expanded layout needs no panel scrolling to reach Stop');
      counts[height] = { collapsed: collapsed.fully, expanded: expanded.fully, collapsedListPx: collapsed.listHeight, expandedListPx: expanded.listHeight, rowPx: expanded.rowHeight };
      assert.ok(expanded.fully >= collapsed.fully * 2 && expanded.fully - collapsed.fully >= 3, `collapsed ${collapsed.fully} vs expanded ${expanded.fully}`);
      await T('timeline-expand').click(); await sleep(200);
      const again = await visibleRows();
      assert.equal(again.fully, collapsed.fully, 'Collapse restores exactly the collapsed layout');
      return `collapsed ${collapsed.fully} rows (list ${collapsed.listHeight} px) → expanded ${expanded.fully} rows (list ${expanded.listHeight} px); row ≈ ${expanded.rowHeight} px; collapsed again ${again.fully}; Stop visible and clickable in both without scrolling the panel (expanded)`;
    });
  }

  await panel.setViewportSize({ width: WIDTH, height: 700 });
  await check('state kept: active filter, opened row and reading position survive Expand → Collapse → Expand', async () => {
    await panel.getByLabel('HTTP status').selectOption('4xx');
    await T('active-filters').waitFor();
    const chips = await T('active-filters').innerText();
    const shown = await T('visible-count').innerText();
    assert.match(shown, /15 of [0-9]+/);
    // open the 4th shown row, then read mid-list
    const rows = panel.locator('.timeline li[data-kind=network]');
    await rows.nth(3).locator('summary').first().click();
    const openId = await rows.nth(3).getAttribute('data-event-id');
    await panel.evaluate(() => { const b = document.querySelector('.timeline'); b.scrollTop = 60; });
    await sleep(100);
    const before = await topRow();
    const result = [];
    for (let i = 0; i < 4; i++) {
      await T('timeline-expand').click(); await sleep(200);
      assert.equal(await T('active-filters').innerText(), chips, 'filters unchanged');
      assert.equal(await T('visible-count').innerText(), shown);
      assert.equal(await rows.nth(3).locator('details').first().evaluate(el => el.open), true, 'opened row stays open');
      const now = await topRow();
      assert.equal(now.id, before.id, `reading position: same top row (${JSON.stringify(before)} vs ${JSON.stringify(now)})`);
      assert.equal(await panel.locator('.timeline li[data-kind=network]').count(), 15);
      result.push(await toggleLabel());
    }
    assert.equal(await T('active-filters').isVisible(), true);
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    return `filter "${chips.replace(/\s+/g, ' ')}" (${shown}), row ${openId.slice(2, 10)} open, top row ${before.id.slice(2, 10)} kept across 4 toggles`;
  });

  await check('recording continues while toggling: follow-latest and "Jump to latest" stay correct', async () => {
    // follow mode: at the bottom, new rows keep arriving in both layouts
    await panel.evaluate(() => { const b = document.querySelector('.timeline'); b.scrollTop = b.scrollHeight; });
    await sleep(150);
    assert.equal(await panel.locator('.timeline').getAttribute('data-following'), 'true', 'following after scrolling to the bottom: ' + JSON.stringify(await panel.evaluate(() => { const b = document.querySelector('.timeline'); return [b.scrollTop, b.scrollHeight, b.clientHeight, document.querySelector('.panel').className]; })));
    const n0 = await storeCount();
    await T('timeline-expand').click(); await sleep(200);         // expanded
    assert.equal((await topRow()).atBottom, true, 'follower stays at the newest row after Expand');
    await fire(3, flow.list + '?limit=1', 100); await waitStore(n0 + 3); await sleep(300);
    assert.equal((await topRow()).atBottom, true, 'new rows are followed while expanded');
    assert.equal(await panel.getByRole('button', { name: /^Jump to latest/ }).count(), 0, 'no Jump button while following');
    await T('timeline-expand').click(); await sleep(200);         // collapsed
    assert.equal((await topRow()).atBottom, true, 'follower stays at the newest row after Collapse');
    // reader mode: scrolled away, new rows do not move the list; Jump shows a count and works after toggling
    await panel.evaluate(() => { const b = document.querySelector('.timeline'); b.scrollTop = 0; });
    await sleep(150);
    assert.equal(await panel.locator('.timeline').getAttribute('data-following'), 'false');
    const reading = await topRow();
    await fire(2, flow.list + '?limit=1', 200); await waitStore(n0 + 5); await sleep(300);
    await T('timeline-expand').click(); await sleep(200);         // expanded while reading
    await fire(2, flow.list + '?limit=1', 300); await waitStore(n0 + 7); await sleep(300);
    const after = await topRow();
    assert.equal(after.id, reading.id, 'reader keeps the same top row');
    assert.equal(after.atBottom, false);
    const jump = panel.getByRole('button', { name: /^Jump to latest/ });
    assert.match(await jump.innerText(), /\(\d+ new\)/);
    await T('timeline-expand').click(); await sleep(200);         // collapsed while reading
    assert.equal((await topRow()).id, reading.id, 'reader keeps the same top row after Collapse');
    await panel.getByRole('button', { name: /^Jump to latest/ }).click(); await sleep(150);
    assert.equal((await topRow()).atBottom, true);
    assert.equal(await panel.getByRole('button', { name: /^Jump to latest/ }).count(), 0);
    return `7 new rows arrived across 5 toggles; follower stayed at the newest row, reader kept row ${reading.id.slice(2, 10)}, Jump to latest (n new) worked`;
  });

  await check('Stop stays reachable while expanded and works; panel has no horizontal overflow', async () => {
    await T('timeline-expand').click(); await sleep(250);          // expanded
    await stopReachable('expanded, before stop');
    const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
    assert.ok(w[0] <= WIDTH && w[1] <= w[2], `horizontal overflow ${w}`);
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByText('Ended').first().waitFor();
    await shot('ux1-400x700-expanded-stopped.png');
    return 'Stop clicked in the expanded layout; session ended';
  });

  lines.push('', '## Row counts (rows fully visible in the request list, best case: panel scrolled so the list is as high as possible)', '',
    '| Panel size | Collapsed | Expanded | Collapsed list px | Expanded list px | Row px |', '|---|---|---|---|---|---|',
    ...Object.entries(counts).map(([h, c]) => `| ${WIDTH}x${h} | ${c.collapsed} | ${c.expanded} | ${c.collapsedListPx} | ${c.expandedListPx} | ${c.rowPx} |`));
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); }
finally {
  await context?.close().catch(() => {});
  await fixture.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'ux1-ui.md'), report);
console.log(report);
if (failures.length) { console.error('UX1 UI check failed'); process.exit(1); }
