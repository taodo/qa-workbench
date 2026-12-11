import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCurrentSession, recordEvent } from '../dist/store/index.js';

const changes = () => {
  const listeners = new Set();
  return {
    addListener: listener => listeners.add(listener),
    removeListener: listener => listeners.delete(listener),
  };
};
const store = data => ({
  get: async key => Object.hasOwn(data, key) ? { [key]: data[key] } : {},
  set: async values => { Object.assign(data, values); },
  remove: async key => { delete data[key]; },
});
const local = {};
const sessionStorage = {};
const toolbar = {};
const detached = [];
let listener;
let activeTab = 10;
let detachGate;
let detachStarted;

globalThis.ImageData = class {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
globalThis.chrome = {
  storage: { local: store(local), session: store(sessionStorage) },
  sidePanel: { setPanelBehavior: async ({ openPanelOnActionClick }) => { toolbar.opensPanel = openPanelOnActionClick; } },
  action: {
    setPopup: async ({ popup }) => { toolbar.popup = popup; },
    setTitle: async ({ title }) => { toolbar.title = title; },
    setBadgeText: async ({ text }) => { toolbar.badge = text; },
    setBadgeBackgroundColor: async ({ color }) => { toolbar.color = color; },
    setIcon: async ({ imageData }) => { toolbar.icon = imageData; },
  },
  runtime: {
    id: 'extension',
    onMessage: { addListener: receive => { listener = receive; } },
    sendMessage: async () => {},
  },
  tabs: {
    query: async () => [{ id: activeTab }],
    get: async tabId => ({
      id: tabId, title: tabId === 10 ? 'Recorded a@example.test' : 'Other tab',
      url: tabId === 10 ? 'http://example.test/reset/private-path?token=private-query#private-fragment' : 'http://other.test/',
    }),
  },
  debugger: {
    onEvent: changes(), onDetach: changes(),
    attach: async () => {},
    detach: async ({ tabId }) => {
      detached.push(tabId);
      detachStarted?.();
      await detachGate;
    },
    sendCommand: async (_, method) => method === 'Target.getTargetInfo' ? { targetInfo: { targetId: 'target' } }
      : method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : {},
  },
};

await import('../dist/background/index.js');
const send = (type, properties = {}) => new Promise(resolve => {
  assert.equal(listener({ type, ...properties }, { id: chrome.runtime.id }, resolve), true);
});

test('Full is the default, switches action behavior in Lite, and reads stored mode on worker startup', async () => {
  assert.deepEqual(await send('ui.getMode'), { ok: true, mode: 'full' });
  assert.equal(toolbar.opensPanel, true);
  assert.equal(toolbar.popup, '');
  assert.equal(toolbar.title, 'Open QA Workbench');
  assert.deepEqual(await send('ui.setMode', { mode: 'lite' }), { ok: true, mode: 'lite' });
  assert.equal(local.uiMode, 'lite');
  assert.equal(toolbar.opensPanel, false);
  assert.equal(toolbar.popup, 'popup/index.html');
  const restarted = await import('../dist/background/toolbar.js?restart');
  await restarted.toolbarReady;
  assert.equal(restarted.getMode(), 'lite');
  assert.equal(toolbar.popup, 'popup/index.html');
});

test('Lite stops the named session with another tab active and publishes report intent through flush', async () => {
  const started = await send('ui.start', { tabId: activeTab });
  assert.equal(started.ok, true, started.error);
  const { sessionId } = started.events[0];
  assert.deepEqual((await send('ui.status')).status, {
    recording: true, sessionId, tabId: 10, tabTitle: 'Recorded [REDACTED]',
    host: 'example.test', startedAt: started.events[0].timestamp, finishing: false,
  });
  assert.equal(toolbar.badge, '●');
  assert.equal(toolbar.color, '#dc2626');
  assert.equal(toolbar.title, 'Recording: Recorded [REDACTED] (example.test) — click to stop');
  const data = toolbar.icon[16].data;
  assert.ok(data.some((v, i) => i % 4 === 0 && v === 220 && data[i + 3] >= 204));

  await send('ui.setMode', { mode: 'full' });
  assert.equal(toolbar.title, 'Recording: Recorded [REDACTED] (example.test) — click to open QA Workbench');
  await send('ui.setMode', { mode: 'lite' });
  activeTab = 20;
  assert.match((await send('ui.stop', { sessionId: 'wrong' })).error, /no longer recording/);
  let release;
  const enteredDetach = new Promise(resolve => { detachStarted = resolve; });
  detachGate = new Promise(resolve => { release = resolve; });
  const stop = send('ui.stop', { sessionId });
  try {
    await enteredDetach;
    assert.equal((await send('ui.status')).status.finishing, true);
    assert.equal(sessionStorage.panelIntent.sessionId, sessionId);
    const intents = await Promise.all([send('ui.takeIntent'), send('ui.takeIntent')]);
    assert.deepEqual(intents.filter(value => value.intent).map(value => value.intent.view), ['report']);
    assert.equal(sessionStorage.panelIntent, undefined);
    assert.deepEqual(detached, [10]);
  } finally {
    release();
    detachStarted = undefined;
  }
  assert.equal((await stop).ok, true);
  assert.equal((await send('ui.status')).status.finishing, false);
  assert.equal((await send('ui.status')).status.recording, false);
  assert.equal((await getCurrentSession()).state, 'stopped');
  assert.equal(toolbar.badge, '');
  assert.equal(toolbar.title, 'Open QA Workbench');
  assert.equal(toolbar.popup, 'popup/index.html');

  const { report } = await send('report.get', { sessionId });
  assert.deepEqual(report.tab, { title: 'Recorded [REDACTED]', host: 'example.test',
    url: 'http://example.test/reset/:redacted' });
  assert.equal(report.headline, 'No issues found by the checks that ran');
  assert.equal(report.groupCount, 0);
  assert.deepEqual(report.checked.at(-1), { id: 'profile-assertions', label: 'Custom assertions did not run',
    ran: false, detail: 'No capture profile selected' });
});

test('Full capture also requests the report and worker recovery interrupts an orphaned session', async () => {
  await send('ui.setMode', { mode: 'full' });
  const start = await send('capture.start', { tabId: activeTab });
  assert.equal(start.ok, true);
  const stop = await send('capture.stop');
  assert.equal(stop.ok, true);
  assert.equal((await send('ui.takeIntent')).intent.sessionId, start.events[0].sessionId);

  await recordEvent({ version: 3, sessionId: 'orphan', kind: 'capture-status', status: 'started', timestamp: 1, tabId: 22 });
  const newToolbar = await import('../dist/background/toolbar.js?orphan-recovery');
  await newToolbar.toolbarReady;
  await import('../dist/background/index.js?orphan-recovery');
  const { status } = await send('ui.status');
  assert.equal(status.recording, false);
  assert.equal(status.sessionId, 'orphan');
  assert.equal(detached.at(-1), 22);
  assert.equal(toolbar.badge, '');
  assert.equal((await getCurrentSession()).state, 'interrupted');
});
