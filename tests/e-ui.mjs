import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows } from '../fixtures/assertions.mjs';

// T05-E phase 1 (UI): E4 status vs verdict, E5 host/id/header at 360 px, E2 view-only filters.
const evidence = 'evidence/T05E';
await mkdir(evidence, { recursive: true });
const fixture = await assertionsFixture();
const flow = flows[0];
const temp = await realpath(tmpdir());
const userData = await mkdtemp(path.join(temp, 'qaw-e-ui-'));
const extension = path.resolve('dist');
const lines = ['# T05-E phase 1 UI (Playwright, 360 px)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Extra hosts with HTTP errors, a POST and a 200 (different ports are different hosts).
const extra = await Promise.all([[404, 'GET'], [500, 'GET'], [200, 'POST']].map(([status]) => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end('{"note":"extra"}');
  }).listen(0, '127.0.0.1', () => resolve(server));
})));
const extraUrls = extra.map(server => `http://127.0.0.1:${server.address().port}/extra`);

let context, tab, panel, control, origin;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1200));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const store = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return { session, events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [], dump: await s.dumpStore() };
});
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const widths = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(widths[0] <= 360 && widths[1] <= widths[2], `horizontal overflow ${widths}`);
};
const text = locator => locator.innerText();
const sel = name => panel.locator('.filter-bar label').filter({ hasText: new RegExp('^' + name) }).locator('select');
const verdictSnapshot = async () => ({
  head: await text(panel.getByTestId('head-counts')),
  checked: await text(panel.getByTestId('checked')), failed: await text(panel.getByTestId('failed')),
  skipped: await text(panel.getByTestId('skipped')), verdicts: await text(panel.getByTestId('verdict-counts')),
});

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', worker.url()).href;
  tab = await context.newPage();
  await tab.goto(fixture.urls[0]);
  control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  const host = new URL(fixture.urls[0]).host;
  const profile = { id: 'e-ui', name: 'Fixture inventory', matcher: { host, method: 'GET', route: flow.normalized },
    fields: [[flow.array], [flow.link], [flow.value]],
    rules: [
      { id: 'type', kind: 'type', path: [flow.array], type: 'array' },
      { id: 'required', kind: 'required', path: [flow.array] },
      { id: 'compare', kind: 'compare', counterpart: { host, method: 'GET', route: flow.counterpart },
        link: [flow.link], counterpartLink: [flow.otherLink], value: [flow.value], counterpartValue: [flow.otherValue], relation: 'eq' },
    ] };
  await control.evaluate(async p => (await import(chrome.runtime.getURL('store/index.js'))).saveProfile(p), profile);
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await panel.evaluate(() => { window.__copied = []; const c = navigator.clipboard, w = c.writeText.bind(c);
    c.writeText = async t => { window.__copied.push(t); return w(t); }; });
  await panel.getByLabel('Capture profile').selectOption({ label: 'Fixture inventory' });
  await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.click('#fx-run');
  await tab.waitForFunction(() => /^Done/.test(document.getElementById('fx-status').textContent));
  const [e404, e500, epost] = extraUrls;
  await tab.evaluate(async ([a, b, c]) => {
    await fetch(a, { mode: 'no-cors' }); await fetch(b, { mode: 'no-cors' });
    await fetch(c, { method: 'POST', mode: 'no-cors', body: 'x' });
  }, [e404, e500, epost]);
  for (let i = 0; i < 150 && (await store()).events.filter(e => e.kind === 'network').length < 17; i++) await sleep(100);
  await sleep(600);
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await panel.getByText('Ended').first().waitFor();
  await panel.getByRole('button', { name: 'Timeline', exact: true }).click(); // Stop now lands on the session report (RI-U2); these checks read the timeline

  await check('E4 status is neutral "HTTP nnn"; 4xx/5xx flagged as HTTP error, never as FAIL; verdicts are badges', async () => {
    const ok = panel.locator('li[data-kind=network]').filter({ hasText: '/ledger/check' }).first();
    const okText = await text(ok.getByTestId('http-status'));
    assert.match(okText, /^HTTP 200$/);
    assert.ok(!/PASS|FAIL/.test(await text(ok.locator('summary').first())), 'row summary shows no verdict word');
    assert.equal(await ok.locator('.http-neutral').count(), 1);
    const bad = panel.locator('li[data-kind=network]').filter({ hasText: '/extra' });
    const badTexts = await bad.getByTestId('http-status').allInnerTexts();
    assert.ok(badTexts.some(t => /HTTP 404.*HTTP error/s.test(t)) && badTexts.some(t => /HTTP 500.*HTTP error/s.test(t)), JSON.stringify(badTexts));
    assert.equal(await panel.locator('li[data-kind=network] .http-error').count(), 2);
    assert.ok(!badTexts.join(' ').includes('FAIL'));
    const verdict = panel.locator('.verdicts [data-verdict=PASS] .badge').first();
    assert.match(await text(verdict), /^✓ PASS$/);
    assert.match(await text(panel.locator('.verdicts [data-verdict=FAIL] .badge').first()), /^✗ FAIL$/);
    assert.match(await text(panel.locator('.verdicts [data-verdict=INCONCLUSIVE] .badge').first()), /^\? INCONCLUSIVE$/);
    const head = await text(panel.getByTestId('head-counts'));
    assert.match(head, /7 requests checked · 21 assertion results: ✓ 12 PASS ✗ 4 FAIL \? 5 INCONCLUSIVE · \d+ skipped/);
    const summary = await text(panel.getByTestId('assertion-line'));
    assert.match(summary, /7 checked against Fixture inventory: PASS 12, FAIL 4, INCONCLUSIVE 5, skipped \d+/);
    return `rows "${okText}" neutral, errors "${badTexts.map(t => t.replace(/\s+/g, ' ')).join(' | ')}"; badges ✓ PASS / ✗ FAIL / ? INCONCLUSIVE; header counts "${head}"`;
  });

  await check('E5 hosts collapsed to 3 with Show all; request id short with full value available', async () => {
    const hosts = panel.getByTestId('hosts');
    const before = await text(hosts);
    assert.match(before, /Show all 4/);
    assert.equal(before.split(',').length, 3);
    await hosts.getByRole('button', { name: /Show all/ }).click();
    assert.equal((await text(hosts)).split(",").length, 4);
    await hosts.getByRole('button', { name: 'Show fewer' }).click();
    const wrong = (await store()).events.find(e => e.route === flow.normalized && e.body.status === 'read' && e.body.fields[flow.link] === 2);
    const row = panel.locator('li[data-kind=network]').filter({ hasText: flow.normalized }).nth(1);
    await row.locator('summary').first().click();
    const idBox = row.getByTestId('request-id');
    const shown = await text(idBox.locator('.mono'));
    const fullAttr = await idBox.getAttribute('data-full-id');
    assert.ok(shown.length < fullAttr.length / 1.5, `short ${shown} vs full ${fullAttr}`);
    assert.ok(shown.includes('…'));
    await idBox.getByRole('button', { name: 'Show full id' }).click();
    assert.equal(await text(idBox.locator('.mono')), fullAttr);
    await idBox.getByRole('button', { name: 'Copy id' }).click();
    await idBox.getByRole('button', { name: 'Copied id' }).waitFor();
    const copied = await panel.evaluate(() => window.__copied.at(-1));
    assert.equal(copied, fullAttr);
    await shot('e-360-hosts-and-id.png');
    await row.locator('summary').first().click();
    // report keeps the complete id
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const card = panel.locator(`li.finding[data-verdict=FAIL][data-request=${JSON.stringify(wrong.id)}]`).first();
    await card.getByRole('button', { name: 'Copy report' }).click();
    await card.getByTestId('copy-result').waitFor();
    const report = await panel.evaluate(() => window.__copied.at(-1));
    assert.ok(report.includes(wrong.id), 'complete id in report');
    await panel.getByRole('button', { name: 'Timeline' }).click();
    return `hosts: "${before.replace(/\s+/g, ' ')}" then all 4; id shown "${shown}" (full ${fullAttr.length} chars via Show full id / Copy id); Copy report contains the complete id`;
  });

  await check('E5 compact sticky strip at 360x655 and 360x900: status, Start/Stop, mode and key counts stay visible while scrolling Timeline and Findings', async () => {
    const out = [];
    for (const height of [655, 900]) {
      await panel.setViewportSize({ width: 360, height });
      for (const view of ['Timeline', 'Findings']) {
        await panel.getByRole('button', { name: new RegExp('^' + view) }).click();
        const info = await panel.evaluate(async () => {
          const panelEl = document.querySelector('.panel');
          panelEl.scrollTop = panelEl.scrollHeight;
          await new Promise(resolve => setTimeout(resolve, 300));
          const strip = document.querySelector('[data-testid=strip]').getBoundingClientRect();
          const nav = document.querySelector('nav.views').getBoundingClientRect();
          return { top: strip.top, height: strip.height, scrolled: panelEl.scrollTop, navTop: nav.top, sh: panelEl.scrollHeight, ch: panelEl.clientHeight, parent: document.querySelector("[data-testid=strip]").parentElement.className };
        });
        // M4-T adds one recording-context line (about 17 px) to the strip: budget 80 -> 92 px.
        assert.ok(info.height <= 92, `strip ${info.height}px`);
        assert.ok(info.top <= 1 || (info.scrolled + info.ch >= info.sh - 1 && info.top + info.height <= info.ch), `strip neither stuck at top nor fully visible at the end of the scroll: ${JSON.stringify(info)} ${height} ${view}`);
        if (info.scrolled > 0) assert.ok(info.navTop < 0 || info.navTop >= info.height - 1, 'nav hidden under strip');
        for (const id of ['strip-counts', 'mode']) assert.ok(await panel.getByTestId(id).isVisible(), id);
        assert.ok(await panel.getByTestId('strip').getByRole('button', { name: /^Start new session$/ }).isVisible());
        assert.ok(await panel.getByTestId('strip').locator('.state').isVisible());
        await shot(`e-360x${height}-strip-${view.toLowerCase()}-scrolled.png`);
        out.push(`${height}/${view}: strip ${Math.round(info.height)} px, top ${Math.round(info.top)}, scrolled ${Math.round(info.scrolled)}`);
        await panel.evaluate(() => { document.querySelector('.panel').scrollTop = 0; });
      }
    }
    await panel.setViewportSize({ width: 360, height: 900 });
    await panel.getByRole('button', { name: /^Timeline/ }).click();
    return out.join('; ');
  });

  await check('E2 filters are view-only: counts and stored events identical with filters on and off', async () => {
    const baseStore = await store();
    const baseSerialized = JSON.stringify(baseStore.events);
    const baseDump = JSON.stringify(baseStore.dump);
    const baseVerdicts = await verdictSnapshot();
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const baseFindings = await text(panel.getByTestId('finding-counts'));
    await shot('e-360-findings-badges.png');
    await panel.getByRole('button', { name: 'Timeline' }).click();
    const total = (await store()).events.filter(e => e.kind === 'network').length;
    assert.match(await text(panel.getByTestId('visible-count')), new RegExp(`^${total}$`));
    const steps = [];
    const visible = async () => text(panel.getByTestId('visible-count'));
    const rows = () => panel.locator('li[data-kind=network]').count();
    await panel.getByLabel('Search endpoint or host').fill('ledger');
    const ledger = baseStore.events.filter(e => e.kind === 'network' && `${e.method} ${e.host}${e.route}`.toLowerCase().includes('ledger')).length;
    assert.equal(await rows(), ledger); assert.equal(await visible(), `${ledger} of ${total}`);
    steps.push(`search "ledger" ${await visible()}`);
    await panel.locator('.filter-bar').scrollIntoViewIfNeeded();
    await panel.evaluate(() => { const p = document.querySelector('.panel'); p.scrollTop = p.scrollHeight; });
    await shot('e-360-filters-active.png');
    await panel.getByLabel('Search endpoint or host').fill('');
    await sel('Method').selectOption('POST');
    assert.equal(await rows(), 1); steps.push(`method POST ${await visible()}`);
    await sel('Method').selectOption('');
    await sel('HTTP status').selectOption('4xx');
    assert.equal(await rows(), 1); steps.push(`status 4xx ${await visible()}`);
    await sel('HTTP status').selectOption('5xx');
    assert.equal(await rows(), 1);
    await sel('HTTP status').selectOption('');
    const hostName = new URL(extraUrls[0]).host;
    await sel('Host').selectOption(hostName);
    assert.equal(await rows(), 1); steps.push(`host ${hostName} ${await visible()}`);
    await panel.getByLabel('Search endpoint or host').fill('nothing-matches-this');
    assert.equal(await rows(), 0);
    await panel.getByTestId('no-visible').waitFor();
    assert.match(await visible(), /^0 of \d+$/);
    steps.push(`host + search with no match ${await visible()}`);
    // evidence and verdicts while filters are on
    const during = JSON.stringify((await store()).events);
    assert.equal(during, baseSerialized, 'stored events changed while filtering');
    assert.deepEqual(await verdictSnapshot(), baseVerdicts, 'verdict counts changed while filtering');
    await panel.getByRole('button', { name: /^Findings/ }).click();
    assert.equal(await text(panel.getByTestId('finding-counts')), baseFindings, 'Findings counts changed while filtering');
    await panel.getByRole('button', { name: 'Timeline' }).click();
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    assert.equal(await rows(), total); assert.equal(await visible(), `${total}`);
    assert.equal(await panel.getByRole('button', { name: 'Clear filters' }).count(), 0);
    const after = await store();
    assert.equal(JSON.stringify(after.events), baseSerialized);
    assert.equal(JSON.stringify(after.dump), baseDump);
    assert.deepEqual(await verdictSnapshot(), baseVerdicts);
    return `${steps.join('; ')}; stored events (${after.events.length}), store dump, verdict counts (${baseVerdicts.head}) and Findings counts identical with filters on, off and cleared`;
  });

  await check('E2 chip removes one filter; fixture verdict table unchanged', async () => {
    await sel('HTTP status').selectOption('2xx');
    await panel.getByLabel('Search endpoint or host').fill('catalog');
    assert.equal(await panel.locator('.chip').count(), 2);
    await panel.getByRole('button', { name: /Remove filter Search/ }).click();
    assert.equal(await panel.locator('.chip').count(), 1);
    await panel.getByRole('button', { name: 'Clear filters' }).click();
    assert.deepEqual(expected.map(e => e.outcomes.length), [3, 3, 3, 3, 3, 3, 3]);
    return 'removing the search chip left the status chip; Clear filters removed the rest';
  });
} catch (error) {
  failures.push(error); lines.push(`- ERROR: ${error.stack}`);
} finally {
  await context?.close();
  await fixture.close();
  await Promise.all(extra.map(server => new Promise(resolve => server.close(resolve))));
  const resolved = await realpath(userData).catch(() => null);
  if (resolved && path.dirname(resolved) === temp) await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
lines.push('', failures.length ? `RESULT: ${failures.length} failure(s)` : 'RESULT: all checks passed');
await writeFile(path.join(evidence, 'e-ui.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
if (failures.length) process.exit(1);
