import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFingerprint, evaluateStep, requestFingerprint, stepFromDetail, stepFromDraft,
  suggestChecks } from '../dist/suite/index.js';
import { inspectBody, unavailable } from '../dist/workspace/privacy.js';

const draft = { method: 'GET', url: 'http://127.0.0.1/courses', query: [], headers: [], body: null };
const status = { id: 'status', label: 'Expect HTTP 200', kind: 'status', values: [200] };
const root = { id: 'root', label: 'Response is a list', kind: 'type', path: [], type: 'array' };
const sent = (text, contentType = 'application/json', code = 200) => ({
  kind: 'success', response: { status: code, durationMs: 1,
    headers: { status: 'captured', value: [], truncated: false },
    body: inspectBody(text, contentType) },
});

test('suite suggestions include only status and types, with safe defaults', () => {
  const secret = 'QAW_FAKE_SECRET_9902';
  const body = { format: 'json', text: JSON.stringify({
    items: [{ id: 1234, created: '2026-12-10', token: secret }],
    paging: { count: 42 }, id: 700, timestamp: '2026-12-09', token: secret,
    '{{redacted:body-key-5}}': [],
  }) };
  const suggestions = suggestChecks({ status: 201, body });
  assert.deepEqual(suggestions.map(({ check, selected }) => [check.label, selected]), [
    ['Expect HTTP 201', true], ['Response is an object', true],
    ['items is a list', false], ['paging is an object', false],
  ]);
  assert.doesNotMatch(JSON.stringify(suggestions), /1234|2026|700|QAW_FAKE_SECRET|count/);
  assert.deepEqual(suggestChecks({ status: 404, body: null }).map(({ check, ...flags }) =>
    [check.values, flags]), [[[404], { selected: false, needsConfirmation: true }]]);
  assert.deepEqual(suggestChecks({ status: 200, body: { format: 'json', text: '[]' } })
    .map(({ check }) => check.label), ['Expect HTTP 200', 'Response is a list']);
  assert.equal(suggestChecks({ status: 200, body: { format: 'json', text: '{' } }).length, 1);
});

test('suite fingerprints are stable across presentation edits and preserve request semantics', () => {
  const original = { ...draft, sourceEventId: 'old',
    query: [{ name: 'q', value: '1' }, { name: 'a', value: '2' }],
    headers: [{ name: 'X-Api-Key', value: '{{redacted:api-key}}' }, { name: 'Accept', value: 'application/json' }] };
  const reordered = { ...original, sourceEventId: 'new', query: original.query.toReversed(),
    headers: original.headers.toReversed().map(({ name, value }) => ({ name: name.toLowerCase(), value })) };
  assert.equal(requestFingerprint(original), requestFingerprint(reordered));
  assert.match(requestFingerprint(original), /redacted:api-key/);
  assert.notEqual(requestFingerprint(original), requestFingerprint({ ...original, query: [] }));
  const repeat = { ...original, query: [{ name: 'a', value: '1' }, { name: 'a', value: '2' }] };
  assert.notEqual(requestFingerprint(repeat), requestFingerprint({ ...repeat, query: repeat.query.toReversed() }));
  assert.equal(checkFingerprint(status), checkFingerprint({ ...status, id: 'other', label: 'Renamed' }));
  assert.equal(checkFingerprint({ ...status, values: [200, 201] }),
    checkFingerprint({ ...status, values: [201, 200, 201] }));
  assert.notEqual(checkFingerprint(root), checkFingerprint({ ...root, type: 'object' }));
});

test('suite draft snapshots are GET-only, masked and carry Cookie warnings', () => {
  const input = { ...draft, headers: [{ name: 'Cookie', value: 'session-id' },
    { name: 'X-Api-Key', value: 'QAW_FAKE_SECRET_9902' }] };
  const step = stepFromDraft('Read', input, { kind: 'saved', savedId: 'saved' }, [root]);
  assert.notEqual(step.id, stepFromDraft('Read', input, { kind: 'sent' }, [root]).id);
  assert.deepEqual(step.warnings, ['session-cookie']);
  assert.deepEqual(step.draft.headers, [{ name: 'X-Api-Key', value: '{{redacted:x-api-key}}' }]);
  input.headers[1].value = 'changed later';
  assert.equal(step.draft.headers[0].value, '{{redacted:x-api-key}}');
  assert.throws(() => stepFromDraft('Write', { ...draft, method: 'POST' }, { kind: 'sent' }), /GET/);
  const part = value => ({ status: 'captured', value, truncated: false });
  const absent = unavailable('Not captured');
  const fromCapture = stepFromDetail('Read', { method: 'GET', eventId: 'evt',
    url: part(draft.url), query: part([]), headers: part([{ name: 'cookie', value: '[REDACTED]' }]), body: absent });
  assert.deepEqual(fromCapture.warnings, ['session-cookie']);
  assert.deepEqual(fromCapture.source, { kind: 'captured', eventId: 'evt' });
  assert.deepEqual(fromCapture.draft.headers, []);
});

test('suite evaluation uses actual HTTP status and rule-engine type and path semantics', () => {
  const list = stepFromDraft('List', draft, { kind: 'captured' }, [status, root]);
  const pass = evaluateStep(list, sent('[]'));
  assert.equal(pass.state, 'passed');
  assert.deepEqual(pass.checks.map(check => check.verdict), ['PASS', 'PASS']);
  const changed = evaluateStep(list, sent('{"items":[]}'));
  assert.equal(changed.state, 'failed');
  assert.deepEqual(changed.http, { status: 200, durationMs: 1 });
  assert.deepEqual(changed.checks.map(check => [check.verdict, check.expected, check.actual]),
    [['PASS', [200], 200], ['FAIL', 'array', 'object']]);
  const field = { ...root, path: ['items'] };
  const nested = stepFromDraft('Nested', draft, { kind: 'saved' }, [field]);
  assert.equal(evaluateStep(nested, sent('{"items":[]}')).checks[0].verdict, 'PASS');
  assert.equal(evaluateStep(nested, sent('{}')).checks[0].actual, 'absent');
  assert.equal(evaluateStep(nested, sent('{"items":"{{redacted:items}}"}')).checks[0].verdict, 'INCONCLUSIVE');
  const denied = evaluateStep(list, sent('[]', 'application/json', 403));
  assert.deepEqual(denied.checks.map(check => check.verdict), ['FAIL', 'PASS']);
});

test('suite evaluation handles non-JSON, missing response and blocked requests', () => {
  const step = stepFromDraft('List', draft, { kind: 'saved' }, [status, root]);
  for (const response of [sent('plain', 'text/plain'), sent('x', 'application/octet-stream'), sent('{bad-json')]) {
    const notJson = evaluateStep(step, response);
    assert.equal(notJson.state, 'inconclusive');
    assert.deepEqual(notJson.checks.map(check => check.verdict), ['PASS', 'INCONCLUSIVE']);
    assert.match(notJson.checks[1].reason, /JSON/);
  }
  for (const kind of ['network-error', 'timeout']) {
    const error = evaluateStep(step, { kind, durationMs: 10, message: 'No reply.' });
    assert.equal(error.state, 'error');
    assert.equal(error.evidence, null);
    assert.deepEqual(error.checks.map(check => check.verdict), ['FAIL', 'INCONCLUSIVE']);
    assert.match(error.checks[0].actual, new RegExp('^no response: ' + kind));
  }
  const blocked = evaluateStep(step, { kind: 'blocked', reason: 'permission', message: 'Allow the origin.' });
  assert.equal(blocked.state, 'blocked');
  assert.deepEqual(blocked.checks.map(check => check.verdict), ['NOT_RUN', 'NOT_RUN']);
});
