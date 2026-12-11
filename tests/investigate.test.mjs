import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { start } from '../fixtures/report.mjs';
import { normalizeBody } from '../dist/normalize/index.js';
import { captureUrl, inspectBody, maskHeaders, unavailable } from '../dist/workspace/privacy.js';
import { bindSessionProfile, getRequestDetail, listEvents, recordEvent,
  saveRequest, saveSuite, saveSuiteRun, setSuiteBaseline, getSuite, getSavedRequest } from '../dist/store/index.js';

let fixture;
let receive;
let access = true;
const storage = { get: async () => ({}), set: async () => {}, remove: async () => {} };
globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
globalThis.chrome = {
  storage: { local: storage, session: storage },
  sidePanel: { setPanelBehavior: async () => {} },
  action: { setPopup: async () => {}, setTitle: async () => {}, setBadgeText: async () => {}, setIcon: async () => {} },
  runtime: { id: 'extension', onMessage: { addListener: listener => { receive = listener; } } },
  permissions: { contains: async () => access },
};
await import('../dist/background/index.js');

before(async () => { fixture = await start(); });
after(async () => { await fixture.close(); });
const command = message => new Promise(resolve => {
  assert.equal(receive(message, { id: chrome.runtime.id }, resolve), true);
});
async function reply(type, properties = {}) {
  const result = await command({ type, ...properties });
  assert.equal(result.ok, true, result.error);
  return result;
}
const resetCount = () => fetch(fixture.origin + '/__count/reset', { method: 'POST' });
const count = async () => (await fetch(fixture.origin + '/__count')).json();
const setOrders = orders => fetch(fixture.origin + '/__state', { method: 'POST', body: JSON.stringify({ orders }) });
const sessionId = 'recorded';
const eventBase = { version: 3, sessionId, targetId: 'tab', targetType: 'page', targetDepth: 0, frameId: null, frameType: 'main' };
const typeProfile = () => ({
  id: 'items-profile', name: 'Items API', matcher: { host: new URL(fixture.origin).host, method: 'GET', route: '/api/items' },
  fields: [['items']], rules: [{ id: 'items-list', kind: 'type', path: ['items'], type: 'array' }],
});
let report;
let ordersKey;
let originalRows;
let timestamp = 3;

async function capture(id, path, { method = 'GET', detail = true, headers = {}, fields = [] } = {}) {
  const url = fixture.origin + path;
  const response = await fetch(url, { method, headers });
  const text = await response.text();
  const mimeType = response.headers.get('content-type');
  const capture = {
    ...eventBase, id, requestId: id, kind: 'network', timestamp: timestamp++, method,
    host: new URL(url).host, route: new URL(url).pathname, status: response.status, mimeType,
    durationMs: 12, body: normalizeBody(text, mimeType, fields),
  };
  await recordEvent(capture, detail ? {
    ...captureUrl(url), sessionId, eventId: id, method,
    headers: maskHeaders(Object.entries(headers).map(([name, value]) => ({ name, value }))), body: unavailable('No body'),
    response: { status: response.status, durationMs: 12, headers: unavailable('No retained headers'), body: inspectBody(text, mimeType) },
  } : undefined);
}

const plan = async (groupKey, id = sessionId) => (await reply('investigate.plan', { sessionId: id, groupKey })).plan;
const run = async (groupKey, requestId, replacements) =>
  (await reply('investigate.run', { sessionId, groupKey, requestId, replacements })).result;

test('report groups occurrences and uses the latest stored GET beyond the display cap', async () => {
  const host = new URL(fixture.origin).host;
  await recordEvent({ ...eventBase, kind: 'capture-status', status: 'started', timestamp: 1, tabId: 10 },
    undefined, { title: 'Fixture', host, url: fixture.origin + '/' });
  await bindSessionProfile(sessionId, typeProfile());
  for (let i = 1; i <= 8; i++) await capture('orders-' + i, '/api/orders', { detail: i < 8 });
  await capture('items', '/api/items', { fields: [['items']] });
  await capture('checkout', '/api/checkout', { method: 'POST' });
  await capture('needs-value', '/api/unknown?token=fixture-captured-value');
  await capture('missing-detail', '/api/missing-detail', { detail: false });
  await recordEvent({ ...eventBase, id: 'console-id', kind: 'console', timestamp: timestamp++, source: 'consoleAPICalled',
    level: 'error', messages: ['Fixture console error'] });
  await recordEvent({ ...eventBase, kind: 'capture-status', status: 'stopped', timestamp: timestamp++, tabId: 10 });
  originalRows = await listEvents(sessionId);
  report = (await reply('report.get', { sessionId })).report;
  const orders = report.summary.groups.find(group => group.route === '/api/orders');
  ordersKey = orders.key;
  assert.equal(orders.occurrences, 8);
  assert.equal(orders.evidenceRefs.length, 5);
  assert.deepEqual(report.tab, { title: 'Fixture', host, url: fixture.origin + '/' });
  assert.equal(report.startedAt, 1);
  assert.equal(report.endedAt, originalRows.at(-1).event.timestamp);
  assert.equal(report.groupCount, report.summary.groups.length);
  assert.equal(report.occurrenceCount, report.summary.totalOccurrences);
  assert.equal(report.checked.filter(check => check.ran).length, 5);
  assert.equal(report.checked.at(-1).detail, 'Items API · 1 check');
  assert.equal(report.investigable[ordersKey].eventId, 'orders-7');
});

test('8 × HTTP 500 = 1 group × 8 and a replay sends exactly one GET', async () => {
  assert.equal(report.summary.groups.filter(group => group.route === '/api/orders').length, 1);
  assert.equal(report.summary.groups.find(group => group.key === ordersKey).occurrences, 8);
  await resetCount();
  const result = await run(ordersKey, 'count-once');
  assert.equal(result.headline, 'Reproduced');
  assert.equal(result.requestsSent, 1);
  assert.equal(result.replay.excerpt.length, 300);
  assert.ok(result.replay.excerpt.includes('"token":"[REDACTED]"'));
  assert.ok(!result.replay.excerpt.includes('fixture-body-token'));
  assert.deepEqual(await run(ordersKey, 'count-once'), result);
  assert.deepEqual(await count(), { 'GET /api/orders': 1 });
});

test('500 → 200 is not reproduced on this attempt', async () => {
  await resetCount();
  assert.equal((await setOrders(200)).ok, true);
  const result = await run(ordersKey, 'now-healthy');
  assert.equal(result.verdict, 'not-reproduced');
  assert.equal(result.headline, 'Not reproduced on this attempt');
  assert.equal(result.replay.status, 200);
  assert.deepEqual(await count(), { 'GET /api/orders': 1 });
});

test('500 → 401 is inconclusive with an explicit authentication explanation', async () => {
  await resetCount();
  await setOrders(401);
  const result = await run(ordersKey, 'auth');
  assert.equal(result.verdict, 'inconclusive');
  assert.equal(result.explanation, 'Replay was blocked by authentication (HTTP 401); the original failure was HTTP 500.');
  assert.deepEqual(await count(), { 'GET /api/orders': 1 });
});

test('the bound original profile type check reports expected array and actual object', async () => {
  await resetCount();
  const { key } = report.summary.groups.find(group => group.source === 'assertion');
  const result = await run(key, 'typed');
  assert.equal(result.verdict, 'reproduced');
  assert.equal(result.replay.status, 200);
  assert.equal(result.checks[0].verdict, 'PASS');
  assert.equal(result.checks[1].verdict, 'FAIL');
  assert.equal(result.checks[1].expected, 'array');
  assert.equal(result.checks[1].actual, 'object');
  assert.deepEqual(await count(), { 'GET /api/items': 1 });
});

test('POST, console, and missing request details are not replayed', async () => {
  await resetCount();
  for (const [match, reason, text] of [
    [group => group.route === '/api/checkout', 'not-get', /POST/],
    [group => group.kind === 'console-error', 'console', /console error/],
    [group => group.route === '/api/missing-detail', 'no-request-data', /No captured GET/],
  ]) {
    const { key } = report.summary.groups.find(match);
    assert.equal((await plan(key)).reason, reason);
    const result = await run(key, reason);
    assert.equal(result.verdict, 'not-replayed');
    assert.equal(result.requestsSent, 0);
    assert.match(result.explanation, text);
  }
  assert.deepEqual(await count(), {});
});

test('concurrent clicks share one request and both IDs resolve to the stored result', async () => {
  await resetCount();
  await setOrders(500);
  const [first, second] = await Promise.all([run(ordersKey, 'first-click'), run(ordersKey, 'second-click')]);
  assert.deepEqual(second, first);
  assert.deepEqual(await run(ordersKey, 'second-click'), first);
  const { results } = await reply('investigate.list', { sessionId });
  assert.equal(results.filter(result => result.id === first.id).length, 1);
  assert.deepEqual(await count(), { 'GET /api/orders': 1 });
  assert.deepEqual(await listEvents(sessionId), originalRows);
});

test('plan and run require permission and typed values before sending', async () => {
  await resetCount();
  const { key } = report.summary.groups.find(group => group.route === '/api/unknown');
  const typed = 'Q/A check!';
  access = false;
  try {
    const pending = await plan(key);
    assert.equal(pending.needsOrigin, 'http://127.0.0.1');
    assert.deepEqual(pending.needsValues, ['token']);
    assert.equal(pending.draft.query[0].value, '{{redacted:token}}');
    const blocked = await run(key, 'need-both');
    assert.equal(blocked.requestsSent, 0);
    assert.equal(blocked.needsOrigin, pending.needsOrigin);
    assert.deepEqual(blocked.needsValues, pending.needsValues);
  } finally {
    access = true;
  }
  const missing = await run(key, 'need-value', { token: '   ' });
  assert.equal(missing.requestsSent, 0);
  assert.deepEqual(missing.needsValues, ['token']);
  assert.deepEqual(await count(), {});
  const result = await run(key, 'value-supplied', { token: typed });
  assert.equal(result.verdict, 'reproduced');
  const excerpt = JSON.parse(result.replay.excerpt);
  assert.equal(excerpt.echo, '[REDACTED]');
  assert.equal(excerpt.encoded, '[REDACTED]');
  const { results } = await reply('investigate.list', { sessionId });
  assert.ok(!JSON.stringify(results).includes(typed));
  assert.ok(!JSON.stringify(results).includes(encodeURIComponent(typed)));
  assert.deepEqual(await count(), { 'GET /api/unknown': 1 });
});

test('run validates stale session IDs and unrelated group keys against storage', async () => {
  await resetCount();
  for (const input of [
    { sessionId: 'wrong-session', groupKey: ordersKey },
    { sessionId, groupKey: 'wrong-group' },
  ]) {
    const result = await command({ type: 'investigate.run', requestId: 'invalid', ...input });
    assert.equal(result.ok, false);
    assert.match(result.error, /session|finding/i);
  }
  assert.deepEqual(await count(), {});
});

test('Clear removes investigations and original evidence while keeping saved requests, suites, and baselines', async () => {
  const draft = (await plan(ordersKey)).draft;
  const saved = await saveRequest('Saved request', draft);
  await saveSuite({ id: 'suite', name: 'Suite', steps: [], baseline: null, createdAt: 1, updatedAt: 1 });
  const suiteRun = { id: 'baseline', suiteId: 'suite', requestId: 'suite-run', state: 'completed',
    steps: [], startedAt: 1, endedAt: 2 };
  await saveSuiteRun(suiteRun);
  await setSuiteBaseline('suite', suiteRun.id);
  assert.ok((await reply('investigate.list', { sessionId })).results.length);
  assert.ok(await getRequestDetail('orders-7'));
  await reply('ui.clear', { sessionId });
  assert.deepEqual((await reply('investigate.list', { sessionId })).results, []);
  assert.equal(await getRequestDetail('orders-7'), null);
  assert.equal((await getSuite('suite')).baseline.runId, suiteRun.id);
  assert.deepEqual(await getSavedRequest(saved.id), saved);
});
