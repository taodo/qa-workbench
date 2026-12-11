import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startSuiteFixture } from '../fixtures/suite.mjs';
import { DB_NAME, claimSuiteRun, getSuiteRun, stopOrphanedSuiteRuns } from '../dist/store/index.js';
import { notRunStep, stepFromDraft } from '../dist/suite/index.js';
import { suiteRoute } from '../dist/suite/routes.js';

const fetchLocally = globalThis.fetch;
const requestResult = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const completion = transaction => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onabort = () => reject(transaction.error);
});
const storeKeys = {
  sessions: 'sessionId', events: 'seq', meta: null, profiles: 'id', annotations: 'subject',
  attachments: 'subject', requestDetails: 'eventId', savedRequests: 'id', scenarios: 'id', perfRuns: 'id',
};
const call = async message => {
  const reply = await suiteRoute(message);
  assert.equal(reply.ok, true, reply.error);
  return reply;
};
const waitForRun = async (runId, predicate = run => run.state !== 'running') => {
  for (let attempt = 0; attempt < 200; attempt++) {
    const { run } = await call({ type: 'suite.getRun', runId });
    if (run && predicate(run)) return run;
    await delay(5);
  }
  assert.fail('Suite run did not reach the expected state.');
};

const status = { id: 'status', label: 'Expect HTTP 200', kind: 'status', values: [200] };
const type = (type, path = []) => ({ id: 'type', label: 'Response type', kind: 'type', path, type });
const request = (origin, path, checks, headers = []) => stepFromDraft(path,
  { method: 'GET', url: origin + path, query: [], headers, body: null }, { kind: 'captured' }, checks);

async function save(steps) {
  const { suite } = await call({ type: 'suite.save', suite: {
    id: crypto.randomUUID(), name: 'Regression', steps, baseline: { runId: 'must-be-explicit', setAt: 1 },
    createdAt: 0, updatedAt: 0,
  } });
  assert.equal(suite.baseline, null);
  return suite;
}

async function dumpDatabase() {
  const db = await requestResult(indexedDB.open(DB_NAME));
  try {
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores);
    return Object.fromEntries(await Promise.all(stores.map(async store =>
      [store, await requestResult(tx.objectStore(store).getAll())])));
  } finally {
    db.close();
  }
}

test('suite v5 to v7 migration preserves records from every existing store', async () => {
  const opening = indexedDB.open(DB_NAME, 5);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    for (const [name, keyPath] of Object.entries(storeKeys)) {
      const store = name === 'events' ? db.createObjectStore(name, { keyPath, autoIncrement: true })
        : db.createObjectStore(name, { keyPath });
      if (name === 'events') {
        store.createIndex('bySession', ['sessionId', 'seq']);
        store.createIndex('byUid', ['sessionId', 'uid'], { unique: true });
      }
      if (['annotations', 'attachments', 'requestDetails'].includes(name)) store.createIndex('bySession', 'sessionId');
    }
  };
  const old = await requestResult(opening);
  const tx = old.transaction(Object.keys(storeKeys), 'readwrite');
  const finished = completion(tx);
  const expected = {};
  for (const [name, keyPath] of Object.entries(storeKeys)) {
    const value = { original: name, ...(keyPath ? { [keyPath]: 1 } : {}) };
    expected[name] = [value];
    if (keyPath) tx.objectStore(name).put(value);
    else tx.objectStore(name).put(value, 'legacy-test');
  }
  await finished;
  old.close();
  assert.deepEqual((await call({ type: 'suite.list' })).suites, []);
  const db = await requestResult(indexedDB.open(DB_NAME));
  assert.equal(db.version, 7);
  assert.equal(db.transaction('suiteRuns').objectStore('suiteRuns').index('bySuite').keyPath, 'suiteId');
  assert.equal(db.transaction('investigations').objectStore('investigations').index('bySession').keyPath, 'sessionId');
  db.close();
  assert.deepEqual(await dumpDatabase(), { ...expected, suites: [], suiteRuns: [], investigations: [] });
});

test('suite runner sends each sequential step once, de-duplicates and continues after FAIL', async t => {
  const fixture = await startSuiteFixture();
  t.after(fixture.close);
  globalThis.chrome = { permissions: { contains: async ({ origins }) => {
    assert.deepEqual(origins, ['http://127.0.0.1/*']);
    return true;
  } } };
  const started = [];
  globalThis.fetch = (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    started.push(new URL(url).pathname);
    return fetchLocally(url, options);
  };
  t.after(() => { globalThis.fetch = fetchLocally; });
  const suite = await save([
    request(fixture.origin, '/courses', [status, type('object')]),
    request(fixture.origin, '/profile', [status, type('object')]),
  ]);
  const command = { type: 'suite.run', suiteId: suite.id, requestId: 'double-click' };
  const [first, second, concurrent] = await Promise.all([
    call(command), call(command), call({ ...command, requestId: 'already-active' }),
  ]);
  assert.equal(first.run.id, second.run.id);
  assert.equal(first.run.id, concurrent.run.id);
  assert.deepEqual(first.run.steps.map(step => step.state), ['not-run', 'not-run']);
  const run = await waitForRun(first.run.id);
  assert.equal(run.state, 'completed');
  assert.deepEqual(run.steps.map(step => step.state), ['failed', 'passed']);
  assert.deepEqual(started, ['/courses', '/profile']);
  assert.deepEqual(fixture.received.map(({ method, path, cookiePresent }) => [method, path, cookiePresent]),
    [['GET', '/courses', false], ['GET', '/profile', false]]);
  assert.deepEqual((await call(command)).run, run);
  assert.equal((await call({ type: 'suite.listRuns', suiteId: suite.id })).runs.length, 1);
});

test('suite Stop completes the in-flight step and leaves later steps not-run', async t => {
  const fixture = await startSuiteFixture();
  t.after(fixture.close);
  globalThis.chrome = { permissions: { contains: async () => true } };
  const { promise: receiving, resolve: received } = Promise.withResolvers();
  const { promise: release, resolve: resume } = Promise.withResolvers();
  globalThis.fetch = async (url, options) => {
    const response = await fetchLocally(url, options);
    received();
    await release;
    return response;
  };
  t.after(() => { resume(); globalThis.fetch = fetchLocally; });
  const suite = await save([
    request(fixture.origin, '/courses', [status]), request(fixture.origin, '/profile', [status]),
  ]);
  const { run } = await call({ type: 'suite.run', suiteId: suite.id, requestId: 'stop' });
  await receiving;
  const activeDelete = await suiteRoute({ type: 'suite.delete', id: suite.id });
  assert.match(activeDelete.error, /Stop/);
  const stopping = call({ type: 'suite.stop', runId: run.id });
  await Promise.resolve();
  resume();
  const stopped = (await stopping).run;
  assert.deepEqual(await getSuiteRun(run.id), stopped);
  assert.equal(stopped.state, 'stopped');
  assert.deepEqual(stopped.steps.map(step => step.state), ['passed', 'not-run']);
  assert.equal(stopped.steps[1].checks[0].verdict, 'NOT_RUN');
  assert.equal(fixture.received.length, 1);
  assert.equal((await call({ type: 'suite.delete', id: suite.id })).deleted, true);
  assert.equal((await call({ type: 'suite.getRun', runId: run.id })).run, null);
});

test('suite blocks unauthorized origins and unfilled secrets and masks secret echoes in every IndexedDB store', async t => {
  const fixture = await startSuiteFixture();
  t.after(fixture.close);
  const secret = 'QAW_FAKE_SECRET_9902';
  let allowed = false;
  globalThis.chrome = { permissions: { contains: async () => allowed } };
  const suite = await save([
    request(fixture.origin, '/profile', [status]),
    request(fixture.origin, '/private', [status, type('string', ['echo'])], [{ name: 'X-Api-Key', value: secret }]),
  ]);
  const command = { type: 'suite.run', suiteId: suite.id };
  const blocked = await waitForRun((await call({ ...command, requestId: 'blocked' })).run.id);
  assert.deepEqual(blocked.steps.map(step => [step.state, step.error.kind, step.checks[0].verdict]),
    [['blocked', 'permission', 'NOT_RUN'], ['blocked', 'missing-secret', 'NOT_RUN']]);
  assert.ok(blocked.steps[0].error.message.includes(fixture.origin));
  assert.match(blocked.steps[1].error.message, /x-api-key/i);
  assert.equal(fixture.received.length, 0);
  allowed = true;
  const run = await waitForRun((await call({ ...command, requestId: 'secret', replacements: { 'x-api-key': secret } })).run.id);
  assert.equal(fixture.received.length, 2);
  assert.equal(fixture.received[1].authorized, true);
  assert.equal(run.steps[1].checks[0].verdict, 'PASS');
  assert.equal(run.steps[1].checks[1].verdict, 'INCONCLUSIVE');
  assert.match(run.steps[1].evidence.body.text, /redacted/);
  assert.match(run.steps[1].evidence.headers.find(header => header.name === 'x-fixture-echo').value, /redacted/);
  for (const value of [suite, run, run.steps.map(step => step.evidence), await dumpDatabase()]) {
    assert.equal(JSON.stringify(value).includes(secret), false);
  }
});

test('suite run history keeps 20 newest runs plus its pinned baseline and stops orphaned work', async () => {
  const suite = await save([request('http://127.0.0.1:1', '/profile', [status])]);
  globalThis.chrome = { permissions: { contains: async () => false } };
  const command = { type: 'suite.run', suiteId: suite.id };
  const baseline = await waitForRun((await call({ ...command, requestId: 'baseline' })).run.id);
  // AR has no Set Baseline route yet. Seed the contract's baseline reference directly.
  const db = await requestResult(indexedDB.open(DB_NAME));
  const tx = db.transaction('suites', 'readwrite');
  const finished = completion(tx);
  tx.objectStore('suites').put({ ...suite, baseline: { runId: baseline.id, setAt: 1 } });
  await finished;
  db.close();
  for (let index = 0; index < 21; index++) {
    await waitForRun((await call({ ...command, requestId: 'retention-' + index })).run.id);
  }
  const { runs } = await call({ type: 'suite.listRuns', suiteId: suite.id });
  assert.equal(runs.length, 21);
  assert.equal(runs.at(-1).id, baseline.id);
  assert.ok(!runs.some(run => run.requestId === 'retention-0'));

  const orphan = (await claimSuiteRun(suite.id, 'orphan', stored => ({
    id: 'orphan', requestId: 'orphan', suiteId: suite.id, suiteName: suite.name, startedAt: Date.now(),
    state: 'running', steps: stored.steps.map(notRunStep),
  }))).run;
  await stopOrphanedSuiteRuns();
  assert.equal((await getSuiteRun(orphan.id)).state, 'stopped');
  assert.equal((await getSuiteRun(orphan.id)).steps[0].state, 'not-run');
  assert.equal((await call({ ...command, requestId: 'orphan' })).run.id, orphan.id);
});
