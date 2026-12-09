import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows, secrets } from '../fixtures/assertions.mjs';

const evidence = 'evidence/T03';
await mkdir(evidence, { recursive: true });
const fixture = await assertionsFixture();
const temp = await realpath(tmpdir());
const userData = await mkdtemp(path.join(temp, 'qa-workbench-t03-'));
const extension = path.resolve('dist');
const binary = chromium.executablePath();
const report = ['# T03 live assertions', '', `Chrome executable: ${binary}`];
const exports = [];
let context, tab, panel, control, origin;
const viewport = { width: 360, height: 900 };

async function openBrowser() {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: binary, viewport,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', worker.url()).href;
  tab = await context.newPage();
  await tab.goto(fixture.urls[0]);
  const cdp = await context.newCDPSession(tab);
  const { product } = await cdp.send('Browser.getVersion');
  await cdp.detach();
  control = await context.newPage();
  await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, tab.url());
  assert.ok(tabId);
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  return product;
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
const profileSelect = () => panel.getByLabel('Capture profile');
const start = () => panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
const stop = () => panel.getByRole('button', { name: 'Stop recording' }).click();
const timeline = () => panel.getByRole('region', { name: 'Timeline' });
const networkRows = () => timeline().locator('li[data-kind=network]');
const quotePath = name => JSON.stringify([name]);
const scan = values => {
  const serialized = JSON.stringify(values);
  assert.ok(secrets.every(secret => !serialized.includes(secret)), 'Fixture secret in stored/exported data');
};

async function store() {
  return control.evaluate(async () => {
    const store = await import(chrome.runtime.getURL('store/index.js'));
    const session = await store.getCurrentSession();
    return { session, profiles: await store.listProfiles(),
      events: session ? (await store.listEvents(session.sessionId)).map(row => row.event) : [] };
  });
}

async function assertWidth(screenshot, section) {
  const widths = await panel.evaluate(section => {
    const element = document.querySelector(section);
    return [document.documentElement.scrollWidth, element.scrollWidth, element.clientWidth];
  }, section);
  assert.ok(widths[0] <= 360 && widths[1] <= widths[2], `Horizontal overflow: ${widths}`);
  await panel.screenshot({ path: path.join(evidence, screenshot) });
}

async function configure(flow, url, screenshot) {
  await tab.goto(url);
  await profileSelect().selectOption('');
  await start();
  await tab.evaluate(() => window.sampleFixture());
  await waitFor(async () => await networkRows().count() === 2, 'Two sample requests expected');
  await stop();
  const home = networkRows().filter({ hasText: flow.normalized }).first();
  await home.locator('summary').first().click();
  await home.getByRole('button', { name: 'Map this request' }).click();
  await panel.getByLabel('Profile name').fill(flow.name);
  if (flow.pattern) await panel.getByLabel('Route', { exact: true }).fill(flow.pattern);
  await panel.getByRole('checkbox', { name: flow.array + ' (array)', exact: true }).check();
  await panel.getByRole('checkbox', { name: flow.link + ' (number)', exact: true }).check();
  await panel.getByRole('checkbox', { name: flow.value + ' (number)', exact: true }).check();
  assert.equal(await panel.getByRole('checkbox', { name: /authToken/ }).count(), 0);
  const sampleData = await store();
  const primary = sampleData.events.find(event => event.route === flow.normalized);
  assert.deepEqual(primary.body.fields, {});
  assert.equal(primary.body.json.selectedPaths.length, 0);
  scan(sampleData);
  const assertion = panel.getByLabel('Assertion', { exact: true });
  await assertion.selectOption('type');
  await panel.getByLabel('Assertion field').selectOption(quotePath(flow.array));
  await panel.getByLabel('Expected type').selectOption('array');
  await panel.getByRole('button', { name: 'Add assertion' }).click();
  await assertion.selectOption('required');
  await panel.getByLabel('Assertion field').selectOption(quotePath(flow.array));
  await panel.getByRole('button', { name: 'Add assertion' }).click();
  await assertion.selectOption('compare');
  await panel.getByLabel('Counterpart sample').selectOption({ label: 'GET ' + flow.counterpart });
  await panel.getByLabel('Link field', { exact: true }).selectOption(quotePath(flow.link));
  await panel.getByLabel('Counterpart link field').selectOption(quotePath(flow.otherLink));
  await panel.getByLabel('Value field', { exact: true }).selectOption(quotePath(flow.value));
  await panel.getByLabel('Counterpart value field').selectOption(quotePath(flow.otherValue));
  await panel.getByRole('button', { name: 'Add assertion' }).click();
  if (screenshot) {
    await panel.locator('.profile-editor').evaluate(editor => { editor.scrollTop = 0; });
    await assertWidth('360-mapping.png', '.profile-editor');
  }
  await panel.getByRole('button', { name: 'Save profile' }).click();
  await waitFor(async () => (await store()).profiles.some(profile => profile.name === flow.name &&
    profile.fields.length === 3 && profile.rules.length === 3), 'Profile was not saved');
  report.push(`- PASS configuration ${flow.name}: 3 mapped fields and 3 assertions saved from panel samples`);
}

async function assertProfiles() {
  await waitFor(async () => await profileSelect().locator('option').count() === 3, 'Both profiles selectable');
  assert.deepEqual((await store()).profiles.map(profile => profile.name).sort(), flows.map(flow => flow.name).sort());
}

async function runFlow(flow, url, index) {
  await tab.goto(url);
  await profileSelect().selectOption({ label: flow.name });
  await start();
  await tab.evaluate(() => window.runFixture());
  const active = fixture.requests.filter(request => request.flow === flow.name && request.phase === 'active');
  await waitFor(async () => await networkRows().count() === active.length, 'Fixture and network counts differ');
  await stop();
  const data = await store();
  const events = data.events.filter(event => event.kind === 'network');
  scan(data);
  const subject = events.filter(event => event.route === flow.normalized);
  assert.equal(subject.length, expected.length);
  assert.equal(new Set(subject.map(event => event.id)).size, expected.length);
  const subjectsByKey = new Map(subject.map(event => [
    event.body.status === 'read' ? event.body.fields[flow.link] : 5, event,
  ]));
  assert.equal(subjectsByKey.size, expected.length);
  const verdicts = panel.locator('.verdicts');
  const actualChecks = [];
  for (const [position, item] of expected.entries()) {
    const event = subjectsByKey.get(position + 1);
    assert.ok(event, 'Expected request for ' + item.scenario);
    const details = await verdicts.locator('[data-request]').evaluateAll((rows, id) => {
      const target = rows.find(row => row.dataset.request === id);
      return [...target.querySelectorAll('[data-verdict]')].map(row => ({
        verdict: row.dataset.verdict, text: row.textContent,
      }));
    }, event.id);
    assert.deepEqual(details.map(row => row.verdict), item.outcomes, item.scenario);
    for (const row of details) assert.match(row.text, /Expected.+Actual/);
    actualChecks.push({ ...item, actual: details });
  }
  assert.match(actualChecks[1].actual[0].text, /Unexpected field type.*Expected "array".*Actual "string"/s);
  assert.match(actualChecks[2].actual[1].text, /Field absent.*Expected "present".*Actual "absent"/s);
  assert.match(actualChecks[3].actual[2].text, /No matching counterpart/);
  assert.match(actualChecks[4].actual[0].text, /unsupported-mime/);
  assert.match(actualChecks[5].actual[2].text, /Multiple matching counterparts/);
  assert.match(actualChecks[6].actual[2].text, /Values violated the relation.*"value":8.*Actual 12/s);
  assert.equal(await panel.getByTestId('checked').innerText(), '7 checked');
  assert.equal(await panel.getByTestId('failed').innerText(), '3 FAIL');
  assert.equal(await panel.getByTestId('skipped').innerText(), '7 skipped');

  await control.evaluate(async event => {
    const { recordEvent } = await import(chrome.runtime.getURL('store/index.js'));
    await recordEvent(event);
  }, subject[0]);
  await tab.evaluate(() => window.afterStop());
  await panel.reload();
  await panel.getByTestId('checked').waitFor();
  assert.equal(await panel.getByTestId('checked').innerText(), '7 checked');
  assert.equal(fixture.requests.filter(request => request.flow === flow.name &&
    request.phase === 'after-stop').length, 1);
  assert.deepEqual((await store()).events, data.events);
  assert.equal(await verdicts.locator('[data-request]').count(), 7);
  await assertWidth(`360-verdicts-${index}.png`, '.verdicts');
  exports.push({ flow: flow.name, data, verdicts: actualChecks });
  report.push(`- PASS ${flow.name}: all 7 cases matched, 7 skipped, 3 FAIL; 7 distinct same-route IDs; replay and post-Stop request added 0`);
}

try {
  report.push(`Chrome product: ${await openBrowser()}`, '');
  for (const [i, flow] of flows.entries()) await configure(flow, fixture.urls[i], i === 0);
  const firstProfile = flows[0];
  await profileSelect().selectOption({ label: firstProfile.name });
  await panel.getByRole('button', { name: 'Edit selected profile' }).click();
  await panel.getByLabel('Profile name').fill(firstProfile.name + ' edited');
  await panel.getByRole('button', { name: 'Save profile' }).click();
  await waitFor(async () => (await store()).profiles.some(profile =>
    profile.name === firstProfile.name + ' edited'), 'Existing profile edit did not persist');
  firstProfile.name += ' edited';
  await panel.reload();
  await assertProfiles();
  await context.close();
  context = undefined;
  await openBrowser();
  await assertProfiles();
  report.push('- PASS both profiles remained editable and selectable after panel reload and Chrome relaunch');
  for (const [index, flow] of flows.entries()) await runFlow(flow, fixture.urls[index], index + 1);
  const files = [
    ['stored-events-and-verdicts.json', exports],
    ['fixture-expected-and-log.json', { expected, requests: fixture.requests }],
  ];
  for (const [name, value] of files) {
    scan(value);
    await writeFile(path.join(evidence, name), JSON.stringify(value, null, 2) + '\n');
    scan(await readFile(path.join(evidence, name), 'utf8'));
  }
  report.push('- PASS zero fake token or unmapped value matches in IndexedDB and exported evidence',
    '- PASS mapping and verdicts fit 360 px without horizontal scrolling');
  await writeFile(path.join(evidence, 'comparison.md'), report.join('\n') + '\n');
  console.log(report.join('\n'));
} finally {
  await context?.close();
  await fixture.close();
  const resolved = await realpath(userData);
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('qa-workbench-t03-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
