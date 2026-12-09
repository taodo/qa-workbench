import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { renameStep } from '../dist/perf/index.js';
import { runEngines } from '../scripts/perf-smoke.mjs';

const evidence = path.resolve('evidence/M5/core');
await mkdir(evidence, { recursive: true });
const temporary = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-perf-'));
const ports = [Number(process.env.QAW_FIXTURE_PORT_D ?? 4713), Number(process.env.QAW_FIXTURE_PORT_E ?? 4714)];
const fixture = await apiFixture({ ports, ipv4Only: true });
const extension = path.resolve('dist');
let browser;
const noTokens = value => {
  const text = JSON.stringify(value);
  for (const token of Object.values(fixtureSecrets)) assert.ok(!text.includes(token), 'Found a raw fixture token.');
};
try {
  browser = await chromium.launchPersistentContext(temporary, { channel: 'chromium',
    executablePath: chromium.executablePath(), args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
  const control = await browser.newPage();
  await control.goto(new URL('/manifest.json', worker.url()).href);
  const cdp = await browser.newCDPSession(control);
  const chrome = (await cdp.send('Browser.getVersion')).product;
  await cdp.detach();
  const call = async message => {
    const reply = await control.evaluate(message => window.chrome.runtime.sendMessage(message), message);
    assert.equal(reply?.ok, true, reply?.error);
    return reply;
  };
  const dbSnapshot = () => control.evaluate(async () => {
    const store = await import(window.chrome.runtime.getURL('store/index.js'));
    const session = await store.getCurrentSession();
    const timeline = await store.listEvents(session.sessionId);
    const detail = await Promise.all(timeline.filter(row => row.event.kind === 'network').map(row => store.getRequestDetail(row.event.id)));
    return JSON.stringify({ session, timeline, detail, saved: await store.listSavedRequests() });
  });
  const pages = await Promise.all(fixture.urls.map(async url => {
    const page = await browser.newPage();
    await page.goto(url);
    return page;
  }));
  const sources = [];
  const verification = [];
  for (const [index, page] of pages.entries()) {
    const tabId = await control.evaluate(async url =>
      (await window.chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, page.url());
    assert.ok(tabId);
    await call({ type: 'capture.start', tabId });
    await page.reload();
    const other = pages[1 - index];
    await other.evaluate(async () => { await fetch('/m5-excluded-tab'); });
    for (const action of ['list', 'write', 'error']) {
      await page.locator('[data-case="' + action + '"]').click();
      await page.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
    }
    let captured;
    await control.waitForFunction(async () =>
      (await window.chrome.runtime.sendMessage({ type: 'capture.snapshot' })).events
        .filter(event => event.resourceType === 'Fetch').length === 3);
    ({ events: captured } = await call({ type: 'capture.stop' }));
    assert.ok(!captured.some(event => event.route === '/m5-excluded-tab'));
    assert.ok(fixture.requests.some(request => request.path === '/m5-excluded-tab'));
    const sessionId = captured[0].sessionId;
    const [list, post, error] = ['list', 'write', 'error'].map(action => {
      const route = action === 'error' ? apiFlows[index].root + '/error' : apiFlows[index][action];
      const method = action === 'write' ? 'POST' : 'GET';
      return captured.find(event => event.route === route && event.method === method).id;
    });
    const detail = (await call({ type: 'workspace.getDetail', eventId: list })).detail;
    const draft = await control.evaluate(async detail => {
      const { draftFromDetail } = await import(window.chrome.runtime.getURL('workspace/index.js'));
      return draftFromDetail(detail);
    }, detail);
    const { request } = await call({ type: 'workspace.createSaved', name: 'Flow ' + ['D', 'E'][index] + ' list', draft });
    const before = await dbSnapshot();
    const { scenario } = await call({ type: 'perf.buildScenario', name: 'Fixture scenario',
      requests: [{ kind: 'saved', id: request.id }, { kind: 'captured', id: post }, { kind: 'captured', id: error }] });
    assert.deepEqual(scenario.steps.map(step => step.source.kind), ['saved', 'captured', 'captured']);
    assert.ok(scenario.variables.some(variable => variable.name === 'token' && variable.secret));
    assert.ok(scenario.steps.every(step => step.draft.url.startsWith('/')));
    const edited = renameStep(scenario, scenario.steps[0].id, 'Renamed list');
    edited.steps[0].draft.query.find(row => row.name === 'limit').value = '2';
    await call({ type: 'perf.saveScenario', scenario: edited });
    const loaded = (await call({ type: 'perf.getScenario', id: edited.id })).scenario;
    assert.equal(loaded.steps[0].label, 'Renamed list');
    assert.deepEqual(loaded.steps[0].draft.query, edited.steps[0].draft.query);
    assert.equal(await dbSnapshot(), before);
    const { summary } = await call({ type: 'summary.web', sessionId });
    assert.equal(summary.groups.find(group => group.kind === 'http-5xx')?.occurrences, 1);
    const exported = (await call({ type: 'export.document', kind: 'web-session', id: sessionId, format: 'json' })).file;
    assert.deepEqual(JSON.parse(exported.text).summary, summary);
    noTokens([before, scenario, loaded, summary, exported]);
    sources.push(scenario);
    verification.push({ flow: ['D', 'E'][index], capturedFetches: 3, excludedTabRequestReachedServer: true,
      excludedTabCaptured: false, sourcesByteIdentical: true, scenarioSavedAndReloaded: true, summaryExportMatched: true });
  }
  const scenario = sources[0];
  const flowE = sources[1];
  scenario.name = 'Flow D and E smoke';
  scenario.steps = [scenario.steps[0], scenario.steps[1], flowE.steps[0], flowE.steps[2]];
  for (const step of scenario.steps.slice(2)) step.draft.url = flowE.baseUrl + step.draft.url;
  for (const step of scenario.steps) {
    // Runtime query credentials are omitted so the exact JTL/CSV can safely be retained.
    step.draft.query = step.draft.query.filter(row => row.name !== 'token');
    step.thinkTimeMs = 250;
  }
  scenario.variables = scenario.variables.filter(variable => variable.name !== 'token');
  scenario.variables.push({ name: 'firstId', secret: false }, { name: 'fixtureLabel', secret: false, defaultValue: 'Engine fixture' });
  scenario.steps[0].extractions.push({ variable: 'firstId', jsonPath: ['items', '0', 'id'] });
  scenario.steps[1].draft.body = scenario.steps[1].draft.body.replace('Fixture entry', '${fixtureLabel}');
  scenario.steps[2].draft.query.find(row => row.name === 'limit').value = '${firstId}';
  scenario.thresholds = { p95Ms: 1000, errorRatePct: 50 };
  await call({ type: 'perf.saveScenario', scenario });
  const { plan } = await call({ type: 'perf.exportPlan', scenario, engine: 'jmeter' });
  const xmlErrors = await control.evaluate(text => Array.from(new DOMParser().parseFromString(text, 'application/xml')
    .querySelectorAll('parsererror'), item => item.textContent), plan.content);
  assert.deepEqual(xmlErrors, []);
  noTokens([scenario, plan]);
  if (process.argv.includes('--engines')) {
    await runEngines({ scenario, evidence, fixture, call, noTokens });
  }
  await writeFile(path.join(evidence, 'chrome.json'), JSON.stringify({ chrome, verification,
    jmxParsedByBrowser: true, rawFixtureTokenHits: 0 }, null, 2) + '\n');
  console.log(chrome + ' M5 scenario isolation PASS');
} finally {
  await browser?.close();
  await fixture.close();
  assert.equal(path.dirname(path.resolve(temporary)), await realpath(tmpdir()));
  await rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}
