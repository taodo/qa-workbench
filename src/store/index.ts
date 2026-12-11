import { normalizeScenario } from '../perf/scenario.js';
import type { PerfRun, Scenario } from '../perf/types.js';
import type { InvestigateResult } from '../investigate/types.js';
import type { Profile } from '../profiles/index.js';
import { EVENT_VERSION } from '../shared/events.js';
import type { CaptureEvent, CaptureStatusEvent } from '../shared/events.js';
import { redactText } from '../shared/masking.js';
import type { BaselineRef, Suite, SuiteRun } from '../suite/types.js';
import { sanitizeDraft } from '../workspace/privacy.js';
import type { RequestDetail, RequestDraft, SavedRequest } from '../workspace/types.js';

/**
 * IndexedDB session store. Holds only the filtered event stream produced by
 * normalize and sanitized workspace details. One session is current at a time; a new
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
  tab?: { title?: string; host?: string; url?: string };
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
    const request = indexedDB.open(DB_NAME, 7);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore('sessions', { keyPath: 'sessionId' });
        const events = db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
        events.createIndex('bySession', ['sessionId', 'seq']);
        events.createIndex('byUid', ['sessionId', 'uid'], { unique: true });
        db.createObjectStore('meta');
      }
      if (event.oldVersion < 2) db.createObjectStore('profiles', { keyPath: 'id' });
      if (event.oldVersion < 3) {
        // QA annotations and attached screenshots, keyed by subject (one per finding or request).
        db.createObjectStore('annotations', { keyPath: 'subject' }).createIndex('bySession', 'sessionId');
        db.createObjectStore('attachments', { keyPath: 'subject' }).createIndex('bySession', 'sessionId');
      }
      if (event.oldVersion < 4) {
        db.createObjectStore('requestDetails', { keyPath: 'eventId' }).createIndex('bySession', 'sessionId');
        db.createObjectStore('savedRequests', { keyPath: 'id' });
      }
      if (event.oldVersion < 5) {
        db.createObjectStore('scenarios', { keyPath: 'id' });
        db.createObjectStore('perfRuns', { keyPath: 'id' });
      }
      if (event.oldVersion < 6) {
        db.createObjectStore('suites', { keyPath: 'id' });
        db.createObjectStore('suiteRuns', { keyPath: 'id' }).createIndex('bySuite', 'suiteId');
      }
      if (event.oldVersion < 7) {
        db.createObjectStore('investigations', { keyPath: 'id' }).createIndex('bySession', 'sessionId');
      }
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

function removeSessionExtras(tx: IDBTransaction, sessionId: string) {
  for (const name of ['annotations', 'attachments', 'requestDetails', 'investigations']) {
    const store = tx.objectStore(name);
    const request = store.index('bySession').openKeyCursor(IDBKeyRange.only(sessionId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
  }
}

const sessionStores = ['sessions', 'events', 'meta', 'annotations', 'attachments', 'requestDetails', 'investigations'];

function eventUid(event: CaptureEvent): string {
  return event.kind === 'network' ? event.id : crypto.randomUUID();
}

/** Persist one event. A started status begins the session and replaces any previous one. */
export async function recordEvent(event: CaptureEvent, detail?: RequestDetail, tab?: SessionMeta['tab']): Promise<void> {
  const db = await open();
  const tx = db.transaction(sessionStores, 'readwrite');
  const sessions = tx.objectStore('sessions');
  const meta = tx.objectStore('meta');
  const finished = done(tx);
  let session: SessionMeta | undefined;
  if (event.kind === 'capture-status' && event.status === 'started') {
    const previous = await wrap(meta.get(CURRENT) as IDBRequest<string | undefined>);
    if (previous && previous !== event.sessionId) {
      sessions.delete(previous);
      removeSessionEvents(tx, previous);
      removeSessionExtras(tx, previous);
    }
    session = {
      sessionId: event.sessionId, tabId: event.tabId, startedAt: event.timestamp, endedAt: null,
      state: 'recording', interruptedReason: null, network: 0, console: 0,
      ...(tab ? { tab } : {}),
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
  if (added) {
    events.add(record);
    if (detail && event.kind === 'network' && detail.eventId === event.id && detail.sessionId === event.sessionId) {
      tx.objectStore('requestDetails').add(detail);
    }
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

const uiKey = (sessionId: string) => 'ui:' + sessionId;

/** Panel work in progress (open view, open request, edited draft) kept for one session. Never holds typed secret values. */
export async function getUiState<T extends object>(sessionId: string): Promise<Partial<T>> {
  const db = await open();
  return (await wrap(db.transaction('meta').objectStore('meta').get(uiKey(sessionId)))) ?? {};
}

export async function setUiState<T extends object>(sessionId: string, patch: Partial<T>): Promise<void> {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  const finished = done(tx);
  const meta = tx.objectStore('meta');
  const current = (await wrap(meta.get(uiKey(sessionId)))) ?? {};
  // A cleared session has no CURRENT marker any more: do not recreate its state.
  if ((await wrap(meta.get(CURRENT) as IDBRequest<string | undefined>)) === sessionId) {
    const next = { ...current, ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    meta.put(next, uiKey(sessionId));
  }
  await finished;
}

/** Deletes one session's data and unsets it as current. */
export async function clearSession(sessionId: string): Promise<void> {
  const db = await open();
  const tx = db.transaction(sessionStores, 'readwrite');
  const finished = done(tx);
  tx.objectStore('sessions').delete(sessionId);
  removeSessionEvents(tx, sessionId);
  removeSessionExtras(tx, sessionId);
  const meta = tx.objectStore('meta');
  meta.delete(uiKey(sessionId));
  if ((await wrap(meta.get(CURRENT) as IDBRequest<string | undefined>)) === sessionId) {
    meta.delete(CURRENT);
    meta.delete('sessionProfile');
  }
  await finished;
  announce({ type: 'store.cleared', sessionId });
}

export async function getRequestDetail(eventId: string): Promise<RequestDetail | null> {
  const db = await open();
  return (await wrap(db.transaction('requestDetails').objectStore('requestDetails').get(eventId))) ?? null;
}

interface StoredInvestigation extends InvestigateResult {
  /** Other click ids sharing this result because their requests overlapped in flight. */
  aliases?: string[];
}

async function investigationsBySession(sessionId: string): Promise<StoredInvestigation[]> {
  const db = await open();
  const records = db.transaction('investigations').objectStore('investigations');
  return wrap(records.index('bySession').getAll(sessionId));
}

function publicInvestigation({ aliases: _aliases, ...result }: StoredInvestigation): InvestigateResult {
  return result;
}

export async function getInvestigation(sessionId: string, groupKey: string, requestId: string) {
  const rows = await investigationsBySession(sessionId);
  const row = rows.find(record => record.groupKey === groupKey &&
    (record.requestId === requestId || record.aliases?.includes(requestId)));
  return row ? publicInvestigation(row) : null;
}

export async function listInvestigations(sessionId: string): Promise<InvestigateResult[]> {
  return (await investigationsBySession(sessionId)).sort((left, right) => right.at - left.at).map(publicInvestigation);
}

/** Clearing or replacing the session while a replay is in flight cannot resurrect its results. */
export async function saveInvestigation(result: InvestigateResult, requestId = result.requestId): Promise<void> {
  const db = await open();
  const tx = db.transaction(['sessions', 'investigations'], 'readwrite');
  const finished = done(tx);
  if (await wrap(tx.objectStore('sessions').getKey(result.sessionId)) !== undefined) {
    const store = tx.objectStore('investigations');
    if (requestId === result.requestId) store.put(result);
    else {
      const stored = await wrap(store.get(result.id)) as StoredInvestigation | undefined;
      if (stored && !stored.aliases?.includes(requestId)) {
        store.put({ ...stored, aliases: [...stored.aliases ?? [], requestId] });
      }
    }
  }
  await finished;
}

export async function listSavedRequests(): Promise<SavedRequest[]> {
  const db = await open();
  const rows: SavedRequest[] = await wrap(db.transaction('savedRequests').objectStore('savedRequests').getAll());
  return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

export async function getSavedRequest(id: string): Promise<SavedRequest | null> {
  const db = await open();
  return (await wrap(db.transaction('savedRequests').objectStore('savedRequests').get(id))) ?? null;
}

export async function saveRequest(name: string, draft: RequestDraft, id?: string): Promise<SavedRequest> {
  const safeName = redactText(name.trim()).slice(0, 120);
  if (!safeName) throw new Error('Enter a name for the saved request.');
  const sanitized = sanitizeDraft(draft);
  const db = await open();
  const tx = db.transaction('savedRequests', 'readwrite');
  const finished = done(tx);
  const store = tx.objectStore('savedRequests');
  const previous: SavedRequest | undefined = id === undefined ? undefined : await wrap(store.get(id));
  if (id !== undefined && !previous) {
    await finished;
    throw new Error('The saved request no longer exists.');
  }
  const now = Date.now();
  const saved = { id: previous?.id ?? crypto.randomUUID(), name: safeName, draft: sanitized,
    createdAt: previous?.createdAt ?? now, updatedAt: now };
  store.put(saved);
  await finished;
  return saved;
}

export async function deleteSavedRequest(id: string): Promise<boolean> {
  const db = await open();
  const tx = db.transaction('savedRequests', 'readwrite');
  const finished = done(tx);
  const store = tx.objectStore('savedRequests');
  const found = (await wrap(store.getKey(id))) !== undefined;
  if (found) store.delete(id);
  await finished;
  return found;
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


/** A QA note marking a finding or a timeline request as a bug. Stored masked. */
export interface Annotation {
  subject: string;
  sessionId: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

/** A screenshot the QA previewed and attached. Only attached images are stored. */
export interface Attachment {
  subject: string;
  sessionId: string;
  name: string;
  mime: 'image/png';
  bytes: ArrayBuffer;
  createdAt: number;
}

/** Worker command: capture the recorded tab as PNG. The worker resolves the tab from the session. */
export interface ScreenshotCommand { type: 'screenshot.capture'; sessionId: string }
export type ScreenshotReply = { ok: true; png: string } | { ok: false; error: string };

async function listBySession<T>(store: 'annotations' | 'attachments', sessionId: string): Promise<T[]> {
  const db = await open();
  return wrap(db.transaction(store).objectStore(store).index('bySession')
    .getAll(IDBKeyRange.only(sessionId)) as IDBRequest<T[]>);
}

export const listAnnotations = (sessionId: string) => listBySession<Annotation>('annotations', sessionId);
export const listAttachments = (sessionId: string) => listBySession<Attachment>('attachments', sessionId);

async function writeExtra(store: 'annotations' | 'attachments', sessionId: string,
  change: (objects: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  const tx = db.transaction(['sessions', store], 'readwrite');
  const finished = done(tx);
  // Nothing is stored for a session that was cleared or replaced meanwhile.
  if (await wrap(tx.objectStore('sessions').get(sessionId))) change(tx.objectStore(store));
  await finished;
  announce({ type: 'store.changed', sessionId });
}

export const saveAnnotation = (annotation: Annotation) =>
  writeExtra('annotations', annotation.sessionId, objects => { objects.put(annotation); });
export const deleteAnnotation = (sessionId: string, subject: string) =>
  writeExtra('annotations', sessionId, objects => { objects.delete(subject); });
export const saveAttachment = (attachment: Attachment) =>
  writeExtra('attachments', attachment.sessionId, objects => { objects.put(attachment); });
export const deleteAttachment = (sessionId: string, subject: string) =>
  writeExtra('attachments', sessionId, objects => { objects.delete(subject); });

/** Everything the store holds besides events, for before/after clear evidence and secret scans. */
export async function dumpExtras() {
  const db = await open();
  const tx = db.transaction(['annotations', 'attachments', 'profiles', 'meta'], 'readonly');
  const [annotations, attachments, profiles, sessionProfile] = await Promise.all([
    wrap(tx.objectStore('annotations').getAll() as IDBRequest<Annotation[]>),
    wrap(tx.objectStore('attachments').getAll() as IDBRequest<Attachment[]>),
    wrap(tx.objectStore('profiles').getAll()),
    wrap(tx.objectStore('meta').get('sessionProfile')),
  ]);
  return {
    annotations,
    attachments: attachments.map(({ bytes, ...meta }) => ({ ...meta, byteLength: bytes.byteLength })),
    profiles, sessionProfile: sessionProfile ?? null,
  };
}

type StoredRecords = { scenarios: Scenario; perfRuns: PerfRun; suites: Suite; suiteRuns: SuiteRun };

async function getRecord<K extends keyof StoredRecords>(store: K, id: string): Promise<StoredRecords[K] | null> {
  const db = await open();
  return (await wrap(db.transaction(store).objectStore(store).get(id))) ?? null;
}

async function listRecords<K extends keyof StoredRecords>(store: K): Promise<StoredRecords[K][]> {
  const db = await open();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

async function writeRecord<K extends keyof StoredRecords>(store: K, change: (objects: IDBObjectStore) => void) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const finished = done(tx);
  change(tx.objectStore(store));
  await finished;
}

export const getScenario = (id: string) => getRecord('scenarios', id);
export const listScenarios = () => listRecords('scenarios');
export async function saveScenario(scenario: Scenario): Promise<Scenario> {
  const safe = normalizeScenario(scenario);
  await writeRecord('scenarios', store => { store.put(safe); });
  return safe;
}
export const deleteScenario = (id: string) => writeRecord('scenarios', store => { store.delete(id); });

export const getPerfRun = (id: string) => getRecord('perfRuns', id);
export const listPerfRuns = () => listRecords('perfRuns');
/** Persist a validated and sanitized run produced by a Performance Lab CSV importer. */
export const savePerfRun = (run: PerfRun) => writeRecord('perfRuns', store => { store.put(run); });
export const deletePerfRun = (id: string) => writeRecord('perfRuns', store => { store.delete(id); });

/* Suite definitions and history are independent of the session stores. */
export const getSuite = (id: string) => getRecord('suites', id);
export const listSuites = () => listRecords('suites');
export const getSuiteRun = (id: string) => getRecord('suiteRuns', id);

const byNewestRun = (a: SuiteRun, b: SuiteRun) =>
  b.startedAt - a.startedAt || b.id.localeCompare(a.id);

async function runsBySuite(store: IDBObjectStore, suiteId: string): Promise<SuiteRun[]> {
  const runs: SuiteRun[] = await wrap(store.index('bySuite').getAll(suiteId));
  return runs.sort(byNewestRun);
}

export async function listSuiteRuns(suiteId: string): Promise<SuiteRun[]> {
  const db = await open();
  return runsBySuite(db.transaction('suiteRuns').objectStore('suiteRuns'), suiteId);
}

export async function saveSuite(suite: Suite): Promise<Suite> {
  const db = await open();
  const tx = db.transaction('suites', 'readwrite');
  const store = tx.objectStore('suites');
  const existing: Suite | undefined = await wrap(store.get(suite.id));
  const now = Date.now();
  // Only the explicit baseline action can set or replace the baseline.
  const saved = { ...suite, baseline: existing?.baseline ?? null, createdAt: existing?.createdAt ?? now, updatedAt: now };
  await wrap(store.put(saved));
  await done(tx);
  return saved;
}

export async function deleteSuite(id: string): Promise<boolean> {
  const db = await open();
  const tx = db.transaction(['suites', 'suiteRuns'], 'readwrite');
  const suites = tx.objectStore('suites');
  const runs = tx.objectStore('suiteRuns');
  if (!(await wrap(suites.getKey(id)))) return false;
  const history = await runsBySuite(runs, id);
  if (history.some(run => run.state === 'running')) throw new Error('Stop the running suite before deleting it.');
  suites.delete(id);
  for (const run of history) runs.delete(run.id);
  await done(tx);
  return true;
}

function pruneSuiteRuns(store: IDBObjectStore, runs: SuiteRun[], baselineRunId?: string) {
  for (const run of runs.slice(20)) {
    if (run.id !== baselineRunId && run.state !== 'running') store.delete(run.id);
  }
}

/** Claim and persist a run in a single transaction so concurrent starts cannot both send. */
export async function claimSuiteRun(suiteId: string, requestId: string, create: (suite: Suite) => SuiteRun):
  Promise<{ run: SuiteRun; suite?: Suite }> {
  const db = await open();
  const tx = db.transaction(['suites', 'suiteRuns'], 'readwrite');
  const suites = tx.objectStore('suites');
  const suite: Suite | undefined = await wrap(suites.get(suiteId));
  if (!suite) throw new Error('The suite no longer exists.');
  const store = tx.objectStore('suiteRuns');
  const runs = await runsBySuite(store, suiteId);
  const existing = runs.find(run => run.requestId === requestId) ?? runs.find(run => run.state === 'running');
  if (existing) return { run: existing };
  if (!suite.steps.length) throw new Error('Add a GET step before running the suite.');
  const run = create(suite);
  store.add(run);
  pruneSuiteRuns(store, [run, ...runs].sort(byNewestRun), suite.baseline?.runId);
  await done(tx);
  return { run, suite };
}

export async function saveSuiteRun(run: SuiteRun): Promise<void> {
  const db = await open();
  const tx = db.transaction(['suites', 'suiteRuns'], 'readwrite');
  const suite: Suite | undefined = await wrap(tx.objectStore('suites').get(run.suiteId));
  if (!suite) throw new Error('The suite no longer exists.');
  const runs = tx.objectStore('suiteRuns');
  runs.put(run);
  if (run.state !== 'running') pruneSuiteRuns(runs, await runsBySuite(runs, run.suiteId), suite.baseline?.runId);
  await done(tx);
}

export async function setSuiteBaseline(suiteId: string, runId: string): Promise<Suite> {
  const db = await open();
  const tx = db.transaction(['suites', 'suiteRuns'], 'readwrite');
  const suites = tx.objectStore('suites');
  const runs = tx.objectStore('suiteRuns');
  const [suite, run] = await Promise.all([
    wrap(suites.get(suiteId) as IDBRequest<Suite | undefined>),
    wrap(runs.get(runId) as IDBRequest<SuiteRun | undefined>),
  ]);
  if (!suite) throw new Error('The suite no longer exists.');
  if (!run || run.suiteId !== suite.id || run.state !== 'completed') {
    throw new Error('Choose a completed run from this suite as the baseline.');
  }
  const now = Date.now();
  const updated = { ...suite, baseline: { runId, setAt: now }, updatedAt: now };
  suites.put(updated);
  pruneSuiteRuns(runs, await runsBySuite(runs, suiteId), runId);
  await done(tx);
  return updated;
}

export async function getSuiteComparisonRuns(suiteId: string, runId: string):
  Promise<{ ref: BaselineRef; baseline: SuiteRun; current: SuiteRun } | null> {
  const db = await open();
  const tx = db.transaction(['suites', 'suiteRuns']);
  const runs = tx.objectStore('suiteRuns');
  const [suite, current] = await Promise.all([
    wrap(tx.objectStore('suites').get(suiteId) as IDBRequest<Suite | undefined>),
    wrap(runs.get(runId) as IDBRequest<SuiteRun | undefined>),
  ]);
  if (!suite) throw new Error('The suite no longer exists.');
  if (!current || current.suiteId !== suite.id) throw new Error('The run does not belong to this suite.');
  const ref = suite.baseline;
  if (!ref || ref.runId === runId) return null;
  const baseline: SuiteRun | undefined = await wrap(runs.get(ref.runId));
  if (!baseline || baseline.suiteId !== suite.id || baseline.state !== 'completed') {
    throw new Error('The baseline run is unavailable.');
  }
  return { ref, baseline, current };
}

/** An interrupted worker cannot know whether its last request reached the server. Never replay it. */
export async function stopOrphanedSuiteRuns(): Promise<void> {
  const db = await open();
  const tx = db.transaction('suiteRuns', 'readwrite');
  const store = tx.objectStore('suiteRuns');
  const runs: SuiteRun[] = await wrap(store.getAll());
  for (const run of runs) {
    if (run.state === 'running') store.put({ ...run, state: 'stopped', endedAt: Date.now() });
  }
  await done(tx);
}
