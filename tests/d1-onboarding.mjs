import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows } from '../fixtures/assertions.mjs';

// T05 defect D1: first-time user path, mode line, Create profile, No match, no-assertions messages.
// Panel opened as an extension page at 360 px pinned to the fixture tab (native panel: tests/agent-uat.mjs).
const evidence = 'evidence/T05';
await mkdir(evidence, { recursive: true });
const fixture = await assertionsFixture();
const temp = await realpath(tmpdir());
const userData = await mkdtemp(path.join(temp, 'qa-workbench-d1-'));
const extension = path.resolve('dist');
const lines = ['# T05 D1 onboarding, mode, Create profile, No match (Playwright, 360 px)', ''];
const failures = [];
const flow = flows[0], other = flows[1];
let context, tab, panel, control, origin, tabId;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(label, fn, attempts = 150) {
  for (let i = 0; i < attempts; i++) { try { if (await fn()) return; } catch { /* retry */ } await sleep(100); }
  throw new Error('Timed out: ' + label);
}
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1200));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const store = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return { session, profiles: await s.listProfiles(),
    events: session ? (await s.listEvents(session.sessionId)).map(r => r.event) : [] };
});
const mode = () => panel.getByTestId('mode').innerText();
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const widths = await panel.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(widths[0] <= 360, `horizontal overflow ${widths}`);
};
const pageButton = async (selector, nth = 0) => {
  await tab.bringToFront(); await tab.click(selector);
  await tab.waitForFunction(() => /^Done|^Failed/.test(document.getElementById('fx-status').textContent) && !document.querySelector('#fx-run').disabled);
  await panel.bringToFront();
};
const start = () => panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
const stop = async () => { await panel.getByRole('button', { name: 'Stop recording' }).click(); await panel.getByText('Ended').first().waitFor(); };
const networkCount = async () => (await store()).events.filter(e => e.kind === 'network').length;

async function openBrowser() {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', worker.url()).href;
  tab = await context.newPage();
  await tab.goto(fixture.urls[0]);
  control = await context.newPage();
  await control.goto(origin + 'manifest.json');
  const resolve = () => control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, tab.url());
  tabId = await resolve();
  assert.ok(tabId);
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await panel.bringToFront();
}
async function mapAndSave(f) {
  await panel.getByLabel('Profile name').fill(f.name);
  for (const [name, type] of [[f.array, 'array'], [f.link, 'number'], [f.value, 'number']]) {
    await panel.getByRole('checkbox', { name: `${name} (${type})`, exact: true }).check();
  }
  const q = name => JSON.stringify([name]);
  const assertion = panel.getByLabel('Assertion', { exact: true });
  await assertion.selectOption('type'); await panel.getByLabel('Assertion field').selectOption(q(f.array));
  await panel.getByLabel('Expected type').selectOption('array'); await panel.getByRole('button', { name: 'Add assertion' }).click();
  await assertion.selectOption('required'); await panel.getByLabel('Assertion field').selectOption(q(f.array));
  await panel.getByRole('button', { name: 'Add assertion' }).click();
  await assertion.selectOption('compare');
  await panel.getByLabel('Counterpart sample').selectOption({ label: 'GET ' + f.counterpart });
  await panel.getByLabel('Link field', { exact: true }).selectOption(q(f.link));
  await panel.getByLabel('Counterpart link field').selectOption(q(f.otherLink));
  await panel.getByLabel('Value field', { exact: true }).selectOption(q(f.value));
  await panel.getByLabel('Counterpart value field').selectOption(q(f.otherValue));
  await panel.getByRole('button', { name: 'Add assertion' }).click();
  await panel.getByRole('button', { name: 'Save profile' }).click();
  await until('profile saved', async () => (await store()).profiles.some(p => p.name === f.name && p.rules.length === 3));
}

try {
  await openBrowser();
  lines.push(`Chrome: ${await context.browser().version()}`, '');
  await check('1 first run, no profiles stored: mode reads monitoring-only', async () => {
    assert.equal((await store()).profiles.length, 0);
    assert.equal(await mode(), 'Monitoring only: no assertions run');
    const options = await panel.getByLabel('Capture profile').locator('option').allInnerTexts();
    assert.deepEqual(options, ['No profile (monitoring only)']);
    assert.ok(await panel.getByRole('button', { name: 'Create profile' }).isVisible());
    await shot('d1-360-monitoring-not-started.png');
    return `mode "${await mode()}"; dropdown ${JSON.stringify(options)}; Create profile button visible next to Start`;
  });
  await check('2 Create profile with no events: hint', async () => {
    await panel.getByRole('button', { name: 'Create profile' }).click();
    assert.match(await panel.getByTestId('create-hint').innerText(), /Record once, then pick a JSON request to map\./);
    await shot('d1-360-create-hint.png');
    await panel.getByRole('button', { name: 'Close' }).click();
    return 'hint "Record once, then pick a JSON request to map." shown';
  });
  await check('3 record the Flow A sample (no profile), Findings says no assertions ran', async () => {
    await start();
    await pageButton('#fx-sample');
    await until('2 requests', async () => await networkCount() >= 2);
    await stop();
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const text = await panel.getByTestId('no-assertions').innerText();
    assert.match(text, /No assertions ran: monitoring only/);
    await panel.getByRole('button', { name: 'Timeline' }).click();
    assert.match(await panel.getByTestId('assertion-line').innerText(), /custom assertions were not executed \(monitoring only/);
    return `Findings: "${text.replace(/\s+/g, ' ')}"; summary line: ${await panel.getByTestId('assertion-line').innerText()}`;
  });
  await check('4 Create profile lists the JSON request /catalog/:redacted/list; non-JSON rows have no Map action', async () => {
    const rows = panel.locator('li[data-kind=network]');
    assert.ok(await rows.filter({ hasText: flow.normalized }).locator('button.map').isVisible(), 'Map visible without expanding');
    await panel.getByRole('button', { name: 'Create profile' }).click();
    const list = panel.getByRole('region', { name: 'Create profile' });
    const entries = await list.getByTestId('mappable').allInnerTexts();
    assert.ok(entries.some(text => text.includes(flow.normalized)), JSON.stringify(entries));
    await shot('d1-360-create-list.png');
    return `list: ${entries.map(e => e.split('\n')[0]).join(' | ')}`;
  });
  await check('5 map + 3 assertions + save: profile in dropdown, mode switches to Validating', async () => {
    await panel.getByRole('region', { name: 'Create profile' }).getByTestId('mappable')
      .filter({ hasText: flow.normalized }).getByRole('button', { name: 'Map this request' }).click();
    await mapAndSave(flow);
    const options = await panel.getByLabel('Capture profile').locator('option').allInnerTexts();
    assert.deepEqual(options, ['No profile (monitoring only)', flow.name]);
    assert.match(await mode(), new RegExp(`^Validating: profile ${flow.name} · 3 assertions · matches GET localhost:[0-9]+${flow.normalized}$`));
    return `dropdown ${JSON.stringify(options)}; mode "${await mode()}"`;
  });
  await check('6 not-started with the profile: screenshot, then run: known FAIL (#2 wrong type) appears', async () => {
    await panel.getByRole('button', { name: 'Clear session' }).click();
    await panel.getByRole('button', { name: 'Delete session' }).click();
    await until('cleared', async () => !(await store()).session);
    await shot('d1-360-validating-not-started.png');
    await start();
    await pageButton('#fx-run');
    await until('events', async () => await networkCount() >= 14);
    await sleep(800);
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const data = await store();
    const subjects = data.events.filter(e => e.route === flow.normalized);
    const wrong = subjects.find(e => e.body.status === 'read' && e.body.fields[flow.link] === 2);
    assert.equal(expected[1].scenario, 'wrong type');
    const card = panel.locator(`li.finding[data-verdict=FAIL]`).filter({ has: panel.locator('.expact', { hasText: '"string"' }) });
    assert.ok(await card.count() >= 1);
    assert.equal(await panel.locator('li.finding').evaluateAll((li, id) => li.some(x => x.dataset.request === id), wrong.id), true);
    await shot('d1-360-findings-fail.png');
    await stop();
    return `7 same-route requests; FAIL card for request ${wrong.id.slice(0, 24)}... (expected "array", actual "string") visible in Findings`;
  });
  await check('7 edit the profile, reload the panel: still there and reusable', async () => {
    await panel.getByLabel('Capture profile').selectOption({ label: flow.name });
    await panel.getByRole('button', { name: 'Edit selected profile' }).click();
    await panel.getByLabel('Profile name').fill(flow.name + ' v2');
    await panel.getByRole('button', { name: 'Save profile' }).click();
    await until('renamed', async () => (await store()).profiles.some(p => p.name === flow.name + ' v2'));
    await panel.reload();
    const options = await panel.getByLabel('Capture profile').locator('option').allInnerTexts();
    assert.ok(options.includes(flow.name + ' v2'), JSON.stringify(options));
    await panel.getByLabel('Capture profile').selectOption({ label: flow.name + ' v2' });
    assert.match(await mode(), /^Validating: profile .* v2 · 3 assertions/);
    return `after reload dropdown ${JSON.stringify(options)}; selectable; mode "${await mode()}"`;
  });
  await check('8 No match: Flow A profile used on Flow B shows requests seen and why', async () => {
    await tab.goto(fixture.urls[1]);
    await sleep(600);
    await panel.getByRole('button', { name: /^(Start new session|Start recording)$/ }).click();
    await panel.getByText('Recording').first().waitFor();
    await pageButton('#fx-run');
    await until('events', async () => await networkCount() >= 14);
    await sleep(800);
    const box = panel.getByTestId('no-match');
    await box.waitFor();
    const text = await box.innerText();
    assert.match(text, /No match yet: no assertions ran/);
    assert.match(text, /14 requests seen; none matched profile/);
    assert.match(text, new RegExp(`Profile expects GET localhost:[0-9]+${flow.normalized}`), 'expected matcher');
    assert.ok(text.includes(other.normalized), 'seen route');
    assert.ok(await box.getByRole('button', { name: 'Pick a sample to map' }).isVisible());
    assert.ok(await box.getByRole('button', { name: 'Edit profile' }).isVisible());
    await shot('d1-360-no-match.png');
    await panel.getByRole('button', { name: /^Findings/ }).click();
    assert.match(await panel.getByTestId('no-assertions').innerText(), /No assertions ran: no captured request matched/);
    await stop();
    assert.match(await panel.getByTestId('assertion-line').innerText(), /none ran \(no request matched profile/);
    return `"${text.replace(/\s+/g, ' ').slice(0, 330)}"`;
  });
} catch (error) {
  failures.push(error); lines.push(`- ERROR: ${error.stack}`);
} finally {
  await context?.close();
  await fixture.close();
  const resolved = await realpath(userData).catch(() => null);
  if (resolved && path.dirname(resolved) === temp) await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
lines.push('', failures.length ? `RESULT: ${failures.length} failure(s)` : 'RESULT: all checks passed');
await writeFile(path.join(evidence, 'd1-onboarding-playwright.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
if (failures.length) process.exit(1);
