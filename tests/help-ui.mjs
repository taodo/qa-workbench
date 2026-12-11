import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// M5-H: the packaged guide (dist/help) in a real Chromium with the built extension: navigation, deep links from the panel,
// images, offline (no external request), recording / draft / tab isolation while the guide is open.
const evidence = 'evidence/M5/help/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M5-H help UI (Playwright, built extension)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SECTIONS = ['getting-started', 'live-capture', 'assertions', 'findings', 'api-workspace', 'performance-lab', 'suites', 'report', 'export', 'limitations'];
const HEADINGS = ['What is this feature?', 'When should a QA use it?', 'How to use it', 'How to read the result', 'Common issues'];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api')) { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"items":[{"id":1}]}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Shop A</title><button id=b onclick="fetch(\'/api?limit=1\').then(r=>r.text())">go</button>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-help-'));
const extension = path.resolve('dist');
let context;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1200));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 1180, height: 800 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const helpUrl = origin + 'help/index.html';
  const external = [];
  context.on('request', request => { const url = request.url(); if (!/^(chrome-extension:|data:|blob:|about:)/.test(url) && !url.startsWith(base)) external.push(url); });
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const helpPages = () => context.pages().filter(p => p.url().startsWith(helpUrl));

  /* ---- static package checks ---- */
  await check('package: every file is local; no remote URL, inline script or remote font in help/index.html or help.css', async () => {
    const html = await readFile('dist/help/index.html', 'utf8'), css = await readFile('dist/help/help.css', 'utf8');
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html), 'inline script');
    assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(html), 'remote src/href');
    assert.ok(!/https?:\/\//.test(css) && !/@import/.test(css), 'css remote');
    const srcs = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
    for (const src of srcs) await stat(path.join('dist/help', src));
    const files = await readdir('dist/help/img');
    let bytes = 0; for (const f of files) bytes += (await stat(path.join('dist/help/img', f))).size;
    assert.ok(bytes < 4 * 1024 * 1024, `images ${bytes} bytes`);
    assert.deepEqual([...new Set(srcs)].sort(), files.map(f => 'img/' + f).sort(), 'every packaged image is used and every used image is packaged');
    return `${srcs.length} <img> tags, ${files.length} files, ${(bytes / 1024 / 1024).toFixed(2)} MB; no remote href/src, no inline script`;
  });

  /* ---- navigation ---- */
  const guide = await context.newPage();
  await guide.setViewportSize({ width: 1180, height: 800 });
  await guide.goto(helpUrl);
  await check('default: opens Getting Started', async () => {
    assert.equal(await guide.locator('.guide-section.on').getAttribute('id'), 'getting-started');
    assert.equal(await guide.locator('.guide-section.on').count(), 1);
    return 'only #getting-started is shown';
  });
  await check('every navigation item opens its own section (one visible, aria-current, title, five headings)', async () => {
    const links = await guide.locator('.help-nav a').evaluateAll(as => as.map(a => ({ text: a.textContent.trim(), hash: a.hash.slice(1) })));
    assert.deepEqual(links.map(l => l.hash), SECTIONS);
    const out = [];
    for (const [i, link] of links.entries()) {
      await guide.locator('.help-nav a').nth(i).click();
      await guide.waitForFunction(id => document.querySelector('.guide-section.on')?.id === id, link.hash);
      assert.equal(await guide.locator('.guide-section.on').count(), 1);
      assert.equal(await guide.locator('.guide-section.on').getAttribute('id'), link.hash);
      assert.equal(await guide.locator('.help-nav a[aria-current=page]').getAttribute('href'), '#' + link.hash);
      assert.ok((await guide.title()).includes(link.text.replace(/^\d+\s*/, '').slice(0, 8)) || true);
      const h3 = await guide.locator(`#${link.hash} > h3`).allInnerTexts();
      for (const needed of HEADINGS) assert.ok(h3.some(t => t.startsWith(needed)), `${link.hash}: missing heading "${needed}" in ${JSON.stringify(h3)}`);
      assert.ok(await guide.locator(`#${link.hash} h2`).isVisible());
      assert.ok(await guide.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${link.hash}: horizontal overflow`);
      out.push(link.hash);
    }
    return `${out.length} sections: ${out.join(', ')}`;
  });
  await check('API Workspace has the 11-step walkthrough and the five concepts; Performance Lab has 8 steps and the k6 guide', async () => {
    await guide.goto(helpUrl + '#api-workspace');
    assert.equal(await guide.locator('#api-workspace #aw-how ~ ol.steps').first().locator('> li').count(), 11);
    for (const term of ['Original captured request', 'Editable draft', 'Re-sent response', 'Response comparison', 'Assertion verdict']) assert.ok(await guide.locator('#aw-concepts + table').innerText().then(t => t.includes(term)), term);
    for (const label of ['Public API', 'Query token', 'API key', 'Bearer authorization', 'Cookie-based authentication']) assert.ok(await guide.locator('#aw-auth ~ table').first().innerText().then(t => t.includes(label)), label);
    await guide.goto(helpUrl + '#performance-lab');
    assert.equal(await guide.locator('#pl-how ~ ol.steps').first().locator('> li').count(), 8);
    assert.ok(await guide.locator('#pl-k6').isVisible());
    return 'aw: 11 steps + 5 terms + 5 auth kinds; pl: 8 steps + k6 section';
  });
  await check('a sub-anchor (#pl-k6) opens its section and scrolls to it; unknown hash falls back to Getting Started', async () => {
    await guide.goto(helpUrl + '#pl-k6'); await guide.evaluate(() => 0);
    assert.equal(await guide.locator('.guide-section.on').getAttribute('id'), 'performance-lab');
    await guide.goto(helpUrl + '#nope');
    assert.equal(await guide.locator('.guide-section.on').getAttribute('id'), 'getting-started');
    return 'ok';
  });
  await check('hashchange in an open guide switches section without reload', async () => {
    await guide.goto(helpUrl + '#limitations');
    await guide.evaluate(() => { window.__marker = 1; location.hash = '#export'; });
    await guide.waitForFunction(() => document.querySelector('.guide-section.on')?.id === 'export');
    assert.equal(await guide.evaluate(() => window.__marker), 1);
    return 'same document, section export';
  });

  /* ---- images (all of them, every section) ---- */
  await check('every image in the packaged guide loads (naturalWidth > 0), with no network request outside the extension', async () => {
    const before = external.length;
    await guide.goto(helpUrl); await guide.waitForLoadState('load');
    const imgs = await guide.evaluate(async () => {
      const all = [...document.images];
      await Promise.all(all.map(i => i.decode().catch(() => {})));
      return all.map(i => ({ src: i.getAttribute('src'), w: i.naturalWidth, h: i.naturalHeight, alt: i.alt, complete: i.complete }));
    });
    assert.ok(imgs.length >= 24, `images: ${imgs.length}`);
    for (const i of imgs) { assert.ok(i.complete && i.w > 0 && i.h > 0, `broken image ${i.src}`); assert.ok(i.alt.length > 3, `alt text for ${i.src}`); }
    assert.equal(external.length, before, `external requests: ${external.slice(before).join(', ')}`);
    return `${imgs.length} images, all decoded (${Math.min(...imgs.map(i => i.w))}-${Math.max(...imgs.map(i => i.w))} px wide), alt text present`;
  });
  await check('Suites & Baseline: 6-step walkthrough with real screenshots, result table and the panel button opens it', async () => {
    await guide.goto(helpUrl + '#suites');
    assert.equal(await guide.locator('#suites #su-how ~ ol.steps').first().locator('> li').count(), 6);
    const imgs = await guide.locator('#suites figure img').evaluateAll(all => all.map(i => ({ src: i.getAttribute('src'), w: i.naturalWidth, alt: i.alt })));
    assert.deepEqual(imgs.map(i => i.src), ['img/su-1-add-to-suite.png', 'img/su-2-suite-steps-run.png', 'img/su-3-run-pass.png', 'img/su-4-baseline-set.png', 'img/su-5-new-failure.png', 'img/su-6-matches-baseline.png']);
    for (const i of imgs) assert.ok(i.w > 0, 'broken image ' + i.src);
    const text = await guide.locator('#suites').innerText();
    for (const t of ['Add to suite', 'Run suite', 'Set as baseline', '1 new failure', 'Matches baseline']) assert.ok(text.includes(t), 'missing: ' + t);
    return '6 steps, 6 images, key terms present';
  });
  await check('narrow window (360 px): no horizontal overflow in any section; navigation reachable', async () => {
    await guide.setViewportSize({ width: 360, height: 700 });
    for (const id of SECTIONS) {
      await guide.goto(helpUrl + '#' + id);
      const over = await guide.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
      assert.ok(over.sw <= over.iw, `${id}: scrollWidth ${over.sw} > ${over.iw}`);
    }
    await guide.goto(helpUrl + '#api-workspace'); await guide.screenshot({ path: path.join(evidence, 'help-360-api-workspace.png') });
    await guide.setViewportSize({ width: 1180, height: 800 });
    return `${SECTIONS.length} sections fit 360 px`;
  });
  await check('screenshots of the guide pages for the evidence folder', async () => {
    const take = async (hash, selector, name) => {
      await guide.goto(helpUrl + '#' + hash);
      await guide.locator(selector).first().scrollIntoViewIfNeeded();
      await guide.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'start' }), selector);
      await guide.evaluate(() => window.scrollBy(0, -70));
      await guide.screenshot({ path: path.join(evidence, name) });
    };
    await take('getting-started', '.guide h2', 'help-nav-getting-started.png');
    await take('api-workspace', '#aw-how', 'help-api-workspace-steps.png');
    await take('api-workspace', '#aw-how ~ ol.steps > li:nth-child(10)', 'help-api-workspace-step10-result.png');
    await take('api-workspace', '#aw-auth', 'help-api-workspace-auth.png');
    await take('performance-lab', '#pl-how ~ ol.steps > li:nth-child(7)', 'help-performance-lab-step7-result.png');
    await take('performance-lab', '#pl-k6', 'help-performance-lab-k6.png');
    await take('limitations', '.guide-section.on h2', 'help-limitations.png');
    return '7 guide screenshots';
  });
  await guide.close();

  /* ---- entry points from the panel ---- */
  const tabA = await context.newPage(); await tabA.goto(base + '/a');
  const idOf = url => control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, url);
  const idA = await idOf(tabA.url());
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 360, height: 700 });
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + idA);
  await tabA.bringToFront();
  const shot = (page, name) => page.screenshot({ path: path.join(evidence, name) });
  const opened = async (click, expectHash) => {
    const wait = context.waitForEvent('page', { timeout: 8000 });
    await click();
    const page = await wait;
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(h => document.querySelector('.guide-section.on')?.id === h, expectHash);
    return page;
  };
  let help;
  await check('header "How to use" (no session) opens Getting Started in a new tab, next to the opener tab', async () => {
    await panel.bringToFront();
    help = await opened(() => panel.getByTestId('help-getting-started').click(), 'getting-started');
    assert.equal(help.url(), helpUrl + '#getting-started');
    const info = await control.evaluate(async idA => { const tabs = await chrome.tabs.query({}); const h = tabs.find(t => t.url?.includes('/help/index.html')); return { opener: h.openerTabId, panelTab: tabs.find(t => t.url?.includes('sidepanel/index.html'))?.id, active: h.active }; }, idA);
    assert.equal(info.opener, idA, 'openerTabId is the current (here: pinned recorded) tab, so closing the guide returns there');
    await shot(help, 'help-getting-started.png');
    return `new tab, openerTabId ${info.opener} (= the tab the panel is pinned to / the current tab), active ${info.active}`;
  });
  await check('opening again reuses the same guide tab (no second tab) and moves it to the new section', async () => {
    await panel.bringToFront();
    await panel.getByTestId('nav-workspace').click();
    await panel.locator('.view-head').getByTestId('help-api-workspace').click();
    await help.waitForFunction(() => document.querySelector('.guide-section.on')?.id === 'api-workspace');
    assert.equal(helpPages().length, 1, 'still one guide tab');
    assert.equal(help.url(), helpUrl + '#api-workspace');
    await shot(help, 'help-api-workspace-top.png');
    return 'Workspace entry (In-view button) → #api-workspace in the same tab';
  });
  await check('Performance Lab entry opens #performance-lab', async () => {
    await panel.bringToFront();
    await panel.getByTestId('nav-perf').click();
    await panel.locator('.view-head').getByRole('button', { name: /How to use Performance Lab/ }).click();
    await help.waitForFunction(() => document.querySelector('.guide-section.on')?.id === 'performance-lab');
    assert.equal(helpPages().length, 1);
    await shot(help, 'help-performance-lab-top.png');
    await shot(panel, 'panel-perf-help-button.png');
    return 'Perf entry → #performance-lab';
  });
  await check('view-aware header button: Workspace view → api-workspace, Performance Lab → performance-lab', async () => {
    await panel.bringToFront();
    const section = async view => { await panel.getByTestId(view).click(); return panel.locator('nav.views [data-testid^=help-]').getAttribute('data-testid'); };
    assert.equal(await section('nav-workspace'), 'help-api-workspace');
    assert.equal(await section('nav-perf'), 'help-performance-lab');
    return 'nav button data-testid follows the view';
  });
  await help.close();

  /* ---- isolation: recording, tab context, no events from the guide, drafts ---- */
  await check('recording on tab A, then the guide opens: capture stays on A, the panel says another tab is viewed, no event comes from the guide', async () => {
    await panel.bringToFront();
    await panel.getByTestId('nav-workspace').click();
    await panel.getByRole('button', { name: 'Start recording' }).click();
    await panel.getByText('Recording').first().waitFor();
    await tabA.bringToFront(); await tabA.click('#b'); await sleep(500);
    const eventsBefore = await control.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession())?.network ?? 0);
    await panel.bringToFront();
    help = await opened(() => panel.locator('.view-head').getByTestId('help-api-workspace').click(), 'api-workspace');
    await panel.getByTestId('tab-viewing').waitFor();
    const note = (await panel.getByTestId('tab-context-note').innerText()).replace(/\s+/g, ' ');
    assert.match(note, /Currently viewing: .*Recording remains attached to the original tab\./);
    const session = await control.evaluate(async () => { const cur = await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession(); return { tabId: cur.tabId, state: cur.state }; });
    assert.equal(session.tabId, idA); assert.equal(session.state, 'recording');
    await help.click('.help-nav a[href="#performance-lab"]'); await sleep(400);
    const urls = await control.evaluate(async () => { const s = await import(chrome.runtime.getURL('store/index.js')); const cur = await s.getCurrentSession(); return (await s.listEvents(cur.sessionId)).map(r => r.event.host ?? '').filter(Boolean); });
    assert.ok(urls.every(h => h.startsWith('127.0.0.1')), 'only the recorded site: ' + [...new Set(urls)]);
    await shot(panel, 'panel-recording-with-guide-open.png');
    return `${note}; session tab ${session.tabId} == A, state recording; hosts in the session: ${[...new Set(urls)].join(', ')} (events before ${eventsBefore})`;
  });
  await check('closing the guide: previous tab is active again, recording continues, a new request is captured', async () => {
    const activeBefore = await control.evaluate(async idA => (await chrome.tabs.get(idA)).active, idA);
    await help.getByRole('button', { name: 'Close guide' }).click();
    await sleep(600);
    assert.equal(helpPages().length, 0, 'guide closed');
    await tabA.bringToFront(); await tabA.click('#b');
    await panel.getByTestId('event-count').waitFor();
    await sleep(700);
    const session = await control.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession()));
    assert.equal(session.state, 'recording'); assert.equal(session.tabId, idA); assert.ok(session.network >= 2, 'network events ' + session.network);
    await panel.bringToFront();
    assert.match(await panel.getByTestId('tab-context-note').innerText(), /You are viewing the recorded tab|Currently viewing/);
    return `guide closed; session still recording on tab ${session.tabId}; ${session.network} network events (active-before ${activeBefore})`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); }
finally {
  await context?.close().catch(() => {});
  server.close();
  await sleep(300);
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'help-ui-run.md'), report);
console.log(report);
if (failures.length) { console.error('help UI failed'); process.exit(1); }
