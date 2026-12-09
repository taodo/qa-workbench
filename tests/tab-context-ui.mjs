import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// M4-T: the panel says which tab is recorded and which tab is being viewed; it never switches capture.
const evidence = 'evidence/M4/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M4-T tab-context UI (Playwright, 360 px)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = title => `<!doctype html><title>${title}</title><body>${title}</body>`;
const server = http.createServer((req, res) => {
  const long = 'Very long recorded page title that must be truncated safely <b>x</b>' ;
  const title = req.url.startsWith('/a') ? 'Checkout ‮evil‬ app A' : req.url.startsWith('/c') ? long : 'Admin console B';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(title));
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-tabctx-'));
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
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 700 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const tabA = await context.newPage(); await tabA.goto(base + '/a');
  const tabB = await context.newPage(); await tabB.goto(base + '/b');
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const idOf = url => control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, url);
  const idA = await idOf(tabA.url()), idB = await idOf(tabB.url());
  const panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + idA);
  await tabA.bringToFront();
  const ctx = () => panel.getByTestId('tab-context');
  const note = () => panel.getByTestId('tab-context-note');
  const shot = async name => {
    await panel.screenshot({ path: path.join(evidence, name) });
    const widths = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
    assert.ok(widths[0] <= 360 && widths[1] <= widths[2], `horizontal overflow ${widths}`);
  };
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();

  await check('on the recorded tab: title (safe), host and "You are viewing the recorded tab."', async () => {
    await note().filter({ hasText: 'You are viewing the recorded tab.' }).waitFor();
    const line = await panel.getByTestId('tab-recording').innerText();
    assert.match(line, /^Recording: Checkout .*app A · Host: 127\.0\.0\.1:\d+$/);
    assert.ok(!/[‪-‮]/.test(line), 'bidi controls stripped');
    assert.equal(await panel.getByTestId('return-to-recorded').count(), 0);
    await shot('m4t-1-viewing-recorded.png');
    return line;
  });
  await check('switch to tab B: names the other tab, says recording stays, offers Return', async () => {
    await tabB.bringToFront();
    await panel.getByTestId('tab-viewing').waitFor();
    const text = await note().innerText();
    assert.match(text, /Currently viewing: Admin console B\. Recording remains attached to the original tab\./);
    assert.equal(await ctx().getAttribute('data-mode'), 'other');
    assert.match(await panel.getByTestId('tab-recording').innerText(), /Checkout/);
    await shot('m4t-2-viewing-other.png');
    return text.replace(/\s+/g, ' ');
  });
  await check('capture stays on tab A while viewing B (session tab unchanged)', async () => {
    const tabId = await control.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession()).tabId);
    assert.equal(tabId, idA);
    return `session.tabId ${tabId} == A`;
  });
  await check('Return to recorded tab activates tab A and flips the line back', async () => {
    await panel.getByTestId('return-to-recorded').click();
    await note().filter({ hasText: 'You are viewing the recorded tab.' }).waitFor();
    const active = await control.evaluate(async ids => Promise.all(ids.map(async id => (await chrome.tabs.get(id)).active)), [idA, idB]);
    assert.deepEqual(active, [true, false]);
    return 'tab A active again, session unchanged';
  });
  await check('navigating the recorded tab updates the title; long title is truncated', async () => {
    await tabA.goto(base + '/c');
    await panel.getByTestId('tab-recording').filter({ hasText: 'Very long' }).waitFor();
    const line = await panel.getByTestId('tab-recording').innerText();
    assert.ok(line.includes('…'), line);
    const overflow = await panel.getByTestId('tab-recording').evaluate(el => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis');
    assert.ok(overflow);
    return line;
  });
  await check('another tab with the same title and host is called out, not mistaken for the recorded tab', async () => {
    const tabC = await context.newPage(); await tabC.goto(base + '/c');
    await tabC.goto(base + '/c');
    await tabA.goto(base + '/c'); // recorded tab and tab C now share title and host
    await tabC.bringToFront();
    await panel.getByTestId('tab-viewing').filter({ hasText: 'same title' }).waitFor();
    const text = await panel.getByTestId('tab-viewing').innerText();
    assert.match(text, /^Currently viewing: another tab with the same title \(127\.0\.0\.1:\d+\)\.$/);
    assert.equal(await panel.getByTestId('return-to-recorded').count(), 1);
    await shot('m4t-4-same-title-other-tab.png');
    await panel.getByTestId('return-to-recorded').click();
    await panel.getByTestId('tab-context-note').filter({ hasText: 'You are viewing the recorded tab.' }).waitFor();
    await tabC.close();
    return text;
  });
  await check('closing the recorded tab: panel says closed, capture target is not switched', async () => {
    await tabB.bringToFront();
    await tabA.close();
    await panel.getByTestId('tab-context').filter({ hasText: /closed/ }).waitFor();
    const text = await ctx().innerText();
    assert.match(text, /Recorded tab is closed/);
    assert.equal(await panel.getByTestId('return-to-recorded').count(), 0);
    const session = await control.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession()));
    assert.equal(session.tabId, idA, 'session tab not retargeted');
    assert.notEqual(session.tabId, idB);
    await shot('m4t-3-recorded-tab-closed.png');
    return `${text.replace(/\s+/g, ' ')} (session state ${session.state})`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); }
finally {
  await context?.close().catch(() => {});
  server.close();
  await sleep(300);
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'tab-context-ui.md'), report);
console.log(report);
if (failures.length) { console.error('tab-context UI failed'); process.exit(1); }
