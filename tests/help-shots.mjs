import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { Cdp, makeUi, shotter, sleep, until } from './native/help-lib.mjs';

// M5-H: builds the guide's screenshots from the REAL native Chrome side panel (production dist), local Flow D fixture, the real
// smoke JTL (evidence/M5/core/result.jtl). Output: src/help/img/*.png (call-outs drawn over the raw capture; no personal data).
const out = process.env.QAW_HELP_IMG ?? 'src/help/img';
const raw = process.env.QAW_HELP_RAW ?? mkdtempSync(path.join(os.tmpdir(), 'qaw-help-raw-'));
mkdirSync(out, { recursive: true }); mkdirSync(raw, { recursive: true });
const PORT = 9341;
const fixture = await apiFixture({ ports: [0, 0] });
const extension = path.resolve('dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'qaw-help-shots-'));
const log = [];
const say = s => { log.push(s); console.log(s); };
const chrome = spawn(chromium.executablePath(), [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const ui = makeUi(chrome.pid);
let browser, panel, failed = false;
try {
  await until('devtools endpoint', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`).catch(() => null))?.ok);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const tab = (await browser.contexts()[0].pages())[0];
  const flow = apiFlows[0];
  await tab.goto(fixture.urls[0]); await tab.bringToFront();
  ui('action');
  const target = await until('panel target', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.url.includes('/sidepanel/index.html')));
  panel = await Cdp.connect(target.webSocketDebuggerUrl);
  await panel.send('Runtime.enable'); await panel.send('Page.enable'); await panel.send('DOM.enable');
  await until('panel ready', async () => /Not started/.test(await panel.text('[role=status]')));
  const native = await panel.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
  say(`native side panel viewport ${native.w}x${native.h} (dpr ${native.dpr}); capture viewport extended to ${native.w}x1500 @2x so tall cards fit one crop`);
  await panel.send('Emulation.setDeviceMetricsOverride', { width: native.w, height: 1500, deviceScaleFactor: 2, mobile: false });
  const shot = shotter(panel, out, 2, say);
  const idOf = name => panel.eval(`[...document.querySelectorAll('li[data-kind=network]')].find(li => li.querySelector('.route')?.textContent === ${JSON.stringify(name)})?.dataset.eventId`);
  const call = async name => { await tab.locator(`[data-case="${name}"]`).click(); await tab.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent)); };

  /* 1 Getting started */
  await shot('gs-1-start', { region: ['.head', '[data-testid=strip]', 'nav.views'], noScroll: true, pad: 4,
    marks: ['.head .facts', '.profile-toolbar label', '[data-testid=strip] button.primary', '.strip .state', 'nav.views [data-testid^=help-]'] });
  await panel.clickText('Start recording');
  await until('Recording', async () => /Recording/.test(await panel.text('[role=status]')));
  await tab.reload();
  await shot('aw-1-recording', { region: ['.head .facts', '[data-testid=strip]'], noScroll: true, pad: 4,
    marks: ['.head .facts', '.strip .state', { sel: '[data-testid=strip] button', text: 'Stop recording' }] });
  await call('list'); await call('missing'); await call('error');
  await until('rows', async () => (await idOf('/inventory')) && (await idOf('/inventory/missing')) && (await idOf('/inventory/error')));
  const listId = await idOf('/inventory');
  const mark = () => panel.eval(`document.querySelector('li[data-kind=network][data-event-id]') && [...document.querySelectorAll('li[data-kind=network]')].forEach(li => { li.removeAttribute('data-shot'); if (li.dataset.eventId === ${JSON.stringify(listId)}) li.dataset.shot = 'list'; })`);

  /* 2 Live capture */
  await shot('lc-1-timeline', { region: ['.timeline-head', { sel: '.timeline li[data-kind=network]', nth: 3 }], pad: 6,
    marks: ['[data-testid=timeline-count]', { sel: '.timeline li[data-kind=network] summary', nth: 2 }, '[data-testid=timeline-expand]'] });
  await panel.clickText('API traffic');
  await panel.fill('.filter-bar input[type=search]', 'inventory');
  await until('filtered', async () => panel.count('[data-testid=active-filters]'));
  await shot('lc-2-filters', { region: ['.filter-bar', '.timeline-head'], pad: 6,
    marks: [{ sel: '.filter-bar button', text: 'API traffic' }, '.filter-bar input[type=search]', '[data-testid=active-filters]', '[data-testid=visible-count]'] });
  await panel.clickText('Clear filters');
  const other = await browser.contexts()[0].newPage(); await other.goto(fixture.urls[1]); await other.bringToFront();
  await until('viewing another tab', async () => /Currently viewing/.test(await panel.text('[data-testid=tab-context-note]')));
  await shot('lc-3-tab-context', { region: '[data-testid=strip]', noScroll: true, pad: 4,
    marks: ['[data-testid=tab-recording]', '[data-testid=tab-viewing]', '[data-testid=return-to-recorded]'] });
  await panel.clickSel('[data-testid=return-to-recorded]');
  await until('back', async () => /You are viewing the recorded tab/.test(await panel.text('[data-testid=tab-context-note]')));
  await other.close(); await tab.bringToFront();

  /* 5 API Workspace */
  await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.closest('li')?.dataset.eventId === ${JSON.stringify(listId)}`);
  await until('open button', async () => panel.count('[data-testid=ws-open]'));
  await mark();
  await shot('aw-3-row', { region: { sel: 'li[data-shot=list]' }, pad: 6, unclip: ['.timeline'],
    marks: [{ sel: 'li[data-shot=list] summary' }, '[data-testid=ws-open]'] });
  await panel.clickSel('[data-testid=ws-open]');
  await until('inspector', async () => panel.count('[data-testid=inspector]'));
  await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.closest('[data-testid=part-res-body]') && /Show json body/i.test(el.textContent)`);
  await shot('aw-5-inspector', { region: ['[data-testid=part-query]', '[data-testid=part-res-body]'], pad: 6,
    marks: ['[data-testid=part-query]', '[data-testid=insp-status]', '[data-testid=part-res-body]'] });

  const rowIndex = await panel.eval(`[...document.querySelectorAll('[data-testid=rows-query] .ws-row')].findIndex(r => r.querySelector('input').value === 'limit')`);
  assert.ok(rowIndex >= 0, 'limit row');
  await panel.fill('[data-testid=rows-query] .ws-row input:nth-of-type(2)', '2', rowIndex);
  await until('changes', async () => panel.count('[data-testid=changes-list]'));
  assert.deepEqual(await panel.eval(`[...document.querySelectorAll('[data-testid=changes-list] li')].map(li => li.textContent)`), ['Query limit: 1 → 2']);
  await shot('aw-6-edit', { region: [{ sel: '[data-testid=draft] h4', text: 'Query' }, '[data-testid=rows-query]'], pad: 6,
    marks: [{ sel: '[data-testid=rows-query] .ws-row', nth: rowIndex }] });
  await shot('aw-6b-changes', { region: ['[data-testid=send] h3', '[data-testid=authorize]'], pad: 6,
    marks: ['[data-testid=draft-changes]', '[data-testid=unfilled-note]', '[data-testid=authorize]'] });
  for (const name of await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].map(e => e.dataset.testid.replace('placeholder-', ''))`)) {
    await panel.fill(`[data-testid="placeholder-${name}"]`, fixtureSecrets.replay);
  }
  await until('filled', async () => (await panel.count('[data-testid=unfilled-note]')) === 0);
  const shownText = await panel.eval(`document.body.innerText`);
  for (const secret of Object.values(fixtureSecrets)) assert.ok(!shownText.includes(secret), 'a secret is visible as text');
  assert.equal(await panel.eval(`[...document.querySelectorAll('[data-testid^=placeholder-]')].every(i => i.type === 'password')`), true);
  await shot('aw-7-masked', { region: '[data-testid=placeholders]', pad: 6,
    marks: [{ sel: '[data-testid=placeholders] label', nth: 0 }, { sel: '[data-testid=placeholders] label', nth: 1 }] });
  await panel.clickSel('[data-testid=authorize]');
  await sleep(2500);
  const rawPrompt = path.join(raw, 'authorize-window.png');
  ui('shot', ['-Out', rawPrompt]);
  const dump = ui('dump');
  const allow = ['Allow', 'Allow this time', 'Allow on every visit'].find(n => new RegExp(`^Button\\|${n}$`, 'mi').test(dump));
  assert.ok(allow, 'permission prompt buttons not found:\n' + dump.slice(0, 500));
  ui('click', ['-Name', allow]);
  await until('authorized', async () => /authorized/.test(await panel.text('[data-testid=origin-line]')) && !/not authorized/.test(await panel.text('[data-testid=origin-line]')));
  say(`permission prompt answered "${allow}"; raw window capture ${rawPrompt}`);
  const before = fixture.requests.length;
  await panel.clickSel('[data-testid=send-button]');
  await until('result', async () => panel.count('[data-testid=send-result][data-kind=success]'));
  assert.equal(fixture.requests.length, before + 1, 'exactly one request sent');
  const rowsAfterSend = await panel.count('li[data-kind=network]');
  await shot('aw-10-result', { region: ['[data-testid=send-result] h3', '[data-testid=cmp-summary]'], pad: 6,
    marks: ['[data-testid=result-line]', '[data-testid=cmp-sides]', '[data-testid=cmp-summary]'] });
  await panel.clickWhere(`el => el.tagName === 'SUMMARY' && el.textContent.startsWith('Detailed differences')`);
  await shot('aw-11-details', { region: '[data-testid=cmp-details]', pad: 6,
    marks: [{ sel: '[data-testid=cmp-details] summary' }, { sel: '[data-testid=cmp-list] li[data-kind=added]' }, { sel: '[data-testid=cmp-list] li[data-kind=not-comparable]' }] });
  await panel.fill('[data-testid=save-name]', 'Inventory list');
  await panel.clickSel('[data-testid=save-new]');
  await until('saved', async () => /Saved/.test(await panel.text('[data-testid=save-note]')));
  await panel.clickSel('[data-testid=export-curl]');
  await until('export box', async () => panel.count('[data-testid=export-box]'));
  await shot('aw-12-save', { region: '[data-testid=save-export]', pad: 6,
    marks: ['[data-testid=save-name]', '[data-testid=save-new]', { sel: '[data-testid=save-export] .actions', nth: 1 }] });

  /* 4 Findings + 7 Export (stop first) */
  await panel.clickText('Timeline');
  await panel.clickText('Stop recording');
  await until('ended', async () => /Ended/.test(await panel.text('[role=status]')));
  await until('summary', async () => panel.count('[data-testid=issue-summary]'));
  await panel.clickSel('[data-testid=group-open]', 0);
  await shot('fi-1-summary', { region: '[data-testid=issue-summary]', pad: 6,
    marks: ['[data-testid=sum-line]', '[data-testid=group]', '[data-testid=checks-ran]'] });
  await panel.clickText('Findings', true);
  await until('tech findings', async () => panel.count('.tech-finding'));
  await panel.clickSel('.tech-finding summary', 0);
  await until('bug controls', async () => panel.count('[data-testid=bug-controls]'));
  await panel.fill('[data-testid=bug-controls] textarea', 'Pressed "GET missing (404)": the page got HTTP 404 for /inventory/missing.');
  await panel.clickText('Mark as bug');
  await until('bug marked', async () => panel.count('[data-testid=bug-note]'));
  await shot('fi-2-card', { region: ['.tech-finding summary', '.tech-finding .card-actions'], pad: 6, unclip: ['.findings-wrap'],
    marks: [{ sel: '.tech-finding summary' }, '[data-testid=bug-note]', { sel: '.tech-finding .card-actions button' }] });
  await panel.clickText('Timeline');
  await panel.clickText('Export Markdown');
  await until('export text', async () => panel.count('[data-testid=sum-export-text]'));
  await shot('ex-1-export', { region: '[data-testid=export-session]', pad: 6,
    marks: [{ sel: '[data-testid=export-session] .actions', nth: 0 }, '[data-testid=sum-export-text]', { sel: '[data-testid=export-session] .actions', nth: 1 }] });

  /* 3 Smart assertions: the profile editor, from a captured JSON request */
  await panel.clickText('Create profile');
  await until('create list', async () => panel.count('[data-testid=mappable]'));
  await panel.clickSel('[data-testid=mappable] button', 0);
  await until('profile editor', async () => panel.count('.profile-editor'));
  await panel.fill('.profile-form input[name=name]', 'Inventory list shape');
  await panel.clickSel('.profile-editor .field-choice input', 0);
  await until('field options', async () => panel.eval(`document.querySelector('select[name=field]')?.options.length > 1`));
  await panel.eval(`(() => { const s = document.querySelector('select[name=field]'); s.selectedIndex = 1; })()`);
  await panel.clickText('Add assertion');
  await until('assertion added', async () => panel.count('.assertions li'));
  await shot('as-1-profile', { region: ['.profile-editor'], pad: 4, unclip: ['.profile-editor'],
    marks: ['.profile-form input[name=name]', { sel: '.profile-editor fieldset' }, { sel: '.profile-editor form[aria-label="Add assertion"]' }, '.assertions', { sel: '.profile-editor button', text: 'Save profile' }] });
  await panel.clickText('Cancel profile edit');

  /* 6 Performance Lab */
  await panel.clickSel('[data-testid=nav-perf]');
  await until('lab', async () => panel.count('[data-testid=perf-lab]'));
  await shot('pl-1-add-step', { region: ['[data-testid=scenario-card]', '[data-testid=picker]'], pad: 6,
    marks: ['[data-testid=pick-tab-saved]', '[data-testid=pick-saved-add]', '[data-testid=scn-base]'] });
  await panel.clickSel('[data-testid=pick-saved-add]');
  await until('step', async () => panel.count('[data-testid=step]'));
  await panel.fill('[data-testid=step-label]', 'Flow D list');
  await panel.fill('[data-testid=step-think]', '250');
  await shot('pl-2-step', { region: ['[data-testid=steps-card]', '[data-testid=variables]'], pad: 6,
    marks: ['[data-testid=step]', '[data-testid=step-think]', '[data-testid=variables]'] });
  await panel.fill('[data-testid=wl-vus]', '2'); await panel.fill('[data-testid=wl-ramp]', '2'); await panel.fill('[data-testid=wl-duration]', '10');
  await panel.fill('[data-testid=th-p95]', '1000'); await panel.fill('[data-testid=th-err]', '5');
  await shot('pl-3-workload', { region: '[data-testid=workload]', pad: 6,
    marks: ['[data-testid=wl-vus]', '[data-testid=wl-ramp]', '[data-testid=wl-duration]', { sel: '[data-testid=workload] .unit-grid.two' }] });
  await until('valid', async () => panel.count('[data-testid=validation-ok]'));
  await panel.clickSel('[data-testid=plan-generate]');
  await until('plan', async () => panel.count('[data-testid=plan-box]'));
  const jmeterCommand = (await panel.text('[data-testid=plan-command]')).trim();
  say(`JMeter command shown by the panel: ${jmeterCommand}`);
  await shot('pl-4-plan', { region: ['[data-testid=validation]', '[data-testid=plan-panel]'], pad: 6,
    marks: ['[data-testid=validation-ok]', '[data-testid=engine-jmeter]', '[data-testid=plan-generate]', '[data-testid=plan-download]', '[data-testid=plan-copy]', '[data-testid=plan-secrets]'] });
  await panel.setSelect('[data-testid=import-engine]', 'jmeter');
  await shot('pl-5-import', { region: '[data-testid=import-panel]', pad: 6, marks: ['[data-testid=import-engine]', '[data-testid=import-file]'] });
  await panel.setFile('[data-testid=import-file]', 'evidence/M5/core/result.jtl');
  await until('run results', async () => panel.count('[data-testid=run-results]'));
  say('first import (p95 1000 ms, error rate 5 %): ' + (await panel.text('[data-testid=threshold-verdicts]')).replace(/\s+/g, ' '));
  const verdicts = (await panel.text('[data-testid=threshold-verdicts]')).replace(/\s+/g, ' ');
  say('import verdicts: ' + verdicts);
  assert.ok(await panel.count('[data-testid=threshold-verdicts] [data-status=FAIL]'), 'the real smoke result has a failed threshold');
  await shot('pl-6-result-fail', { region: ['[data-testid=run-results] h3', '[data-testid=metrics-steps]'], pad: 6,
    marks: ['[data-testid=metrics-overall]', '[data-testid=threshold-verdicts] [data-status=FAIL]', '[data-testid=threshold-verdicts] [data-status=PASS]', '[data-testid=metrics-steps]'] });
  await until('run summary', async () => panel.count('[data-testid=issue-summary]'));
  await panel.clickText('Export Markdown');
  await shot('pl-7-summary', { region: ['[data-testid=issue-summary]', '[data-testid=export-session]'], pad: 6,
    marks: ['[data-testid=sum-line]', { sel: '[data-testid=group]' }, '[data-testid=export-session]'] });
  await panel.clickSel('[data-testid=engine-k6]');
  await panel.clickSel('[data-testid=plan-generate]');
  await until('k6 plan', async () => panel.count('[data-testid=plan-box][data-engine=k6]'));
  const k6Command = (await panel.text('[data-testid=plan-command]')).trim();
  say(`k6 command shown by the panel: ${k6Command}`);
  await shot('pl-k6-plan', { region: '[data-testid=plan-panel]', pad: 6,
    marks: ['[data-testid=engine-k6]', '[data-testid=plan-generate]', '[data-testid=plan-command]', '[data-testid=plan-format]'] });
  say(`rows in the timeline before / after the Workspace send: ${rowsAfterSend} (checked later in native-help)`);
} catch (error) { failed = true; say('FAILED: ' + (error.stack ?? error.message)); }
finally {
  await browser?.close().catch(() => {});
  spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']);
  await fixture.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
writeFileSync(path.join(raw, 'help-shots.log'), log.join('\n') + '\n');
if (failed) process.exit(1);
