import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenarioFromRequests, importJmeterCsv } from '../dist/perf/index.js';
import { DB_NAME, deletePerfRun, deleteScenario, getPerfRun, getScenario, listPerfRuns, listScenarios,
  listEvents, savePerfRun, saveScenario, getSavedRequest, getRequestDetail, getCurrentSession } from '../dist/store/index.js';

const requestResult = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const completion = transaction => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onabort = () => reject(transaction.error);
});

test('v4 upgrades through v7 with every existing store and record intact; scenario and run CRUD', async () => {
  const sessionId = 'session-v4';
  const eventId = 'event-v4';
  const token = 'OnlyTest219_Secret';
  const status = { version: 3, sessionId, tabId: 3, timestamp: 1, kind: 'capture-status', status: 'stopped' };
  const session = { sessionId, tabId: 3, startedAt: 1, endedAt: 2, state: 'stopped',
    interruptedReason: null, network: 0, console: 0 };
  const captured = { seq: 1, sessionId, uid: 'uid-v4', event: status };
  const saved = { id: 'saved-v4', name: 'Fixture', draft: {
    method: 'GET', url: 'http://localhost:4713/test', query: [{ name: 'token', value: '{{redacted:token}}' }],
    headers: [], body: null }, createdAt: 1, updatedAt: 2 };
  const detail = { eventId, sessionId, method: 'GET',
    url: { status: 'captured', value: saved.draft.url, truncated: false }, response: { status: 200 } };
  const indexStores = {
    annotations: { subject: 'issue', sessionId, text: 'QA note', createdAt: 2, updatedAt: 4 },
    attachments: { subject: 'issue', sessionId, name: 'shot.png', mime: 'image/png', bytes: Uint8Array.of(3).buffer },
    requestDetails: detail,
  };
  const profile = { id: 'profile-v4', name: 'Existing' };
  const values = { ...indexStores, events: captured, profiles: profile, savedRequests: saved, sessions: session };
  const opening = indexedDB.open(DB_NAME, 4);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    db.createObjectStore('sessions', { keyPath: 'sessionId' });
    const events = db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
    events.createIndex('bySession', ['sessionId', 'seq']);
    events.createIndex('byUid', ['sessionId', 'uid'], { unique: true });
    db.createObjectStore('meta');
    db.createObjectStore('profiles', { keyPath: 'id' });
    for (const [store, keyPath] of [['annotations', 'subject'], ['attachments', 'subject'], ['requestDetails', 'eventId']]) {
      db.createObjectStore(store, { keyPath }).createIndex('bySession', 'sessionId');
    }
    db.createObjectStore('savedRequests', { keyPath: 'id' });
  };
  const old = await requestResult(opening);
  const transaction = old.transaction([...Object.keys(values), 'meta'], 'readwrite');
  const done = completion(transaction);
  for (const [store, value] of Object.entries(values)) transaction.objectStore(store).put(value);
  transaction.objectStore('meta').put(sessionId, 'current');
  await done;
  old.close();
  assert.deepEqual(await getCurrentSession(), session);
  assert.deepEqual(await getSavedRequest(saved.id), saved);
  assert.deepEqual(await getRequestDetail(eventId), detail);
  assert.deepEqual(await listEvents(sessionId), [captured]);
  const upgraded = await requestResult(indexedDB.open(DB_NAME));
  assert.equal(upgraded.version, 7);
  const check = upgraded.transaction([...Object.keys(values), 'meta']);
  const reread = await Promise.all(Object.keys(values).map(store => requestResult(check.objectStore(store).getAll())));
  assert.deepEqual(reread, Object.values(values).map(value => [value]));
  assert.deepEqual(await requestResult(check.objectStore('meta').get('current')), sessionId);
  upgraded.close();

  assert.deepEqual(await listScenarios(), []);
  assert.deepEqual(await listPerfRuns(), []);
  const scenario = scenarioFromRequests([saved]);
  scenario.variables[0].defaultValue = token;
  scenario.steps[0].draft.headers.push({ name: 'Authorization', value: token });
  const safe = await saveScenario(scenario);
  assert.ok(!JSON.stringify(safe).includes(token));
  assert.deepEqual(await getScenario(scenario.id), safe);
  await saveScenario({ ...safe, name: 'Updated name' });
  assert.equal((await getScenario(scenario.id)).name, 'Updated name');
  assert.equal((await listScenarios()).length, 1);
  const { run } = importJmeterCsv('timeStamp,elapsed,label,responseCode,responseMessage,threadName,dataType,success,failureMessage,bytes,sentBytes,grpThreads,allThreads,URL,Latency,IdleTime,Connect',
    { scenario });
  await savePerfRun(run);
  assert.deepEqual(await getPerfRun(run.id), run);
  await deleteScenario(scenario.id);
  assert.equal(await getScenario(scenario.id), null);
  assert.equal((await listPerfRuns()).length, 1, 'Deleting a scenario preserves the imported run');
  await deletePerfRun(run.id);
  assert.equal(await getPerfRun(run.id), null);
});
