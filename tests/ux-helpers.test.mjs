import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

// M5-UX2 pure helpers live in src/sidepanel (not emitted by tsc), so bundle them in memory and import the result.
const load = async file => {
  const out = await build({ entryPoints: [file], bundle: true, format: 'esm', write: false, platform: 'node', logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const { describeDraftChanges, describePlaceholders } = await load('src/sidepanel/draftChanges.ts');
const { summarizeResponses, SUMMARY_LINE_CAP } = await load('src/sidepanel/responseSummary.ts');

const draft = (over = {}) => ({ method: 'GET', url: 'https://api.example.test/things', query: [], headers: [], body: null, ...over });
const q = (name, value) => ({ name, value });
const texts = list => list.map(c => c.text);
const SECRET = 'TYPED_SECRET_Z91';

test('draft changes: unchanged draft has no changes (also with blank rows and different header case)', () => {
  const base = draft({ query: [q('limit', '1')], headers: [q('Accept', 'application/json')] });
  const now = draft({ query: [q('limit', '1'), q('', '')], headers: [q('accept', 'application/json')] });
  assert.deepEqual(describeDraftChanges(base, now), []);
  assert.deepEqual(describeDraftChanges(base, structuredClone(base)), []);
});

test('draft changes: method, query value, added/removed rows, header and body in plain words', () => {
  const base = draft({ query: [q('limit', '1'), q('sort', 'asc')], headers: [q('Accept', 'application/json')] });
  const now = draft({ method: 'post', query: [q('limit', '2'), q('page', '3')], headers: [q('Accept', 'application/json'), q('X-Foo', 'bar')], body: '{"a":1}' });
  assert.deepEqual(texts(describeDraftChanges(base, now)), [
    'Method: GET → POST',
    'Query limit: 1 → 2',
    'Query sort: removed',
    'Query page: added (3)',
    'Header X-Foo: added',
    'Body: added',
  ]);
  assert.deepEqual(texts(describeDraftChanges(draft({ body: '{"a":1}' }), draft({ body: '{"a":2}' }))), ['Body: changed']);
  assert.deepEqual(texts(describeDraftChanges(draft({ body: '{"a":1}' }), draft())), ['Body: removed']);
  assert.deepEqual(texts(describeDraftChanges(base, draft({ query: base.query, headers: [] }))), ['Header Accept: removed']);
});

test('draft changes: header values are never printed, credential-like query values are never printed', () => {
  const base = draft({ query: [q('token', '{{redacted:token}}')], headers: [q('Authorization', '{{redacted:authorization}}')] });
  const now = draft({
    query: [q('token', SECRET), q('api_key', SECRET), q('limit', '2')],
    headers: [q('Authorization', 'Bearer ' + SECRET), q('X-Other', SECRET)],
  });
  const changes = describeDraftChanges(base, now);
  assert.ok(!JSON.stringify(changes).includes(SECRET), JSON.stringify(changes));
  assert.deepEqual(texts(changes), ['Query token: changed', 'Query api_key: added', 'Query limit: added (2)', 'Header Authorization: changed', 'Header X-Other: added']);
});

test('draft changes: placeholders stay placeholders and a replacement is never an input', () => {
  const base = draft({ query: [q('token', '{{redacted:token}}')] });
  // Same template on both sides: nothing changed, even though the user may have typed a replacement elsewhere.
  assert.deepEqual(describeDraftChanges(base, structuredClone(base)), []);
  const changed = describeDraftChanges(draft({ query: [q('page', '{{redacted:page}}')] }), draft({ query: [q('page', '{{redacted:other}}')] }));
  assert.deepEqual(texts(changed), ['Query page: {{redacted:page}} → {{redacted:other}}']);
  assert.ok(!describeDraftChanges.toString().includes('replacements'), 'the helper takes no replacement values');
  assert.equal(describeDraftChanges.length, 2);
});

test('draft changes: url host and path are readable; long values are clipped', () => {
  assert.deepEqual(texts(describeDraftChanges(draft(), draft({ url: 'https://api.example.test/other' }))), ['Path: /things → /other']);
  assert.deepEqual(texts(describeDraftChanges(draft(), draft({ url: 'https://staging.example.test/things' }))), ['Server: api.example.test → staging.example.test']);
  const long = 'x'.repeat(200);
  const [only] = describeDraftChanges(draft({ query: [q('note', 'a')] }), draft({ query: [q('note', long)] }));
  assert.ok(only.text.length < 80, only.text);
});

test('placeholders: each masked value is named by where it is used', () => {
  const d = draft({
    url: 'https://api.example.test/users/{{redacted:path-1}}/items',
    query: [q('token', '{{redacted:token}}'), q('limit', '1')],
    headers: [q('Authorization', '{{redacted:authorization}}'), q('X-Copy', '{{redacted:authorization}}')],
    body: '{"k":"{{redacted:body-key}}"}',
  });
  assert.deepEqual(describePlaceholders(d), [
    { name: 'path-1', label: 'URL path' },
    { name: 'token', label: 'token query' },
    { name: 'authorization', label: 'Authorization header (+1 more place)' },
    { name: 'body-key', label: 'request body' },
  ]);
  assert.deepEqual(describePlaceholders(draft()), []);
});

/* ---- response summary ---- */

const part = value => ({ status: 'captured', truncated: false, value: { format: 'json', contentType: 'application/json', text: JSON.stringify(value) } });
const resp = (value, status = 200) => ({ status, durationMs: 5, headers: { status: 'unavailable', reason: 'n/a', truncated: false }, body: value === undefined ? { status: 'unavailable', reason: 'none', truncated: false } : part(value) });
const cmp = (json, original = 200, replay = 200) => ({ status: { original, replay }, durationMs: { original: 3, replay: 4 }, json });
const lines = s => s.lines.map(l => `${l.label}: ${l.text}`);

test('response summary: array element counts, status line, never JSON paths for a plain list change', () => {
  const a = resp({ items: [{ id: 1 }], total: 1 });
  const b = resp({ items: [{ id: 1 }, { id: 2 }], total: 1 });
  const s = summarizeResponses(cmp([{ path: ['items', '1'], kind: 'added', replay: { id: 2 } }]), a, b);
  assert.deepEqual(lines(s), ['HTTP status: 200 → 200 (same)', 'items: 1 → 2 elements']);
  assert.equal(s.hidden, 0);
});

test('response summary: scalars show actual values, status change is flagged', () => {
  const a = resp({ total: 10, name: 'a' });
  const b = resp({ total: 12, name: 'a' });
  const s = summarizeResponses(cmp([{ path: ['total'], kind: 'changed', original: 10, replay: 12 }], 200, 404), a, b);
  assert.deepEqual(lines(s), ['HTTP status: 200 → 404 (changed)', 'total: 10 → 12']);
  assert.deepEqual(lines(summarizeResponses(cmp([], 200, null), resp({}), resp(undefined))).slice(0, 1), ['HTTP status: 200 → no response (changed)']);
});

test('response summary: objects report added / removed keys, grouped per parent', () => {
  const a = resp({ meta: { x: 1, y: 2 }, old: true });
  const b = resp({ meta: { x: 1, a: 1, b: 2 }, fresh: 1 });
  const s = summarizeResponses(cmp([
    { path: ['meta', 'y'], kind: 'removed', original: 2 }, { path: ['meta', 'a'], kind: 'added', replay: 1 }, { path: ['meta', 'b'], kind: 'added', replay: 2 },
    { path: ['old'], kind: 'removed', original: true }, { path: ['fresh'], kind: 'added', replay: 1 },
  ]), a, b);
  assert.deepEqual(lines(s), [
    'HTTP status: 200 → 200 (same)', 'meta: removed key: “y”', 'meta: added keys: “a”, “b”', 'Response body: removed key: “old”', 'Response body: added key: “fresh”',
  ]);
});

test('response summary: same-count array with differing elements, type change, not comparable, no differences', () => {
  const a = resp({ rows: [{ v: 1 }, { v: 2 }, { v: 3 }], flag: 1 });
  const b = resp({ rows: [{ v: 1 }, { v: 9 }, { v: 8 }], flag: '1' });
  const s = summarizeResponses(cmp([
    { path: ['rows', '1', 'v'], kind: 'changed', original: 2, replay: 9 }, { path: ['rows', '2', 'v'], kind: 'changed', original: 3, replay: 8 },
    { path: ['flag'], kind: 'type-changed', originalType: 'number', replayType: 'string' },
    { path: ['secret'], kind: 'not-comparable' },
  ]), a, b);
  assert.deepEqual(lines(s), [
    'HTTP status: 200 → 200 (same)', 'rows: 3 elements, same count; 2 of them differ', 'flag: type number → string', 'secret: masked or unavailable on one side, not compared',
  ]);
  assert.deepEqual(lines(summarizeResponses(cmp([]), resp({ a: 1 }), resp({ a: 1 }))), ['HTTP status: 200 → 200 (same)', 'Response body: no differences observed']);
  assert.match(lines(summarizeResponses(cmp([]), resp({ a: 1 }), resp(undefined)))[1], /no readable JSON on one side/);
});

test('response summary: capped, with "+N more"; long values clipped', () => {
  const keys = Array.from({ length: 12 }, (_, i) => 'f' + i);
  const a = resp(Object.fromEntries(keys.map(k => [k, 1])));
  const b = resp(Object.fromEntries(keys.map(k => [k, 'v'.repeat(300)])));
  const s = summarizeResponses(cmp(keys.map(k => ({ path: [k], kind: 'changed', original: 1, replay: 'v'.repeat(300) }))), a, b);
  assert.equal(s.lines.length, 1 + SUMMARY_LINE_CAP);
  assert.equal(s.hidden, 12 - SUMMARY_LINE_CAP);
  assert.ok(s.lines.every(l => l.text.length < 100), 'values clipped');
  // many added keys under one parent stay one line with a "+N more" tail
  const added = Array.from({ length: 9 }, (_, i) => ({ path: ['k' + i], kind: 'added', replay: 1 }));
  const t = summarizeResponses(cmp(added), resp({}), resp(Object.fromEntries(added.map(o => [o.path[0], 1]))));
  assert.equal(t.lines.length, 2);
  assert.match(t.lines[1].text, /\+5 more$/);
});
