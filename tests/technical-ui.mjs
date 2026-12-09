import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { consoleToken, technicalFixture } from '../fixtures/technical.mjs';
import { bodyAvailability, classifyRequest, technicalFindings } from '../dist/technical/index.js';

// T05-E phase 2 (UI) on Flow C at 360 px, no profile: technical findings, body categories,
// API traffic preset, hidden reasons, ignored hosts, technical Copy report / Mark Bug / screenshot,
// and filters never changing stored evidence.
const evidence = 'evidence/T05E';
await mkdir(evidence, { recursive: true });
const fixture = await technicalFixture();
const temp = await realpath(tmpdir());
const userData = await mkdtemp(path.join(temp, 'qaw-tech-ui-'));
const extension = path.resolve('dist');
const noteToken = 'FIXTURE_TECH_NOTE_TOKEN_5Q8Z';
const markers = [consoleToken, noteToken];
const lines = ['# T05-E phase 2 UI: Flow C technical findings (Playwright, 360 px, no profile)', ''];
const failures = [];
const copied = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let context, tab, panel, control, origin, tabId;
const installSpy = () => panel.evaluate(() => { if (window.__copied) return; window.__copied = []; const c = navigator.clipboard, w = c.writeText.bind(c);
  c.writeText = async t => { window.__copied.push(t); return w(t); }; });

async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const store = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return { session, dump: await s.dumpStore(), extras: await s.dumpExtras(),
    events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [] };
});
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const widths = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(widths[0] <= 360 && widths[1] <= widths[2], `horizontal overflow ${widths}`);
};
const text = locator => locator.innerText();
const routesShown = () => panel.locator('li[data-kind=network] .route').allInnerTexts();
const sel = name => panel.locator('.filter-bar label').filter({ hasText: new RegExp('^' + name) }).locator('select');
const copyOf = async card => {
  const before = await panel.evaluate(() => window.__copied.length);
  await card.getByRole('button', { name: 'Copy report' }).click();
  await panel.waitForFunction(n => window.__copied.length > n, before);
  const value = await panel.evaluate(() => window.__copied.at(-1));
  copied.push(value);
  return value;
};
const field = (report, name) => report.match(new RegExp(`^- \\*\\*${name}:\\*\\* (.*)$`, 'm'))?.[1];
const code = value => value?.match(/^`+ ?(.*?) ?`+/)?.[1];

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', worker.url()).href;
  tab = await context.newPage();
  await tab.goto(fixture.url);
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await installSpy();
  lines.push(`Chrome: ${await context.browser().version()}`, '');

  await check('0 first run: monitoring-only, no profile', async () => {
    assert.equal(await text(panel.getByTestId('mode')), 'Monitoring only: no assertions run');
    await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
    await panel.getByText('Recording').first().waitFor();
    await tab.getByRole('button', { name: '4. Technical cases (fixture)' }).click();
    await tab.waitForFunction(() => /^(Done|Failed)/.test(document.getElementById('fx-status').textContent));
    assert.equal(await tab.locator('#fx-status').textContent(), 'Done');
    for (let i = 0; i < 150; i++) {
      const events = (await store()).events;
      if (events.some(e => e.source === 'exceptionThrown') && events.some(e => e.route === '/collect/beacon') &&
        events.some(e => e.route === '/cases/redirected')) break;
      await sleep(100);
    }
    await sleep(800);
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByText('Ended').first().waitFor();
    return 'recorded Flow C without a profile';
  });

  const base = await store();
  const stored = base.events;
  const idOfRoute = route => stored.find(e => e.kind === 'network' && e.route === route)?.id;
  const consoleId = source => stored.find(e => e.kind === 'console' && e.source === source && (source === 'exceptionThrown' || e.level === 'error'));

  await check('E1 technical findings without a profile: 5 kinds, exact event ids, labelled Technical', async () => {
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const section = panel.getByTestId('technical-findings');
    assert.equal(await text(panel.getByTestId('technical-count')), '5');
    const cards = panel.locator('li.tech-finding');
    assert.equal(await cards.count(), 5);
    const expected = {
      'http-4xx': idOfRoute('/cases/not-found'), 'http-5xx': idOfRoute('/cases/server-error'),
      'network-failure': idOfRoute('/cases/disconnect'),
      'console-error': consoleId('consoleAPICalled').id, 'uncaught-exception': consoleId('exceptionThrown').id,
    };
    for (const [kind, id] of Object.entries(expected)) {
      assert.ok(id, `no stored event for ${kind}`);
      assert.equal(await cards.filter({ has: panel.locator(`[data-kind="${kind}"]`) }).count() + await panel.locator(`li.tech-finding[data-kind="${kind}"][data-event=${JSON.stringify(id)}]`).count() > 0, true, kind);
      assert.equal(await panel.locator(`li.tech-finding[data-kind="${kind}"][data-event=${JSON.stringify(id)}]`).count(), 1, `${kind} ${id}`);
    }
    // same as the pure data layer over the stored session
    assert.deepEqual(technicalFindings(stored).map(f => f.id).sort(),
      [...await cards.evaluateAll(list => list.map(li => `${li.dataset.kind}:${li.dataset.event}`))].sort());
    assert.match(await text(section.locator('.source').first()), /technical/i);
    assert.match(await text(panel.locator('.assertion-head')), /Assertion findings/);
    assert.match(await text(panel.getByTestId('no-assertions')), /No assertions ran: monitoring only/);
    assert.match(await text(panel.getByTestId('head-technical')), /Technical findings: 5/);
    // no cancel finding, no 304/204/redirect finding
    await shot('t-360-technical-findings.png');
    return `5 cards (${Object.keys(expected).join(', ')}); each data-event equals the stored event id; separate "Technical" and "Assertion findings" headings; "No assertions ran" under the assertion heading`;
  });

  await check('E3 body categories: summary counts, reasons and timeline row labels', async () => {
    await panel.getByRole('button', { name: 'Timeline' }).click();
    const net = stored.filter(e => e.kind === 'network');
    const counts = {};
    for (const event of net) {
      const category = bodyAvailability(event).category;
      counts[category] = (counts[category] ?? 0) + 1;
      const spec = fixture.requests.find(r => r.route === event.route);
      if (spec && !spec.canceled) assert.equal(category, spec.category, `${event.route} ${category} vs fixture ${spec.category}`);
    }
    const labels = { json: 'JSON read', 'unsupported-type': 'not inspected: not JSON', text: 'text, not inspected (not JSON)',
      empty: 'empty', 'capture-limit': 'capture limitation', 'retrieval-failed': 'retrieval failed' };
    const summary = panel.getByTestId('body-summary');
    for (const [category, n] of Object.entries(counts)) {
      assert.equal((await text(summary.locator(`[data-category="${category}"]`))).replace(/\s+/g, ' ').replace(/^ · /, ''), `${n} ${labels[category]}`, category);
    }
    assert.equal(await summary.locator('[data-category]').count(), Object.keys(counts).length);
    await summary.locator('summary').click();
    const why = await text(summary.locator('ul'));
    assert.match(why, /Response type is not captured\./); assert.match(why, /Response has no body\./);
    assert.match(await text(summary), /not defects/);
    const row = route => panel.locator('li[data-kind=network]').filter({ hasText: route }).first().getByTestId('body-category');
    assert.equal(await text(row('/cases/image.svg')), 'not JSON');
    assert.equal(await text(row('/cases/no-content')), 'empty');
    assert.equal(await text(row('/cases/html')), 'text');
    assert.equal(await text(row('/cases/ok')), 'JSON');
    assert.equal(await text(row('/cases/redirect')), 'capture limit');
    assert.ok(!(await text(summary)).toLowerCase().includes('unreadable'));
    await panel.locator('.summary').scrollIntoViewIfNeeded();
    await shot('t-360-body-summary.png');
    return `fixture categories match bodyAvailability for every row; summary ${Object.entries(counts).map(([c, n]) => `${n} ${labels[c]}`).join(' · ')}; rows show not JSON / empty / text / JSON / capture limit`;
  });

  await check('E2 API traffic preset hides tracking and static; reasons on request', async () => {
    const tabHost = new URL(fixture.url).host;
    const net = stored.filter(e => e.kind === 'network');
    const expectedRoutes = net.filter(e => { const c = classifyRequest(e, { tabHost }); return c.isFetchXhr && !c.isLikelyTracking && !c.isStatic; }).map(e => e.route).sort();
    await panel.getByRole('button', { name: 'API traffic' }).click();
    assert.deepEqual((await routesShown()).sort(), expectedRoutes);
    for (const hidden of ['/collect/beacon', '/collect/pixel.gif', '/cases/image.svg', '/cases/script.js', '/cases/style.css', '/cases/font.woff2']) {
      assert.ok(!(await routesShown()).includes(hidden), hidden);
    }
    assert.match(await text(panel.getByTestId('visible-count')), new RegExp(`^${expectedRoutes.length} of ${net.length}$`));
    const chips = await panel.locator('.chip').allInnerTexts();
    assert.equal(chips.length, 3);
    await panel.getByTestId('hidden-reasons').locator('summary').click();
    const reasons = await text(panel.getByTestId('hidden-reasons'));
    assert.match(reasons, /\/collect\/beacon.*Likely tracking: Browser reported a ping or beacon\./s);
    assert.match(reasons, /\/collect\/pixel\.gif.*Likely tracking: Response is a 1×1 GIF\./s);
    assert.match(reasons, /\/cases\/script\.js.*Static resource \(Script\)/s);
    await panel.locator('.filter-bar').scrollIntoViewIfNeeded();
    await shot('t-360-api-traffic.png');
    return `visible ${expectedRoutes.length} of ${net.length} = Fetch/XHR minus tracking and static (${expectedRoutes.join(', ')}); hidden reasons list "ping or beacon", "1×1 GIF", "Static resource (Script)"`;
  });

  await check('E2 other filters: resource type, JSON only, third-party, ignored hosts (persisted, no defaults)', async () => {
    const tabHost = new URL(fixture.url).host;
    const net = stored.filter(e => e.kind === 'network');
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    if (!(await panel.locator('.more-filters').evaluate(d => d.open))) await panel.locator('.more-filters summary').click();
    assert.equal(await panel.locator('.ignored li').count(), 0);
    assert.match(await text(panel.getByTestId('ignored-hosts')), /Nothing is ignored by default/);
    await sel('Resource type').selectOption('Image');
    assert.deepEqual((await routesShown()).sort(), net.filter(e => e.resourceType === 'Image').map(e => e.route).sort());
    await sel('Resource type').selectOption('');
    await panel.getByRole('checkbox', { name: 'JSON only' }).check();
    assert.deepEqual((await routesShown()).sort(), net.filter(e => classifyRequest(e, { tabHost }).isJson).map(e => e.route).sort());
    await panel.getByRole('checkbox', { name: 'JSON only' }).uncheck();
    await sel('Party').selectOption('third');
    const third = net.filter(e => classifyRequest(e, { tabHost }).isThirdParty).map(e => e.route).sort();
    assert.deepEqual((await routesShown()).sort(), third);
    assert.ok(third.length >= 2);
    await sel('Party').selectOption('');
    await panel.getByRole('checkbox', { name: 'Hide likely tracking' }).check();
    const before = (await routesShown()).length;
    const ignoredHost = 'localhost';
    await panel.getByPlaceholder('host or host:port').fill(ignoredHost);
    await panel.getByRole('button', { name: 'Add ignored host' }).click();
    assert.equal(await panel.locator('.ignored li').count(), 1);
    const after = (await routesShown()).length;
    assert.ok(after < before, `ignored host should hide more: ${before} -> ${after}`);
    await panel.getByTestId('hidden-reasons').locator('summary').click();
    assert.match(await text(panel.getByTestId('hidden-reasons')), /Likely tracking: Host is on the QA ignore list\./);
    await panel.reload();
    await installSpy();
    await panel.locator('.ignored li').first().waitFor({ state: 'attached', timeout: 10000 });
    assert.equal(await panel.locator('.ignored li').count(), 1, 'ignored host persisted across reload');
    await panel.getByRole('button', { name: `Remove ignored host ${ignoredHost}` }).click();
    assert.equal(await panel.locator('.ignored li').count(), 0);
    return `type Image, JSON only, third-party (${third.length} rows) match classifyRequest; ignored host localhost hid ${before - after} more rows, survived a panel reload, then removed; list empty by default`;
  });

  await check('E1 technical Copy report + Mark Bug + screenshot (5xx) and console report', async () => {
    await panel.evaluate(() => { window.__copied = window.__copied ?? []; });
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const id5 = idOfRoute('/cases/server-error');
    const card = panel.locator(`li.tech-finding[data-kind="http-5xx"][data-event=${JSON.stringify(id5)}]`);
    await card.locator('summary').first().click();
    await card.getByLabel('What did you do? (short note)').fill(`Opened the list. token=${noteToken}`);
    await card.getByRole('button', { name: 'Mark as bug' }).click();
    await card.getByTestId('bug-note').waitFor();
    await card.getByRole('button', { name: 'Take screenshot' }).click();
    await card.getByTestId('shot-preview').waitFor({ timeout: 20000 });
    await card.getByRole('button', { name: 'Attach screenshot' }).click();
    await card.getByTestId('shot-attached').waitFor();
    const report = await copyOf(card);
    assert.equal(field(report, 'Source'), 'Technical finding (detected automatically, no assertion involved)');
    assert.equal(code(field(report, 'Kind')), 'http-5xx');
    assert.equal(code(field(report, 'Request id')), id5);
    assert.equal(field(report, 'Status'), '500');
    assert.equal(code(field(report, 'Request')), `GET ${stored.find(e => e.id === id5).host}/cases/server-error`);
    assert.match(field(report, 'Screenshot'), /qa-bug-/);
    assert.match(report, /^> Opened the list\. token=\[REDACTED\]$/m);
    assert.ok(!report.includes('**Verdict:**'), 'no assertion verdict in a technical report');
    await panel.screenshot({ path: path.join(evidence, 't-360-technical-open.png') });
    await card.locator('summary').first().click();
    // network failure and console error
    const idFail = idOfRoute('/cases/disconnect');
    const fail = panel.locator(`li.tech-finding[data-kind="network-failure"][data-event=${JSON.stringify(idFail)}]`);
    await fail.locator('summary').first().click();
    const failReport = await copyOf(fail);
    assert.equal(code(field(failReport, 'Request id')), idFail);
    assert.match(field(failReport, 'Failure'), /net::ERR_/);
    await fail.locator('summary').first().click();
    const cons = consoleId('consoleAPICalled');
    const cc = panel.locator(`li.tech-finding[data-kind="console-error"][data-event=${JSON.stringify(cons.id)}]`);
    await cc.locator('summary').first().click();
    const consoleReport = await copyOf(cc);
    assert.equal(code(field(consoleReport, 'Event id')), cons.id);
    assert.match(field(consoleReport, 'Console text'), /Fixture console error token=\[REDACTED\]/);
    for (const [name, value] of [['5xx', report], ['failure', failReport], ['console', consoleReport]]) {
      assert.ok(markers.every(marker => !value.includes(marker)), `marker in ${name} report`);
      await writeFile(path.join(evidence, `t-report-${name}.md`), value);
    }
    return `5xx report names full request id, status 500, masked note and screenshot file; network-failure report has the failure text; console report has masked text and the event id; none has a fake token`;
  });

  await check('0 fake-token hits in IndexedDB, annotations and copied reports', async () => {
    const now = await store();
    const { attachments, ...rest } = now.extras;
    const everything = JSON.stringify({ events: now.events, dump: now.dump, annotations: rest.annotations });
    const hits = markers.filter(marker => everything.includes(marker) || copied.join('\n').includes(marker));
    assert.deepEqual(hits, []);
    return `${markers.length} markers x stored events, store dump, annotations and ${copied.length} copied reports: 0 hits`;
  });

  await check('E2 filters never change stored events, findings or verdict counts', async () => {
    const baseSerialized = JSON.stringify((await store()).events);
    const baseDump = JSON.stringify((await store()).dump);
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const baseFindings = await panel.locator('li.tech-finding').evaluateAll(list => list.map(li => `${li.dataset.kind}:${li.dataset.event}`));
    const baseHead = await text(panel.getByTestId('head-technical'));
    await panel.getByRole('button', { name: 'Timeline' }).click();
    await panel.getByRole('button', { name: 'API traffic' }).click();
    await panel.getByLabel('Search endpoint or host').fill('cases/not-found');
    await sel('Party').selectOption('third');
    const mid = await store();
    assert.equal(JSON.stringify(mid.events), baseSerialized);
    assert.equal(JSON.stringify(mid.dump), baseDump);
    await panel.getByRole('button', { name: /^Findings/ }).click();
    assert.deepEqual(await panel.locator('li.tech-finding').evaluateAll(list => list.map(li => `${li.dataset.kind}:${li.dataset.event}`)), baseFindings);
    assert.equal(await text(panel.getByTestId('head-technical')), baseHead);
    assert.match(await text(panel.getByTestId('no-assertions')), /No assertions ran/);
    await panel.getByRole('button', { name: 'Timeline' }).click();
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    const after = await store();
    assert.equal(JSON.stringify(after.events), baseSerialized);
    assert.equal(JSON.stringify(after.dump), baseDump);
    return `stored events (${after.events.length}), store dump, 5 technical findings and "${baseHead}" identical with API traffic + search + third-party on, off and cleared (assertion verdict counts: see e-ui.md; this session has no profile)`;
  });
} catch (error) {
  failures.push(error); lines.push(`- ERROR: ${error.stack}`);
} finally {
  await context?.close();
  await fixture.close();
  const resolved = await realpath(userData).catch(() => null);
  if (resolved && path.dirname(resolved) === temp) await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
const body = lines.join('\n');
for (const marker of markers) assert.ok(!body.includes(marker), 'marker in evidence');
lines.push('', failures.length ? `RESULT: ${failures.length} failure(s)` : 'RESULT: all checks passed');
await writeFile(path.join(evidence, 'technical-ui.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
if (failures.length) process.exit(1);
