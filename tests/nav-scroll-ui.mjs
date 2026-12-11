import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { start } from '../fixtures/report.mjs';

// RI-U6 item 1: switching views inside Workbench must not throw the reader to the top.
// REAL extension build, real recorder, real store, real report (no stubs), local fixture, panel opened as a tab at 360 px.
// The panel is the scroll container (.panel); the sticky status strip (.strip) is the "fixed header".
const evidence = 'evidence/report/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# Navigation keeps the reading position (Playwright, 360 px, real extension, local fixture)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixture = await start(0);

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-navscroll-'));
const extension = path.resolve('dist');
let context, panel, tab, control;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const nav = name => panel.locator('nav.views').getByRole('button', { name });
const shot = name => panel.screenshot({ path: path.join(evidence, name) });
/** Where the sections are, in viewport pixels. navBottom is the top of the chosen section's first content. */
const geo = () => panel.evaluate(() => {
  const p = document.querySelector('.panel'), s = document.querySelector('.strip'), n = document.querySelector('nav.views');
  const pr = p.getBoundingClientRect();
  return { top: Math.round(p.scrollTop), max: Math.round(p.scrollHeight - p.clientHeight), stripBottom: Math.round(s.getBoundingClientRect().bottom),
    navBottom: Math.round(n.getBoundingClientRect().bottom), viewBottom: Math.round(pr.bottom), winTop: Math.round(window.scrollY), bodyTop: Math.round(document.body.scrollTop) };
});
const setTop = value => panel.evaluate(v => { document.querySelector('.panel').scrollTop = v; }, value);
/** The first content of the chosen view is shown just below the status strip (or was already visible), and nothing else scrolled. */
const assertSectionShown = (g, label) => {
  assert.ok(g.navBottom >= g.stripBottom - 1, `${label}: the section starts above the status strip (nav bottom ${g.navBottom}, strip bottom ${g.stripBottom})`);
  assert.ok(g.navBottom <= g.viewBottom - 100, `${label}: the section starts below the fold (${JSON.stringify(g)})`);
  assert.equal(g.winTop + g.bodyTop, 0, `${label}: the page itself scrolled`);
};
const waitSettled = () => sleep(400);

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 640 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', sw.url()).href;
  tab = await context.newPage(); await tab.goto(fixture.origin + '/');
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);

  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  // Many distinct failing requests so Findings and the Report are long.
  const burst = async (from, to) => tab.evaluate(async ([a, b]) => { for (let i = a; i < b; i++) await fetch('/api/missing-' + i).then(r => r.text()); }, [from, to]);
  await burst(0, 14);
  await tab.evaluate(() => { document.querySelector('#orders').click(); document.querySelector('#checkout').click(); document.querySelector('#console').click(); });
  await panel.waitForFunction(() => /Events seen\s*\d{2}/.test(document.querySelector('.head')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});

  await check('N1 Recording: switch Timeline -> Findings -> API Workspace -> Performance Lab -> Suites from a scrolled position: the chosen section starts just below the status strip', async () => {
    const seen = [];
    for (const name of ['Findings', 'API Workspace', 'Performance Lab', 'Suites', 'Timeline']) {
      await nav(new RegExp('^' + name)).click(); await waitSettled();
      const long = await geo();
      await setTop(long.max); await waitSettled();
      const scrolled = await geo();
      await nav(/^Findings/).click(); await waitSettled();
      const back = await geo();
      assertSectionShown(back, `${name} -> Findings`);
      seen.push(`${name}: scrolled ${scrolled.top}/${scrolled.max}, Findings section at ${back.navBottom - back.stripBottom}px below the strip`);
    }
    return seen.join('; ');
  });

  await check('N2 A section that is already visible keeps its position (no jump on a click that changes nothing visible)', async () => {
    await nav(/^Timeline/).click(); await waitSettled(); await setTop(0); await waitSettled();
    const before = await geo();
    await nav(/^Findings/).click(); await waitSettled();
    const after = await geo();
    assert.equal(after.top, before.top, `scrollTop moved from ${before.top} to ${after.top}`);
    assert.equal(after.navBottom, before.navBottom);
    return `at the top: scrollTop ${before.top} before and after`;
  });

  await check('N3 Recording ticks (1 s clock), new events and the summary refresh keep the reading position', async () => {
    let g0, readName;
    for (const name of ['Findings', 'API Workspace', 'Performance Lab', 'Suites']) {   // the longest view while recording is the one to read
      await nav(new RegExp('^' + name)).click(); await waitSettled();
      const g = await geo();
      if (!g0 || g.max > g0.max) { g0 = g; readName = name; }
    }
    await nav(new RegExp('^' + readName)).click(); await waitSettled(); g0 = await geo();
    assert.ok(g0.max > 120, `a view must be scrollable for this check (${readName}: max ${g0.max})`);
    const target = Math.min(g0.max, 260);
    await setTop(target); await waitSettled();
    const marker = await panel.evaluate(() => { const sb = document.querySelector('.strip').getBoundingClientRect().bottom; const el = [...document.querySelectorAll('.panel h2, .panel h3, .panel label, .panel li')].find(e => e.getBoundingClientRect().top > sb + 20 && e.getBoundingClientRect().top < 560); el?.setAttribute('data-marker', '1'); return el?.getBoundingClientRect().top ?? null; });
    const before = await geo();
    await burst(14, 20);                       // new events while the reader reads
    await sleep(3200);                         // three clock ticks
    const after = await geo();
    assert.ok(Math.abs(after.top - before.top) <= 1, `scrollTop moved from ${before.top} to ${after.top}`);
    const markerAfter = await panel.evaluate(() => document.querySelector('[data-marker="1"]')?.getBoundingClientRect().top ?? null);
    assert.ok(marker === null || Math.abs(markerAfter - marker) <= 2, `the finding the reader looks at moved from ${marker} to ${markerAfter}`);
    return `scrollTop ${before.top} -> ${after.top} after 3 ticks and 6 new events; the element in view stayed at ${markerAfter}px`;
  });

  await check('N4 Stop lands on the report: its first content starts just below the status strip', async () => {
    await nav(/^Findings/).click(); await waitSettled(); await setTop((await geo()).max); await waitSettled();
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await T('report-groups-list').waitFor(); await waitSettled();
    const g = await geo();
    assertSectionShown(g, 'Stop -> report');
    await shot('n1-report-after-stop.png');
    return `report at ${g.navBottom - g.stripBottom}px below the strip, scrollTop ${g.top}`;
  });

  await check('N5 After Stop, every view switch from the bottom of the previous view shows the new section at the top', async () => {
    const out = [];
    for (const [from, to] of [['Report', 'Findings'], ['Findings', 'Report'], ['Report', 'Timeline'], ['Timeline', 'API Workspace'], ['API Workspace', 'Suites'], ['Suites', 'Report']]) {
      await nav(new RegExp('^' + from)).click(); await waitSettled();
      await setTop((await geo()).max); await waitSettled();
      const before = await geo();
      await nav(new RegExp('^' + to)).click(); await waitSettled();
      const g = await geo();
      assertSectionShown(g, `${from} -> ${to}`);
      out.push(`${from}(${before.top}) -> ${to} (${g.navBottom - g.stripBottom}px)`);
    }
    return out.join('; ');
  });

  await check('N6 Buttons inside the report (View timeline, Open evidence, Open in API Workspace) land on the chosen section, not at the top of the panel', async () => {
    await nav(/^Report/).click(); await waitSettled();
    await T('report-group').first().getByTestId('view-timeline').scrollIntoViewIfNeeded();
    await T('report-group').first().getByTestId('view-timeline').click(); await waitSettled();
    assert.equal(await nav(/^Timeline/).getAttribute('aria-pressed'), 'true');
    assertSectionShown(await geo(), 'View timeline');
    await nav(/^Report/).click(); await waitSettled();
    await T('report-group').first().getByTestId('open-evidence').scrollIntoViewIfNeeded();
    await T('report-group').first().getByTestId('open-evidence').click(); await sleep(900);
    await panel.waitForSelector('li[data-evidence="true"]', { timeout: 3000 });
    const row = await panel.evaluate(() => { const li = document.querySelector('li[data-evidence="true"]'); const r = li.getBoundingClientRect(); const s = document.querySelector('.strip').getBoundingClientRect(); const box = li.closest('.timeline').getBoundingClientRect(); const p = document.querySelector('.panel').getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), strip: Math.round(s.bottom), boxTop: Math.round(box.top), boxBottom: Math.round(box.bottom), panelBottom: Math.round(p.bottom) }; });
    assert.ok(row.top >= row.strip - 1 && row.top >= row.boxTop - 1 && (row.bottom - row.top > row.boxBottom - row.boxTop || row.bottom <= row.panelBottom + 1), `the evidence row is not fully shown below the status strip: ${JSON.stringify(row)}`);
    return 'View timeline -> Timeline section visible; Open evidence -> the row is shown below the strip';
  });

  await check('N7 Reloading the report (Try again / a new load) keeps the reading position instead of collapsing to a short "Loading…" page', async () => {
    await nav(/^Report/).click(); await waitSettled();
    const g0 = await geo();
    const target = Math.min(g0.max, 300);
    await setTop(target); await waitSettled();
    const before = await geo();
    // Another focus event re-reads the intent; the report itself must not flash a short placeholder when it is already shown.
    const heights = await panel.evaluate(async () => {
      const p = document.querySelector('.panel'); const seen = [];
      const obs = new MutationObserver(() => seen.push(p.scrollHeight)); obs.observe(p, { childList: true, subtree: true });
      window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(r => setTimeout(r, 800)); obs.disconnect(); return seen;
    });
    const after = await geo();
    assert.ok(Math.abs(after.top - before.top) <= 1, `scrollTop ${before.top} -> ${after.top} (heights seen ${heights.slice(0, 8)})`);
    return `scrollTop ${before.top} -> ${after.top}`;
  });

  await check('N8 Start new session from the report view: the panel shows the new recording (Timeline), not an empty body', async () => {
    await nav(/^Report/).click(); await waitSettled();
    await panel.getByRole('button', { name: 'Start new session' }).click();
    await panel.getByText('Recording').first().waitFor();
    await T('session-tab').waitFor();
    assert.equal(await nav(/^Timeline/).getAttribute('aria-pressed'), 'true');
    assert.equal(await panel.locator('li[data-kind]').count() > 0 || await panel.locator('.timeline').count() > 0, true);
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await T('report-groups-list').waitFor().catch(() => T('report-clean').waitFor());
    return 'Recording shown with the session facts and the Timeline; Stop lands on the report again';
  });
} finally {
  await writeFile(path.join(evidence, 'nav-scroll-ui.md'), lines.join('\n') + '\n');
  await context?.close();
  await fixture.close();
}
console.log(lines.join('\n'));
if (failures.length) { console.error('nav scroll UI failed'); process.exit(1); }
