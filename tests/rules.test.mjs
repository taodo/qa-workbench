import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureFields, makeMatcher, matches } from '../dist/profiles/index.js';
import { evaluateRequest, evaluateSession } from '../dist/rules/index.js';
import { normalizeBody, requestRoute } from '../dist/normalize/index.js';

const host = 'fixture.invalid';
const matcher = makeMatcher(host, 'GET', '/records/:id');
const counterpart = makeMatcher(host, 'GET', '/proof');
const rules = [
  { id: 's', kind: 'status', values: [200, 201] },
  { id: 'd', kind: 'duration', maxMs: 5 },
  { id: 'r', kind: 'required', path: ['list'] },
  { id: 't', kind: 'type', path: ['list'], type: 'array' },
  { id: 'c', kind: 'compare', counterpart, link: ['link'], counterpartLink: ['parent'],
    value: ['total'], counterpartValue: ['count'], relation: 'eq' },
];
const profile = { name: 'Fixture', id: 'test', matcher, fields: [['list']], rules };
const request = (id, route, json, timestamp = 1) => ({
  version: 2, kind: 'network', sessionId: 'session', id, timestamp, route, host, method: 'GET',
  status: 200, durationMs: 5,
  body: normalizeBody(JSON.stringify(json), 'application/json', captureFields(profile)),
});
const observed = request('a', '/records/:redacted', { list: [1], link: 7, total: 5 });
const proof = request('b', '/proof', { parent: 7, count: 5 }, 3);
const results = (event, related = [proof]) => evaluateRequest(event, profile, related);

test('normalized routes, parameters, redacted literals, and matcher isolation', () => {
  assert.ok(matches(matcher, observed));
  assert.equal(makeMatcher(host, 'GET', '/v1.2.3/item').route, '/:redacted/item');
  assert.ok(matches(makeMatcher(host, 'GET', '/v1.2.3/item'),
    { ...observed, ...requestRoute('https://' + host + '/v1.2.3/item') }));
  assert.equal(matches(makeMatcher(host, 'GET', '/records/:redacted'),
    { ...observed, route: '/records/42' }), false);
  assert.equal(results({ ...observed, method: 'POST' }), null);
  assert.equal(results({ ...observed, host: 'other.invalid' }), null);
});

test('status, duration and type rules return expected and actual data', () => {
  assert.deepEqual(results(observed).map(result => result.verdict), Array(5).fill('PASS'));
  const wrong = { ...request('a', '/records/42', { list: 'bad', link: 7, total: 3 }),
    status: 500, durationMs: 8 };
  assert.deepEqual(results(wrong).map(result => result.verdict), ['FAIL', 'FAIL', 'PASS', 'FAIL', 'FAIL']);
  assert.deepEqual(results(wrong).map(result => result.actual), [500, 8, 'string', 'string', 3]);
  assert.equal(results({ ...wrong, status: null })[0].verdict, 'INCONCLUSIVE');
});

test('missing, null, unselected and unreadable JSON have distinct results', () => {
  const missing = results(request('a', '/records/42', {}));
  assert.equal(missing[2].verdict, 'FAIL');
  assert.equal(missing[2].actual, 'absent');
  const nullable = results(request('a', '/records/42', { list: null }));
  assert.equal(nullable[2].verdict, 'PASS');
  assert.equal(nullable[3].actual, 'null');
  const unselected = results({ ...observed, body: normalizeBody('{"list":[]}', 'application/json', []) });
  assert.equal(unselected[2].verdict, 'INCONCLUSIVE');
  assert.equal(unselected[2].reason, 'Field was not captured');
  const unreadable = results({ ...observed, body: { status: 'unreadable', reason: 'unsupported-mime' } });
  assert.equal(unreadable[2].verdict, 'INCONCLUSIVE');
  assert.equal(unreadable[2].reason, 'unsupported-mime');
});

test('counterparts must be unique and uninterrupted in the same session', () => {
  assert.equal(results(observed, [{ ...proof, sessionId: 'other' }])[4].reason, 'No matching counterpart');
  assert.equal(results(observed, [proof, { ...proof, id: 'c' }])[4].reason, 'Multiple matching counterparts');
  const interrupted = { version: 2, kind: 'capture-status', timestamp: 2,
    sessionId: 'session', tabId: 1, status: 'interrupted', reason: 'target_closed' };
  assert.equal(results(observed, [proof, interrupted])[4].reason, 'Capture interrupted between requests');
  assert.deepEqual(results(observed, [proof, proof])[4].evidenceRefs, ['a', 'b']);
  const missingValue = request('b', '/proof', { parent: 7 }, 3);
  const badValue = request('b', '/proof', { parent: 7, count: [] }, 3);
  assert.equal(results(observed, [missingValue])[4].verdict, 'FAIL');
  assert.equal(results(observed, [badValue])[4].verdict, 'FAIL');
  const numeric = { ...profile, rules: [{ ...rules[4], relation: 'lte' }] };
  assert.equal(evaluateRequest(observed, numeric, [proof])[0].verdict, 'PASS');
  numeric.rules[0].relation = 'gt';
  assert.equal(evaluateRequest(observed, numeric, [proof])[0].verdict, 'FAIL');
  numeric.rules[0].relation = 'ne';
  assert.equal(evaluateRequest(observed, numeric, [proof])[0].verdict, 'FAIL');
});

test('replay is deduplicated, repeated routes are distinct, counterpart counted as skipped', () => {
  const { checked, skipped } = evaluateSession([observed, observed, { ...observed, id: 'x' }, proof, proof], profile);
  assert.deepEqual(checked.map(entry => entry.event.id), ['a', 'x']);
  assert.equal(skipped, 1);
});
