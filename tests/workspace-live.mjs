import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';
import { compareResponses, draftFromDetail, toCurl, toPostmanCollection } from '../dist/workspace/index.js';

const evidence = 'evidence/M4/core';
const temporary = await mkdtemp(path.join(tmpdir(), 'qaw-workspace-'));
const extension = path.join(temporary, 'extension');
const profile = path.join(temporary, 'profile');
const fixture = await apiFixture({ ports: [0, 0] });
const out = { flows: [], permissions: '', chrome: '', secretScan: null };
let context;
let control;
let extensionId;

async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', executablePath: chromium.executablePath(),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  assert.equal(id, extensionId ?? id);
  extensionId = id;
  control = await context.newPage();
  await control.goto(new URL('/manifest.json', worker.url()).href);
  const cdp = await context.newCDPSession(control);
  out.chrome = (await cdp.send('Browser.getVersion')).product;
  await cdp.detach();
}

async function invoke(payload) {
  const reply = await control.evaluate(message => chrome.runtime.sendMessage(message), payload);
  assert.equal(reply?.ok, true, reply?.error);
  return reply;
}

async function invokeSend(draft, options = {}) {
  return (await invoke({ type: 'workspace.send', draft, ...options })).result;
}

async function tabId(page) {
  const id = await control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, page.url());
  assert.ok(id);
  return id;
}

async function clickFixture(page, name) {
  await page.locator('[data-case="' + name + '"]').click();
  await page.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
}

async function waitForCapture(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { events } = await invoke({ type: 'capture.snapshot' });
    if (predicate(events)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('Capture did not reach the expected state');
}

async function readDatabase() {
  return control.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('qa-workbench');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const names = [...database.objectStoreNames];
      const tx = database.transaction(names);
      const stores = await Promise.all(names.map(name => new Promise((resolve, reject) => {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => resolve([name, request.result]);
        request.onerror = () => reject(request.error);
      })));
      return Object.fromEntries(stores);
    } finally { database.close(); }
  });
}

const plainDraft = url => ({ method: 'GET', url, query: [], headers: [], body: null });
const detailFor = async id => (await invoke({ type: 'workspace.getDetail', eventId: id })).detail;
const urlFor = (index, route) => new URL(route, fixture.urls[index]).href;
function scan(value) {
  const serial = JSON.stringify(value);
  for (const token of Object.values(fixtureSecrets)) assert.ok(!serial.includes(token), 'Fixture secret in sanitized output');
}

try {
  await cp(path.resolve('dist'), extension, { recursive: true });
  await launch();
  const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal((await invoke({ type: 'workspace.originInfo', url: fixture.urls[0] })).info.granted, false);
  const denied = await invokeSend(plainDraft(urlFor(0, apiFlows[0].list)));
  assert.equal(denied.kind, 'blocked');
  assert.equal(denied.reason, 'permission');
  assert.equal(fixture.requests.length, 0);
  await context.close();

  // Chrome's host-permission dialog is outside Playwright's page surface.
  // Grant only the two fixture hosts in this temporary unpacked manifest. The real worker still
  // checks chrome.permissions.contains, and the production manifest was already tested above.
  manifest.host_permissions = apiFlows.map(flow => 'http://' + flow.host + '/*');
  await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
  await launch();
  out.permissions = 'Production manifest denied Send with zero server traffic. The temporary unpacked manifest then granted the two loopback hosts so Chrome permissions.contains could be exercised without a native prompt.';
  assert.match(out.chrome, /^Chrome\/159\.0\.8154\.6$/);

  const pages = await Promise.all(fixture.urls.map(async url => {
    const page = await context.newPage();
    await page.goto(url);
    return page;
  }));
  const exports = [];
  const saved = [];
  let previous;
  for (const [index, flow] of apiFlows.entries()) {
    const page = pages[index];
    const excluded = pages[1 - index];
    const offset = fixture.requests.length;
    assert.equal((await invoke({ type: 'workspace.originInfo', url: fixture.urls[index] })).info.granted, true);
    await invoke({ type: 'capture.start', tabId: await tabId(page) });
    if (previous) assert.equal(await detailFor(previous), null, 'new Start removed prior detail');
    await page.reload();
    await excluded.evaluate(async () => { await fetch('/excluded-tab-fixture'); });
    for (const action of ['list', 'protected', 'missing', 'error', 'disconnect', 'write', 'form', 'text', 'large']) {
      await clickFixture(page, action);
    }
    await waitForCapture(events => events.filter(event => event.resourceType === 'Fetch').length === 9);
    const { events } = await invoke({ type: 'capture.stop' });
    const network = events.filter(event => event.kind === 'network');
    const documentRequest = network.find(event => event.resourceType === 'Document');
    assert.ok(documentRequest);
    assert.equal(await detailFor(documentRequest.id), null);
    assert.ok(!network.some(event => event.route === '/excluded-tab-fixture'));
    const fetches = network.filter(event => event.resourceType === 'Fetch');
    assert.equal(fetches.length, 9);

    const fixtureRows = fixture.requests.slice(offset);
    assert.equal(fixtureRows.filter(row => row.path === '/excluded-tab-fixture').length, 1);
    const details = new Map();
    for (const event of fetches) {
      assert.equal(event.version, 3);
      const detail = await detailFor(event.id);
      details.set(event.method + ' ' + event.route, detail);
      const matches = fixtureRows.filter(row => row.path === event.route && row.method === event.method && row.host === event.host);
      assert.equal(matches.length, 1, event.route);
      const row = matches[0];
      assert.equal(detail.eventId, event.id);
      assert.equal(detail.sessionId, event.sessionId);
      assert.equal(detail.url.value, urlFor(index, row.path));
      assert.equal(detail.method, row.method);
      assert.equal(detail.response.status, row.status);
      if (row.path === flow.list && row.method === 'GET') {
        assert.deepEqual(row.query, [['limit', '1'], ['token', fixtureSecrets.query]]);
        assert.equal(row.headers['x-api-key'], fixtureSecrets.header);
        assert.equal(detail.query.status, 'redacted');
        assert.deepEqual(detail.query.value, [{ name: 'limit', value: '1' }, { name: 'token', value: '{{redacted:token}}' }]);
        assert.equal(detail.headers.value.find(field => field.name.toLowerCase() === 'x-fixture-run').value, 'list');
        assert.equal(detail.headers.value.find(field => field.name.toLowerCase() === 'x-api-key').value, '{{redacted:x-api-key}}');
        assert.equal(detail.response.headers.value.find(field => field.name.toLowerCase() === 'x-session-token').value, '{{redacted:x-session-token}}');
        assert.equal(row.responseHeaders['x-session-token'], fixtureSecrets.header);
        assert.equal(JSON.parse(row.responseBody).apiToken, fixtureSecrets.response);
        assert.equal(JSON.parse(detail.response.body.value.text).apiToken, '{{redacted:apitoken}}');
        assert.equal(JSON.parse(detail.response.body.value.text)[flow.collection].length, 1);
      }
      if (row.path === flow.write && row.method === 'POST') {
        assert.deepEqual(JSON.parse(row.body), { [flow.input]: 'Fixture entry', apiToken: fixtureSecrets.request });
        assert.deepEqual(JSON.parse(detail.body.value.text), { [flow.input]: 'Fixture entry', apiToken: '{{redacted:apitoken}}' });
      }
      if (row.path.endsWith('/form')) {
        assert.equal(new URLSearchParams(row.body).get('token'), fixtureSecrets.request);
        assert.equal(detail.body.value.format, 'form');
        assert.equal(new URLSearchParams(detail.body.value.text).get('token'), '{{redacted:token}}');
      }
      if (row.path.endsWith('/disconnect')) assert.equal(detail.response.body.status, 'unavailable');
      if (row.path.endsWith('/large')) assert.equal(detail.response.body.truncated, true);
    }

    const original = details.get('GET ' + flow.list);
    previous = original.eventId;
    const before = await readDatabase();
    scan(before);
    const draft = draftFromDetail(original);
    draft.query.find(row => row.name === 'limit').value = '2';
    const logStart = fixture.requests.length;
    assert.equal((await invokeSend(draft)).reason, 'validation');
    assert.equal(fixture.requests.length, logStart);
    const replay = await invokeSend(draft, { replacements: { token: fixtureSecrets.replay, 'x-api-key': fixtureSecrets.replay } });
    assert.equal(replay.kind, 'success', JSON.stringify(replay));
    assert.equal(replay.response.status, 200);
    assert.equal(JSON.parse(replay.response.body.value.text)[flow.collection].length, 2);
    assert.equal(fixture.requests.length, logStart + 1);
    const row = fixture.requests.at(-1);
    assert.deepEqual(row.query, [['limit', '2'], ['token', fixtureSecrets.replay]]);
    assert.equal(row.headers['x-api-key'], fixtureSecrets.replay);
    assert.equal(row.headers.cookie, undefined);
    const comparison = compareResponses(original.response, replay.response);
    assert.ok(comparison.json.some(item => item.kind === 'added' && item.path.join('.') === flow.collection + '.1'));
    assert.ok(comparison.json.some(item => item.kind === 'not-comparable' && item.path.join('.') === 'apiToken'));
    assert.deepEqual(Object.fromEntries(replay.response.headers.value.map(({ name, value }) => [name, value]))
      ['access-control-allow-origin'], flow.cors ? '*' : undefined);
    assert.equal(JSON.stringify(await readDatabase()), JSON.stringify(before), 'editing and Send did not touch captured data');

    const sendStates = [];
    for (const [route, status] of [['protected', 401], ['missing', 404], ['error', 500]]) {
      const logAt = fixture.requests.length;
      const result = await invokeSend(plainDraft(urlFor(index, flow.root + '/' + route)));
      assert.equal(result.kind, 'success');
      assert.equal(result.response.status, status);
      if (status === 401) assert.match(result.hint, /authentication/);
      assert.equal(fixture.requests.length, logAt + 1);
      assert.equal(fixture.requests.at(-1).status, status);
      sendStates.push(status);
    }
    const logAt = fixture.requests.length;
    const mutation = draftFromDetail(details.get('POST ' + flow.write));
    const filled = { replacements: { 'x-api-key': fixtureSecrets.replay, apitoken: fixtureSecrets.replay } };
    assert.equal((await invokeSend(mutation, filled)).reason, 'confirmation');
    assert.equal(fixture.requests.length, logAt);
    const posted = await invokeSend(mutation, { ...filled, confirmed: true });
    assert.equal(posted.kind, 'success');
    assert.equal(posted.response.status, 201);
    assert.equal(JSON.parse(posted.response.body.value.text).total, 5);
    assert.equal(fixture.requests.length, logAt + 1);
    const failed = await invokeSend({ ...plainDraft(urlFor(index, flow.root + '/disconnect')), method: 'POST', body: 'fixture' },
      { confirmed: true });
    assert.equal(failed.kind, 'network-error');
    assert.match(failed.message, /DNS.*connection.*TLS.*CORS or preflight/);
    assert.equal(fixture.requests.length, logAt + 2);
    sendStates.push('network-error');

    const request = (await invoke({ type: 'workspace.createSaved', name: flow.name, draft })).request;
    assert.deepEqual((await invoke({ type: 'workspace.getSaved', id: request.id })).request, request);
    assert.equal(request.draft.query.find(pair => pair.name === 'token').value, '{{redacted:token}}');
    saved.push(request);
    exports.push(toCurl(request.draft), toPostmanCollection([request.draft], flow.name));
    scan([replay, comparison, posted, await readDatabase(), exports]);
    out.flows.push({ flow: flow.name, apiCors: flow.cors, matchedFetches: fetches.length, isolatedTab: true,
      editedGetServerCount: 1, editedGetResultCount: 2, sendStates, confirmedPostServerCount: 1,
      unconfirmedPostServerCount: 0, networkFailureServerCount: 1, originalStoreByteIdentical: true,
      captured: original, compared: comparison });
  }

  await context.close();
  await launch();
  assert.equal((await detailFor(previous)).eventId, previous);
  const sorted = rows => rows.sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(sorted((await invoke({ type: 'workspace.listSaved' })).requests), sorted(saved));
  const sessionId = (await detailFor(previous)).sessionId;
  await invoke({ type: 'session.clear', sessionId });
  assert.equal(await detailFor(previous), null);
  assert.deepEqual(sorted((await invoke({ type: 'workspace.listSaved' })).requests), saved);
  scan([await readDatabase(), exports]);
  for (const token of Object.values(fixtureSecrets)) {
    assert.ok(JSON.stringify(fixture.requests).includes(token), 'Secret scan positive control missing');
  }
  out.savedAfterExtensionReloadAndClear = saved.length;
  out.secretScan = { indexedDB: 0, exports: 0, positiveControl: 'All fixture tokens present in the raw server log' };
  out.result = 'PASS';
  scan(out);
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, 'workspace-live.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(out.chrome + ' M4 Workspace live PASS on both fixture APIs');
} finally {
  await context?.close();
  await fixture.close();
  assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
  await rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}
