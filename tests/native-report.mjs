import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { start as startFixture } from '../fixtures/report.mjs';
import { Cdp, makeUi, sleep, until } from './native/help-lib.mjs';

// RI-U3 native story in a REAL Chrome (Chrome for Testing), the real extension build, real side panel and the real Lite popup, the local fixtures/report.mjs.
//   Lite -> click the toolbar icon -> Start (popup closes) -> test -> switch to ANOTHER tab -> click the icon: the popup names the ORIGINAL tab ->
//   Stop (panel opens on the report of that tab) -> Investigate the repeated HTTP 500 (the fixture counts exactly one more GET /api/orders; POST and console: 0).
//   The single breathing red dot in the toolbar icon is captured while the popup is closed (30 frames at 1:1, badge text empty) and is gone after Stop. Full mode still opens the panel; Lite stays Lite after the report.
//   RI-U6: the Full / Lite radios sit under the title (no Settings); a view switch from a scrolled position shows the chosen section below the status strip;
//   closing the Full panel while recording and reopening it shows the same recorded tab and session.
// The toolbar icon is pinned through Chrome's own Extensions menu ("Pin to toolbar"); the icon and Chrome's permission prompt are driven with real Windows input (tests/native/ui.ps1).
// The popup and the panel are driven with CDP mouse events (trusted clicks, so chrome.sidePanel.open sees a user gesture).
const evidence = 'evidence/report/native';
const frames = path.join(evidence, 'frames');
const scenesDir = path.join(evidence, 'scenes');
for (const dir of [scenesDir, frames]) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
for (const dir of [evidence, frames, scenesDir]) mkdirSync(dir, { recursive: true });
const helpImg = process.env.QAW_HELP_IMG ?? 'src/help/img';
mkdirSync(helpImg, { recursive: true });
const PORT = 9354;
const SECRET_HEADER = 'QAW_FAKE_SECRET_9902';

const fixture = await startFixture();
const origin = fixture.origin;
const counts = async () => (await (await fetch(origin + '/__count')).json());
const resetCounts = () => fetch(origin + '/__count/reset', { method: 'POST' });
const setOrders = async orders => { const r = await fetch(origin + '/__state', { method: 'POST', body: JSON.stringify({ orders }) }); assert.equal(r.status, 200); };

const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-report-'));
const launch = () => spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });

const lines = ['# Session report + Lite native story (real Chrome, real side panel and popup, local fixture)', ''];
const failures = [];
const facts = {};
let extId;
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const chrome = launch();
const ui = makeUi(chrome.pid);
let frameNo = 0, sceneNo = 0;
/** A real Windows screenshot of the Chrome window; with a title it is also one scene of the clip (tests/native/render-report-clip.mjs). */
const frame = (name, title, say = '') => {
  const file = path.join(frames, `${String(++frameNo).padStart(2, '0')}-${name}.png`); ui('shot', ['-Out', path.resolve(file)]);
  if (title) {
    const dir = path.join(scenesDir, String(++sceneNo).padStart(2, '0')); mkdirSync(dir, { recursive: true });
    ui('shot', ['-Out', path.resolve(dir, 'window.png')]);
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ type: 'window', title, say }));
  }
  return file;
};
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());
const findTarget = async part => (await targets()).find(t => t.url.includes(part));
const connect = async (part, label) => {
  const target = await until(label ?? part, () => findTarget(part), 80);
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
  return cdp;
};
let browser, tabA, tabB, worker;
// The extension service worker (chrome.action lives there; Chrome also ships two built-in workers) is reached over CDP like the pages.
const swEval = async expression => {
  const sw = (await targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/background/index.js'));
  if (!sw) throw new Error('extension service worker not found');
  const cdp = await Cdp.connect(sw.webSocketDebuggerUrl);
  try { return await cdp.eval(expression); } finally { cdp.ws.close(); }
};
let recordingNow = false;
/** Frames of the toolbar icon at 1:1 (popup closed, mouse parked away): written to <evidence>/strip/<name>-NN.png. */
const burst = (name, count = 30, interval = 100) => {
  mkdirSync(path.join(evidence, 'strip'), { recursive: true });
  const prefix = path.resolve(evidence, 'strip', name);
  ui('burst', ['-Name', recordingNow ? 'Recording:' : 'Open QA Workbench', '-Count', String(count), '-IntervalMs', String(interval), '-Width', '120', '-Height', '56', '-Out', prefix]);
  return Array.from({ length: count }, (_, i) => `${prefix}-${String(i).padStart(2, '0')}.png`);
};
/** Red-dot pixels per frame (decoded in a page canvas): count, and how strong the red is (it breathes between about 0.56 and 1.0 opacity). */
const dotStats = files => tabA.evaluate(async list => {
  const out = [];
  for (const b64 of list) {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0, sum = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 110 && d[i] - d[i + 1] > 60 && d[i] - d[i + 2] > 20) { n++; sum += d[i] - d[i + 1]; }
    out.push({ red: n, strength: n ? sum / n : 0 });
  }
  return out;
}, files.map(f => readFileSync(f).toString('base64')));
/** A clip scene made of the frames above: <scene>/f-NN.png at `fps`. */
const stripScene = (title, say, files, fps, zoom = 8) => {
  const dir = path.join(scenesDir, String(++sceneNo).padStart(2, '0')); mkdirSync(dir, { recursive: true });
  files.forEach((f, i) => writeFileSync(path.join(dir, `f-${String(i).padStart(2, '0')}.png`), readFileSync(f)));
  writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ type: 'frames', title, say, count: files.length, fps, zoom }));
};
const icon = (mode = 'toolbar', extra = []) => ui(mode, ['-Name', recordingNow ? 'Recording:' : 'Open QA Workbench', ...extra]);

try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  facts.chrome = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).Browser;
  lines.push(`Chrome product: ${facts.chrome}`, `Fixture: ${origin} (fixtures/report.mjs).`, '');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const sw = await until('extension service worker', async () => (await targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/background/index.js')), 80);
  extId = new URL(sw.url).host; facts.extensionId = extId;
  // Everything the extension worker logs from here on (the toolbar icon updates must not fail: "Toolbar update failed").
  const swLog = [];
  const swCdp = await Cdp.connect(sw.webSocketDebuggerUrl); await swCdp.send('Runtime.enable');
  swCdp.ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) swLog.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' ')); });
  tabA = (await ctx.pages())[0];
  await tabA.goto(origin + '/'); await tabA.bringToFront();
  // Pin the icon to the toolbar the way a person does (Extensions menu > more options > Pin to toolbar).
  ui('click', ['-Name', 'Extensions menu']); await sleep(1000);
  ui('click', ['-Name', 'See more options for QA Workbench']); await sleep(800);
  ui('click', ['-Name', 'Pin to toolbar']); await sleep(1000);
  frame('pinned');
  const panelPage = async () => connect('/sidepanel/index.html', 'side panel');
  const closeTarget = async url => { const t = await findTarget(url); if (!t) return false; const s = await browser.newBrowserCDPSession(); await s.send('Target.closeTarget', { targetId: t.id }); return true; };
  const popupGone = () => until('popup closed', async () => !(await findTarget('/popup/index.html')), 40);

  /* ---------- Full is the default; choose Lite in the panel ---------- */
  await step('1 Default is Full: clicking the toolbar icon opens the panel; the Full / Lite radios sit under the title (no Settings); choose "Quick popup (Lite)"', async () => {
    icon();
    let panel = await panelPage();
    await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
    await until('mode radios', async () => (await panel.count('[data-testid=mode-full]')) > 0 && (await panel.eval(`document.querySelector('[data-testid=mode-full]').checked`)));
    assert.equal(await panel.count('input[type=radio]'), 2, 'one radio set');
    assert.equal(await panel.count('[data-testid=settings]'), 0, 'no Settings disclosure');
    assert.equal((await panel.text('[data-testid=mode-hint]')).trim(), 'You can close the full panel while recording.');
    frame('mode-full', 'Choose Lite', 'Under the title: Full panel or Quick popup (Lite). One click; Full is the default. You can close the panel while recording.');
    await panel.clickSel('[data-testid=mode-lite]');
    await until('mode saved', async () => (await panel.eval(`chrome.runtime.sendMessage({ type: 'ui.getMode' }).then(r => r.mode)`)) === 'lite');
    const shot = await panel.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 360, height: 130, scale: 2 } });
    writeFileSync(path.join(evidence, 'n1-mode-lite.png'), Buffer.from(shot.data, 'base64'));
    writeFileSync(path.join(helpImg, 'rp-1-mode.png'), Buffer.from(shot.data, 'base64'));
    panel.ws.close();
    assert.equal(await closeTarget('/sidepanel/index.html'), true, 'closed the side panel');
    await until('panel closed', async () => !(await findTarget('/sidepanel/index.html')), 40);
    return 'Full by default (panel opened), Lite chosen with one click on the radio and stored (uiMode = lite), panel closed';
  });
  await step('1b Idle: the toolbar icon has no dot and no badge (real toolbar, popup and panel closed)', async () => {
    await tabA.bringToFront();
    const files = burst('idle', 6, 100);
    const stats = await dotStats(files);
    assert.ok(stats.every(f => f.red === 0), 'no red pixels while idle: ' + JSON.stringify(stats));
    assert.equal(await swEval('chrome.action.getBadgeText({})'), '');
    return `${files.length} frames at 1:1, red pixels ${stats.map(f => f.red).join(',')}; badge text empty`;
  });

  /* ---------- Lite: Start ---------- */
  let popup;
  await step('2 Lite: click the toolbar icon: the popup names the tab; Start recording: the popup closes and recording begins', async () => {
    await tabA.bringToFront();
    icon();
    popup = await connect('/popup/index.html', 'popup');
    await until('popup start', async () => (await popup.count('[data-testid=popup-start]')) > 0);
    await until('popup tab name', async () => /Session report fixture/.test(await popup.text('[data-testid=popup-next-tab]')), 60);
    await until('start enabled', async () => popup.eval(`document.querySelector('[data-testid=popup-start]').disabled === false`), 40);
    const png = await popup.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n2-popup-start.png'), Buffer.from(png.data, 'base64'));
    writeFileSync(path.join(helpImg, 'rp-2-popup-start.png'), Buffer.from(png.data, 'base64'));
    frame('popup-start', 'Click the icon', 'In Lite mode the icon opens a small popup. It names the tab it will record.');
    await popup.clickSel('[data-testid=popup-start]');
    await popupGone();
    await until('recording', async () => /^Recording:/.test(await swEval('chrome.action.getTitle({})')), 60);
    recordingNow = true;
    return 'popup named "Session report fixture", closed after Start; toolbar title says Recording';
  });
  await step('3 One breathing red dot is on the real toolbar icon while the popup is closed (30 frames at 1:1 over about 4 s), the badge text is empty, and the tooltip names the recorded tab', async () => {
    const a = path.join(evidence, 'n3-toolbar-recording-1.png'), b = path.join(evidence, 'n3-toolbar-recording-2.png');
    ui('shot', ['-Out', path.resolve(a), '-Height', '110']);
    const files = burst('recording', 30, 100);
    ui('shot', ['-Out', path.resolve(b), '-Height', '110']);
    const stats = await dotStats(files);
    const strengths = stats.map(f => f.strength), reds = stats.map(f => f.red);
    assert.ok(reds.every(n => n >= 8), 'a dot is visible in every frame (min ' + Math.min(...reds) + ' px): ' + reds);
    assert.ok(Math.max(...strengths) - Math.min(...strengths) >= 20, 'the dot breathes (strength ' + Math.min(...strengths).toFixed(0) + ' to ' + Math.max(...strengths).toFixed(0) + ')');
    const hover = path.join(evidence, 'n3-toolbar-tooltip.png');
    const hovered = icon('hover', ['-Out', path.resolve(hover), '-Height', '240']);
    const title = await swEval('chrome.action.getTitle({})');
    const badge = await swEval('chrome.action.getBadgeText({})');
    assert.match(title, /^Recording: Session report fixture \(127\.0\.0\.1:\d+\) — click to stop$/);
    assert.equal(badge, '', 'no badge text: the dot is in the icon itself');
    stripScene('Recording: one breathing red dot', 'The toolbar icon at real size (zoomed 8x here). The dot breathes slowly; no badge, no second marker. The popup is closed.', files, 10);
    facts.toolbar = { hovered, title, badge, dot: { frames: files.length, minPixels: Math.min(...reds), strength: [Math.min(...strengths), Math.max(...strengths)].map(v => Math.round(v)) } };
    return `30 frames: dot ${Math.min(...reds)}-${Math.max(...reds)} px, strength ${Math.min(...strengths).toFixed(0)}-${Math.max(...strengths).toFixed(0)} (breathing); badge text empty; tooltip "${title}"`;
  });

  /* ---------- test on the site, then another tab ---------- */
  await step('4 Test the site (HTTP 500 three times, an object list, a failing checkout, a console error), then work in ANOTHER tab', async () => {
    await resetCounts();
    await tabA.bringToFront();
    await tabA.reload();
    for (let i = 0; i < 3; i++) { await tabA.click('#orders'); await tabA.waitForFunction(n => /GET \/api\/orders returned HTTP/.test(document.querySelector('#status').textContent), i); await sleep(150); }
    await tabA.click('#items'); await sleep(300);
    await tabA.click('#checkout'); await sleep(300);
    await tabA.click('#console'); await sleep(500);
    tabB = await ctx.newPage(); await tabB.goto(origin + '/favicon.ico').catch(() => {});
    await tabB.goto(origin + '/'); await tabB.evaluate(() => { document.title = 'Another tab'; });
    await tabB.bringToFront();
    const c = await counts();
    assert.equal(c['GET /api/orders'], 3); assert.equal(c['POST /api/checkout'], 1);
    return `fixture saw ${JSON.stringify(c)}; the active tab is now "Another tab"`;
  });
  await step('5 With another tab active, the icon opens the popup naming the ORIGINAL tab and Stop recording', async () => {
    icon();
    popup = await connect('/popup/index.html', 'popup (recording)');
    await until('popup stop', async () => (await popup.count('[data-testid=popup-stop]')) > 0);
    const name = await popup.text('[data-testid=popup-recorded-tab]');
    assert.match(name, /Session report fixture/); assert.doesNotMatch(name, /Another tab/);
    const png = await popup.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n5-popup-recording.png'), Buffer.from(png.data, 'base64'));
    writeFileSync(path.join(helpImg, 'rp-3-popup-recording.png'), Buffer.from(png.data, 'base64'));
    frame('popup-recording', 'Another tab is active', 'The popup still names the recorded tab, so it is never a guess which tab is being recorded.');
    await popup.clickSel('[data-testid=popup-stop]');
    recordingNow = false;
    return `popup named "${name.replace(/\s+/g, ' ').trim()}"; Stop clicked`;
  });
  let panel;
  await step('6 The panel opens on the report of the original tab: site, time, issue groups, Finishing… gone', async () => {
    panel = await panelPage();
    await until('report groups', async () => (await panel.count('[data-testid=report-group]')) >= 2, 150);
    await popupGone();
    const site = await panel.text('[data-testid=report-site]');
    assert.match(site, /Session report fixture · 127\.0\.0\.1/);
    const counts = (await panel.text('[data-testid=report-counts]')).replace(/\s+/g, ' ');
    const groups = await panel.eval(`[...document.querySelectorAll('[data-testid=report-group]')].map(g => g.querySelector('[data-testid=group-error]').innerText + ' | ' + (g.querySelector('[data-testid=group-endpoint]')?.innerText ?? '') + ' | ' + g.querySelector('[data-testid=group-count]').innerText)`);
    const orders = groups.find(g => /\/api\/orders/.test(g));
    assert.match(orders, /HTTP 500 \| GET 127\.0\.0\.1(:\d+)?\/api\/orders \| × 3/);
    assert.ok(groups.some(g => /\/api\/checkout/.test(g)), 'the failing POST is a group');
    assert.ok(groups.some(g => /onsole/.test(g)), 'the console error is a group');
    assert.match(await panel.text('[data-testid=report-checked]'), /Custom assertions did not run/);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=nav-report]').getAttribute('aria-pressed')`), 'true');
    facts.report = { site, counts, groups };
    const png = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n6-report.png'), Buffer.from(png.data, 'base64'));
    writeFileSync(path.join(helpImg, 'rp-4-report.png'), Buffer.from(png.data, 'base64'));
    frame('report', 'Stop: the report opens', 'The panel opens on the report of the recorded tab: what failed, how often, and one button to check it again.');
    return `${site.replace(/\s+/g, ' ')} · ${counts} · ${groups.length} groups`;
  });
  await step('6b After Stop the dot is gone: the toolbar icon is the plain icon again (real toolbar, 6 frames at 1:1), badge text empty, tooltip back to "Open QA Workbench"', async () => {
    await until('idle title', async () => (await swEval('chrome.action.getTitle({})')) === 'Open QA Workbench', 60);
    const files = burst('after-stop', 6, 100);
    const stats = await dotStats(files);
    assert.ok(stats.every(f => f.red === 0), 'no red pixels after Stop: ' + JSON.stringify(stats));
    assert.equal(await swEval('chrome.action.getBadgeText({})'), '');
    stripScene('After Stop: the dot is gone', 'The toolbar icon is the plain icon again. The panel shows the report.', files, 4);
    return `red pixels per frame ${stats.map(f => f.red).join(',')}; title "Open QA Workbench"`;
  });
  await step('6c Switching views from a scrolled position: the chosen section starts just below the status strip (real side panel, real clicks)', async () => {
    const geo = () => panel.eval(`(() => { const p = document.querySelector('.panel'), s = document.querySelector('.strip'), n = document.querySelector('nav.views'); return { top: Math.round(p.scrollTop), max: Math.round(p.scrollHeight - p.clientHeight), strip: Math.round(s.getBoundingClientRect().bottom), nav: Math.round(n.getBoundingClientRect().bottom), view: Math.round(p.getBoundingClientRect().bottom) }; })()`);
    const snap = async () => Buffer.from((await panel.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    await panel.eval(`document.querySelector('.panel').scrollTop = document.querySelector('.panel').scrollHeight`);
    await sleep(500);
    const before = await geo();
    assert.ok(before.max > 0 && before.top > 0, 'the report is scrolled down: ' + JSON.stringify(before));
    assert.ok(before.nav < before.strip, 'the view switch is scrolled out of sight: ' + JSON.stringify(before));
    const beforeShot = await snap();
    const groupIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=report-group]')].findIndex(g => g.querySelector('[data-testid=view-timeline]') && g.getBoundingClientRect().bottom > document.querySelector('.strip').getBoundingClientRect().bottom + 40 && g.getBoundingClientRect().top < window.innerHeight - 60)`);
    assert.ok(groupIndex >= 0, 'a finding card with View timeline is on screen');
    await panel.clickWhere(`b => b.dataset.testid === 'view-timeline' && b.closest('[data-testid=report-group]') === document.querySelectorAll('[data-testid=report-group]')[${groupIndex}]`);
    const seq = [];
    for (let i = 0; i < 12; i++) { seq.push(await snap()); await sleep(70); }
    await sleep(500);
    const after = await geo();
    const pressed = await panel.eval(`[...document.querySelectorAll('nav.views button')].find(b => b.getAttribute('aria-pressed') === 'true').textContent.trim()`);
    assert.match(pressed, /^Timeline/);
    assert.ok(after.nav >= after.strip - 1 && after.nav <= after.view - 100, 'the Timeline section starts below the status strip: ' + JSON.stringify(after));
    const dir = path.join(scenesDir, String(++sceneNo).padStart(2, '0')); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'before.png'), beforeShot);
    seq.forEach((b, i) => writeFileSync(path.join(dir, `f-${String(i).padStart(2, '0')}.png`), b));
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ type: 'switch', title: 'Switch view from a scrolled position', say: 'Scrolled down in the report, View timeline: the Timeline starts right below the status strip. The panel does not jump to the top.', count: seq.length, fps: 8 }));
    writeFileSync(path.join(evidence, 'n6c-before-scrolled.png'), beforeShot); writeFileSync(path.join(evidence, 'n6c-after-timeline.png'), seq.at(-1));
    facts.viewSwitch = { before, after };
    // back to the report for the Investigate steps
    await panel.clickSel('[data-testid=nav-report]');
    await until('report again', async () => (await panel.count('[data-testid=report-group]')) >= 2, 60);
    return `scrolled ${before.top}/${before.max} in the report -> Timeline section ${after.nav - after.strip}px below the strip (scrollTop ${after.top})`;
  });
  const investigateGroup = async re => {
    const index = await panel.eval(`[...document.querySelectorAll('[data-testid=report-group]')].findIndex(g => ${re}.test(g.innerText))`);
    assert.ok(index >= 0, 'group found: ' + re);
    return index;
  };
  const clickIn = async (index, testid) => { await panel.clickWhere(`b => b.dataset.testid === ${JSON.stringify(testid)} && b.closest('[data-testid=report-group]') === document.querySelectorAll('[data-testid=report-group]')[${index}]`); };
  const verdictOf = index => panel.eval(`document.querySelectorAll('[data-testid=report-group]')[${index}].querySelector('[data-testid=investigate-result]')?.dataset.verdict ?? ''`);
  const allowPrompt = async () => {
    await sleep(2500);
    const dump = ui('dump');
    const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
    assert.ok(allow, 'host permission prompt not reachable:\n' + dump.slice(0, 600));
    ui('click', ['-Name', allow]);
  };

  await step('7 Investigate failure on the repeated HTTP 500: the plan names the one GET, the verdict is Reproduced, and the fixture counted exactly ONE more GET /api/orders (POST and console: 0)', async () => {
    await resetCounts(); await setOrders(500);
    const index = await investigateGroup(/api\/orders/);
    await clickIn(index, 'investigate');
    await until('plan', async () => (await panel.count('[data-testid=inv-plan]')) > 0);
    assert.match(await panel.text('[data-testid=inv-will-send]'), /Will send once: GET .*\/api\/orders/);
    const png = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n7-plan.png'), Buffer.from(png.data, 'base64'));
    frame('investigate-plan', 'Investigate failure', 'The card shows exactly what will be sent: one GET. Authorize the website once if Chrome asks.');
    if (await panel.count('[data-testid=inv-authorize]')) {
      await panel.clickSel('[data-testid=inv-authorize]'); await allowPrompt();
      await until('authorized', async () => (await panel.count('[data-testid=inv-origin-ok]')) > 0, 60);
    }
    for (const input of await panel.eval(`[...document.querySelectorAll('[data-testid^=inv-value-]')].map(e => e.dataset.testid)`)) await panel.fill(`[data-testid="${input}"]`, SECRET_HEADER);
    await until('send enabled', async () => panel.eval(`document.querySelector('[data-testid=inv-send]')?.disabled === false`), 40);
    const before = await counts();
    await panel.clickSel('[data-testid=inv-send]');
    await until('verdict', async () => (await verdictOf(index)) !== '', 80);
    const after = await counts();
    assert.equal(await verdictOf(index), 'reproduced');
    assert.match(await panel.text('[data-testid=inv-checks]'), /Same failure as the original: yes\s*·\s*HTTP 500, original HTTP 500/);
    assert.doesNotMatch(await panel.text('[data-testid=investigate-result]'), /PASS/);
    const excerptText = await panel.text('[data-testid=inv-excerpt]');
    assert.match(excerptText, /orders/, 'the Reproduced card shows the response excerpt: ' + excerptText);
    assert.doesNotMatch(excerptText, /fixture-body-token|QAW_FAKE_SECRET_9902/, 'the excerpt is masked: ' + excerptText);
    assert.equal((after['GET /api/orders'] ?? 0) - (before['GET /api/orders'] ?? 0), 1, 'exactly one more GET /api/orders');
    assert.equal(after['POST /api/checkout'] ?? 0, 0, 'no POST was sent');
    assert.deepEqual(Object.keys(after).filter(k => k !== 'GET /api/orders'), [], 'nothing else reached the fixture: ' + JSON.stringify(after));
    const shot = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n7-reproduced.png'), Buffer.from(shot.data, 'base64'));
    writeFileSync(path.join(helpImg, 'rp-5-investigate.png'), Buffer.from(shot.data, 'base64'));
    frame('investigate-reproduced', 'One request, one verdict', 'Reproduced: the same HTTP 500 happened again. The fixture counted exactly one more request.');
    facts.investigate = { before, after, headline: await panel.text('[data-testid=inv-headline]') };
    return `Reproduced; fixture counter ${JSON.stringify(after)} (one more GET /api/orders)`;
  });
  await step('8 Investigate the failed POST and the console error: Not replayed, 0 requests sent, the fixture counter does not move', async () => {
    const before = await counts();
    for (const re of [/api\/checkout/, /onsole/]) {
      const index = await investigateGroup(re);
      await clickIn(index, 'investigate');
      await until('not replayed', async () => (await verdictOf(index)) === 'not-replayed', 60);
      assert.equal(await panel.eval(`document.querySelectorAll('[data-testid=report-group]')[${index}].querySelector('[data-testid=investigate-result]').dataset.requestsSent`), '0');
    }
    assert.deepEqual(await counts(), before);
    const shot = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n8-not-replayed.png'), Buffer.from(shot.data, 'base64'));
    return `POST and console groups: Not replayed, 0 requests sent; counter unchanged ${JSON.stringify(before)}`;
  });
  await step('9 The server recovers (HTTP 200): Investigate again says "Not reproduced on this attempt" after one more request', async () => {
    await setOrders(200);
    const before = await counts();
    const index = await investigateGroup(/api\/orders/);
    await clickIn(index, 'investigate');
    await until('plan or verdict', async () => (await panel.count('[data-testid=inv-send]')) > 0, 60);
    for (const input of await panel.eval(`[...document.querySelectorAll('[data-testid^=inv-value-]')].map(e => e.dataset.testid)`)) await panel.fill(`[data-testid="${input}"]`, SECRET_HEADER);
    await until('send enabled', async () => panel.eval(`document.querySelector('[data-testid=inv-send]')?.disabled === false`), 40);
    await panel.clickSel('[data-testid=inv-send]');
    await until('verdict', async () => (await verdictOf(index)) === 'not-reproduced', 80);
    const after = await counts();
    assert.equal((after['GET /api/orders'] ?? 0) - (before['GET /api/orders'] ?? 0), 1);
    const shot = await panel.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(evidence, 'n9-not-reproduced.png'), Buffer.from(shot.data, 'base64'));
    frame('investigate-not-reproduced', 'The server recovered', 'Not reproduced on this attempt: it answered HTTP 200 this time. That does not prove it never failed.');
    return 'Not reproduced on this attempt; one more GET /api/orders';
  });

  /* ---------- the mode stays Lite; Full still works ---------- */
  await step('10 After viewing the report the mode is still Lite: the next click on the icon opens the popup (not the panel)', async () => {
    const mode = await panel.eval(`chrome.runtime.sendMessage({ type: 'ui.getMode' }).then(r => r.mode)`);
    assert.equal(mode, 'lite');
    panel.ws.close(); await closeTarget('/sidepanel/index.html');
    await until('panel closed', async () => !(await findTarget('/sidepanel/index.html')), 40);
    icon();
    popup = await connect('/popup/index.html', 'popup again');
    await until('popup start', async () => (await popup.count('[data-testid=popup-start]')) > 0);
    assert.equal(await findTarget('/sidepanel/index.html'), undefined, 'no panel opened');
    assert.ok(await popup.count('[data-testid=popup-clear]'), 'the stopped session can be cleared from the popup');
    frame('popup-after-stop', 'Still Lite', 'After the report the toolbar icon still opens the popup. Clear session and Use Full panel are one click away.');
    return 'ui.getMode = lite; the icon opened the popup, no panel';
  });
  await step('11 Full still works: "Use Full panel" opens the panel and switches the mode; the icon then opens the panel; Start/Stop in the panel lands on the report', async () => {
    await popup.clickSel('[data-testid=popup-use-full]');
    await popupGone();
    panel = await panelPage();
    await until('panel ready', async () => (await panel.count('[data-testid=mode-choice]')) > 0);
    assert.equal(await panel.eval(`chrome.runtime.sendMessage({ type: 'ui.getMode' }).then(r => r.mode)`), 'full');
    panel.ws.close(); await closeTarget('/sidepanel/index.html');
    await until('panel closed', async () => !(await findTarget('/sidepanel/index.html')), 40);
    await tabA.bringToFront();
    icon();
    panel = await panelPage();
    assert.equal(await findTarget('/popup/index.html'), undefined, 'no popup in Full');
    await until('panel ready', async () => (await panel.count('[data-testid=mode-choice]')) > 0);
    await until('Start enabled', async () => panel.eval(`[...document.querySelectorAll('button')].some(b => /^(Start recording|Start new session)$/.test(b.textContent.trim()) && !b.disabled)`), 60);
    // DOM click: this step proves the Full path (panel Start/Stop → report), not pointer accuracy; the real clicks are the icon and popup ones above.
    await panel.eval(`[...document.querySelectorAll('button')].find(b => /^(Start recording|Start new session)$/.test(b.textContent.trim())).click()`);
    await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')), 60).catch(async e => { frame('step11-failure'); throw new Error(e.message + ' :: alert=' + JSON.stringify(await panel.eval(`document.querySelector('[role=alert]')?.innerText ?? null`)) + ' :: ' + JSON.stringify((await panel.eval('document.body.innerText')).slice(0, 400)) + ' :: ' + (await panel.eval('document.body.innerHTML')).slice(0, 600)); });
    // Close the Full panel while recording and reopen it: the same recorded tab and session are shown, and recording went on.
    const sessionBefore = await panel.eval(`({ tab: document.querySelector('[data-testid=session-tab]').innerText, session: [...document.querySelectorAll('.head dt')].find(d => d.textContent === 'Session').nextElementSibling.innerText })`);
    panel.ws.close(); await closeTarget('/sidepanel/index.html');
    await until('panel closed', async () => !(await findTarget('/sidepanel/index.html')), 40);
    await setOrders(500);
    await tabA.bringToFront(); await tabA.reload(); await tabA.click('#orders'); await sleep(600);
    recordingNow = true;   // the toolbar button is now named "Recording: …"
    icon();
    panel = await panelPage();
    await until('Recording again', async () => /Recording/.test(await panel.text('[role=status]')), 60);
    const sessionAfter = await panel.eval(`({ tab: document.querySelector('[data-testid=session-tab]').innerText, session: [...document.querySelectorAll('.head dt')].find(d => d.textContent === 'Session').nextElementSibling.innerText })`);
    assert.deepEqual(sessionAfter, sessionBefore, 'the reopened panel shows the same recorded tab and session');
    frame('reopened-recording', 'Close and reopen the panel', 'The Full panel was closed while recording and reopened: the same tab and session are shown and recording continued.');
    facts.reopen = sessionAfter;
    await panel.eval(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Stop recording').click()`);
    recordingNow = false;
    await until('report', async () => (await panel.count('[data-testid=report-group]')) >= 1, 150);
    assert.equal(await panel.eval(`document.querySelector('[data-testid=nav-report]').getAttribute('aria-pressed')`), 'true');
    frame('full-report', 'Full mode', 'Full mode is unchanged: Stop in the panel lands on the same report.');
    return `Use Full panel → mode full; icon opens the panel; closed and reopened while recording (same ${sessionAfter.tab.replace(/\s+/g, ' ')}, session ${sessionAfter.session}); Stop in the panel shows the report`;
  });
  await step('12 The extension worker logged no toolbar update failure during the whole story', async () => {
    assert.deepEqual(swLog.filter(l => /Toolbar (update|setup) failed|Failed to set icon/.test(l)), [], 'worker console: ' + swLog.join(' | '));
    return `worker console errors/warnings: ${swLog.length}${swLog.length ? ' (' + swLog.join(' | ').slice(0, 200) + ')' : ''}`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  fixture.close().catch(() => {});
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
writeFileSync(path.join(scenesDir, 'facts.json'), JSON.stringify({ site: origin, summary: [
  'Lite mode: the icon opens a small popup; Start closes it and a red dot stays on the toolbar',
  'Another tab is active: the popup still names the recorded tab',
  'Stop opens the panel on the report: HTTP 500 × 3, the failed POST and a console error',
  'Investigate failure: one GET, Reproduced; the fixture counted exactly one more request',
  'POST and console errors are Not replayed (0 requests); Full mode is unchanged'] }));
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
const report = lines.join('\n') + '\n';
writeFileSync(path.join(evidence, 'native-report.md'), report);
console.log(report);
process.exit(failures.length ? 1 : 0);
