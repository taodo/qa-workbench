import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { apiFixture, apiFlows, fixtureSecrets } from '../fixtures/api.mjs';

// M4 end to end through the panel: real worker, real store, real capture, fixtures D and E. No stubs.
// Host permission: headless Chrome cannot show the native permission prompt, so (as in the core live test)
// a TEMPORARY COPY of the manifest gets host_permissions for the two loopback hosts. The production
// manifest is exercised first and must show the Authorize step with no traffic.
const evidence = 'evidence/M4/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M4 API Workspace end to end (real worker, fixtures D and E, panel at 360 px)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const temporary = await mkdtemp(path.join(tmpdir(), 'qaw-e2e-'));
const extension = path.join(temporary, 'extension');
const profile = path.join(temporary, 'profile');
const fixture = await apiFixture({ ports: [0, 0] });
const secrets = Object.values(fixtureSecrets);
let context, control, extensionId, chromeVersion = '';

async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(10000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  extensionId = new URL(worker.url()).host;
  await newControl(worker.url());
  const cdp = await context.newCDPSession(control);
  chromeVersion = (await cdp.send('Browser.getVersion')).product;
  await cdp.detach();
}
async function newControl(workerUrl) {
  control = await context.newPage();
  await control.goto(new URL('/manifest.json', workerUrl ?? `chrome-extension://${extensionId}/`).href);
}
const origin = () => `chrome-extension://${extensionId}/`;
const dump = () => control.evaluate(async () => (await import(chrome.runtime.getURL('store/index.js'))).dumpStore());
const tabIdOf = async page => control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, page.url());
const bodyText = async page => page.evaluate(() => document.body.innerText + '\n' + [...document.querySelectorAll('textarea')].map(t => t.value).join('\n'));
const noSecrets = (label, text) => { for (const s of secrets) assert.ok(!text.includes(s), `${label} contains a fixture secret`); };
const shotOf = async (panel, name) => {
  await panel.screenshot({ path: path.join(evidence, name) });
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
};
const T = (page, id) => page.getByTestId(id);

async function openPanel(tab) {
  const panel = await context.newPage();
  await panel.goto(origin() + 'sidepanel/index.html?tabId=' + await tabIdOf(tab));
  return panel;
}
async function openRow(panel, method, route) {
  await panel.getByRole('button', { name: 'Timeline' }).click();
  const row = panel.locator('li[data-kind=network]').filter({ has: panel.locator('.method', { hasText: new RegExp(`^${method}$`) }) })
    .filter({ has: panel.locator('.route', { hasText: new RegExp(`^${route}$`) }) }).first();
  if (!await row.locator('details').first().evaluate(el => el.open)) await row.locator('summary').first().click();
  await row.getByTestId('ws-open').click();
  await T(panel, 'draft').waitFor();
}
const fillPlaceholders = async (panel, value) => {
  for (const input of await panel.locator('[data-testid^=placeholder-]').all()) await input.fill(value);
};
const resultBody = async panel => {
  const box = T(panel, 'part-replay-body');
  await box.locator('summary').click();
  return box.locator('textarea').inputValue();
};

try {
  await cp(path.resolve('dist'), extension, { recursive: true });
  const distHash = createHash('sha256');
  for (const f of ['manifest.json', 'sidepanel/main.js', 'background/index.js']) distHash.update(await readFile(path.join(extension, f)).catch(() => ''));
  const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
  await launch();
  const exercise = async (page, name) => {
    await page.locator(`[data-case="${name}"]`).click();
    await page.waitForFunction(() => /^Done/.test(document.querySelector('#fx-status').textContent));
  };

  // Phase 0: production manifest, nothing authorized.
  await check('AC04a production manifest: Authorize step is shown, Send is absent, no traffic', async () => {
    const tab = await context.newPage(); await tab.goto(fixture.urls[0]);
    const panel = await openPanel(tab);
    await tab.bringToFront();
    await panel.getByRole('button', { name: 'Start recording' }).click();
    await panel.getByText('Recording').first().waitFor();
    await tab.reload();
    await exercise(tab, 'list');
    await openRow(panel, 'GET', apiFlows[0].list);
    await T(panel, 'authorize').waitFor();
    assert.equal(await T(panel, 'send-button').count(), 0);
    const label = await T(panel, 'authorize').innerText();
    assert.match(label, /^Authorize http:\/\/localhost:\d+ for sending$/);
    await shotOf(panel, 'm4e-0-authorize.png');
    assert.equal(fixture.requests.filter(r => r.path === apiFlows[0].list).length, 1, 'only the page-time request, nothing from the panel');
    await panel.close(); await tab.close();
    return `"${label}"; Send hidden until authorized; only the original page request reached the server`;
  });
  await context.close();
  manifest.host_permissions = apiFlows.map(flow => `http://${flow.host}/*`);
  await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
  await launch();
  lines.push(`- NOTE host grant: a temporary copy of the manifest (${temporary}) adds host_permissions for localhost and 127.0.0.1 only, because headless Chrome cannot show the native permission prompt; the worker still calls chrome.permissions.contains. Production manifest was used for the previous check.`);

  const tabs = await Promise.all(fixture.urls.map(async url => { const p = await context.newPage(); await p.goto(url); return p; }));
  const savedNames = [];
  const exportsSeen = [];
  let previousDetail = null;
  for (const [index, flow] of apiFlows.entries()) {
    const tag = `Flow ${'DE'[index]}`;
    const tab = tabs[index], other = tabs[1 - index];
    const panel = await openPanel(tab);
    await tab.bringToFront();
    const offset = fixture.requests.length;
    await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
    await panel.getByText('Recording').first().waitFor();
    await tab.reload();
    for (const name of ['list', 'protected', 'missing', 'error', 'disconnect', 'write', 'form', 'text', 'large']) await exercise(tab, name);
    await other.evaluate(() => fetch('/excluded-tab-fixture').catch(() => {}));

    await check(`${tag} AC11 M4-T: recording context, other tab, Return to recorded tab`, async () => {
      await T(panel, 'tab-context-note').filter({ hasText: 'You are viewing the recorded tab.' }).waitFor();
      assert.match(await T(panel, 'tab-recording').innerText(), new RegExp(`^Recording: ${flow.name} · Host: ${flow.host}:\\d+$`));
      await other.bringToFront();
      await T(panel, 'return-to-recorded').waitFor();
      assert.match(await T(panel, 'tab-context-note').innerText(), /Currently viewing: .*Recording remains attached to the original tab\./s);
      await shotOf(panel, `m4e-${tag.slice(-1)}-context-other.png`);
      await T(panel, 'return-to-recorded').click();
      await T(panel, 'tab-context-note').filter({ hasText: 'You are viewing the recorded tab.' }).waitFor();
      return 'recorded line, other-tab note and return action work against the real tabs';
    });
    await check(`${tag} AC12 tab isolation: the other tab's request is not captured`, async () => {
      const events = (await control.evaluate(async () => { const s = await import(chrome.runtime.getURL('store/index.js')); const c = await s.getCurrentSession(); return (await s.listEvents(c.sessionId)).map(r => r.event); }));
      assert.ok(!events.some(e => e.route === '/excluded-tab-fixture'));
      assert.equal(fixture.requests.filter(r => r.path === '/excluded-tab-fixture').length, index + 1);
      return 'server saw the other-tab request, store has none';
    });
    await panel.getByRole('button', { name: 'Stop recording' }).click();
    await panel.getByText('Ended').first().waitFor();
    if (previousDetail) await check(`${tag} new Start discarded the previous detail`, async () => {
      const gone = await control.evaluate(async id => (await chrome.runtime.sendMessage({ type: 'workspace.getDetail', eventId: id })).detail, previousDetail);
      assert.equal(gone, null); return 'previous event detail is null';
    });

    await check(`${tag} AC01 capture to "Open in API Workspace"; non-Fetch rows say why`, async () => {
      await panel.getByRole('button', { name: 'Timeline' }).click();
      const doc = panel.locator('li[data-kind=network]').filter({ has: panel.locator('.route', { hasText: /^\/$/ }) }).first();
      await doc.locator('summary').first().click();
      assert.match(await doc.getByTestId('ws-entry-none').innerText(), /not Fetch\/XHR/);
      await openRow(panel, 'GET', flow.list);
      await T(panel, 'inspector').waitFor();
      await shotOf(panel, `m4e-${tag.slice(-1)}-1-inspector.png`);
      return 'Document row: reason shown; Fetch row opened the workspace';
    });

    let beforeDump;
    await check(`${tag} AC02 inspector: parts show captured / redacted / unavailable and hide secrets`, async () => {
      const st = id => T(panel, `part-${id}-status`).innerText();
      assert.equal(await st('url'), 'Captured');
      assert.match(await st('query'), /^Redacted/);
      assert.match(await st('req-headers'), /^Redacted/);
      assert.match(await st('res-headers'), /^Redacted/);
      assert.match(await st('res-body'), /^Redacted/);
      assert.equal(await T(panel, 'insp-status').innerText(), 'HTTP 200');
      assert.match(await T(panel, 'insp-host').innerText(), new RegExp(`^${flow.host}:\\d+$`));
      const text = await bodyText(panel);
      assert.match(text, /\{\{redacted:token\}\}/);
      noSecrets('inspector', text);
      beforeDump = JSON.stringify(await dump());
      noSecrets('IndexedDB', beforeDump);
      // other states, same real worker: a disconnect has no body, the large body is truncated and unavailable
      return 'query/headers/response redacted, secrets absent from panel text and IndexedDB';
    });
    await check(`${tag} AC02b inspector: unavailable and truncated parts from the real worker`, async () => {
      await openRow(panel, 'POST', flow.root + '/disconnect');
      const dis = await T(panel, 'part-res-body-status').innerText();
      assert.match(dis, /^Unavailable: /);
      await openRow(panel, 'GET', flow.root + '/large');
      const big = await T(panel, 'part-res-body-status').innerText();
      assert.match(big, /Unavailable: .*· truncated$|truncated/);
      await openRow(panel, 'POST', flow.root + '/form');
      assert.match(await T(panel, 'part-req-body-status').innerText(), /^(Redacted|Captured)/);
      return `disconnect body "${dis}"; large body "${big}"`;
    });

    await check(`${tag} AC04/AC05 authorized GET; editing a query parameter changes the response; AC06 comparison`, async () => {
      await openRow(panel, 'GET', flow.list);
      await T(panel, 'send-button').waitFor();
      assert.equal(await T(panel, 'authorize').count(), 0, 'granted origin skips Authorize');
      const at = fixture.requests.length;
      await T(panel, 'send-button').click();
      await T(panel, 'send-result').waitFor();
      assert.equal(await T(panel, 'send-result').getAttribute('data-kind'), 'blocked');
      assert.equal(fixture.requests.length, at, 'blocked Send reached no server');
      assert.match(await T(panel, 'draft').innerText(), /Value for token/);
      const idx = await panel.evaluate(() => [...document.querySelectorAll('[aria-label^="Query parameter name"]')].findIndex(i => i.value === 'limit'));
      await panel.getByLabel(`Query parameter value ${idx + 1}`).fill('2');
      await fillPlaceholders(panel, fixtureSecrets.replay);
      await T(panel, 'send-button').click();
      await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
      assert.equal(fixture.requests.length, at + 1, 'exactly one request per click');
      const row = fixture.requests.at(-1);
      assert.deepEqual(row.query.find(q => q[0] === 'limit'), ['limit', '2']);
      assert.equal(row.headers.cookie, undefined);
      const replayText = await resultBody(panel);
      assert.equal(JSON.parse(replayText.replace(/\{\{redacted:[^}]+\}\}/g, 'x'))[flow.collection].length, 2);
      const kinds = await panel.locator('[data-testid=cmp-list] li').evaluateAll(els => els.map(e => `${e.dataset.kind}:${e.querySelector('.mono')?.textContent}`));
      assert.ok(kinds.some(k => k.startsWith('added:') && k.includes(`${flow.collection}.1`)), kinds.join());
      assert.ok(kinds.some(k => k.startsWith('not-comparable:') && /apitoken/i.test(k)), kinds.join());
      const plain = await panel.locator('[data-testid=cmp-summary] li').allInnerTexts();
      assert.ok(plain.includes(`${flow.collection}: 1 → 2 elements`) && plain.includes('HTTP status: 200 → 200 (same)'), plain.join(' | '));
      await T(panel, 'cmp-details').locator('summary').click();
      assert.match(await T(panel, 'cmp-duration').innerText(), /→/);
      assert.match(await T(panel, 'compare').innerText(), /not a verdict/);
      noSecrets('result and compare', await bodyText(panel));
      await shotOf(panel, `m4e-${tag.slice(-1)}-2-replay-compare.png`);
      return `1 server request with limit=2; response has 2 items; observations: ${kinds.join(' | ')}`;
    });
    await check(`${tag} AC03 original evidence byte-identical after edit and Send`, async () => {
      const after = JSON.stringify(await dump());
      assert.equal(after, beforeDump);
      return `IndexedDB dump identical (${after.length} bytes)`;
    });

    await check(`${tag} AC07 HTTP 401/404/500 are "Response received", network failure is a network error`, async () => {
      const out = [];
      for (const [route, code, method] of [['/protected', 401, 'GET'], ['/missing', 404, 'GET'], ['/error', 500, 'GET']]) {
        await openRow(panel, method, flow.root + route);
        await fillPlaceholders(panel, fixtureSecrets.replay);
        const at = fixture.requests.length;
        await T(panel, 'send-button').click();
        await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
        assert.match(await T(panel, 'result-line').innerText(), new RegExp(`^HTTP ${code} `));
        assert.ok(!/succe/i.test(await T(panel, 'send-result').innerText()));
        assert.equal(fixture.requests.length, at + 1);
        if (code === 401) assert.match(await T(panel, 'result-hint').innerText(), /authentication/i);
        out.push(code);
      }
      await shotOf(panel, `m4e-${tag.slice(-1)}-3-http-500.png`);
      await openRow(panel, 'POST', flow.root + '/disconnect');
      const at = fixture.requests.length;
      await T(panel, 'send-button').click();
      await T(panel, 'confirm-send-button').click();
      await panel.locator('[data-testid=send-result][data-kind=network-error]').waitFor();
      assert.match(await T(panel, 'send-result').innerText(), /DNS[\s\S]*connection[\s\S]*TLS[\s\S]*CORS or preflight/);
      assert.equal(fixture.requests.length, at + 1);
      await shotOf(panel, `m4e-${tag.slice(-1)}-4-network-error.png`);
      return `${out.join('/')} shown as responses; disconnect shown as a network error`;
    });

    await check(`${tag} AC08 POST needs confirmation: cancel sends nothing, confirm sends once`, async () => {
      await openRow(panel, 'POST', flow.write);
      await fillPlaceholders(panel, fixtureSecrets.replay);
      const at = fixture.requests.length;
      await T(panel, 'send-button').click();
      await T(panel, 'confirm-send').waitFor();
      assert.match(await T(panel, 'confirm-send').innerText(), new RegExp(`This may change data on ${flow.host}:\\d+\\.`));
      await shotOf(panel, `m4e-${tag.slice(-1)}-5-confirm-post.png`);
      await panel.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(fixture.requests.length, at, 'cancel sent nothing');
      await T(panel, 'send-button').click();
      await T(panel, 'confirm-send-button').click();
      await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
      assert.match(await T(panel, 'result-line').innerText(), /^HTTP 201 /);
      assert.equal(fixture.requests.length, at + 1);
      return 'confirm text names the host; cancel: 0 requests; confirm: 1 request, HTTP 201';
    });

    await check(`${tag} AC09 save with name (placeholders kept, typed values not saved)`, async () => {
      await openRow(panel, 'GET', flow.list);
      await fillPlaceholders(panel, fixtureSecrets.replay);
      const name = `${flow.name} list`;
      await T(panel, 'save-name').fill(name);
      await T(panel, 'save-new').click();
      await panel.getByText(new RegExp(`Saved “${name}”`)).waitFor();
      savedNames.push(name);
      await T(panel, 'export-curl').click();
      exportsSeen.push({ kind: 'curl', text: await T(panel, 'export-text').inputValue() });
      await T(panel, 'export-postman').click();
      exportsSeen.push({ kind: 'postman', text: await T(panel, 'export-text').inputValue() });
      noSecrets('saved/export', JSON.stringify(await dump()) + exportsSeen.map(e => e.text).join('\n'));
      await shotOf(panel, `m4e-${tag.slice(-1)}-6-export.png`);
      return `saved "${name}"`;
    });
    await check(`${tag} AC10 exports: cURL uses a variable, Postman v2.1 is valid JSON, both token-free`, async () => {
      const curl = exportsSeen.at(-2).text, pm = exportsSeen.at(-1).text;
      assert.match(curl, /^curl /);
      assert.match(curl, /\$QAW_REDACTED_[A-Z_]+/);
      const parsed = JSON.parse(pm);
      assert.match(parsed.info.schema, /collection\/v2\.1\.0\/collection\.json$/);
      assert.equal(parsed.item.length, 1);
      assert.match(pm, /\{\{redacted_[a-z_-]+\}\}/i);
      const dl = await Promise.all([panel.waitForEvent('download'), T(panel, 'export-download').click()]);
      const file = path.join(evidence, `m4e-${tag.slice(-1)}-collection.json`);
      await dl[0].saveAs(file);
      noSecrets('downloaded Postman file', await readFile(file, 'utf8'));
      return `cURL ${curl.length} chars with $QAW_REDACTED_* ; Postman ${parsed.item.length} item, v2.1; download ${path.basename(file)}`;
    });
    previousDetail = await control.evaluate(async () => { const s = await import(chrome.runtime.getURL('store/index.js')); const c = await s.getCurrentSession(); return (await s.listEvents(c.sessionId)).map(r => r.event).find(e => e.resourceType === 'Fetch')?.id; });
    await panel.close();
  }

  await check('AC09 saved requests survive an extension reload (chrome.runtime.reload)', async () => {
    let how = 'chrome.runtime.reload()';
    await control.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
    let worker;
    for (let i = 0; i < 50 && !worker; i++) { await sleep(200); worker = context.serviceWorkers().find(w => w.url().includes(extensionId)); }
    if (worker) { await sleep(500); try { await newControl(worker.url()); await control.evaluate(() => chrome.runtime.id); } catch { worker = null; } }
    if (!worker) {
      // Headless Chrome may leave a reloaded unpacked extension disabled: close and relaunch with the same profile and extension id.
      how = 'browser close and relaunch with the same profile (runtime.reload did not bring the worker back)';
      await context.close(); await launch();
    }
    lines.push(`- NOTE reload method: ${how}`);
    const tab = await context.newPage(); await tab.goto(fixture.urls[0]);
    const panel = await openPanel(tab);
    await panel.getByTestId('nav-workspace').click();
    await T(panel, 'saved-item').first().waitFor();
    const listed = await T(panel, 'saved-item').allInnerTexts();
    for (const name of savedNames) assert.ok(listed.some(t => t.includes(name)), `${name} missing in ${listed}`);
    await T(panel, 'saved-open').first().click();
    await T(panel, 'draft').waitFor();
    assert.equal(await T(panel, 'placeholder-token').inputValue(), '', 'typed value was not restored');
    assert.match(await T(panel, 'draft').innerText(), /Draft \(original unchanged\)/);
    assert.match(await T(panel, 'draft-url').inputValue(), /^http:\/\//);
    await shotOf(panel, 'm4e-7-saved-after-reload.png');
    // edit + delete one
    await panel.getByRole('button', { name: '← Saved requests' }).click();
    await T(panel, 'saved-delete').last().click();
    await T(panel, 'saved-delete-confirm').click();
    await sleep(300);
    assert.equal((await T(panel, 'saved-item').count()), savedNames.length - 1);
    await panel.close();
    return `reload kept ${savedNames.length} saved requests; reopened with placeholders blank; delete (confirmed) removed one`;
  });

  await check('No fixture secret in IndexedDB or any download after the whole run', async () => {
    noSecrets('IndexedDB', JSON.stringify(await dump()));
    return 'zero matches for all five fixture secrets';
  });
  lines.push('', `Chrome ${chromeVersion}; dist hash (manifest+panel+worker) ${distHash.digest('hex').slice(0, 16)}`);
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.stack}`); console.error(error); }
finally {
  await context?.close().catch(() => {});
  await fixture.close();
  await sleep(300);
  await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'workspace-e2e.md'), report);
console.log(report);
if (failures.length) { console.error('workspace e2e failed'); process.exit(1); }
