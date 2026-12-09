import type { Profile } from '../profiles/index.js';
import { EVENT_VERSION } from '../shared/events.js';
import type { CaptureEvent, CaptureStatusEvent } from '../shared/events.js';

/**
 * IndexedDB session store. Holds only the filtered event stream produced by
 * normalize (never raw bodies). One session is current at a time; a new
 * successful Start replaces the previous session's data.
 */

export type SessionState = 'recording' | 'stopped' | 'interrupted';

export interface SessionMeta {
  sessionId: string;
  tabId: number;
  startedAt: number;
  endedAt: number | null;
  state: SessionState;
  interruptedReason: string | null;
  network: number;
  console: number;
}

export interface StoredEvent {
  seq: number;
  sessionId: string;
  /** Network id, or a random id for events that have none. Unique per session. */
  uid: string;
  event: CaptureEvent;
}

export type StoreMessage =
  | { type: 'store.changed'; sessionId: string }
  | { type: 'store.cleared'; sessionId: string };

export const DB_NAME = 'qa-workbench';
export const CHANNEL = 'qa-workbench-store';
const CURRENT = 'current';

let dbPromise: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = event => {
      const db = request.result;
      db.createObjectStore('profiles', { keyPath: 'id' });
      if (event.oldVersion !== 0) return;
      db.createObjectStore('sessions', { keyPath: 'sessionId' });
      const events = db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
      events.createIndex('bySession', ['sessionId', 'seq']);
      events.createIndex('byUid', ['sessionId', 'uid'], { unique: true });
      db.createObjectStore('meta');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); dbPromise = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { dbPromise = undefined; reject(request.error); };
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listProfiles(): Promise<Profile[]> {
  const db = await open();
  return wrap(db.transaction('profiles').objectStore('profiles').getAll());
}

export async function saveProfile(profile: Profile): Promise<void> {
  const db = await open();
  const tx = db.transaction('profiles', 'readwrite');
  tx.objectStore('profiles').put(profile);
  await done(tx);
}

export async function getSessionProfile(sessionId: string): Promise<Profile | null> {
  const db = await open();
  const binding = await wrap(db.transaction('meta').objectStore('meta').get('sessionProfile'));
  return binding?.sessionId === sessionId ? binding.profile : null;
}

export async function bindSessionProfile(sessionId: string, profile: Profile | null): Promise<void> {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  const finished = done(tx);
  const meta = tx.objectStore('meta');
  if (await wrap(meta.get(CURRENT)) === sessionId) {
    if (profile) meta.put({ sessionId, profile }, 'sessionProfile');
    else meta.delete('sessionProfile');
  }
  await finished;
}

function announce(message: StoreMessage) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(message);
  channel.close();
}

function removeSessionEvents(tx: IDBTransaction, sessionId: string) {
  const range = IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER]);
  const request = tx.objectStore('events').index('bySession').openKeyCursor(range);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    tx.objectStore('events').delete(cursor.primaryKey);
    cursor.continue();
  };
}

function eventUid(event: CaptureEvent): string {
  return event.kind === 'network' ? event.id : crypto.randomUUID();
}

/** Persist one event. A started status begins the session and replaces any previous one. */
export async function recordEvent(event: CaptureEvent): Promise<void> {
  const db = await open();
  const tx = db.transaction(['sessions', 'events', 'meta'], 'readwrite');
  const sessions = tx.objectStore('sessions');
  const meta = tx.objectStore('meta');
  const finished = done(tx);
  let session: SessionMeta | undefined;
  if (event.kind === 'capture-status' && event.status === 'started') {
    const previous = await wrap(meta.get(CURRENT) as IDBRequest<string | undefined>);
    if (previous && previous !== event.sessionId) {
      sessions.delete(previous);
      removeSessionEvents(tx, previous);
    }
    session = {
      sessionId: event.sessionId, tabId: event.tabId, startedAt: event.timestamp, endedAt: null,
      state: 'recording', interruptedReason: null, network: 0, console: 0,
    };
    meta.put(event.sessionId, CURRENT);
    meta.delete('sessionProfile');
  } else {
    session = await wrap(sessions.get(event.sessionId) as IDBRequest<SessionMeta | undefined>);
    // Late events for a session that was cleared or replaced are dropped.
    if (!session) { tx.abort(); await finished.catch(() => {}); return; }
  }
  const events = tx.objectStore('events');
  const record: Omit<StoredEvent, 'seq'> = {
    sessionId: event.sessionId, uid: eventUid(event), event,
  };
  // Explicit lookup, then add: dedupe must not rely on how an engine rolls back a failed add.
  const duplicate = (await wrap(events.index('byUid').getKey([event.sessionId, record.uid]))) !== undefined;
  const added = !duplicate;
  if (added) events.add(record);
  if (added) {
    if (event.kind === 'network') session.network++;
    else if (event.kind === 'console') session.console++;
    else if (event.status === 'started') session.state = 'recording';
    else {
      session.state = event.status;
      session.endedAt = event.timestamp;
      session.interruptedReason = event.status === 'interrupted' ? event.reason : null;
    }
    sessions.put(session);
  }
  await finished;
  if (added) announce({ type: 'store.changed', sessionId: event.sessionId });
}

export async function getCurrentSession(): Promise<SessionMeta | null> {
  const db = await open();
  const tx = db.transaction(['sessions', 'meta'], 'readonly');
  const id = await wrap(tx.objectStore('meta').get(CURRENT) as IDBRequest<string | undefined>);
  if (!id) return null;
  return (await wrap(tx.objectStore('sessions').get(id) as IDBRequest<SessionMeta | undefined>)) ?? null;
}

/** Events of a session in capture order, after `afterSeq`. */
export async function listEvents(sessionId: string, afterSeq = 0): Promise<StoredEvent[]> {
  const db = await open();
  const range = IDBKeyRange.bound([sessionId, afterSeq + 1], [sessionId, Number.MAX_SAFE_INTEGER]);
  return wrap(db.transaction('events').objectStore('events').index('bySession')
    .getAll(range) as IDBRequest<StoredEvent[]>);
}

/** Deletes one session's data and unsets it as current. */
export async function clearSession(sessionId: string): Promise<void> {
  const db = await open();
  const tx = db.transaction(['sessions', 'events', 'meta'], 'readwrite');
  const finished = done(tx);
  tx.objectStore('sessions').delete(sessionId);
  removeSessionEvents(tx, sessionId);
  const meta = tx.objectStore('meta');
  if ((await wrap(meta.get(CURRENT) as IDBRequest<string | undefined>)) === sessionId) {
    meta.delete(CURRENT);
    meta.delete('sessionProfile');
  }
  await finished;
  announce({ type: 'store.cleared', sessionId });
}

export interface StoreDump {
  sessions: SessionMeta[];
  eventCount: number;
  current: string | null;
}

/** Raw store contents summary, used by tests as before/after evidence. */
export async function dumpStore(): Promise<StoreDump> {
  const db = await open();
  const tx = db.transaction(['sessions', 'events', 'meta'], 'readonly');
  const [sessions, eventCount, current] = await Promise.all([
    wrap(tx.objectStore('sessions').getAll() as IDBRequest<SessionMeta[]>),
    wrap(tx.objectStore('events').count()),
    wrap(tx.objectStore('meta').get(CURRENT) as IDBRequest<string | undefined>),
  ]);
  return { sessions, eventCount, current: current ?? null };
}

/**
 * Called once when the service worker starts. No recorder survives a worker
 * restart, so a session still marked recording is closed as interrupted.
 * Returns the session's tab so the caller can release a leftover debugger attach.
 */
export async function closeOrphanedSession(now = Date.now()): Promise<number | null> {
  const session = await getCurrentSession();
  if (!session || session.state !== 'recording') return null;
  const event: CaptureStatusEvent = {
    version: EVENT_VERSION, sessionId: session.sessionId, timestamp: now,
    kind: 'capture-status', tabId: session.tabId, status: 'interrupted',
    reason: 'service_worker_restarted',
  };
  await recordEvent(event);
  return session.tabId;
}
