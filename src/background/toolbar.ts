import type { RecordingStatus, UiMode } from '../investigate/types.js';
import { toolbarIconPixels } from './toolbar-icon.js';

const title = 'Open QA Workbench';
const popup = 'popup/index.html';
// Absolute: a relative path resolves against /background/ in the service worker and fails to fetch.
const defaultIcon = { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png' };
const frameCount = 12;
const frameDelay = 1200 / frameCount;
const minOpacity = 0.56;
const frames = new Map<number, Record<number, ImageData>>();

function setRecordingIcon(frame: number) {
  // The rising and falling halves share the intermediate frames.
  const phase = Math.min(frame, frameCount - frame);
  let imageData = frames.get(phase);
  if (!imageData) {
    const opacity = minOpacity + (1 - minOpacity) * (1 + Math.cos(2 * Math.PI * phase / frameCount)) / 2;
    imageData = {
      16: new ImageData(toolbarIconPixels(16, opacity), 16, 16),
      32: new ImageData(toolbarIconPixels(32, opacity), 32, 32),
    };
    frames.set(phase, imageData);
  }
  return chrome.action.setIcon({ imageData });
}

let mode: UiMode = 'full';
let status: RecordingStatus = { recording: false };
let animation: ReturnType<typeof setInterval> | undefined;
let renderQueue = Promise.resolve();
let renderVersion = 0;

function render() {
  clearInterval(animation);
  const version = ++renderVersion;
  const current = status;
  const target = [current.tabTitle || current.host || 'Selected tab',
    current.tabTitle && current.host ? '(' + current.host + ')' : ''].filter(Boolean).join(' ');
  const tooltip = current.recording
    ? 'Recording: ' + target + ' — click to ' + (mode === 'lite' ? 'stop' : 'open QA Workbench')
    : title;
  renderQueue = renderQueue.then(async () => {
    if (version !== renderVersion) return;
    await Promise.all([
      chrome.action.setTitle({ title: tooltip }),
      chrome.action.setBadgeText({ text: '' }),
      current.recording ? setRecordingIcon(0) : chrome.action.setIcon({ path: defaultIcon }),
    ]);
    if (!current.recording || version !== renderVersion) return;

    let frame = 0;
    let pending = false;
    animation = setInterval(() => {
      if (pending) return;
      pending = true;
      frame = (frame + 1) % frameCount;
      renderQueue = renderQueue.then(async () => {
        if (version === renderVersion) await setRecordingIcon(frame);
      }).catch(error => console.error('Toolbar icon update failed', error))
        .finally(() => { pending = false; });
    }, frameDelay);
  }).catch(error => console.error('Toolbar update failed', error));
  return renderQueue;
}

export function showRecording(next: RecordingStatus) {
  status = next;
  return render();
}

export function getMode(): UiMode {
  return mode;
}

async function applyMode(next: UiMode) {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: next === 'full' });
  await chrome.action.setPopup({ popup: next === 'lite' ? popup : '' });
  mode = next;
  await render();
}

export const toolbarReady = chrome.storage.local.get('uiMode')
  .then(values => applyMode(values.uiMode === 'lite' ? 'lite' : 'full'))
  .catch(error => console.error('Toolbar setup failed', error));

let modeQueue = toolbarReady;
export function setMode(next: UiMode) {
  const update = modeQueue.then(async () => {
    await applyMode(next);
    await chrome.storage.local.set({ uiMode: next });
  });
  modeQueue = update.catch(() => {});
  return update;
}
