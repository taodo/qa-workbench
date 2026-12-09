import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { frameNames, markers, pathMarkers, startFixture } from '../fixtures/site.mjs';

const evidence = 'evidence/T01';
await mkdir(evidence, { recursive: true });
const fixture = await startFixture(path.join(evidence, 'fixture-log.json'));
const extension = path.resolve('dist');
const binary = chromium.executablePath();
let context;
try {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: binary,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--site-per-process'],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const control = await context.newPage();
  await control.goto(new URL('/manifest.json', worker.url()).href);
  const tab = await context.newPage();
  const excludedTab = await context.newPage();
  await tab.goto(fixture.url);
  await excludedTab.goto(fixture.url + '?excluded');
  const versionSession = await context.newCDPSession(tab);
  const { product: browserVersion } = await versionSession.send('Browser.getVersion');
  await versionSession.detach();
  const invoke = async message => {
    const reply = await control.evaluate(message => chrome.runtime.sendMessage(message), message);
    assert.equal(reply?.ok, true, reply?.error);
    return reply.events;
  };
  async function start() {
    const tabId = await control.evaluate(async url => {
      const targets = await chrome.debugger.getTargets();
      return targets.find(target => target.url === url)?.tabId;
    }, fixture.url);
    assert.ok(tabId, 'selected tab ID');
    return invoke({
      type: 'capture.start', tabId,
      options: {
        responseFields: [['sample'], ['authToken']],
        consoleMessages: frameNames.flatMap(frame => [
          `fixture log ${frame}`, `fixture error ${frame}`,
          `before-first-start ${frame}`, `between-starts ${frame}`, `after-second-start ${frame}`,
        ]),
      },
    });
  }
  async function exercise(page, phase) {
    assert.equal(page.frames().length, 3);
    for (const frame of page.frames()) {
      await frame.evaluate(phase => window.exerciseFixture(phase), phase);
    }
  }
  async function snapshotUntil(predicate) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const events = await invoke({ type: 'capture.snapshot' });
      if (predicate(events)) return events;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Capture did not reach expected state');
  }
  async function logEachFrame(marker) {
    assert.equal(tab.frames().length, frameNames.length);
    for (const frame of tab.frames()) {
      const name = new URL(frame.url()).pathname.split('/').at(-1);
      await frame.evaluate(message => console.log(message), marker + ' ' + name);
    }
  }
  await logEachFrame('before-first-start');
  await start();
  await exercise(excludedTab, 'excluded');
  await exercise(tab, 'active');
  await snapshotUntil(events =>
    events.filter(event => event.kind === 'network' && event.route.includes('/active/')).length >= 12 &&
    events.filter(event => event.kind === 'console' && event.source === 'exceptionThrown').length >= 3);
  for (const frame of tab.frames()) await frame.evaluate(() => window.exercisePathRedaction());
  await snapshotUntil(events => events.filter(event => event.kind === 'network' &&
    event.route.includes('/path-redaction/')).length >= 9);
  const stopped = await invoke({ type: 'capture.stop' });
  const stored = await control.evaluate(async () => {
    const { getCurrentSession, listEvents } = await import(chrome.runtime.getURL('store/index.js'));
    const session = await getCurrentSession();
    return (await listEvents(session.sessionId)).map(row => row.event);
  });
  assert.ok(pathMarkers.every(marker => !JSON.stringify({ stopped, stored }).includes(marker)),
    'Fixture path secret present in captured or stored events');
  assert.deepEqual(stored, stopped);
  await exercise(tab, 'stopped');
  assert.deepEqual(await invoke({ type: 'capture.snapshot' }), stopped);

  await logEachFrame('between-starts');
  await excludedTab.close();
  await start();

  await exercise(tab, 'before-detach');
  await snapshotUntil(events => events.filter(event => event.kind === 'network' &&
    event.route.includes('/before-detach/')).length >= 12);
  await logEachFrame('after-second-start');
  await snapshotUntil(events => frameNames.every(frame => events.some(event =>
    event.kind === 'console' && event.messages.includes('after-second-start ' + frame))));
  await tab.close();
  const interrupted = await snapshotUntil(events => events.some(event => event.status === 'interrupted'));
  const terminal = interrupted.at(-1);
  const restartedAt = interrupted.find(event => event.status === 'started').timestamp;
  assert.equal(terminal.status, 'interrupted');
  assert.equal(terminal.reason, 'target_closed');
  assert.ok(Number.isFinite(terminal.timestamp));
  const survivingTab = await context.newPage();
  await survivingTab.goto(fixture.url);
  await exercise(survivingTab, 'after-detach');
  assert.deepEqual(await invoke({ type: 'capture.snapshot' }), interrupted);
  assert.equal(stopped.at(-1).status, 'stopped');

  const results = [];
  const comparison = ['# T01 live acceptance', '', `Chrome executable: ${binary}`,
    `Chrome product: ${browserVersion}`, '', 'Fixture records only /sample requests. Credential path cases are logged using expected masked paths.', ''];
  function check(label, run) {
    try {
      comparison.push(`- PASS ${label}: ${run()}`);
    } catch (error) {
      results.push(error);
      comparison.push(`- FAIL ${label}: ${error.message}`);
    }
  }
  const network = stopped.filter(event => event.kind === 'network' && event.route.startsWith('/sample/'));
  const orderedRows = rows => rows.sort((left, right) =>
    JSON.stringify(left).localeCompare(JSON.stringify(right)));
  for (const [depth, frame] of frameNames.entries()) {
    const frameRequests = network.filter(event => event.route.startsWith(`/sample/${frame}/`));
    const pathRequests = frameRequests.filter(event => event.route.includes('/path-redaction/'));
    const captured = frameRequests.filter(event => !event.route.includes('/path-redaction/'));
    const expected = fixture.rows.filter(row => row.frame === frame && row.phase === 'active');
    const target = depth ? 'iframe' : 'page';
    const label = `${frame} (${target}, depth ${depth})`;
    check(`a ${label}`, () => {
      const metadata = ({ method, route, status }) => [method, route, status];
      assert.deepEqual(orderedRows(captured.map(metadata)), orderedRows(expected.map(metadata)));
      assert.ok(captured.every(event => event.targetDepth === depth && event.targetType === target &&
        event.frameType === (depth ? 'iframe' : 'main') && event.durationMs >= 0));
      return `expected ${expected.length}, captured ${captured.length}; methods, routes, statuses and frame matched`;
    });
    check(`b ${label}`, () => {
      const actualBodies = captured.map(event => [
        event.method, event.route, event.status, event.body.fields?.sample ?? null,
      ]);
      const expectedBodies = expected.map(row => [row.method, row.route, row.status, row.sample]);
      assert.deepEqual(orderedRows(actualBodies), orderedRows(expectedBodies));
      assert.equal(new Set(captured.filter(event => event.route.endsWith('/repeat')).map(event => event.id)).size, 2);
      assert.deepEqual(captured.find(event => event.route.endsWith('/binary')).body,
        { status: 'unreadable', reason: 'unsupported-mime' });
      assert.equal(captured.find(event => event.method === 'POST').body.fields.authToken, '[REDACTED]');
      return '3 sample values matched, 2 repeat identities, 1 unsupported-mime, token masked';
    });
    check(`c ${label}`, () => {
      assert.equal(fixture.rows.filter(row => row.frame === frame && row.phase === 'stopped').length, 4);
      assert.equal(captured.filter(event => event.route.includes('/stopped/')).length, 0);
      return '4 post-Stop server requests, 0 captured';
    });
    check(`d ${label}`, () => {
      assert.equal(fixture.rows.filter(row => row.frame === frame && row.phase === 'after-detach').length, 4);
      const requests = interrupted.filter(event => event.kind === 'network' &&
        event.route.startsWith('/sample/' + frame + '/'));
      assert.equal(requests.filter(event => event.route.includes('/before-detach/')).length, 4);
      assert.equal(requests.filter(event => event.route.includes('/after-detach/')).length, 0);
      return `target_closed at ${new Date(terminal.timestamp).toISOString()}; 4 subsequent server requests, 0 captured`;
    });
    check(`f ${label}`, () => {
      const consoleEvents = stopped.filter(event => event.kind === 'console' &&
        event.targetDepth === depth && event.targetType === target);
      assert.ok(consoleEvents.some(event => event.level === 'log' &&
        event.messages.includes('fixture log ' + frame)));
      assert.ok(consoleEvents.some(event => event.source === 'consoleAPICalled' && event.level === 'error' &&
        event.messages.includes('fixture error ' + frame)));
      assert.ok(consoleEvents.some(event => event.source === 'exceptionThrown'));
      return 'log, console error and uncaught exception captured';
    });
    check(`path redaction ${label}`, () => {
      const cases = fixture.rows.filter(row => row.frame === frame && row.phase === 'path-redaction');
      assert.equal(cases.length, 3);
      assert.deepEqual(orderedRows(pathRequests.map(event => [
        event.method, event.route, event.status, event.body.fields?.sample,
      ])), orderedRows(cases.map(row => [row.method, row.route, row.status, row.sample])));
      assert.ok(pathRequests.every(event => event.targetDepth === depth && event.targetType === target));
      return '3/3 masked paths matched fixture expectations, with identical stored and exported events';
    });
    check(`console restart ${label}`, () => {
      const secondConsole = interrupted.filter(event => event.kind === 'console' &&
        event.targetDepth === depth && event.targetType === target);
      assert.ok(secondConsole.some(event => event.messages.includes('after-second-start ' + frame)));
      assert.ok(secondConsole.every(event => event.timestamp >= restartedAt),
        'Second capture contains a console event older than Start');
      assert.deepEqual(secondConsole.flatMap(event => event.messages), ['after-second-start ' + frame]);
      return 'fresh log present, zero console messages or exceptions from before Start';
    });
  }
  check('selected-tab isolation', () => {
    assert.equal(fixture.rows.filter(row => row.phase === 'excluded').length, 12);
    assert.ok(network.every(event => !event.route.includes('/excluded/')));
    return '12 requests on another tab, 0 captured';
  });
  const paths = ['captured-events.json', 'fixture-log.json'];
  const eventJson = JSON.stringify({ stopped, interrupted }, null, 2) + '\n';
  for (const marker of [...markers, ...pathMarkers]) {
    assert.ok(!eventJson.includes(marker), 'Fixture secret present in capture');
  }
  await fixture.save();
  await writeFile(path.join(evidence, paths[0]), eventJson);
  check('e all frames', () => 'zero fixture token, cookie or query marker matches in saved evidence');
  const report = comparison.join('\n') + '\n';
  const serialized = await Promise.all(paths.map(name => readFile(path.join(evidence, name), 'utf8')));
  for (const marker of markers) assert.ok(![...serialized, report].some(item => item.includes(marker)),
    'Fixture secret present in evidence');
  await writeFile(path.join(evidence, 'comparison.md'), report);
  for (const entry of await readdir('evidence', { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const bytes = await readFile(path.join(entry.parentPath, entry.name));
    assert.ok(pathMarkers.every(marker => !bytes.includes(marker)), 'Fixture path secret present in evidence');
  }
  console.log(report);
  if (results.length) throw new AggregateError(results, 'Live comparison failed');
} finally {
  await context?.close();
  await fixture.close();
}
