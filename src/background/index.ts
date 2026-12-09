import { Recorder } from '../capture/recorder.js';
import type { CaptureCommand, CaptureNotification, CaptureReply } from '../shared/events.js';
import { clearSession, closeOrphanedSession, listEvents, getCurrentSession, recordEvent,
  getRequestDetail, listSavedRequests, getSavedRequest, saveRequest, deleteSavedRequest } from '../store/index.js';
import { getOriginInfo, sendRequest } from '../workspace/send.js';
import type { WorkspaceCommand, WorkspaceReply } from '../workspace/types.js';
import type { ScreenshotCommand, ScreenshotReply } from '../store/index.js';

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

/**
 * QA-initiated screenshot of the tab the current session is bound to (never another tab). While
 * recording, the recorder's debugger attachment is reused; otherwise the worker attaches only for
 * the capture and detaches again. No extra manifest permission: it uses the existing `debugger`.
 */
async function screenshot(message: ScreenshotCommand): Promise<ScreenshotReply> {
  const session = await getCurrentSession();
  if (!session || session.sessionId !== message.sessionId) return { ok: false, error: 'No such session' };
  if (busy) return { ok: false, error: 'Capture transition in progress' };
  busy = true;
  const debuggee = { tabId: session.tabId };
  let attached = false;
  try {
    await chrome.tabs.get(session.tabId);
    if (!(recording && session.state === 'recording')) {
      await chrome.debugger.attach(debuggee, '1.3');
      attached = true;
    }
    const shot = await chrome.debugger.sendCommand(debuggee, 'Page.captureScreenshot', { format: 'png' }) as { data: string };
    return { ok: true, png: shot.data };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Screenshot failed';
    return { ok: false, error: /No tab with given id|Cannot access/.test(reason) ? 'The recorded tab is not available.' : reason };
  } finally {
    if (attached) await chrome.debugger.detach(debuggee).catch(() => {});
    busy = false;
  }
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
      recorder = new Recorder(message.tabId, message.options ?? {}, (event, detail) => {
        if (event.kind === 'capture-status') recording = event.status === 'started';
        persisted = persisted.then(() => recordEvent(event, detail))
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

const workspaceCommands = new Set<WorkspaceCommand['type']>([
  'workspace.getDetail', 'workspace.originInfo', 'workspace.send', 'workspace.listSaved',
  'workspace.getSaved', 'workspace.createSaved', 'workspace.updateSaved', 'workspace.deleteSaved',
]);

async function workspace(message: WorkspaceCommand): Promise<WorkspaceReply> {
  try {
    await ready;
    switch (message.type) {
      case 'workspace.getDetail':
        await flush();
        return { ok: true, detail: await getRequestDetail(message.eventId) };
      case 'workspace.originInfo': {
        try {
          return { ok: true, info: await getOriginInfo(message.url) };
        } catch {
          return { ok: false, error: 'Enter a valid HTTP(S) URL and check origin access.' };
        }
      }
      case 'workspace.send':
        return { ok: true, result: await sendRequest(message) };
      case 'workspace.listSaved':
        return { ok: true, requests: await listSavedRequests() };
      case 'workspace.getSaved':
        return { ok: true, request: await getSavedRequest(message.id) };
      case 'workspace.createSaved':
      case 'workspace.updateSaved': {
        if (!message.name.trim()) return { ok: false, error: 'Enter a name for the saved request.' };
        if (message.type === 'workspace.updateSaved' && !message.id) {
          return { ok: false, error: 'Select a saved request to update.' };
        }
        return { ok: true, request: await saveRequest(message.name, message.draft,
          message.type === 'workspace.updateSaved' ? message.id : undefined) };
      }
      case 'workspace.deleteSaved':
        return { ok: true, deleted: await deleteSavedRequest(message.id) };
    }
  } catch {
    return { ok: false, error: 'The API Workspace command could not be completed.' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id === chrome.runtime.id && workspaceCommands.has(message?.type)) {
    void workspace(message).then(respond);
    return true;
  }
  if (sender.id === chrome.runtime.id && message?.type === 'screenshot.capture') {
    void ready.then(() => screenshot(message)).then(respond);
    return true;
  }
  if (sender.id !== chrome.runtime.id ||
      !['capture.start', 'capture.stop', 'capture.snapshot', 'session.clear'].includes(message?.type)) return;
  void command(message).then(respond);
  return true;
});
