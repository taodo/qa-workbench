import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { flows } from '../fixtures/assertions.mjs';

// UAT launcher: fixed ports, so a saved profile still matches after the fixtures restart.
const flow = flows[0];
// Defaults are the documented UAT ports; QAW_FIXTURE_PORT_A..E may be set when a UAT launcher is already running.
const P = i => Number(process.env[`QAW_FIXTURE_PORT_${'ABCDE'[i]}`] ?? 4710 + i);
const out = ['# UAT launcher: fixed ports and profile survives a fixture restart', ''];
const launch = () => {
  const child = spawn(process.execPath, ['fixtures/uat-launch.mjs'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  child.stdout.on('data', d => text += d); child.stderr.on('data', d => text += d);
  return { child, text: () => text, exited: new Promise(r => child.on('exit', code => r(code))) };
};
const ready = async l => { for (let i = 0; i < 100 && !/Press Ctrl\+C/.test(l.text()); i++) await new Promise(r => setTimeout(r, 100)); assert.match(l.text(), /Press Ctrl\+C/, l.text()); };
const killAndWait = async l => { l.child.kill(); await l.exited; };
const userData = await mkdtemp(path.join(tmpdir(), 'qaw-ports-'));
const extension = path.resolve('dist');
let context;
try {
  let l = launch(); await ready(l);
  const urls = [...l.text().matchAll(/^\s+Flow [A-E] - .*?: (http:\/\/[^\s]+)/gm)].map(m => m[1]);
  assert.deepEqual(urls, [`http://localhost:${P(0)}/`, `http://127.0.0.1:${P(1)}/`, `http://localhost:${P(2)}/`, `http://localhost:${P(3)}/`, `http://127.0.0.1:${P(4)}/`]); // Flows A, B, C, D, E
  out.push(`- PASS launcher prints the five fixed flow URLs (A–E) ${urls.join(' , ')}`);

  const busy = launch(); const code = await busy.exited;
  assert.equal(code, 1); assert.match(busy.text(), new RegExp(`Port ${P(0)} for Fixture inventory is already in use`));
  out.push(`- PASS busy port: second launcher exits 1 with "${busy.text().trim().split('\n')[0]}"`);

  context = await chromium.launchPersistentContext(userData, { channel: 'chromium', executablePath: chromium.executablePath(),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const tab = await context.newPage();
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const profile = { id: 'ports-profile', name: 'Fixture inventory', matcher: { host: `localhost:${P(0)}`, method: 'GET', route: flow.normalized },
    fields: [[flow.array]], rules: [{ id: 'r1', kind: 'type', path: [flow.array], type: 'array' }] };
  await control.evaluate(async p => (await import(chrome.runtime.getURL('store/index.js'))).saveProfile(p), profile);
  out.push(`- PASS profile saved with matcher host localhost:${P(0)}`);

  const runOnce = async label => {
    await tab.goto(urls[0]);
    const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
    const panel = await context.newPage();
    await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
    await panel.getByLabel('Capture profile').selectOption({ label: 'Fixture inventory' });
    await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
    await panel.getByText('Recording').first().waitFor();
    await tab.click('#fx-run');
    await tab.waitForFunction(() => /^Done/.test(document.getElementById('fx-status').textContent));
    await panel.getByTestId('checked').waitFor({ timeout: 15000 });
    await panel.getByText('7 checked').waitFor({ timeout: 15000 });
    const text = await panel.getByTestId('checked').innerText();
    assert.equal(await panel.getByTestId('no-match').count(), 0, 'No match shown');
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByText('Ended').first().waitFor();
    await panel.close();
    return `${label}: ${text}`;
  };
  out.push(`- PASS before restart, ${await runOnce('run 1')}`);
  await killAndWait(l);
  l = launch(); await ready(l);
  assert.deepEqual([...l.text().matchAll(/^\s+Flow [A-E] - .*?: (http:\/\/[^\s]+)/gm)].map(m => m[1]), urls);
  out.push(`- PASS after restarting the launcher the URLs are identical, ${await runOnce('run 2')} (profile still matches, no "No match")`);
  await killAndWait(l);
  out.push('', 'RESULT: all checks passed');
} catch (error) {
  out.push(`- FAIL ${error.stack}`, '', 'RESULT: failed'); process.exitCode = 1;
} finally {
  await context?.close();
  await rm(userData, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  await writeFile('evidence/M4/ui/uat-ports.md', out.join('\n') + '\n');
  console.log(out.join('\n'));
}
