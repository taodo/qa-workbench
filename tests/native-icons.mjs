import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { start as startFixture } from '../fixtures/report.mjs';
import { Cdp, makeUi, sleep, until } from './native/help-lib.mjs';

// RI-U6 / RI-C4: the toolbar icon on the REAL toolbar of a real Chrome (Chrome for Testing), light and dark, idle and recording, at real size (1:1 pixels).
// One profile, two launches: light first, then a RESTART of the same profile with --force-dark-mode. The restart also proves the Full / Lite choice
// (ui.setMode, chrome.storage.local) and the pinned icon survive a Chrome restart: Lite chosen in launch 1 is still Lite in launch 2 and the icon opens the popup.
// The icon is driven with real Windows input (tests/native/ui.ps1); ui.start / ui.stop / ui.setMode go through the worker from an extension page.
const evidence = 'evidence/report/native/icons';
for (const dir of [evidence]) { try { rmSync(dir, { recursive: true, force: true }); } catch {} mkdirSync(dir, { recursive: true }); }
const PORT = 9355;
const fixture = await startFixture();
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-native-icons-'));
const lines = ['# Toolbar icon: light and dark, idle and recording, real Chrome toolbar at real size; Lite survives a restart', ''];
const failures = [];
const facts = {};
async function step(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); console.log('PASS', label); } catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json());

const launch = extra => spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', '--lang=en-US', ...extra, 'about:blank'], { stdio: 'ignore' });

/** Chrome follows the Windows colour mode unless the profile says otherwise: browser.theme.color_scheme2 = 1 light, 2 dark (set while Chrome is closed). */
function setScheme(value) {
  const dir = path.join(profile, 'Default'); mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Preferences');
  let prefs = {}; try { prefs = JSON.parse(readFileSync(file, 'utf8')); } catch {}
  prefs.browser = { ...(prefs.browser ?? {}), theme: { ...(prefs.browser?.theme ?? {}), color_scheme2: value } };
  writeFileSync(file, JSON.stringify(prefs));
}
/** One launch: returns helpers; `close()` kills this Chrome. */
async function session(extra, scheme) {
  setScheme(scheme);
  const chrome = launch(extra);
  const ui = makeUi(chrome.pid);
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  const sw = await until('extension service worker', async () => (await targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/background/index.js')), 80);
  const extId = new URL(sw.url).host;
  const tab = (await ctx.pages())[0];
  await tab.goto(fixture.origin + '/'); await tab.bringToFront();
  const extPage = await ctx.newPage(); await extPage.goto(`chrome-extension://${extId}/popup/index.html`);
  await tab.bringToFront();
  const message = m => extPage.evaluate(x => chrome.runtime.sendMessage(x), m);
  const tabId = await extPage.evaluate(async origin => (await chrome.tabs.query({ url: origin + '/*' }))[0].id, fixture.origin);
  const swEval = async expression => {
    const w = (await targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/background/index.js'));
    const cdp = await Cdp.connect(w.webSocketDebuggerUrl);
    try { return await cdp.eval(expression); } finally { cdp.ws.close(); }
  };
  return { chrome, ui, browser, ctx, tab, extPage, message, tabId, swEval,
    close: async () => { await browser.close().catch(() => {}); spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); await sleep(1500); } };
}
const redStats = (page, files) => page.evaluate(async list => {
  const out = [];
  for (const b64 of list) {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0, sum = 0, lum = 0;
    for (let i = 0; i < d.length; i += 4) { lum += (d[i] + d[i + 1] + d[i + 2]) / 3; if (d[i] > 110 && d[i] - d[i + 1] > 60 && d[i] - d[i + 2] > 20) { n++; sum += d[i] - d[i + 1]; } }
    out.push({ red: n, strength: n ? sum / n : 0, meanLuma: lum / (d.length / 4) });
  }
  return out;
}, files.map(f => readFileSync(f).toString('base64')));

async function theme(name, extra, first, scheme) {
  const s = await session(extra, scheme);
  try {
    if (first) {
      s.ui('click', ['-Name', 'Extensions menu']); await sleep(1000);
      s.ui('click', ['-Name', 'See more options for QA Workbench']); await sleep(800);
      s.ui('click', ['-Name', 'Pin to toolbar']); await sleep(1000);
    }
    const idleName = 'Open QA Workbench';
    const burst = (file, count, interval, label) => { s.ui('burst', ['-Name', label, '-Count', String(count), '-IntervalMs', String(interval), '-Width', '120', '-Height', '56', '-Out', path.resolve(evidence, file)]);
      return Array.from({ length: count }, (_, i) => path.resolve(evidence, `${file}-${String(i).padStart(2, '0')}.png`)); };
    const strip = file => s.ui('shot', ['-Out', path.resolve(evidence, file), '-Height', '110']);

    await step(`${name}: idle toolbar icon (no dot, no badge) at real size`, async () => {
      strip(`${name}-idle-toolbar.png`);
      const files = burst(`${name}-idle`, 4, 100, idleName);
      const stats = await redStats(s.tab, files);
      assert.ok(stats.every(f => f.red === 0), 'no red pixels while idle: ' + JSON.stringify(stats));
      copyFileSync(files[0], path.join(evidence, `${name}-idle-icon.png`));
      facts[name] = { ...(facts[name] ?? {}), idleLuma: Math.round(stats[0].meanLuma) };
      return `toolbar strip + 1:1 icon crop saved; red pixels 0; mean brightness of the icon area ${Math.round(stats[0].meanLuma)}`;
    });
    await step(`${name}: recording: one breathing dot in the icon, no badge text; the popup is closed`, async () => {
      const started = await s.message({ type: 'ui.start', tabId: s.tabId });
      assert.equal(started.ok, true, JSON.stringify(started));
      await until('recording title', async () => /^Recording:/.test(await s.swEval('chrome.action.getTitle({})')), 40);
      await sleep(800);
      strip(`${name}-recording-toolbar.png`);
      const files = burst(`${name}-recording`, 24, 100, 'Recording:');
      const stats = await redStats(s.tab, files);
      const reds = stats.map(f => f.red), strengths = stats.map(f => f.strength);
      assert.ok(reds.every(n => n >= 8), 'the dot is visible in every frame: ' + reds);
      assert.ok(Math.max(...strengths) - Math.min(...strengths) >= 20, 'it breathes: ' + strengths.map(v => v.toFixed(0)));
      const dim = strengths.indexOf(Math.min(...strengths)), bright = strengths.indexOf(Math.max(...strengths));
      copyFileSync(files[bright], path.join(evidence, `${name}-recording-icon-brightest.png`));
      copyFileSync(files[dim], path.join(evidence, `${name}-recording-icon-dimmest.png`));
      assert.equal(await s.swEval('chrome.action.getBadgeText({})'), '', 'badge text empty');
      facts[name].dot = { frames: files.length, minPixels: Math.min(...reds), strength: [Math.round(Math.min(...strengths)), Math.round(Math.max(...strengths))] };
      return `${files.length} frames: dot ${Math.min(...reds)}-${Math.max(...reds)} px, strength ${Math.min(...strengths).toFixed(0)}-${Math.max(...strengths).toFixed(0)}`;
    });
    await step(`${name}: after Stop the dot is gone`, async () => {
      const status = (await s.message({ type: 'ui.status' })).status;
      const stopped = await s.message({ type: 'ui.stop', sessionId: status.sessionId });
      assert.equal(stopped.ok, true, JSON.stringify(stopped));
      await sleep(1500);
      const files = burst(`${name}-stopped`, 4, 100, idleName);
      const stats = await redStats(s.tab, files);
      assert.ok(stats.every(f => f.red === 0), 'no red pixels after Stop: ' + JSON.stringify(stats));
      return `red pixels ${stats.map(f => f.red).join(',')}`;
    });
    return s;
  } catch (error) { await s.close(); throw error; }
}

try {
  /* ---------- launch 1: light; choose Lite ---------- */
  const light = await theme('light', [], true, 1);
  await step('Lite chosen with the worker (ui.setMode) in launch 1', async () => {
    const r = await light.message({ type: 'ui.setMode', mode: 'lite' });
    assert.equal(r.ok, true);
    assert.equal((await light.message({ type: 'ui.getMode' })).mode, 'lite');
    return 'ui.getMode = lite';
  });
  await light.close();
  /* ---------- launch 2: SAME profile, restarted, dark ---------- */
  const dark = await theme('dark', ['--force-dark-mode'], false, 2);
  await step('dark: Chrome really rendered its toolbar dark (mean brightness of the icon area is lower than in the light run)', async () => {
    assert.ok(facts.dark.idleLuma < facts.light.idleLuma - 30, `dark ${facts.dark.idleLuma} vs light ${facts.light.idleLuma}`);
    return `light ${facts.light.idleLuma}, dark ${facts.dark.idleLuma}`;
  });
  await step('After the Chrome restart the choice is still Lite and the pinned icon opens the popup (not the panel)', async () => {
    const mode = (await dark.message({ type: 'ui.getMode' })).mode;
    assert.equal(mode, 'lite', 'the stored mode survived the restart');
    await dark.tab.bringToFront();
    dark.ui('toolbar', ['-Name', 'Open QA Workbench']);
    await until('popup open', async () => (await targets()).find(t => t.url.includes('/popup/index.html') && t.type === 'page'), 60);
    assert.equal((await targets()).find(t => t.url.includes('/sidepanel/index.html')), undefined, 'no panel opened');
    return 'ui.getMode = lite after the restart; the icon opened the popup';
  });
  await dark.close();
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await fixture.close().catch(() => {});
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
lines.push('', '## Facts', '', '```json', JSON.stringify(facts, null, 2), '```');
writeFileSync(path.join(evidence, 'native-icons.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(failures.length ? 1 : 0);
