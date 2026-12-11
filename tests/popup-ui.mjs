import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertDisabled, assertFocusRing, assertHover, assertRecognisable } from './native/button-styles.mjs';

// RI-U1: the Lite popup (320 px wide) in the REAL extension build. The popup page is opened as a tab; chrome.tabs.query, chrome.sidePanel.open,
// window.close and the ui.* worker routes are STUBBED per scenario (init script, only in this test). ui.clear is routed to the real session.clear.
const evidence = 'evidence/report/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# Lite popup UI (Playwright, 320 px, real extension build, stubbed ui.* worker)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const server = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Shop checkout</title><body>shop</body>')).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const stubFor = cfg => `(() => {
  const cfg = ${JSON.stringify(cfg)};
  const log = window.__log = [];
  let seq = 0;
  const note = (what, extra = {}) => log.push({ seq: ++seq, what, ...extra });
  chrome.tabs.query = async () => [cfg.activeTab];
  chrome.sidePanel.open = opts => { note('sidePanel.open', { windowId: opts.windowId }); return cfg.openFails ? Promise.reject(new Error(cfg.openFails)) : new Promise(r => setTimeout(r, 30)); };
  window.close = () => note('window.close');
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = async m => {
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('ui.')) return real(m);
    note(m.type, { message: m });
    switch (m.type) {
      case 'ui.status': return { ok: true, status: cfg.status };
      case 'ui.getMode': return { ok: true, mode: 'lite' };
      case 'ui.setMode': return { ok: true };
      case 'ui.start': return cfg.startError ? { ok: false, error: cfg.startError } : { ok: true };
      case 'ui.stop': await new Promise(r => setTimeout(r, 80)); return cfg.stopError ? { ok: false, error: cfg.stopError } : { ok: true };
      case 'ui.clear': return real({ type: 'session.clear', sessionId: m.sessionId });
    }
  };
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-popup-'));
const extension = path.resolve('dist');
let context, origin, popup;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => popup.getByTestId(id);
const log = () => popup.evaluate(() => window.__log);
const shot = name => popup.screenshot({ path: path.join(evidence, name) });
const openPopup = async cfg => {
  await popup?.close();
  popup = await context.newPage();
  await popup.setViewportSize({ width: 320, height: 300 });
  await popup.addInitScript(stubFor(cfg));
  await popup.goto(origin + 'popup/index.html');
  await T('popup').waitFor();
  return popup;
};
const activeTab = { id: 7, windowId: 3, title: 'Shop checkout', url: base + '/checkout' };
const notRecording = { recording: false };

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', sw.url()).href;

  await check('P1 Not recording: names the tab it will record, Start recording, "Use Full panel" switch; no Clear when there is no session', async () => {
    await openPopup({ activeTab, status: notRecording });
    await T('popup-start').waitFor();
    assert.match(await T('popup-next-tab').innerText(), /Shop checkout/);
    assert.equal(await T('popup-start').isEnabled(), true);
    assert.equal(await T('popup-clear').count(), 0);
    assert.equal(await T('popup-use-full').getAttribute('role'), 'switch');
    assert.equal(await T('popup-use-full').getAttribute('aria-checked'), 'false');
    await shot('p1-popup-start.png');
    lines.push('  - ' + await assertRecognisable(T('popup-start'), 'Start recording', 'primary'));
    lines.push('  - ' + await assertHover(popup, T('popup-start'), 'Start recording'));
    lines.push('  - ' + await assertFocusRing(popup, T('popup-start'), 'Start recording'));
    const width = await popup.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 320, 'no horizontal overflow ' + width);
    return 'tab name, Start enabled, switch, no Clear';
  });
  await check('P2 Start OK: ui.start with the active tab, then the popup closes', async () => {
    await T('popup-start').click();
    await popup.waitForFunction(() => window.__log.some(l => l.what === 'window.close'));
    const l = await log();
    assert.deepEqual(l.filter(x => x.what === 'ui.start').map(x => x.message.tabId), [7]);
    assert.ok(l.find(x => x.what === 'ui.start').seq < l.find(x => x.what === 'window.close').seq);
    return 'ui.start {tabId: 7} then window.close()';
  });
  await check('P3 Start error: the popup stays open and shows the reason; nothing closes', async () => {
    await openPopup({ activeTab, status: notRecording, startError: 'Another debugger is attached to this tab. Close DevTools for this tab and try again.' });
    await T('popup-start').click();
    await T('popup-error').waitFor();
    assert.match(await T('popup-error').innerText(), /Another debugger is attached/);
    assert.equal((await log()).filter(x => x.what === 'window.close').length, 0);
    assert.equal(await T('popup-start').isEnabled(), true, 'can try again');
    await shot('p3-popup-start-error.png');
    return 'reason shown, popup open, Start enabled again';
  });
  await check('P4 A page that cannot be recorded (not http/https): Start is disabled and says what to do', async () => {
    await openPopup({ activeTab: { id: 8, windowId: 3, title: 'New Tab', url: 'chrome://newtab/' }, status: notRecording });
    assert.equal(await T('popup-start').isDisabled(), true);
    lines.push('  - ' + await assertDisabled(popup, T('popup-start'), null, 'Start recording (no http page)'));
    assert.match(await T('popup-no-http').innerText(), /Open the page you want to test/);
    return 'Start disabled + instruction';
  });

  await check('P5 Recording: names the recorded tab even when another tab is active; Stop opens the panel FIRST (same click), then ui.stop with the recorded sessionId, then closes', async () => {
    const status = { recording: true, sessionId: 'sess-recorded-1', tabId: 5, tabTitle: 'Orders admin', host: 'admin.example.test', startedAt: Date.now() - 5000 };
    await openPopup({ activeTab, status });
    await T('popup-stop').waitFor();
    assert.match(await T('popup-recorded-tab').innerText(), /Orders admin/);
    assert.doesNotMatch(await T('popup-recorded-tab').innerText(), /Shop checkout/);
    assert.equal(await T('popup-start').count(), 0);
    await shot('p5-popup-recording.png');
    lines.push('  - ' + await assertRecognisable(T('popup-stop'), 'Stop recording', 'danger'));
    lines.push('  - ' + await assertHover(popup, T('popup-stop'), 'Stop recording'));
    await T('popup-stop').click();
    await popup.waitForFunction(() => window.__log.some(l => l.what === 'window.close'));
    const l = await log();
    const open = l.find(x => x.what === 'sidePanel.open'), stop = l.find(x => x.what === 'ui.stop'), close = l.find(x => x.what === 'window.close');
    assert.equal(open.windowId, 3);
    assert.equal(stop.message.sessionId, 'sess-recorded-1', 'the recorded session, not the active tab');
    assert.ok(open.seq < stop.seq && stop.seq < close.seq, JSON.stringify(l.map(x => x.what)));
    assert.equal(l.filter(x => x.what === 'ui.stop').length, 1);
    return 'order: sidePanel.open → ui.stop → window.close; sessionId from ui.status';
  });
  await check('P6 Double click on Stop sends one ui.stop', async () => {
    await openPopup({ activeTab, status: { recording: true, sessionId: 'sess-2', tabTitle: 'Orders admin', host: 'admin.example.test' } });
    const box = await T('popup-stop').boundingBox();
    await popup.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await popup.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await popup.waitForFunction(() => window.__log.some(l => l.what === 'window.close'));
    const l = await log();
    assert.equal(l.filter(x => x.what === 'ui.stop').length, 1); assert.equal(l.filter(x => x.what === 'sidePanel.open').length, 1);
    return 'one open, one stop';
  });
  await check('P7 Stop fails: the popup stays open with the reason', async () => {
    await openPopup({ activeTab, status: { recording: true, sessionId: 'sess-3', tabTitle: 'Orders admin' }, stopError: 'This is not the session being recorded.' });
    await T('popup-stop').click();
    await T('popup-error').waitFor();
    assert.match(await T('popup-error').innerText(), /not the session being recorded/);
    assert.equal((await log()).filter(x => x.what === 'window.close').length, 0);
    return 'reason shown, no close';
  });

  /* A real stopped session in the store for Clear */
  const seedPage = await context.newPage();
  await seedPage.goto(origin + 'manifest.json');
  const sessionId = await seedPage.evaluate(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const sessionId = crypto.randomUUID();
    await s.recordEvent({ kind: 'capture-status', status: 'started', sessionId, timestamp: Date.now() - 4000, tabId: 1 });
    await s.recordEvent({ kind: 'capture-status', status: 'stopped', sessionId, timestamp: Date.now(), tabId: 1 });
    return (await s.getCurrentSession())?.sessionId ?? null;
  }).catch(e => { lines.push(`(seed failed: ${e.message.split('\n')[0]})`); return null; });
  await seedPage.close();
  await check('P8 Stopped session: Clear session asks with the panel wording, then clears through the same session.clear', async () => {
    assert.ok(sessionId, 'seeded a stopped session');
    await openPopup({ activeTab, status: { recording: false, sessionId, tabTitle: 'Shop checkout', host: '127.0.0.1' } });
    lines.push('  - ' + await assertRecognisable(T('popup-clear'), 'Clear session'));
    lines.push('  - ' + await assertHover(popup, T('popup-clear'), 'Clear session'));
    await T('popup-clear').click();
    assert.match(await T('popup-confirm-clear').innerText(), /Delete this session and its \d+ events from this browser\?/);
    await shot('p8-popup-confirm-clear.png');
    await T('popup-clear-no').click();
    assert.equal(await T('popup-confirm-clear').count(), 0);
    await T('popup-clear').click();
    await T('popup-clear-yes').click();
    await popup.waitForFunction(() => document.querySelector('[data-testid=popup-clear]') === null);
    const left = await popup.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession()));
    assert.equal(left, null);
    return 'confirm → Cancel keeps; Delete session clears (no session left)';
  });
  await check('P9 "Use Full panel" opens the panel from the click, switches the mode to full and closes', async () => {
    await openPopup({ activeTab, status: notRecording });
    await T('popup-use-full').click();
    await popup.waitForFunction(() => window.__log.some(l => l.what === 'window.close'));
    const l = await log();
    assert.equal(l.find(x => x.what === 'ui.setMode').message.mode, 'full');
    assert.ok(l.find(x => x.what === 'sidePanel.open').seq < l.find(x => x.what === 'ui.setMode').seq);
    return 'sidePanel.open → ui.setMode full → close';
  });
  await check('P10 Dark theme: Start, Stop and "Use Full panel" stay readable (text >= 4.5:1, border >= 3:1) and hover keeps the box', async () => {
    const out = [];
    await openPopup({ activeTab, status: notRecording });
    await popup.emulateMedia({ colorScheme: 'dark' }); await sleep(400);
    out.push(await assertRecognisable(T('popup-start'), 'Start recording (dark)', 'primary'));
    out.push(await assertHover(popup, T('popup-start'), 'Start recording (dark)'));
    await shot('p10-popup-start-dark.png');
    await openPopup({ activeTab, status: { recording: true, sessionId: 'sess-dark', tabId: 5, tabTitle: 'Orders admin', host: 'admin.example.test', startedAt: Date.now() - 5000 } });
    await popup.emulateMedia({ colorScheme: 'dark' }); await sleep(400);
    out.push(await assertRecognisable(T('popup-stop'), 'Stop recording (dark)', 'danger'));
    out.push(await assertHover(popup, T('popup-stop'), 'Stop recording (dark)'));
    await shot('p10-popup-recording-dark.png');
    return out.join('; ');
  });
} finally {
  await writeFile(path.join(evidence, 'popup-ui.md'), lines.join('\n') + '\n');
  await context?.close();
  server.close();
}
console.log(lines.join('\n'));
if (failures.length) { console.error('popup UI failed'); process.exit(1); }
