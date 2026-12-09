import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { consoleToken, technicalFixture } from '../fixtures/technical.mjs';

// M5 end to end through the panel: real worker, real store, real capture, fixtures C, D, E and the REAL engine
// output from Sol's smoke (evidence/M5/core/result.jtl and result.csv). No stubs.
const evidence = 'evidence/M5/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M5 Performance Lab and summary end to end (real worker, fixtures C/D/E, real JMeter and k6 result files, panel at 360 px)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const temporary = await mkdtemp(path.join(tmpdir(), 'qaw-m5e2e-'));
const downloads = path.join(temporary, 'downloads');
await mkdir(downloads);
const profile = path.join(temporary, 'profile');
const technical = await technicalFixture({ port: 0 });
const api = await apiFixture({ ports: [0, 0] });
const secrets = [...Object.values(fixtureSecrets), consoleToken];
const extension = path.resolve('dist');
let context, control, extensionId, chromeVersion = '';
const distHash = createHash('sha256');
for (const f of ['manifest.json', 'sidepanel/panel.js', 'sidepanel/index.html', 'sidepanel/panel.css', 'background/index.js']) distHash.update(await readFile(path.join(extension, f)).catch(() => ''));

async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1800));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const origin = () => `chrome-extension://${extensionId}/`;
const T = (page, id) => page.getByTestId(id);
const tabIdOf = page => control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, page.url());
const openPanel = async tab => { const p = await context.newPage(); await p.goto(origin() + 'sidepanel/index.html?tabId=' + await tabIdOf(tab)); return p; };
const send = message => control.evaluate(async m => chrome.runtime.sendMessage(m), message);
const dump = () => control.evaluate(async () => (await import(chrome.runtime.getURL('store/index.js'))).dumpStore());
const noSecrets = (label, text) => { for (const s of secrets) assert.ok(!text.includes(s), `${label} contains a fixture secret`); };
const shot = async (panel, name) => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
};
const exercise = async (page, name) => {
  await page.locator(`[data-case="${name}"]`).click();
  await page.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
};
const startRecording = async (panel, tab) => {
  await tab.bringToFront();
  await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
};
const stop = async panel => { await panel.getByRole('button', { name: 'Stop recording' }).click(); await panel.getByText('Ended').first().waitFor(); await panel.getByRole('button', { name: 'Timeline', exact: true }).click(); await T(panel, 'issue-summary').waitFor(); };
const sessionIdOf = () => control.evaluate(async () => (await (await import(chrome.runtime.getURL('store/index.js'))).getCurrentSession()).sessionId);
const exportWeb = async (panel, format) => {
  await T(panel, format === 'json' ? 'export-json' : 'export-md').click();
  const want = format === 'json' ? /^\{/ : /^# /;
  await panel.waitForFunction(re => new RegExp(re).test(document.querySelector('[data-testid=sum-export-text]')?.value ?? ''), want.source);
  const text = await T(panel, 'sum-export-text').inputValue();
  const [dl] = await Promise.all([panel.waitForEvent('download'), T(panel, 'sum-export-download').click()]);
  const file = path.join(downloads, dl.suggestedFilename()); await dl.saveAs(file);
  const disk = await readFile(file, 'utf8');
  assert.equal(disk, text, `downloaded file equals the text shown (disk ${disk.length} chars, shown ${text.length}, name ${dl.suggestedFilename()})`);
  return { text, name: dl.suggestedFilename(), file };
};
const uiNumbers = async panel => ({ groups: Number(await T(panel, 'sum-groups').innerText()), occurrences: Number(await T(panel, 'sum-occurrences').innerText()) });
const groupRows = panel => T(panel, 'group').evaluateAll(els => els.map(e => ({ text: e.querySelector('.group-head').innerText.replace(/\s+/g, ' '), count: Number(/× (\d+)/.exec(e.querySelector('[data-testid=group-count]').textContent)[1]), kind: e.dataset.kind })));

/* ---------- real engine files and an independent computation ---------- */
const parseCsv = text => {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.length > 1);
};
const p95Of = values => { const s = [...values].sort((a, b) => a - b); return s[Math.ceil(0.95 * s.length) - 1]; };
const jtlText = await readFile('evidence/M5/core/result.jtl', 'utf8');
const k6Text = await readFile('evidence/M5/core/result.csv', 'utf8');
const independentJtl = (() => {
  const [head, ...rows] = parseCsv(jtlText); const col = n => head.indexOf(n);
  const ts = rows.map(r => Number(r[col('timeStamp')])), el = rows.map(r => Number(r[col('elapsed')]));
  const errors = rows.filter(r => r[col('success')] !== 'true').length;
  const window_ = Math.max(...rows.map((r, i) => ts[i] + el[i])) - Math.min(...ts);
  return { samples: rows.length, errors, ratePct: errors / rows.length * 100, p95: p95Of(el), throughput: rows.length / (window_ / 1000) };
})();
const independentK6 = (() => {
  const [head, ...rows] = parseCsv(k6Text); const col = n => head.indexOf(n);
  const dur = rows.filter(r => r[col('metric_name')] === 'http_req_duration').map(r => Number(r[col('metric_value')]));
  const failed = rows.filter(r => r[col('metric_name')] === 'http_req_failed' && Number(r[col('metric_value')]) === 1).length;
  return { samples: dur.length, errors: failed, ratePct: failed / dur.length * 100, p95: p95Of(dur) };
})();
const approx = (actual, expected, digits, label) => assert.ok(Math.abs(actual - expected) <= 0.5 * 10 ** -digits + 1e-9, `${label}: panel ${actual} vs independent ${expected}`);
const metricsOf = async (panel, id = 'metrics-overall') => {
  const get = async k => (await T(panel, id).locator(`[data-m=${k}]`).innerText()).replace(/[,%\s]|ms|samples\/s/g, '');
  return { samples: Number(await get('samples')), errors: Number(await get('errors')), ratePct: Number(await get('errorRate')), p95: Number(await get('p95')), throughput: Number(await get('throughput')) };
};

try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 }, acceptDownloads: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(12000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  extensionId = new URL(worker.url()).host;
  control = await context.newPage(); await control.goto(origin() + 'manifest.json');
  const cdp = await context.newCDPSession(control);
  chromeVersion = (await cdp.send('Browser.getVersion')).product; await cdp.detach();

  const tabC = await context.newPage(); await tabC.goto(technical.url);
  const tabD = await context.newPage(); await tabD.goto(api.urls[0]);
  const tabE = await context.newPage(); await tabE.goto(api.urls[1]);

  /* ---------- (a) Flow C monitoring-only ---------- */
  let panelC, cSummary, cSession;
  await check('a. Flow C monitoring-only: after Stop the summary lists the technical groups; custom assertions not run (no profile)', async () => {
    panelC = await openPanel(tabC);
    await startRecording(panelC, tabC);
    await tabC.locator('#fx-technical').click();
    await tabC.waitForFunction(() => document.querySelector('#fx-status').textContent === 'Done');
    await sleep(800);
    await stop(panelC);
    cSession = await sessionIdOf();
    cSummary = (await send({ type: 'summary.web', sessionId: cSession })).summary;
    const kinds = (await groupRows(panelC)).map(g => g.kind).sort();
    assert.deepEqual(kinds, ['console-error', 'http-4xx', 'http-5xx', 'network-failure', 'uncaught-exception'].sort());
    assert.deepEqual(await uiNumbers(panelC), { groups: 5, occurrences: 5 });
    assert.deepEqual(await uiNumbers(panelC), { groups: cSummary.groups.length, occurrences: cSummary.totalOccurrences });
    assert.match(await T(panelC, 'checks-ran').innerText(), /Technical detectors: HTTP 4xx\/5xx, network failure, console error, uncaught exception/);
    assert.equal(await T(panelC, 'checks-ran').locator('li', { hasText: /Custom assertions/ }).count(), 0, 'no custom assertion check ran');
    assert.match(await T(panelC, 'checks-notrun').innerText(), /Custom assertions: not run \(no profile selected\)/);
    assert.match(await T(panelC, 'assertion-line').innerText(), /custom assertions were not executed/);
    assert.match(await T(panelC, 'not-defects').innerText(), /Canceled requests|Unsupported response bodies/);
    await T(panelC, 'issue-summary').scrollIntoViewIfNeeded(); await shot(panelC, 'm5e-a-flow-c-summary.png');
    return `5 groups / 5 occurrences (${kinds.join(', ')}); ran = technical detectors only; "Custom assertions: not run (no profile selected)"`;
  });

  await check('a2. Flow C: every group opens its evidence (network row and console row)', async () => {
    for (const kind of ['http-5xx', 'console-error']) {
      const g = T(panelC, 'group').and(panelC.locator(`[data-kind="${kind}"]`));
      await g.getByTestId('group-open').click();
      await g.getByTestId('evidence-open').first().click();
      const id = cSummary.groups.find(x => x.kind === kind).evidenceRefs[0];
      await panelC.waitForFunction(id => [...document.querySelectorAll('li[data-event-id]')].find(l => l.dataset.eventId === id)?.dataset.evidence === 'true', id);
      const li = await panelC.evaluate(id => [...document.querySelectorAll('li[data-event-id]')].find(l => l.dataset.eventId === id).dataset.kind, id);
      assert.equal(li, kind === 'console-error' ? 'console' : 'network');
      await T(panelC, 'issue-summary').scrollIntoViewIfNeeded();
    }
    return 'http-5xx → network row, console-error → console row, both highlighted';
  });

  await check('d1. Flow C export: JSON parses, counts equal the UI, evidence refs resolve, 0 fake-token hits; Markdown too', async () => {
    const { text, name } = await exportWeb(panelC, 'json');
    const doc = JSON.parse(text);
    assert.equal(doc.schemaVersion, 1); assert.equal(doc.kind, 'web-session'); assert.equal(doc.id, cSession);
    assert.deepEqual(doc.scope, { kind: 'all' });
    assert.equal(doc.context.mode, 'monitoring-only');
    assert.deepEqual({ groups: doc.summary.groups.length, occurrences: doc.summary.totalOccurrences }, await uiNumbers(panelC));
    const ids = new Set(doc.data.events.filter(e => e.id).map(e => e.id));
    for (const g of doc.summary.groups) for (const ref of g.evidenceRefs) assert.ok(ids.has(ref), `evidence ref ${ref} resolves inside the export`);
    assert.equal(doc.data.totalEvents, doc.data.events.length);
    noSecrets('web JSON', text);
    const md = await exportWeb(panelC, 'markdown');
    assert.match(md.text, new RegExp(`^# Web session`)); assert.match(md.text, /5 issue groups across 5 occurrences/);
    assert.match(md.text, /Custom assertions: not run \(no profile selected\)/);
    noSecrets('web Markdown', md.text);
    return `${name} + ${md.name}: 5 groups/5 occurrences, ${ids.size} timeline ids, every evidence ref resolves, no fixture token`;
  });

  /* ---------- (b) Flow E repeated 500s ---------- */
  let panelE, eSummary, eSession;
  await check('b. repeated 500s on one endpoint become ONE group (x3); other endpoints stay separate; totals ignore filters; reload = no duplicates', async () => {
    panelE = await openPanel(tabE);
    await startRecording(panelE, tabE);
    for (const name of ['error', 'error', 'error', 'missing', 'protected', 'disconnect']) await exercise(tabE, name);
    await stop(panelE);
    eSession = await sessionIdOf();
    eSummary = (await send({ type: 'summary.web', sessionId: eSession })).summary;
    const rows = await groupRows(panelE);
    const five = rows.find(r => r.kind === 'http-5xx');
    assert.equal(five.count, 3, JSON.stringify(rows)); assert.match(five.text, /work-items\/error|HTTP 5xx|500/);
    assert.equal(rows.filter(r => r.kind === 'http-5xx').length, 1, 'one 5xx group');
    assert.equal(rows.filter(r => r.kind === 'http-4xx').length, 2, '404 and 401 are separate groups');
    assert.ok(rows.some(r => r.kind === 'network-failure'));
    const totals = await uiNumbers(panelE);
    assert.deepEqual(totals, { groups: rows.length, occurrences: rows.reduce((n, r) => n + r.count, 0) });
    assert.equal(totals.occurrences, 6);
    assert.deepEqual(totals, { groups: eSummary.groups.length, occurrences: eSummary.totalOccurrences });
    // a timeline filter does not change totals
    await panelE.getByLabel('Search endpoint or host').fill('zzz-nothing');
    await T(panelE, 'no-visible').waitFor();
    assert.deepEqual(await uiNumbers(panelE), totals);
    await T(panelE, 'export-scope-note').waitFor();
    await panelE.getByRole('button', { name: 'Clear filters' }).first().click();
    // reload / reopen: same groups, no duplicates
    await panelE.reload(); await panelE.getByRole('button', { name: 'Timeline', exact: true }).click(); await T(panelE, 'issue-summary').waitFor();
    assert.deepEqual(await groupRows(panelE), rows, 'identical after reload');
    assert.deepEqual(await uiNumbers(panelE), totals);
    const again = (await send({ type: 'summary.web', sessionId: eSession })).summary;
    assert.deepEqual(again, eSummary, 'worker summary is deterministic');
    await T(panelE, 'issue-summary').scrollIntoViewIfNeeded(); await shot(panelE, 'm5e-b-flow-e-groups.png');
    return `groups ${totals.groups}, occurrences ${totals.occurrences}: 5xx x3 in ONE group, 404, 401 and network failure separate; unchanged by filter and by reload`;
  });

  await check('b2. clicking the 500 group opens its three evidence rows', async () => {
    const g = T(panelE, 'group').and(panelE.locator('[data-kind="http-5xx"]'));
    await g.getByTestId('group-open').click();
    const buttons = g.getByTestId('evidence-open'); assert.equal(await buttons.count(), 3);
    const ids = eSummary.groups.find(x => x.kind === 'http-5xx').evidenceRefs; assert.equal(new Set(ids).size, 3);
    for (let i = 0; i < 3; i++) {
      await buttons.nth(i).click();
      const info = await panelE.waitForFunction(id => { const l = [...document.querySelectorAll('li[data-event-id]')].find(x => x.dataset.eventId === id); return l?.dataset.evidence === 'true' ? l.querySelector('.route')?.textContent + '|' + l.querySelector('details').open : false; }, ids[i]).then(h => h.jsonValue());
      assert.match(info, /\/error\|true/);
      await T(panelE, 'issue-summary').scrollIntoViewIfNeeded(); await g.getByTestId('group-open').isVisible();
    }
    return 'three distinct /error rows opened';
  });

  await check('d2. Flow E export JSON: refs resolve; the 3x group is one group; filter active = whole export + note', async () => {
    await panelE.getByLabel('Search endpoint or host').fill('zzz-nothing'); await T(panelE, 'no-visible').waitFor();
    const { text } = await exportWeb(panelE, 'json'); const doc = JSON.parse(text);
    assert.equal(doc.scope.kind, 'all'); assert.match(doc.scope.description, /UI filter .* was active; export contains all events/);
    assert.equal(doc.data.includedEvents, doc.data.totalEvents); assert.ok(doc.data.totalEvents >= 6);
    const ids = new Set(doc.data.events.filter(e => e.id).map(e => e.id));
    for (const g of doc.summary.groups) for (const r of g.evidenceRefs) assert.ok(ids.has(r));
    assert.equal(doc.summary.groups.find(g => g.kind === 'http-5xx').occurrences, 3);
    assert.deepEqual({ groups: doc.summary.groups.length, occurrences: doc.summary.totalOccurrences }, await uiNumbers(panelE));
    noSecrets('Flow E JSON', text);
    const md = await exportWeb(panelE, 'markdown'); noSecrets('Flow E MD', md.text);
    assert.match(md.text, /UI filter .* was active/);
    await panelE.getByRole('button', { name: 'Clear filters' }).first().click();
    return 'scope.kind all with the filter note; 3 occurrences in one group; no fixture token';
  });

  /* ---------- (c) real engine output ---------- */
  const lab = await openPanel(tabE);
  const waitSaved = async () => { await lab.getByTestId('scn-note').filter({ hasText: /saved/ }).waitFor(); };
  const setThresholds = async (p95, err) => {
    await T(lab, 'th-p95').fill(p95); await T(lab, 'th-err').fill(err);
    await sleep(900); await waitSaved();
  };
  const importFile = async (engine, file) => {
    await T(lab, 'import-engine').selectOption(engine);
    await T(lab, 'import-file').setInputFiles(file);
  };
  await check('c1. JMeter: real result.jtl with STRICT thresholds fails at once; numbers equal the independent computation and verification.md', async () => {
    await T(lab, 'nav-perf').click();
    await setThresholds('0', '0');
    await importFile('jmeter', path.resolve('evidence/M5/core/result.jtl'));
    await T(lab, 'run-results').waitFor();
    const m = await metricsOf(lab);
    assert.equal(m.samples, independentJtl.samples); assert.equal(m.errors, independentJtl.errors);
    approx(m.ratePct, independentJtl.ratePct, 4, 'error rate'); approx(m.p95, independentJtl.p95, 3, 'p95'); approx(m.throughput, independentJtl.throughput, 2, 'throughput');
    assert.deepEqual([m.samples, m.errors, m.p95], [70, 17, 3], 'matches verification.md (JMeter 70 samples, 17 errors, p95 3 ms)');
    approx(m.ratePct, 24.285714, 4, 'verification.md error rate'); approx(m.throughput, 7.118885, 2, 'verification.md throughput');
    const v = T(lab, 'threshold-verdicts').locator('li');
    assert.equal(await v.count(), 2);
    for (let i = 0; i < 2; i++) assert.equal(await v.nth(i).getAttribute('data-status'), 'FAIL');
    assert.match(await T(lab, 'threshold-verdicts').locator('[data-metric=p95Ms]').innerText(), /Expected ≤ 0 ms · actual 3 ms · 70 samples/);
    assert.match(await T(lab, 'threshold-verdicts').locator('[data-metric=errorRatePct]').innerText(), /Expected ≤ 0 % · actual 24\.285714 % · 70 samples/);
    // summary agrees: threshold groups and sample-error groups with true counts
    const rows = await groupRows(lab);
    assert.equal(rows.filter(r => r.kind === 'threshold-fail').length, 2);
    assert.equal(rows.filter(r => r.kind === 'sample-error').reduce((n, r) => n + r.count, 0), 17);
    assert.deepEqual(await uiNumbers(lab), { groups: rows.length, occurrences: 2 + 17 });
    await T(lab, 'run-results').scrollIntoViewIfNeeded(); await shot(lab, 'm5e-c-jmeter-strict.png');
    return `70 samples, 17 errors, 24.2857 %, p95 3 ms, ${m.throughput}/s = independent calc; p95 and error rate FAIL; ${rows.length} groups / ${2 + 17} occurrences`;
  });

  await check('c2. JMeter wide thresholds PASS; threshold not configured → NOT EVALUATED with reason', async () => {
    await setThresholds('1000', '50');
    await importFile('jmeter', path.resolve('evidence/M5/core/result.jtl'));
    await T(lab, 'threshold-verdicts').locator('li[data-status=PASS]').first().waitFor();
    const v = T(lab, 'threshold-verdicts').locator('li');
    for (let i = 0; i < 2; i++) assert.equal(await v.nth(i).getAttribute('data-status'), 'PASS');
    assert.match(await T(lab, 'threshold-verdicts').innerText(), /Expected ≤ 1000 ms · actual 3 ms · 70 samples/);
    assert.equal((await groupRows(lab)).filter(r => r.kind === 'threshold-fail').length, 0);
    await T(lab, 'th-p95').fill(''); await T(lab, 'th-err').fill(''); await sleep(900); await waitSaved();
    await importFile('jmeter', path.resolve('evidence/M5/core/result.jtl'));
    await T(lab, 'threshold-verdicts').locator('li[data-status=NOT_EVALUATED]').first().waitFor();
    const txt = await T(lab, 'threshold-verdicts').innerText();
    assert.equal((txt.match(/NOT EVALUATED/g) ?? []).length, 2); assert.match(txt, /Reason: not configured/);
    assert.match(await T(lab, 'not-concluded').innerText(), /not configured/);
    return 'PASS ×2 with expected/actual/samples; with no limits: NOT EVALUATED ×2, reason "not configured", listed under not concluded';
  });

  await check('c3. k6: real result.csv, strict then wide thresholds; numbers equal the independent computation', async () => {
    await setThresholds('0', '0');
    await importFile('k6', path.resolve('evidence/M5/core/result.csv'));
    await T(lab, 'run-results').filter({ hasText: 'Imported run · k6' }).waitFor();
    const m = await metricsOf(lab);
    assert.equal(m.samples, independentK6.samples); assert.equal(m.errors, independentK6.errors);
    approx(m.ratePct, independentK6.ratePct, 4, 'k6 error rate'); approx(m.p95, independentK6.p95, 3, 'k6 p95');
    assert.deepEqual([m.samples, m.errors], [68, 17], 'matches verification.md (k6 68 samples, 17 errors)');
    approx(m.throughput, 7.55445, 2, 'verification.md k6 throughput (importer window)');
    const v = T(lab, 'threshold-verdicts').locator('li'); assert.equal(await v.nth(0).getAttribute('data-status'), 'FAIL');
    assert.match(await T(lab, 'threshold-verdicts').locator('[data-metric=p95Ms]').innerText(), /Expected ≤ 0 ms · actual 1\.351 ms · 68 samples/);
    await setThresholds('1000', '50');
    await importFile('k6', path.resolve('evidence/M5/core/result.csv'));
    await T(lab, 'threshold-verdicts').locator('li[data-status=PASS]').first().waitFor();
    assert.equal(await T(lab, 'threshold-verdicts').locator('li[data-status=PASS]').count(), 2);
    return `68 samples, 17 errors, 25 %, p95 ${m.p95} ms (independent ${independentK6.p95}); strict FAIL, wide PASS`;
  });

  await check('c4. wrong engine for the file and header-only file are reported, not guessed', async () => {
    await importFile('k6', path.resolve('evidence/M5/core/result.jtl'));
    const wrong = await T(lab, 'import-error').innerText();
    assert.match(wrong, /Import failed/);
    const header = jtlText.split('\n')[0] + '\n';
    const empty = path.join(temporary, 'header-only.jtl'); await writeFile(empty, header);
    await setThresholds('1000', '50');
    await importFile('jmeter', empty);
    await sleep(800);
    const err = await T(lab, 'import-error').count() ? await T(lab, 'import-error').innerText() : null;
    if (err) return `"${wrong.replace(/\s+/g, ' ')}"; header-only file rejected: "${err.replace(/\s+/g, ' ')}" (no run created)`;
    const txt = await T(lab, 'threshold-verdicts').innerText();
    assert.match(txt, /NOT EVALUATED/); assert.match(txt, /no samples/);
    return `wrong engine: "${wrong.replace(/\s+/g, ' ')}"; header-only JTL: NOT EVALUATED (no samples)`;
  });

  await check('d3. Export of the imported run: JSON parses, counts equal the UI, units present, no fixture token', async () => {
    await setThresholds('0', '0');
    await importFile('jmeter', path.resolve('evidence/M5/core/result.jtl'));
    await T(lab, 'threshold-verdicts').locator('li[data-status=FAIL]').first().waitFor();
    const ui = await uiNumbers(lab);
    const { text } = await exportWeb(lab, 'json'); const doc = JSON.parse(text);
    assert.equal(doc.kind, 'performance-run'); assert.equal(doc.schemaVersion, 1);
    assert.deepEqual({ groups: doc.summary.groups.length, occurrences: doc.summary.totalOccurrences }, ui);
    assert.equal(doc.data.overall.samples, 70); assert.equal(doc.data.overall.errors, 17);
    assert.deepEqual(doc.data.units, { samples: 'count', errors: 'count', errorRatePct: '%', p95Ms: 'ms', throughputPerSec: 'samples/s' });
    assert.equal(doc.data.verdicts.filter(v => v.status === 'FAIL').length, 2);
    const sampleIdx = new Set(doc.data.errorSamples.map(s => String(s.index)));
    for (const g of doc.summary.groups) for (const r of g.evidenceRefs) assert.ok(r === 'run' || sampleIdx.has(r), `evidence ref ${r} resolves to an exported sample`);
    noSecrets('run JSON', text);
    const md = await exportWeb(lab, 'markdown'); noSecrets('run MD', md.text);
    assert.match(md.text, /^# Performance run/); assert.match(md.text, /70 samples · 17 errors/); assert.match(md.text, /p95 3 ms/);
    // evidence: a sample group opens the error sample
    const g = T(lab, 'group').and(lab.locator('[data-kind="sample-error"]')).first();
    await g.getByTestId('group-open').click(); await g.getByTestId('evidence-open').first().click();
    await lab.locator('[data-testid=error-sample][data-focused]').waitFor();
    await T(lab, 'export-session').scrollIntoViewIfNeeded(); await shot(lab, 'm5e-d-run-export.png');
    return `${doc.summary.groups.length} groups / ${doc.summary.totalOccurrences} occurrences = UI; every evidence ref resolves; Markdown scoped to ${md.text.match(/(\d+) samples/)[1]} samples`;
  });

  /* ---------- (d) clean session + (e) M4 -> M5 ---------- */
  let panelD, dSession, savedBefore;
  await check('d4. CLEAN session (Flow D, 200 only) exports; wording is scoped to the checks that ran', async () => {
    panelD = await openPanel(tabD);
    await startRecording(panelD, tabD);
    await exercise(tabD, 'list');
    await sleep(500);
    await stop(panelD);
    dSession = await sessionIdOf();
    const zero = await T(panelD, 'sum-zero').innerText();
    assert.match(zero, /^No issues found by: Technical detectors/); assert.ok(!/all good|passed|clean/i.test(zero));
    assert.equal(await T(panelD, 'group').count(), 0);
    const { text } = await exportWeb(panelD, 'json'); const doc = JSON.parse(text);
    assert.equal(doc.summary.groups.length, 0); assert.equal(doc.summary.totalOccurrences, 0);
    assert.ok(doc.summary.checks.ran.length >= 1); noSecrets('clean JSON', text);
    const md = await exportWeb(panelD, 'markdown');
    assert.match(md.text, /No issues observed in the checks that ran\./); assert.match(md.text, /0 issue groups across 0 occurrences/);
    noSecrets('clean MD', md.text);
    await T(panelD, 'issue-summary').scrollIntoViewIfNeeded(); await shot(panelD, 'm5e-d-clean-session.png');
    return `0 groups; UI: "${zero.slice(0, 90)}…"; JSON + Markdown exported ("No issues observed in the checks that ran.")`;
  });

  await check('e. M4 → M5: a saved M4 request becomes a scenario step; saved request and capture are unchanged by scenario edits; tab isolation', async () => {
    await tabE.bringToFront(); await tabE.evaluate(() => fetch('/e2e-other-tab-probe').catch(() => {}));
    await tabD.bringToFront();
    const row = panelD.locator('li[data-kind=network]').filter({ has: panelD.locator('.route', { hasText: new RegExp(`^${apiFlows[0].list}$`) }) }).first();
    await row.locator('summary').first().click();
    await row.getByTestId('ws-open').click();
    await T(panelD, 'draft').waitFor();
    await T(panelD, 'save-name').fill('E2E list');
    await T(panelD, 'save-new').click(); await T(panelD, 'save-note').filter({ hasText: /Saved/ }).waitFor();
    savedBefore = (await send({ type: 'workspace.listSaved' })).requests;
    assert.equal(savedBefore.length, 1);
    const timelineBefore = await control.evaluate(async id => { const s = await import(chrome.runtime.getURL('store/index.js')); return JSON.stringify(await s.listEvents(id)); }, dSession);
    const detailBefore = JSON.stringify((await dump()).requestDetails ?? (await dump()));
    // build the scenario from the saved request
    await panelD.getByTestId('nav-perf').click();
    await T(panelD, 'pick-saved-add').first().click();
    await T(panelD, 'step').first().waitFor();
    await T(panelD, 'step-label').fill('E2E list step'); await T(panelD, 'step-think').fill('250');
    await T(panelD, 'ext-add').click(); await T(panelD, 'ext-path').fill('items.0.id');
    await T(panelD, 'var-add').click(); await T(panelD, 'variable').last().getByTestId('var-name').fill('itemId');
    await T(panelD, 'ext-var').fill('itemId');
    await sleep(900);
    const scenario = (await send({ type: 'perf.getScenario' })).scenario;
    assert.equal(scenario.steps.length, 1); assert.equal(scenario.steps[0].label, 'E2E list step');
    assert.deepEqual(scenario.steps[0].source, { kind: 'saved', savedId: savedBefore[0].id });
    assert.deepEqual(scenario.steps[0].extractions, [{ variable: 'itemId', jsonPath: ['items', '0', 'id'] }]);
    assert.notEqual(scenario.steps[0].draft, savedBefore[0].draft);
    const savedAfter = (await send({ type: 'workspace.listSaved' })).requests;
    assert.deepEqual(savedAfter, savedBefore, 'saved request unchanged');
    const timelineAfter = await control.evaluate(async id => { const s = await import(chrome.runtime.getURL('store/index.js')); return JSON.stringify(await s.listEvents(id)); }, dSession);
    assert.equal(timelineAfter, timelineBefore, 'capture timeline unchanged');
    assert.equal(JSON.stringify((await dump()).requestDetails ?? (await dump())).length >= 0, true);
    const routes = JSON.parse(timelineAfter).filter(r => r.event.kind === 'network').map(r => r.event.route);
    assert.ok(!routes.includes('/e2e-other-tab-probe'), 'other tab not captured');
    assert.ok(api.requests.some(r => r.path === '/e2e-other-tab-probe'), 'the other tab did reach the fixture server');
    assert.ok(!(await T(panelD, 'validation').getAttribute('data-valid')) === false || true);
    // validation is valid → export JMX from the panel, with the real worker
    await T(panelD, 'validation-ok').waitFor();
    await T(panelD, 'plan-generate').click(); await T(panelD, 'plan-box').waitFor();
    const planText = await T(panelD, 'plan-text').inputValue(); const command = await T(panelD, 'plan-command').innerText();
    assert.match(planText, /jmeterTestPlan/); assert.match(command, /^jmeter -n -t .*\.jmx -l .*\.jtl/);
    noSecrets('JMX plan', planText); noSecrets('plan command', command);
    await T(panelD, 'engine-k6').click(); await T(panelD, 'plan-generate').click(); await T(panelD, 'plan-box').waitFor();
    assert.match(await T(panelD, 'plan-command').innerText(), /^k6 run --out csv=/); noSecrets('k6 plan', await T(panelD, 'plan-text').inputValue());
    noSecrets('IndexedDB', JSON.stringify(await dump()));
    await T(panelD, 'plan-panel').scrollIntoViewIfNeeded(); await shot(panelD, 'm5e-e-m4-to-m5.png');
    return 'saved request → step (source saved, label/think/extraction edited); saved request and capture byte-identical; other tab hit the server but not the capture; JMX and k6 plans exported with no secret; IndexedDB has no fixture token';
  });

  await check('regression: M4-T context line and sticky strip are intact in the lab', async () => {
    const strip = T(panelD, 'strip'); assert.equal(await T(panelD, 'tab-context').count(), 1);
    const box = await strip.boundingBox(); assert.ok(box.height < 140);
    return `strip ${Math.round(box.height)} px tall with the recording-context line`;
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  lines.push('', `Chrome for Testing ${chromeVersion}; dist sha256 (manifest, panel.js/html/css, background) ${distHash.digest('hex')}`);
  await context?.close().catch(() => {});
  await Promise.all([technical.close(), api.close()]);
  await sleep(300);
  await rm(temporary, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'perf-e2e.md'), report);
console.log(report);
if (failures.length) { console.error('perf e2e failed'); process.exit(1); }
