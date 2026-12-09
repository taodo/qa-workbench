import assert from 'node:assert/strict';
import { test } from 'node:test';
import { project } from '../dist/normalize/index.js';
import { buildReport, code, deriveFindings, maskJson, redactText, subjectKey } from '../dist/report/index.js';

const FAKE = 'FIXTURE_T04_NOTE_TOKEN_7Q2K';
const profile = {
  id: 'p', name: 'p', matcher: { host: 'h.test', method: 'GET', route: '/list' }, fields: [['items'], ['batch'], ['val']],
  rules: [
    { id: 'type', kind: 'type', path: ['items'], type: 'array' },
    { id: 'cmp', kind: 'compare', counterpart: { host: 'h.test', method: 'GET', route: '/other' },
      link: ['batch'], counterpartLink: ['origin'], value: ['val'], counterpartValue: ['val'], relation: 'eq' },
  ],
};
const net = (id, route, fields, extra = {}) => ({
  version: 2, sessionId: 's', timestamp: 1_700_000_000_000 + extra.n, kind: 'network', id, requestId: id,
  method: 'GET', host: 'h.test', route, status: 200, durationMs: 3.4, mimeType: 'application/json',
  targetId: 't', targetType: 'page', targetDepth: 0, frameId: null, frameType: 'main',
  body: { status: 'read', fields, json: { shape: [], selectedPaths: [['items'], ['batch'], ['origin'], ['val']] } },
});

test('redactText masks credential-shaped text and keeps ordinary prose', () => {
  const text = `clicked save, token=${FAKE} then Bearer abc.def and user@example.test; password is hunter2 `
    + `jwt eyJhbGciOi.eyJzdWIiOiIx.sig123 and ${FAKE}`;
  const out = redactText(text);
  for (const leak of [FAKE, 'abc.def', 'user@example.test', 'hunter2', 'eyJhbGciOi']) assert.ok(!out.includes(leak), leak);
  assert.match(redactText('the token expired after the long authentication-failure-reproduced step'),
    /token expired after the long authentication-failure-reproduced step/);
  assert.equal(redactText('Request id ["0a1b2c3d-1111-2222-3333-444455556666","ABCDEF0123456789ABCDEF","9.1"]', 'report'),
    'Request id ["0a1b2c3d-1111-2222-3333-444455556666","ABCDEF0123456789ABCDEF","9.1"]');
});

test('maskJson agrees with the capture-side projection on sensitive keys and values', () => {
  const value = { authToken: 'x', name: 'ok', mail: 'a@b.test', nested: { session_id: 'y', header: 'Bearer zzz' }, list: [{ apiKey: 'k' }] };
  const captured = project(value, [['authToken'], ['name'], ['mail'], ['nested', 'session_id'], ['nested', 'header'], ['list', 'apiKey']]);
  assert.deepEqual(maskJson(captured), captured);
  assert.deepEqual(maskJson({ password: 'p', note: 'bearer q' }), { password: '[REDACTED]', note: '[REDACTED]' });
});

test('code spans survive backticks and newlines', () => {
  assert.equal(code('a`b'), '``a`b``');
  assert.equal(code('`x`'), '`` `x` ``');
  assert.equal(code('a\nb'), '`a b`');
});

test('findings are per request and rule; counterpart refs resolve to the exact event', () => {
  const siblings = [1, 2, 3].map(n => net('["s","t","r' + n + '"]', '/list', { items: n === 2 ? 'wrong' : [1], batch: n, val: n }, { n }));
  const others = [1, 2, 3].map(n => net('["s","t","o' + n + '"]', '/other', { origin: n, val: n === 3 ? 99 : n }, { n: n + 10 }));
  const set = deriveFindings([...siblings, ...others], profile);
  assert.deepEqual(set.counts, { PASS: 4, FAIL: 2, INCONCLUSIVE: 0 });
  const wrong = set.findings.find(f => f.verdict.ruleId === 'type');
  assert.equal(wrong.event.id, siblings[1].id);
  assert.equal(wrong.key, subjectKey(siblings[1].id, 'type'));
  const compare = set.findings.find(f => f.verdict.ruleId === 'cmp');
  assert.equal(compare.event.id, siblings[2].id);
  assert.deepEqual(compare.counterparts.map(c => c.id), [others[2].id]);
});

test('report is built from a whitelist, shows the note masked, and never dumps the event', () => {
  const event = net('["s","t","r2"]', '/list', { items: 'wrong', batch: 2, val: 2, authToken: 'LEAK' }, { n: 2 });
  event.secretExtra = 'MUST_NOT_APPEAR'; // not in the whitelist
  event.body.fields.nested = { password: 'p' };
  const other = net('["s","t","o2"]', '/other', { origin: 2, val: 2 }, { n: 5 });
  const set = deriveFindings([event, other], profile);
  const item = set.findings.find(f => f.verdict.ruleId === 'type');
  const note = `opened list, token=${FAKE}`;
  const text = buildReport({
    sessionId: 's', event, finding: item, note: redactText(note), screenshotName: 'qa-bug-s-list-1.png',
  });
  assert.match(text, /^- \*\*Verdict:\*\* FAIL$/m);
  assert.match(text, /^- \*\*Request id:\*\* `\["s","t","r2"\]`$/m);
  assert.match(text, /^- \*\*Expected:\*\* `"array"`$/m);
  assert.match(text, /^- \*\*Actual:\*\* `"string"`$/m);
  assert.match(text, /^- \*\*Reason:\*\* Unexpected field type$/m);
  assert.match(text, /^- \*\*Screenshot:\*\* `qa-bug-s-list-1.png`/m);
  assert.match(text, /^> opened list, token=\[REDACTED\]$/m);
  for (const leak of ['MUST_NOT_APPEAR', FAKE, 'LEAK', '"password": "p"']) assert.ok(!text.includes(leak), leak);
  assert.ok(text.includes('"authToken": "[REDACTED]"'));
});

test('a note cannot inject markup and a request without a rule is labelled QA-marked', () => {
  const event = net('["s","t","r"]', '/list', { items: [] }, { n: 1 });
  const text = buildReport({ sessionId: 's', event, note: '<script>x</script>\n# heading', screenshotName: null });
  assert.match(text, /MARKED BY QA \(no rule\)/);
  assert.ok(!text.includes('<script>'));
  assert.match(text, /^> # heading$/m);
  assert.ok(!/^# heading/m.test(text));
});

test('the report keeps its own labels: the final pass does not touch "Session:"', () => {
  const event = net('["s","t","r"]', '/list', { items: [] }, { n: 1 });
  const text = buildReport({ sessionId: 'abc12345-aaaa', event, note: null, screenshotName: null });
  assert.match(text, /^- \*\*Session:\*\* `abc12345-aaaa`$/m);
  assert.ok(!text.includes('[REDACTED]'));
});

test('technical report: whitelisted fields, full request id, masked console text', async () => {
  const { buildTechnicalReport, eventKey } = await import('../dist/report/index.js');
  const { technicalFindings } = await import('../dist/technical/index.js');
  const failed = { ...net('["s","L","9.1"]', '/api/save', null, { n: 1 }), version: 3, status: null,
    failure: { errorText: 'net::ERR_CONNECTION_RESET', canceled: false },
    body: { status: 'unreadable', reason: 'loading-failed' } };
  const consoleEvent = { version: 3, sessionId: 's', timestamp: 1_700_000_000_500, kind: 'console', source: 'consoleAPICalled',
    level: 'error', messages: ['save failed Bearer abc.def.ghi user@example.test'], targetId: 't', targetType: 'page',
    targetDepth: 0, frameId: null, frameType: 'main' };
  const findings = technicalFindings([failed, consoleEvent]);
  assert.deepEqual(findings.map(f => f.kind), ['network-failure', 'console-error']);
  const byKey = new Map([[eventKey(failed), failed], [eventKey(consoleEvent), consoleEvent]]);
  const [netReport, consoleReport] = findings.map(finding => buildTechnicalReport({
    sessionId: 's', finding, event: byKey.get(finding.evidenceRefs[0]), note: 'clicked save', screenshotName: 'x.png' }));
  assert.match(netReport, /- \*\*Source:\*\* Technical finding/);
  assert.match(netReport, /- \*\*Request id:\*\* `\["s","L","9\.1"\]`/);
  assert.match(netReport, /- \*\*Failure:\*\* net::ERR_CONNECTION_RESET/);
  assert.ok(!netReport.includes('**Verdict:**'));
  assert.match(consoleReport, /- \*\*Event id:\*\*/);
  for (const leak of ['abc.def.ghi', 'user@example.test']) assert.ok(!consoleReport.includes(leak), leak);
  assert.match(consoleReport, /> clicked save/);
});
