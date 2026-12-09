import { Recorder } from '../capture/recorder.js';
import type { CaptureCommand, CaptureNotification, CaptureReply } from '../shared/events.js';
import { clearSession, closeOrphanedSession, listEvents, getCurrentSession, recordEvent } from '../store/index.js';

/** Panel-only command: delete a session's stored data. Not part of the frozen capture contract. */
interface ClearCommand { type: 'session.clear'; sessionId: string }

// Toolbar icon click opens the native side panel (panel behavior wiring only).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  .catch(error => console.error('Side panel behavior failed', error));

let recorder: Recorder | undefined;
let busy = false;
let recording = false;

// Events are persisted in emit order. Reply to commands only after the queue drains.
let persisted: Promise<unknown> = Promise.resolve();
const flush = () => persisted;

// A worker restart loses the in-memory recorder: close the orphaned session first.
const ready = closeOrphanedSession().then(tabId => {
  if (tabId !== null) return chrome.debugger.detach({ tabId }).catch(() => {});
}).catch(error => console.error('Session recovery failed', error));

async function snapshot(): Promise<CaptureReply> {
  if (recorder) return { ok: true, events: recorder.events };
  const session = await getCurrentSession();
  return { ok: true, events: session ? (await listEvents(session.sessionId)).map(row => row.event) : [] };
}

async function command(message: CaptureCommand | ClearCommand): Promise<CaptureReply> {
  await ready;
  if (message.type === 'capture.snapshot') { await flush(); return snapshot(); }
  if (message.type === 'session.clear') {
    if (recording) return { ok: false, error: 'Stop capture before clearing the session' };
    await flush();
    await clearSession(message.sessionId);
    if (recorder?.events.some(event => event.sessionId === message.sessionId)) recorder = undefined;
    return { ok: true, events: [] };
  }
  if (busy) return { ok: false, error: 'Capture transition in progress' };
  if (message.type === 'capture.start' && recording) {
    return { ok: false, error: 'Capture already running' };
  }
  busy = true;
  try {
    if (message.type === 'capture.start') {
      if (!Number.isInteger(message.tabId) || message.tabId < 0) {
        return { ok: false, error: 'Select a valid tab' };
      }
      const previous = recorder;
      recorder = new Recorder(message.tabId, message.options ?? {}, event => {
        if (event.kind === 'capture-status') recording = event.status === 'started';
        persisted = persisted.then(() => recordEvent(event))
          .catch(error => console.error('Persisting event failed', error));
        const notification: CaptureNotification = { type: 'capture.event', event };
        void chrome.runtime.sendMessage(notification).catch(() => {});
      });
      try {
        await recorder.start();
      } catch (error) {
        recorder = previous;
        throw error;
      }
    } else await recorder?.stop();
    await flush();
    return { ok: true, events: recorder?.events ?? [] };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Capture command failed' };
  } finally {
    busy = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id ||
      !['capture.start', 'capture.stop', 'capture.snapshot', 'session.clear'].includes(message?.type)) return;
  void command(message).then(respond);
  return true;
});
