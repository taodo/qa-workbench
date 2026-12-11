import type { RecordingStatus, UiMode } from '../investigate/types.js';

const title = 'Open QA Workbench';
const popup = 'popup/index.html';
const opacity = [0.8, 0.9, 1, 0.9];

function icon(size: number, dot?: number): ImageData {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = (x + 0.5) / size;
      const top = (y + 0.5) / size;
      const record = dot !== undefined && Math.hypot(left - 0.77, top - 0.23) < 0.22;
      const mark = left > 0.18 && left < 0.79 && top > 0.26 && top < 0.72 &&
        Math.abs(top - (left < 0.40 ? left + 0.16 : 0.95 - left)) < 0.08;
      const tile = Math.hypot(Math.max(0, Math.abs(left - 0.5) - 0.32),
        Math.max(0, Math.abs(top - 0.5) - 0.32)) < 0.15;
      if (record || tile) pixels.set(record ? [220, 38, 38, Math.round(255 * dot!)] :
        mark ? [255, 255, 255, 255] : [30, 64, 175, 255], (y * size + x) * 4);
    }
  }
  return new ImageData(pixels, size, size);
}

function setIcon(dot?: number) {
  return chrome.action.setIcon({ imageData: { 16: icon(16, dot), 32: icon(32, dot) } });
}

let mode: UiMode = 'full';
let status: RecordingStatus = { recording: false };
let animation: ReturnType<typeof setInterval> | undefined;
let renderQueue = Promise.resolve();

function render() {
  clearInterval(animation);
  const current = status;
  const target = [current.tabTitle || current.host || 'Selected tab',
    current.tabTitle && current.host ? '(' + current.host + ')' : ''].filter(Boolean).join(' ');
  const tooltip = current.recording
    ? 'Recording: ' + target + ' — click to ' + (mode === 'lite' ? 'stop' : 'open QA Workbench')
    : title;
  renderQueue = renderQueue.then(async () => {
    await Promise.all([
      chrome.action.setTitle({ title: tooltip }),
      chrome.action.setBadgeText({ text: current.recording ? '●' : '' }),
      current.recording ? chrome.action.setBadgeBackgroundColor({ color: '#dc2626' }) : undefined,
      setIcon(current.recording ? opacity[0] : undefined),
    ]);
  }).catch(error => console.error('Toolbar update failed', error));
  if (current.recording) {
    let frame = 0;
    animation = setInterval(() => {
      frame = (frame + 1) % opacity.length;
      void setIcon(opacity[frame]).catch(error => console.error('Toolbar icon update failed', error));
    }, 450);
  }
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
