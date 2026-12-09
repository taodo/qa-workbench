import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { consoleToken, technicalFixture } from '../fixtures/technical.mjs';
import { bodyAvailability, classifyRequest, technicalFindings } from '../dist/technical/index.js';

const evidence = 'evidence/T05E';
await mkdir(evidence, { recursive: true });
const fixtureLog = path.join(evidence, 'fixture-log.json');
const fixture = await technicalFixture({ logPath: fixtureLog });
const extension = path.resolve('dist');
let context;
let results;
try {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', executablePath: chromium.executablePath(),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const control = await context.newPage();
  const selected = await context.newPage();
  const excluded = await context.newPage();
  await control.goto(new URL('/manifest.json', worker.url()).href);
  await selected.goto(fixture.url);
  await excluded.goto(fixture.url + '?excluded');
  const cdp = await context.newCDPSession(selected);
  const { product: browser } = await cdp.send('Browser.getVersion');
  await cdp.detach();
  assert.match(browser, /^Chrome\//);

  const tabId = await control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, fixture.url);
  assert.ok(tabId);
  const invoke = async message => {
    const reply = await control.evaluate(payload => chrome.runtime.sendMessage(payload), message);
    assert.equal(reply?.ok, true, reply?.error);
    return reply.events;
  };
  const snapshotUntil = async predicate => {
    let events;
    for (let attempt = 0; attempt < 100; attempt++) {
      events = await invoke({ type: 'capture.snapshot' });
      if (predicate(events)) return events;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Capture did not reach expected state: ' + JSON.stringify(events));
  };

  await invoke({ type: 'capture.start', tabId });
  await excluded.evaluate(async () => {
    await fetch('/cases/excluded');
    console.error('Excluded tab marker');
  });
  await selected.getByRole('button', { name: '4. Technical cases (fixture)' }).click();
  await selected.waitForFunction(() => /^(Done|Failed)/.test(document.getElementById('fx-status').textContent));
  assert.equal(await selected.locator('#fx-status').textContent(), 'Done');
  const expectedRoutes = [...new Set(fixture.requests.filter(row => row.route !== '/cases/excluded').map(row => row.route))];
  await snapshotUntil(events =>
    expectedRoutes.every(route => events.some(event => event.route === route)) &&
    events.some(event => event.route === '/collect/beacon') &&
    events.some(event => event.source === 'exceptionThrown'));
  const stopped = await invoke({ type: 'capture.stop' });
  const stored = await control.evaluate(async () => {
    const { getCurrentSession, listEvents } = await import(chrome.runtime.getURL('store/index.js'));
    const session = await getCurrentSession();
    return (await listEvents(session.sessionId)).map(row => row.event);
  });
  assert.deepEqual(stored, stopped);

  await invoke({ type: 'capture.start', tabId });
  const holdRequested = selected.waitForRequest('**/cases/hold');
  await selected.evaluate(() => { void fetch('/cases/hold').catch(() => {}); });
  await holdRequested;
  for (let attempt = 0; attempt < 100 && !fixture.requests.some(row => row.route === '/cases/hold'); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await selected.close();
  const interrupted = await snapshotUntil(events => events.some(event => event.status === 'interrupted'));
  assert.equal(interrupted.at(-1).reason, 'target_closed');

  await fixture.save();
  const expected = JSON.parse(await readFile(fixtureLog, 'utf8'));
  const network = stored.filter(event => event.kind === 'network');
  const expectedNetwork = new Map(expected.requests.filter(row => row.route !== '/cases/excluded' &&
    row.route !== '/cases/hold').map(row => [row.route, row]));
  const expectedIds = [];
  const requests = [];
  const tabHost = new URL(fixture.url).host;
  assert.equal(expectedNetwork.size, 16, 'All scripted fixture cases reached the server');
  assert.equal(expected.requests.filter(row => row.route === '/cases/excluded').length, 1);
  assert.ok(!stored.some(event => event.route === '/cases/excluded' || event.messages?.includes('Excluded tab marker')));
  assert.equal(network.length, expectedNetwork.size);
  for (const event of network) {
    const row = expectedNetwork.get(event.route);
    assert.ok(row, 'unexpected or duplicate route ' + event.route);
    expectedNetwork.delete(event.route);
    const availability = bodyAvailability(event);
    const flags = classifyRequest(event, { tabHost });
    const label = event.route;
    assert.equal(event.version, 3);
    assert.equal(event.status, row.status, label);
    assert.equal(event.host, row.host, label);
    assert.equal(event.method, row.method, label);
    assert.equal(availability.category, row.category, label);
    assert.equal(flags.resourceType, row.resourceType, label);
    assert.equal(flags.isFetchXhr, ['Fetch', 'XHR'].includes(row.resourceType), label);
    assert.equal(flags.isJson, row.category === 'json' || ['/cases/zero-length', '/cases/cancel'].includes(label), label);
    assert.equal(flags.isStatic, row.static ?? false, label);
    assert.equal(flags.isThirdParty, row.thirdParty ?? false, label);
    assert.equal(flags.isLikelyTracking, row.tracking ?? false, label);
    assert.equal(!!flags.trackingReason, row.tracking ?? false, label);
    assert.equal(event.failure?.canceled ?? false, row.canceled ?? false, label);
    if (row.finding) expectedIds.push([row.finding, event.id]);
    requests.push({ route: event.route, id: event.id, availability, flags });
  }
  const redirect = network.find(event => event.route === '/cases/redirect');
  const final = network.find(event => event.route === '/cases/redirected');
  assert.equal(redirect.requestId, final.requestId);
  assert.notEqual(redirect.id, final.id);
  const pixel = network.find(event => event.route === '/collect/pixel.gif');
  assert.equal(pixel.isOnePixelGif, true);
  assert.match(classifyRequest(pixel, { tabHost }).trackingReason, /GIF/);

  const hold = interrupted.find(event => event.route === '/cases/hold');
  const expectedHold = expected.requests.find(row => row.route === '/cases/hold');
  assert.ok(expectedHold && hold);
  assert.equal(bodyAvailability(hold).category, expectedHold.category);
  assert.equal(hold.body.reason, 'session-interrupted');
  assert.deepEqual(technicalFindings(interrupted), []);

  const consoleEvents = stored.filter(event => event.kind === 'console');
  assert.equal(consoleEvents.length, expected.console.length);
  for (const expectedEvent of expected.console) {
    const actual = consoleEvents.find(event => event.source === expectedEvent.source && event.level === expectedEvent.level);
    assert.ok(actual?.id);
    expectedIds.push([expectedEvent.finding, actual.id]);
  }
  const findings = technicalFindings(stored);
  assert.deepEqual(findings.map(({ kind, eventId }) => [kind, eventId]).sort(), expectedIds.sort());
  for (const { kind, eventId, id, evidenceRefs } of findings) {
    assert.equal(id, kind + ':' + eventId);
    assert.deepEqual(evidenceRefs, [eventId]);
  }
  assert.match(findings.find(item => item.kind === 'console-error').detail, /Fixture console error token=\[REDACTED\]/);
  assert.ok(!JSON.stringify({ stored, interrupted, findings }).includes(consoleToken), 'Fake token present in evidence');
  results = {
    browser, tabHost, requests, expectedFindings: expectedIds, findings, stored, interrupted,
    isolatedRequests: 1, canceledRequests: network.filter(event => event.failure?.canceled).length, fakeTokenHits: 0,
  };
  await writeFile(path.join(evidence, 'live.json'), JSON.stringify(results, null, 2) + '\n');
} finally {
  await context?.close();
  await fixture.close();
}
console.log(`${results.browser}: ${results.requests.length} network cases, ${results.findings.length} exact findings, 1 cancellation, 1 excluded-tab request, 1 interrupted body, 0 token hits.`);
