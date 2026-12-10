import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startSuiteFixture } from '../fixtures/suite.mjs';
import { clearSession, listEvents, recordEvent } from '../dist/store/index.js';
import { compareRuns, stepFromDraft } from '../dist/suite/index.js';
import { suiteRoute } from '../dist/suite/routes.js';

const call = async message => {
  const reply = await suiteRoute(message);
  assert.equal(reply.ok, true, reply.error);
  return reply;
};

const statusCheck = { id: 'status', label: 'Expect HTTP 200', kind: 'status', values: [200] };
const newSuite = origin => ({
  id: crypto.randomUUID(), name: 'API regression', baseline: null, createdAt: 0, updatedAt: 0,
  steps: [['/courses', 'array'], ['/profile', 'object']].map(([path, type]) => stepFromDraft(path,
    { method: 'GET', url: origin + path, query: [], headers: [], body: null },
    { kind: 'captured', eventId: 'capture-request' },
    [statusCheck, { id: 'root', label: 'Root type', kind: 'type', path: [], type }])),
});

const save = async suite => (await call({ type: 'suite.save', suite })).suite;
const start = async suiteId => (await call({ type: 'suite.run', suiteId, requestId: crypto.randomUUID() })).run;
const pin = async (suiteId, runId) => (await call({ type: 'suite.setBaseline', suiteId, runId })).suite;
const compare = async (suiteId, runId) => (await call({ type: 'suite.compare', suiteId, runId })).comparison;
const runToCompletion = async suiteId => {
  const initial = await start(suiteId);
  for (let attempt = 0; attempt < 200; attempt++) {
    const { run } = await call({ type: 'suite.getRun', runId: initial.id });
    if (run.state !== 'running') {
      assert.equal(run.state, 'completed');
      return run;
    }
    await delay(5);
  }
  assert.fail('Suite run did not finish.');
};

const switchState = async (origin, state) => {
  const response = await fetch(origin + '/__state', { method: 'POST', body: JSON.stringify({ state }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).state, state === 'Reset' ? 'Good' : state);
};

const capture = (sessionId, timestamp) => ({ version: 3, sessionId, timestamp, kind: 'capture-status',
  tabId: 1, status: 'started' });

test('M6 Good, Changed, Reset, fixed, edited checks and request changes compare against the explicit baseline', async t => {
  const fixture = await startSuiteFixture();
  t.after(fixture.close);
  globalThis.chrome = { permissions: { contains: async () => true } };
  await recordEvent(capture('capture-1', 1));
  const suite = await save(newSuite(fixture.origin));
  const good = await runToCompletion(suite.id);
  assert.deepEqual(good.steps.map(step => step.state), ['passed', 'passed']);
  assert.equal(await compare(suite.id, good.id), null);
  const pinned = await pin(suite.id, good.id);
  assert.equal(pinned.baseline.runId, good.id);
  assert.equal(await compare(suite.id, good.id), null);

  await recordEvent(capture('capture-2', 2));
  assert.deepEqual(await listEvents('capture-1'), []);
  await clearSession('capture-2');
  assert.deepEqual((await call({ type: 'suite.getRun', runId: good.id })).run, good);
  assert.deepEqual((await call({ type: 'suite.get', id: suite.id })).suite.baseline, pinned.baseline);

  await switchState(fixture.origin, 'Changed');
  const changed = await runToCompletion(suite.id);
  const regression = await compare(suite.id, changed.id);
  assert.equal(regression.baselineAt, pinned.baseline.setAt);
  assert.equal(regression.headline, '1 new failure');
  assert.equal(regression.counts['new-failure'], 1);
  assert.equal(regression.counts.unchanged, 3);
  const failure = regression.items.find(item => item.label === 'new-failure');
  assert.equal(failure.stepId, suite.steps[0].id);
  assert.equal(failure.current.expected, 'array');
  assert.equal(failure.current.actual, 'object');
  assert.equal(changed.steps[0].http.status, 200);
  assert.ok(regression.items.filter(item => item.stepId === suite.steps[1].id)
    .every(item => item.label === 'unchanged'));

  await switchState(fixture.origin, 'Reset');
  const reset = await runToCompletion(suite.id);
  const matches = await compare(suite.id, reset.id);
  assert.equal(matches.headline, 'Matches baseline · No new failures');
  assert.equal(matches.counts.fixed, 0);

  const pinnedChanged = await pin(suite.id, changed.id);
  const nowGood = await runToCompletion(suite.id);
  const fixed = await compare(suite.id, nowGood.id);
  assert.equal(fixed.baselineRunId, changed.id);
  assert.equal(fixed.headline, '1 fixed');
  assert.equal(fixed.counts.fixed, 1);
  assert.equal(fixed.items.find(item => item.label === 'fixed').current.actual, 'array');

  const settings = structuredClone(suite);
  settings.steps[0].checks[1].type = 'object';
  const saved = await save(settings); // A stale suite editor cannot overwrite the baseline.
  assert.deepEqual(saved.baseline, pinnedChanged.baseline);
  const checkEdit = await compare(suite.id, (await runToCompletion(suite.id)).id);
  const changedCheck = checkEdit.items.filter(item => item.label === 'changed');
  assert.equal(changedCheck.length, 1);
  assert.equal(changedCheck[0].checkId, 'root');
  assert.match(changedCheck[0].reason, /Check changed/);

  settings.steps[0].checks[1].type = 'array';
  settings.steps[1].draft.query.push({ name: 'locale', value: 'en' });
  await save(settings);
  const queryEdit = await compare(suite.id, (await runToCompletion(suite.id)).id);
  assert.equal(queryEdit.counts.changed, 2);
  assert.ok(queryEdit.items.filter(item => item.label === 'changed')
    .every(item => item.stepId === suite.steps[1].id && /Request changed/.test(item.reason)));
});

test('M6 rejects running, stopped and foreign baselines and never reports a stopped run as fixed', async t => {
  const fixture = await startSuiteFixture();
  t.after(fixture.close);
  globalThis.chrome = { permissions: { contains: async () => true } };
  const suite = await save(newSuite(fixture.origin));
  await switchState(fixture.origin, 'Changed');
  const failed = await runToCompletion(suite.id);
  await pin(suite.id, failed.id);
  const other = await save(newSuite(fixture.origin));
  assert.match((await suiteRoute({ type: 'suite.setBaseline', suiteId: other.id, runId: failed.id })).error, /this suite/);
  await switchState(fixture.origin, 'Good');

  const originalFetch = globalThis.fetch;
  const { promise: started, resolve: notify } = Promise.withResolvers();
  const { promise: release, resolve: resume } = Promise.withResolvers();
  globalThis.fetch = async (url, options) => {
    const response = await originalFetch(url, options);
    notify();
    await release;
    return response;
  };
  t.after(() => { resume(); globalThis.fetch = originalFetch; });
  const pending = await start(suite.id);
  await started;
  const setBaseline = { type: 'suite.setBaseline', suiteId: suite.id, runId: pending.id };
  assert.match((await suiteRoute(setBaseline)).error, /completed run/);
  const stopping = call({ type: 'suite.stop', runId: pending.id });
  await Promise.resolve();
  resume();
  assert.equal((await stopping).run.state, 'stopped');
  assert.match((await suiteRoute(setBaseline)).error, /completed run/);

  const comparison = await compare(suite.id, pending.id);
  assert.equal(comparison.counts.fixed, 0);
  assert.equal(comparison.counts['not-compared'], 4);
  assert.equal(comparison.headline, '4 not compared');
  assert.ok(comparison.items.every(item => /stopped/.test(item.reason)));
});

const check = (checkId, verdict, checkFingerprint = 'original') => ({
  checkId, label: checkId, checkFingerprint, verdict, expected: 'array', actual: null,
  reason: verdict === 'INCONCLUSIVE' ? 'Body unreadable.' : '',
});
const step = (stepId, checks, requestFingerprint = 'request', state = 'passed') => ({
  stepId, name: stepId, requestFingerprint, state, checks, display: { method: 'GET', url: 'http://127.0.0.1' }, evidence: null,
});
const snapshot = (id, steps, state = 'completed') => ({ id, suiteId: 'suite', suiteName: 'Suite', requestId: id,
  state, startedAt: 1, steps });

test('M6 compares by stable IDs and orders verdicts and structural changes in the headline', () => {
  const previous = snapshot('a', [
    step('persistent', [check('same', 'PASS'), check('fixed', 'FAIL'), check('still', 'FAIL'), check('new', 'PASS')]),
    step('lost', []),
    step('request changed', [check('type', 'PASS')]),
    step('unreadable', [check('type', 'FAIL')]),
  ]);
  const current = snapshot('b', [
    step('unreadable', [check('type', 'INCONCLUSIVE')]),
    step('request changed', [check('type', 'NOT_RUN', 'changed')], 'different', 'not-run'),
    step('new step', []),
    { ...step('persistent', [
      check('new', 'FAIL'), check('same', 'PASS'), check('still', 'FAIL'), check('fixed', 'PASS'),
    ]), name: 'Renamed' },
  ]);
  const result = compareRuns(previous, current, { baselineAt: 2 });
  assert.equal(result.headline, '1 new failure · 1 still failing · 1 fixed · 1 changed · 1 added · 1 removed · 1 not compared');
  assert.deepEqual(result.counts, { 'new-failure': 1, 'still-failing': 1, fixed: 1, changed: 1, added: 1, removed: 1,
    'not-compared': 1, unchanged: 1 });
  assert.equal(result.items.find(item => item.label === 'changed').reason, 'Request changed since the baseline.');
  assert.match(result.items.find(item => item.label === 'not-compared').reason, /Body unreadable/);
  for (const item of result.items.filter(item => item.label === 'added' || item.label === 'removed')) {
    assert.ok(item.stepOnly);
    assert.equal(item.checkId, '');
  }
});

test('M6 compares added and removed checks separately and explains blocked or unrun results on either side', () => {
  const previous = snapshot('a', [
    step('edited', [check('keep', 'FAIL'), check('removed', 'FAIL')]),
    step('excluded', [check('skip', 'NOT_RUN')], 'request', 'blocked'),
    step('pending', [check('skip', 'FAIL')]),
  ]);
  const current = snapshot('b', [
    step('edited', [check('keep', 'INCONCLUSIVE', 'new expectation'), check('added', 'PASS')]),
    step('excluded', [check('skip', 'PASS')]),
    step('pending', [check('skip', 'NOT_RUN')], 'request', 'not-run'),
  ], 'running');
  const result = compareRuns(previous, current, { baselineAt: 2 });
  assert.deepEqual(result.items.map(item => item.label), ['changed', 'added', 'removed', 'not-compared', 'not-compared']);
  assert.match(result.items[0].reason, /Check changed/);
  assert.match(result.items[3].reason, /Baseline.*blocked/);
  assert.match(result.items[4].reason, /Current run.*has not run/);
  assert.equal(result.counts.fixed, 0);
});

test('replacing a pinned M6 baseline prunes the former pin outside the newest 20', async () => {
  const suite = await save(newSuite('http://127.0.0.1:1'));
  globalThis.chrome = { permissions: { contains: async () => false } };
  const oldest = await runToCompletion(suite.id);
  await pin(suite.id, oldest.id);
  let newest;
  for (let index = 0; index < 21; index++) newest = await runToCompletion(suite.id);
  assert.equal((await call({ type: 'suite.listRuns', suiteId: suite.id })).runs.length, 21);
  await pin(suite.id, newest.id);
  assert.equal((await call({ type: 'suite.listRuns', suiteId: suite.id })).runs.length, 20);
  assert.equal((await call({ type: 'suite.getRun', runId: oldest.id })).run, null);
});
