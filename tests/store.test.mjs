import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearSession, closeOrphanedSession, dumpStore, getCurrentSession, listEvents, recordEvent,
} from '../dist/store/index.js';

const status = (sessionId, state, timestamp, extra = {}) =>
  ({ version: 1, sessionId, timestamp, kind: 'capture-status', tabId: 7, status: state, ...extra });
const network = (sessionId, requestId, timestamp) => ({
  version: 1, sessionId, timestamp, kind: 'network', id: JSON.stringify([sessionId, 't', requestId]),
  requestId, method: 'GET', host: 'h.test', route: '/r', status: 200, durationMs: 1, mimeType: 'application/json',
  targetId: 't', targetType: 'page', targetDepth: 0, frameId: null, frameType: 'main',
  body: { status: 'read', fields: null },
});
const consoleEvent = (sessionId, timestamp) => ({
  version: 1, sessionId, timestamp, kind: 'console', source: 'consoleAPICalled', level: 'log', messages: [],
  targetId: 't', targetType: 'page', targetDepth: 0, frameId: null, frameType: 'main',
});

test('events persist in order, are deduplicated by network id and counted', async () => {
  await recordEvent(status('s1', 'started', 1));
  await recordEvent(network('s1', 'a', 2));
  await recordEvent(network('s1', 'a', 2));
  await recordEvent(network('s1', 'b', 3));
  await recordEvent(consoleEvent('s1', 4));
  await recordEvent(consoleEvent('s1', 4));
  await recordEvent(status('s1', 'stopped', 5));
  const rows = await listEvents('s1');
  assert.deepEqual(rows.map(r => r.event.kind), ['capture-status', 'network', 'network', 'console', 'console', 'capture-status']);
  assert.ok(rows.every((row, i) => i === 0 || row.seq > rows[i - 1].seq));
  const session = await getCurrentSession();
  assert.deepEqual([session.state, session.network, session.console, session.endedAt], ['stopped', 2, 2, 5]);
  assert.deepEqual((await listEvents('s1', rows[2].seq)).map(r => r.seq), rows.slice(3).map(r => r.seq));
});

test('a new session replaces the previous one; late events for a replaced session are dropped', async () => {
  await recordEvent(status('s2', 'started', 10));
  assert.equal((await getCurrentSession()).sessionId, 's2');
  assert.equal((await listEvents('s1')).length, 0);
  await recordEvent(network('s1', 'late', 11));
  assert.equal((await dumpStore()).eventCount, 1);
});

test('worker restart closes a recording session as interrupted and keeps its events', async () => {
  await recordEvent(network('s2', 'x', 11));
  assert.equal(await closeOrphanedSession(99), 7);
  const session = await getCurrentSession();
  assert.deepEqual([session.state, session.interruptedReason, session.endedAt, session.network],
    ['interrupted', 'service_worker_restarted', 99, 1]);
  assert.equal(await closeOrphanedSession(100), null);
  assert.equal((await listEvents('s2')).at(-1).event.reason, 'service_worker_restarted');
});

test('clearSession deletes the session data and unsets current', async () => {
  const before = await dumpStore();
  assert.ok(before.eventCount > 0 && before.current === 's2');
  await clearSession('s2');
  assert.deepEqual(await dumpStore(), { sessions: [], eventCount: 0, current: null });
  assert.equal(await getCurrentSession(), null);
});
