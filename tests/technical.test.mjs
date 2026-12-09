import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Recorder } from '../dist/capture/recorder.js';
import { bodyAvailability, classifyRequest, technicalFindings } from '../dist/technical/index.js';

const base = {
  version: 3, sessionId: 'session', targetId: 'target', timestamp: 1234,
  frameId: 'frame', frameType: 'main', targetType: 'page', targetDepth: 0,
};
const net = (extra = {}) => ({
  ...base, kind: 'network', id: 'request', requestId: 'cdp', method: 'GET',
  host: 'example.test:8080', route: '/data', status: 200, durationMs: 3, mimeType: 'application/json',
  body: { status: 'read', fields: null, json: { shape: [], selectedPaths: [] } }, ...extra,
});
const log = (extra = {}) => ({
  ...base, kind: 'console', id: 'console', source: 'consoleAPICalled', level: 'error', messages: [], ...extra,
});
const unreadable = (reason, detail) => ({ status: 'unreadable', reason, ...(detail ? { detail } : {}) });

test('body availability covers all categories, reason codes, and legacy events', () => {
  assert.equal(bodyAvailability(net()).category, 'json');
  assert.equal(bodyAvailability(net({ version: 1, body: { status: 'read', fields: null } })).category, 'json');
  assert.equal(bodyAvailability(net({ body: { status: 'read', fields: null }, mimeType: 'text/html' })).category, 'text');
  for (const [category, reasons] of [
    ['unsupported-type', ['unsupported-mime']],
    ['empty', ['empty']],
    ['capture-limit', ['redirect', 'body-evicted', 'no-resource', 'cache-without-body', 'session-interrupted', 'missing-response']],
    ['retrieval-failed', ['loading-failed', 'unavailable', 'invalid-json', 'retrieval-failed']],
  ]) {
    for (const reason of reasons) {
      const result = bodyAvailability(net({ body: unreadable(reason) }));
      assert.equal(result.category, category, reason);
      assert.ok(result.reason.length > 0);
    }
  }
  assert.deepEqual(bodyAvailability(net({ body: unreadable('retrieval-failed', 'Protocol failure') })),
    { category: 'retrieval-failed', reason: 'Protocol failure' });
  assert.equal(bodyAvailability(net({ body: unreadable('loading-failed'), failure: { errorText: 'net::ERR_ABORTED', canceled: true } })).reason,
    'net::ERR_ABORTED');
  assert.equal(bodyAvailability(net({ version: 1, status: 304, body: unreadable('unsupported-mime') })).category, 'empty');
});

test('request metadata uses resource type, MIME, host and explainable tracking indicators', () => {
  const options = { tabHost: 'EXAMPLE.test:8080' };
  const classify = (extra, config = options) => classifyRequest(net(extra), config);
  assert.deepEqual(classify({ resourceType: 'Fetch' }), {
    resourceType: 'Fetch', isFetchXhr: true, isJson: true, isStatic: false,
    isLikelyTracking: false, trackingReason: null, isThirdParty: false,
  });
  assert.equal(classify({ resourceType: 'XHR' }).isFetchXhr, true);
  assert.equal(classify({}).resourceType, null);
  assert.equal(classify({ resourceType: 'Document' }).isFetchXhr, false);
  assert.equal(classify({ mimeType: 'APPLICATION/problem+JSON; charset=utf-8', body: unreadable('invalid-json') }).isJson, true);
  assert.equal(classify({ mimeType: 'text/plain', body: { status: 'read', fields: null } }).isJson, false);
  for (const type of ['Image', 'Script', 'Stylesheet', 'Font', 'Media']) {
    assert.equal(classify({ resourceType: type, mimeType: null }).isStatic, true);
  }
  for (const mimeType of ['image/png', 'text/css', 'application/javascript', 'font/woff2', 'video/mp4']) {
    assert.equal(classify({ mimeType }).isStatic, true);
  }
  assert.equal(classify({ host: 'example.test:8081' }).isThirdParty, false);
  const thirdParty = classify({ host: 'elsewhere.test', route: '/metrics/collect-v2' });
  assert.equal(thirdParty.isThirdParty, true);
  assert.equal(thirdParty.isLikelyTracking, true);
  assert.match(thirdParty.trackingReason, /Third-party.*collect/);
  assert.equal(classify({ host: 'elsewhere.test', route: '/collection' }).isLikelyTracking, false);
  assert.equal(classify({ route: '/collect' }).isLikelyTracking, false);
  assert.match(classify({ resourceType: 'Ping' }).trackingReason, /ping or beacon/);
  assert.match(classify({ isOnePixelGif: true }).trackingReason, /GIF/);
  assert.match(classify({}, { ...options, ignoredHosts: [' example.test '] }).trackingReason, /QA ignore list/);
  assert.equal(classify({}, { ...options, ignoredHosts: ['example.test:9999'] }).isLikelyTracking, false);
});

test('technical findings are status- and event-based, deduped, and reference their event', () => {
  const events = [
    net({ id: '404', status: 404 }),
    net({ id: '503', status: 503 }),
    net({ id: 'failure', status: null, failure: { errorText: 'net::ERR_FAILED', canceled: false, blockedReason: 'other' } }),
    log({ messages: ['Masked token [REDACTED]'] }),
    log({ id: 'exception', source: 'exceptionThrown', messages: ['Uncaught'] }),
    net({ id: 'cancel', status: 200, failure: { errorText: 'net::ERR_ABORTED', canceled: true } }),
    net({ id: 'asset', mimeType: 'image/gif', body: unreadable('unsupported-mime') }),
    net({ id: 'body-error', body: unreadable('retrieval-failed') }),
    log({ id: 'warn', level: 'warning' }),
    { ...base, kind: 'capture-status', status: 'interrupted', tabId: 1 },
  ];
  const expected = ['http-4xx', 'http-5xx', 'network-failure', 'console-error', 'uncaught-exception'];
  const findings = technicalFindings([...events, ...events]);
  assert.deepEqual(findings.map(finding => finding.kind), expected);
  for (const [i, item] of findings.entries()) {
    assert.equal(item.id, item.kind + ':' + events[i].id);
    assert.equal(item.eventId, events[i].id);
    assert.equal(item.source, 'technical');
    assert.equal(item.timestamp, events[i].timestamp);
    assert.deepEqual(item.evidenceRefs, [events[i].id]);
    assert.ok(item.title && item.detail);
  }
  assert.match(findings[2].detail, /ERR_FAILED.*other/);
  assert.equal(findings[3].detail, 'Masked token [REDACTED]');
  const legacy = log({ version: 2, id: undefined });
  const [fallback] = technicalFindings([legacy, legacy]);
  assert.equal(fallback.eventId, technicalFindings([legacy])[0].eventId);
  assert.equal(technicalFindings([legacy, legacy]).length, 1);
});

test('recorder distinguishes CDP retention errors and flushes interrupted reads once', async () => {
  const listeners = new Map();
  const target = { tabId: 2 };
  const sent = [];
  const bodies = new Map([
    ['evicted', new Error('{"code":-32000,"message":"Request content was evicted from inspector cache"}')],
    ['no-resource', new Error('No resource with given identifier found')],
    ['cache', new Error('No data found for resource with given identifier')],
    ['protocol', new Error('Read failed token=FixtureProtocol1234')],
    ['ready', { body: '', base64Encoded: false }],
  ]);
  let finishRead;
  bodies.set('pending', new Promise(resolve => { finishRead = resolve; }));
  const channel = name => ({
    addListener: listener => listeners.set(name, listener),
    removeListener: () => listeners.delete(name),
  });
  globalThis.chrome = {
    debugger: {
      onEvent: channel('event'), onDetach: channel('detach'), attach: async () => {}, detach: async () => {},
      async sendCommand(_target, command, params) {
        if (command === 'Target.getTargetInfo') return { targetInfo: { targetId: 'target' } };
        if (command === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame' } } };
        if (command === 'Network.getResponseBody') {
          sent.push(params.requestId);
          const body = bodies.get(params.requestId);
          if (body instanceof Error) throw body;
          return body;
        }
      },
    },
  };
  try {
    const recorder = new Recorder(target.tabId, { consoleMessages: ['allowed log'] }, () => {});
    await recorder.start();
    const emit = (method, params) => listeners.get('event')(target, method, params);
    for (const requestId of [...bodies.keys(), 'unfinished', 'not-modified', 'blocked']) {
      emit('Network.requestWillBeSent', {
        requestId, type: 'Fetch', wallTime: Date.now() / 1000, timestamp: 1, frameId: 'frame',
        request: { url: 'http://fixture.test/' + requestId, method: 'GET' },
      });
      if (requestId === 'unfinished') continue;
      if (requestId === 'blocked') {
        emit('Network.loadingFailed', { requestId, errorText: 'net::ERR_BLOCKED_BY_CLIENT',
          blockedReason: 'inspector', canceled: false, timestamp: 2 });
        continue;
      }
      if (requestId === 'cache') emit('Network.requestServedFromCache', { requestId });
      emit('Network.responseReceived', {
        requestId, response: { status: requestId === 'not-modified' ? 304 : 200, mimeType: 'application/json' },
      });
      emit('Network.loadingFinished', { requestId, timestamp: 2 });
    }
    const timestamp = Date.now() + 1;
    emit('Runtime.consoleAPICalled', { timestamp, type: 'error',
      args: [{ value: 'token=FixtureConsole98765 ' + 'x'.repeat(1000) }] });
    emit('Runtime.consoleAPICalled', { timestamp, type: 'log',
      args: [{ value: 'allowed log' }, { value: 'private text' }] });
    await new Promise(resolve => setImmediate(resolve));
    listeners.get('detach')(target, 'target_closed');
    finishRead({ body: '{}', base64Encoded: false });
    await new Promise(resolve => setImmediate(resolve));
    const network = recorder.events.filter(event => event.kind === 'network');
    const byId = new Map(network.map(event => [event.requestId, event]));
    assert.equal(network.length, 9);
    assert.deepEqual(Object.fromEntries(network.map(event => [event.requestId, event.body.reason])), {
      evicted: 'body-evicted', 'no-resource': 'no-resource', cache: 'cache-without-body',
      protocol: 'retrieval-failed', ready: 'empty', pending: 'session-interrupted',
      unfinished: 'session-interrupted', 'not-modified': 'empty', blocked: 'loading-failed',
    });
    assert.equal(byId.get('protocol').body.detail, 'Read failed token=[REDACTED]');
    assert.equal(byId.get('blocked').status, null);
    assert.deepEqual(byId.get('blocked').failure,
      { errorText: 'net::ERR_BLOCKED_BY_CLIENT', canceled: false, blockedReason: 'inspector' });
    assert.ok(!sent.includes('not-modified'));
    assert.equal(recorder.events.at(-1).status, 'interrupted');
    const [error, logged] = recorder.events.filter(event => event.kind === 'console');
    assert.match(error.messages[0], /^token=\[REDACTED\]/);
    assert.equal(error.messages[0].length, 500);
    assert.deepEqual(logged.messages, ['allowed log']);
  } finally {
    delete globalThis.chrome;
  }
});
