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
  });
});

test('normalize route drops queries, fragment and URL credentials', () => {
  assert.deepEqual(requestRoute('https://u:p@example.test/a?q=fake#secret'),
    { host: 'example.test', route: '/a' });
});

test('unstructured text is discarded and malformed JSON emits a reason', () => {
  assert.deepEqual(normalizeBody('sensitive plain text', 'text/plain', []),
    { status: 'read', fields: null });
  assert.deepEqual(normalizeBody('bad', 'application/json', []),
    { status: 'unreadable', reason: 'invalid-json' });
});
