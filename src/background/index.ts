import { Recorder } from '../capture/recorder.js';
import type { CaptureCommand, CaptureNotification, CaptureReply } from '../shared/events.js';

let recorder: Recorder | undefined;
let busy = false;
let recording = false;

async function command(message: CaptureCommand): Promise<CaptureReply> {
  if (message.type === 'capture.snapshot') return { ok: true, events: recorder?.events ?? [] };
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
      recorder = new Recorder(message.tabId, message.options ?? {}, event => {
        if (event.kind === 'capture-status') recording = event.status === 'started';
        const notification: CaptureNotification = { type: 'capture.event', event };
        void chrome.runtime.sendMessage(notification).catch(() => {});
      });
      await recorder.start();
    } else await recorder?.stop();
    return { ok: true, events: recorder?.events ?? [] };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Capture command failed' };
  } finally {
    busy = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id ||
      !['capture.start', 'capture.stop', 'capture.snapshot'].includes(message?.type)) return;
  void command(message).then(respond);
  return true;
});
