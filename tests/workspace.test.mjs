import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtureSecrets } from '../fixtures/api.mjs';
import { captureUrl, inspectBody, maskHeaders, unavailable } from '../dist/workspace/privacy.js';
import { compareResponses, draftFromDetail, toCurl, toPostmanCollection, validateDraft } from '../dist/workspace/index.js';
import { getOriginInfo, sendRequest } from '../dist/workspace/send.js';
import { DB_NAME, clearSession, deleteSavedRequest, getCurrentSession, getRequestDetail, getSavedRequest,
  listAnnotations, listAttachments, listEvents, listProfiles, listSavedRequests, recordEvent, saveRequest } from '../dist/store/index.js';

const header = (name, value) => ({ name, value });
const jsonType = 'application/json';
const json = value => inspectBody(JSON.stringify(value), jsonType);
const empty = unavailable('No body');
const draft = (values = {}) => ({ method: 'GET', url: 'https://example.test/items', query: [], headers: [], body: null, ...values });
const send = (value, options = {}) => ({ type: 'workspace.send', draft: value, ...options });
const contains = async () => true;
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': jsonType, 'X-Session-Token': fixtureSecrets.header },
});
const noFakeTokens = value => {
  const text = JSON.stringify(value);
  for (const token of Object.values(fixtureSecrets)) assert.ok(!text.includes(token));
};

function originalDetail() {
  return {
    eventId: 'captured', sessionId: 'session', method: 'POST',
    ...captureUrl('https://user:pass@example.test/token/' + fixtureSecrets.query + '?limit=2&token=' + fixtureSecrets.query),
    headers: maskHeaders([header('X-API-Key', fixtureSecrets.header), header('Cookie', fixtureSecrets.header),
      header('Content-Type', jsonType), header('X-Trace', 'friendly')]),
    body: inspectBody(JSON.stringify({ token: fixtureSecrets.request, label: 'A' }), jsonType, true),
    response: { status: 201, durationMs: 25,
      headers: maskHeaders([header('Set-Cookie', fixtureSecrets.header)]),
      body: json({ authToken: fixtureSecrets.response, neutral: fixtureSecrets.response, label: 'B' }) },
  };
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

test('sanitizes all captured parts and creates an independent editable draft', () => {
  const original = freeze(originalDetail());
  const before = JSON.stringify(original);
  noFakeTokens(original);
  assert.deepEqual(original.url, { status: 'redacted', value: 'https://example.test/token/:redacted', truncated: false });
  assert.deepEqual(original.query.value, [header('limit', '2'), header('token', '{{redacted:token}}')]);
  assert.equal(original.headers.value[0].value, '{{redacted:x-api-key}}');
  assert.equal(original.response.headers.value[0].value, '{{redacted:set-cookie}}');
  assert.equal(JSON.parse(original.body.value.text).token, '{{redacted:token}}');
  assert.equal(JSON.parse(original.response.body.value.text).neutral, '{{redacted:neutral}}');
  const editable = draftFromDetail(original);
  assert.equal(editable.headers.some(row => row.name === 'Cookie'), false);
  assert.match(editable.url, /\/token\/\{\{redacted:path-2\}\}$/);
  editable.query[0].value = '3';
  editable.headers[0].value = 'typed';
  editable.body = '{"edited":true}';
  assert.equal(JSON.stringify(original), before);
});

test('inspect-body handles form, plain text, unsupported formats, and UTF-8 limits', () => {
  const form = inspectBody('label=a+b&token=' + fixtureSecrets.request, 'application/x-www-form-urlencoded', true);
  assert.equal(form.status, 'redacted');
  assert.match(form.value.text, /label=a%20b&token=\{\{redacted:token\}\}/);
  const text = inspectBody('fixture token=' + fixtureSecrets.response, 'text/plain');
  assert.equal(text.value.text, 'fixture token={{redacted:response-body}}');
  assert.equal(inspectBody('binary', 'application/octet-stream').status, 'unsupported');
  assert.equal(inspectBody('{', jsonType).status, 'unavailable');
  assert.equal(inspectBody('é'.repeat(32_769), 'text/plain').truncated, true);
  const apparentText = inspectBody('{"safe":"ok","token":"short"}', 'text/plain');
  assert.equal(apparentText.value.format, 'json');
  assert.equal(JSON.parse(apparentText.value.text).token, '{{redacted:token}}');
  const duplicate = inspectBody('{"same":"' + fixtureSecrets.request + '","same":"public"}', jsonType);
  assert.deepEqual(JSON.parse(duplicate.value.text), { same: 'public' });
  noFakeTokens([form, text, duplicate]);
});

test('validates every draft error class with actionable field messages', () => {
  const cases = [
    ['missing-method', { method: ' ' }], ['invalid-method', { method: 'TRACE' }],
    ['missing-url', { url: '' }], ['invalid-url', { url: 'http:/items' }],
    ['invalid-url', { url: 'https://user:pass@example.test/' }],
    ['unsupported-url', { url: 'file:///tmp/demo' }],
    ['invalid-json', { method: 'POST', body: '{', headers: [header('Content-Type', jsonType)] }],
    ['unfilled-placeholder', { headers: [header('Authorization', '{{redacted:authorization}}')] }],
    ['forbidden-header', { headers: [header('Host', 'www.test')] }],
    ['forbidden-header', { headers: [header('Sec-Fetch-Mode', 'cors')] }],
    ['forbidden-header', { headers: [header('X-HTTP-Method-Override', 'CONNECT')] }],
    ['invalid-header', { headers: [header('bad name', 'value')] }],
    ['invalid-header', { headers: [header('name', 'first\r\nsecond')] }],
    ['body-not-allowed', { body: '{}' }],
  ];
  for (const [code, value] of cases) {
    const result = validateDraft(draft(value));
    assert.equal(result.valid, false, code);
    assert.ok(result.issues.some(issue => issue.code === code && issue.field && issue.message), code);
  }
  assert.deepEqual(validateDraft(draft({ headers: [header('Authorization', '{{redacted:authorization}}')] }),
    { authorization: 'Bearer demo' }), { valid: true });
});

test('sends exactly one fetch, resolves replacements and redacts echoed values before reply', async () => {
  let count = 0;
  const replacement = 'short and \"quoted\"';
  const value = draft({ method: 'POST', url: 'https://example.test/items/{{redacted:path}}?token={{redacted:token}}',
    query: [header('limit', '2')], headers: [header('Content-Type', jsonType), header('Authorization', 'Bearer {{redacted:authorization}}')],
    body: '{"name":"{{redacted:body}}"}' });
  const auth = fixtureSecrets.replay;
  const result = await sendRequest(send(freeze(value),
    { confirmed: true, replacements: { authorization: auth, body: replacement, path: 'a/b', token: 'x&y' } }),
  { contains: async permission => {
    assert.deepEqual(permission.origins, ['https://example.test/*']); return true;
  }, fetch: async (url, options) => {
    count++;
    assert.equal(new URL(url).pathname, '/items/a%2Fb');
    assert.deepEqual([...new URL(url).searchParams], [['token', 'x&y'], ['limit', '2']]);
    assert.deepEqual(JSON.parse(options.body), { name: replacement });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'follow');
    assert.equal(options.headers[1][1], 'Bearer ' + auth);
    assert.ok(options.signal instanceof AbortSignal);
    return response({ echo: replacement, also: auth }, 403);
  } });
  assert.equal(count, 1);
  assert.equal(result.kind, 'success');
  assert.equal(result.response.status, 403);
  assert.equal(result.response.body.status, 'redacted');
  assert.match(result.hint, /authentication/);
  assert.ok(result.response.durationMs >= 0);
  assert.ok(!JSON.stringify(result).includes('short and'));
  noFakeTokens(result);
});

test('blocks fetch without permission, confirmation, valid headers, and values', async () => {
  const unexpected = async () => assert.fail('Blocked command reached fetch');
  const options = { contains, fetch: unexpected };
  const checks = [
    [draft(), {}, { ...options, contains: async () => false }, 'permission'],
    [draft({ method: 'DELETE' }), {}, options, 'confirmation'],
    [draft({ headers: [header('Cookie', 'unavailable')] }), {}, options, 'validation'],
    [draft({ query: [header('token', '{{redacted:token}}')] }), {}, options, 'validation'],
  ];
  for (const [value, commandOptions, dependencies, reason] of checks) {
    const result = await sendRequest(send(value, commandOptions), dependencies);
    assert.equal(result.kind, 'blocked');
    assert.equal(result.reason, reason);
  }
  assert.deepEqual(await getOriginInfo('https://example.test:8443', contains),
    { origin: 'https://example.test:8443', permissionPattern: 'https://example.test/*', granted: true });
});

test('reports real 4xx and 5xx responses, network errors, aborted timeout, and body limits', async () => {
  for (const status of [401, 404, 500]) {
    const result = await sendRequest(send(draft()), { contains, fetch: async () => response({ status }, status) });
    assert.equal(result.kind, 'success');
    assert.equal(result.response.status, status);
  }
  const failure = await sendRequest(send(draft()), { contains, fetch: async () => { throw new TypeError('untrusted'); } });
  assert.equal(failure.kind, 'network-error');
  for (const explanation of ['DNS', 'connection', 'TLS', 'CORS', 'preflight', 'blocking']) {
    assert.ok(failure.message.includes(explanation));
  }
  let signal;
  const timed = await sendRequest(send(draft()), { contains, timeoutMs: 5, fetch: (_, init) => {
    signal = init.signal;
    return new Promise(() => {});
  } });
  assert.equal(timed.kind, 'timeout');
  assert.equal(signal.aborted, true);
  const limited = await sendRequest(send(draft()), { contains, fetch: async () => response({ data: 'x'.repeat(70_000) }) });
  assert.equal(limited.response.body.truncated, true);
});

test('compares HTTP observations, nested JSON presence, scalar value and type without comparing masked data', () => {
  const source = { status: 200, durationMs: 12, headers: empty,
    body: json({ list: [{ keep: true, count: 1, remove: true, type: '2', token: fixtureSecrets.response }] }) };
  const replay = { status: 201, durationMs: 25, headers: empty,
    body: json({ list: [{ keep: true, count: 2, add: false, type: 2, token: 'another' }] }) };
  const comparison = compareResponses(source, replay);
  assert.deepEqual(comparison.status, { original: 200, replay: 201 });
  assert.deepEqual(comparison.durationMs, { original: 12, replay: 25 });
  assert.deepEqual(Object.fromEntries(comparison.json.map(row => [row.path.join('.'), row.kind])), {
    'list.0.count': 'changed', 'list.0.remove': 'removed', 'list.0.add': 'added',
    'list.0.type': 'type-changed', 'list.0.token': 'not-comparable',
  });
  assert.deepEqual(compareResponses(source, { ...replay, body: empty }).json, [{ path: [], kind: 'not-comparable' }]);
  noFakeTokens(comparison);
});

test('exports sanitized cURL arguments and Postman collection variables', () => {
  const value = draft({ method: 'POST', url: 'https://example.test/items?token=' + fixtureSecrets.query,
    query: [header('filter', "O'Brian & Sons")],
    headers: [header('Authorization', fixtureSecrets.header), header('Content-Type', jsonType)],
    body: JSON.stringify({ secret: fixtureSecrets.request, label: "$price \x60quoted\x60 O'Brian" }) });
  const curl = toCurl(value);
  assert.match(curl, /^curl --globoff --request 'POST'/);
  assert.ok(curl.includes("--url-query 'filter=O'\\''Brian & Sons'"));
  assert.ok(curl.includes("--header 'Authorization: '\"$QAW_REDACTED_AUTHORIZATION\""));
  assert.ok(curl.includes("$price \x60quoted\x60 O'\\''Brian"));
  const collection = JSON.parse(toPostmanCollection([value], 'Fixture collection'));
  assert.match(collection.info.schema, /collection\/v2\.1\.0\/collection\.json$/);
  assert.deepEqual(collection.variable.map(row => row.key).sort(),
    ['redacted_authorization', 'redacted_secret', 'redacted_token']);
  assert.match(collection.item[0].request.url, /token=\{\{redacted_token\}\}&filter=O'Brian%20%26%20Sons/);
  assert.equal(JSON.parse(collection.item[0].request.body.raw).secret, '{{redacted_secret}}');
  noFakeTokens([curl, collection]);
});

test('v3 to v4 keeps the prior event versions and evidence, persists details with events, and keeps saved templates', async () => {
  const baseEvent = { sessionId: 'old', kind: 'network', timestamp: 2, resourceType: 'Fetch' };
  await new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 3);
    open.onupgradeneeded = () => {
      const db = open.result;
      const sessions = db.createObjectStore('sessions', { keyPath: 'sessionId' });
      const events = db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
      events.createIndex('bySession', ['sessionId', 'seq']);
      events.createIndex('byUid', ['sessionId', 'uid'], { unique: true });
      const profiles = db.createObjectStore('profiles', { keyPath: 'id' });
      db.createObjectStore('meta').put('old', 'current');
      db.createObjectStore('annotations', { keyPath: 'subject' }).createIndex('bySession', 'sessionId');
      db.createObjectStore('attachments', { keyPath: 'subject' }).createIndex('bySession', 'sessionId');
      sessions.add({ sessionId: 'old', state: 'stopped', network: 3 });
      profiles.add({ id: 'profile' });
      open.transaction.objectStore('annotations').add({ subject: 'note', sessionId: 'old' });
      open.transaction.objectStore('attachments').add({ subject: 'image', sessionId: 'old' });
      for (const version of [1, 2, 3]) {
        const id = 'v' + version;
        events.add({ uid: id, sessionId: 'old', event: { ...baseEvent, id, version } });
      }
    };
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  });
  assert.equal((await getCurrentSession()).sessionId, 'old');
  assert.deepEqual((await listEvents('old')).map(row => row.event.version), [1, 2, 3]);
  assert.equal(await getRequestDetail('v3'), null);
  assert.equal((await listProfiles()).length, 1);
  assert.equal((await listAnnotations('old')).length, 1);
  assert.equal((await listAttachments('old')).length, 1);
  const detail = { ...originalDetail(), sessionId: 'old' };
  const event = { ...baseEvent, id: detail.eventId, version: 3 };
  await recordEvent(event, detail);
  assert.deepEqual(await getRequestDetail(event.id), detail);
  await recordEvent(event, { ...detail, method: 'PATCH' });
  assert.deepEqual(await getRequestDetail(event.id), detail, 'duplicate delivery leaves the original intact');

  const template = draftFromDetail(detail);
  template.headers.push(header('X-Token', fixtureSecrets.header));
  const saved = await saveRequest('Fixture request', template);
  assert.equal(saved.draft.headers.find(row => row.name === 'X-Token').value, '{{redacted:x-token}}');
  assert.ok(saved.draft.url.includes('{{redacted:path-2}}'));
  assert.equal(saved.draft.sourceEventId, detail.eventId);
  noFakeTokens(saved);
  await recordEvent({ kind: 'capture-status', version: 3, sessionId: 'new', timestamp: 4, status: 'started', tabId: 1 });
  assert.equal(await getRequestDetail(event.id), null);
  await recordEvent(event, detail);
  assert.equal(await getRequestDetail(event.id), null);
  await recordEvent({ ...event, sessionId: 'new' }, { ...detail, sessionId: 'new' });
  assert.ok(await getRequestDetail(event.id));
  await clearSession('new');
  assert.equal(await getRequestDetail(event.id), null);
  assert.deepEqual(await getSavedRequest(saved.id), saved);
  const updated = await saveRequest('Renamed request', saved.draft, saved.id);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.equal(updated.name, 'Renamed request');
  assert.deepEqual(await listSavedRequests(), [updated]);
  assert.equal(await deleteSavedRequest(saved.id), true);
  assert.equal(await deleteSavedRequest(saved.id), false);
  assert.equal(await getSavedRequest(saved.id), null);
});
