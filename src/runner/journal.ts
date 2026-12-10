import type { Scenario } from '../perf/types.js';
import type { RunStartReply } from './types.js';

export const RUNNER_DB_NAME = 'qa-workbench-runner';
type Snapshot = Pick<Scenario, 'id' | 'name' | 'workload' | 'thresholds'>;

export interface RunJournal {
  requestId: string;
  scenario: Snapshot;
  previous?: string;
  pendingSince?: number;
  pendingScenario?: Scenario;
  start?: RunStartReply;
}

const currentKey = 'current';
const keyFor = (requestId: string) => 'run:' + requestId;
let opening: Promise<IDBDatabase> | undefined;

function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(RUNNER_DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('journal');
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error);
    };
  });
  return opening;
}

async function read<T>(key: string) {
  const db = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    const request = db.transaction('journal').objectStore('journal').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function change(work: (store: IDBObjectStore) => void) {
  const db = await open();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('journal', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    work(tx.objectStore('journal'));
  });
}

export const currentRequest = () => read<string>(currentKey);
export const journalFor = (requestId: string) => read<RunJournal>(keyFor(requestId));

export const remember = (entry: RunJournal) => change(store => {
  store.put(entry, keyFor(entry.requestId));
  store.put(entry.requestId, currentKey);
});

export const rollback = (entry: RunJournal) => change(store => {
  store.delete(keyFor(entry.requestId));
  if (entry.previous) store.put(entry.previous, currentKey);
  else store.delete(currentKey);
});
