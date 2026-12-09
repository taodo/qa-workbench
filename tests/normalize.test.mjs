import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeBody, requestRoute } from '../dist/normalize/index.js';

test('selection preserves array shape and masks requested sensitive keys', () => {
  const result = normalizeBody(
    '{"items":[{"label":"one","sessionId":"fake","extra":"hidden"}]}',
    'application/json', [['items', 'label'], ['items', 'sessionId']],
  );
  assert.deepEqual(result, {
    status: 'read', fields: { items: [{ label: 'one', sessionId: '[REDACTED]' }] },
    json: { shape: [{ path: [], type: 'object' }, { path: ['items'], type: 'array' }],
      selectedPaths: [['items', 'label'], ['items', 'sessionId']] },
  });
});

test('normalize route drops queries, fragment and URL credentials', () => {
  assert.deepEqual(requestRoute('https://u:p@example.test/a?q=fake#secret'),
    { host: 'example.test', route: '/a' });
});

test('normalize route masks credential and private identifier segments', () => {
  const paths = [
    ['/login/eyJxIjoxfQ.eyJhIjoyfQ.fakeSignature', '/login/:redacted'],
    ['/users/example@fixture.invalid/profile', '/users/:redacted/profile'],
    ['/users/example%40fixture.invalid/profile', '/users/:redacted/profile'],
    ['/check/Bearer%20fake-value', '/check/:redacted'],
    ['/check/Basic%20ZmFrZQ%3D%3D', '/check/:redacted'],
    ['/check/bearer/fake-value', '/check/bearer/:redacted'],
    ['/files/Mock4Opaque77Key91Test', '/files/:redacted'],
    ['/files/abcdeadcafeabcdeadcafe', '/files/:redacted'],
    ['/files/Fixture_Opaque-KeyExample', '/files/:redacted'],
    ['/files/Mock%34Opaque77Key91Test', '/files/:redacted'],
    ['/token//fake', '/token//:redacted'],
    ['/users/example%40fixture.invalid%2Fprofile', '/users/:redacted'],
  ];
  for (const [input, expected] of paths) {
    assert.equal(requestRoute('https://fixture.invalid' + input).route, expected);
  }
  for (const name of ['token', 'secret', 'password', 'session', 'auth', 'key', 'api-key',
    'credential', 'reset', '%74oken']) {
    assert.equal(requestRoute('https://fixture.invalid/' + name + '/42/profile').route,
      '/' + name + '/:redacted/profile');
  }
});

test('normalize route retains ordinary segments and numeric IDs', () => {
  for (const route of ['/api/v2/items/42', '/sample/main/active/repeat',
    '/items/12345678901234567890123', '/items/caf%C3%A9']) {
    assert.equal(requestRoute('https://fixture.invalid' + route).route, route);
  }
});

test('unstructured text is discarded and malformed JSON emits a reason', () => {
  assert.deepEqual(normalizeBody('sensitive plain text', 'text/plain', []),
    { status: 'read', fields: null });
  assert.deepEqual(normalizeBody('bad', 'application/json', []),
    { status: 'unreadable', reason: 'invalid-json' });
});
