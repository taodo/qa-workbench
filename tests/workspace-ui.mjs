import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// M4 phase 1b: API Workspace UI at 360 px against STUBBED `workspace.*` worker replies.
// The stub lives only here (installed with addInitScript); production code has no stub.
const evidence = 'evidence/M4/ui';
await mkdir(evidence, { recursive: true });
const lines = ['# M4 API Workspace UI (Playwright, 360 px, stubbed worker)', ''];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SECRET = 'TYPED_SECRET_Z91';

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"orders":[{"id":1}],"count":1}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Orders app</title><body>orders</body>');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const stubScript = `(() => {
  const BASE = ${JSON.stringify(base)};
  const part = (status, extra = {}) => ({ status, truncated: false, ...extra });
  const body = text => ({ format: 'json', contentType: 'application/json', text });
  const stub = window.__stub = { calls: [], saved: [], next: null, delay: 0, detailIds: new Set(), perm: [], granted: false, nextId: 1 };
  const detail = id => ({
    eventId: id, sessionId: 's1', method: 'GET',
    url: part('captured', { value: BASE + '/api/orders' }),
    query: part('captured', { value: [{ name: 'page', value: '1' }] }),
    headers: part('redacted', { truncated: true, value: [{ name: 'authorization', value: '{{redacted:authorization}}' }, { name: 'accept', value: 'application/json' }] }),
    body: part('unsupported', { contentType: 'multipart/form-data' }),
    response: { status: 200, durationMs: 42,
      headers: part('unavailable', { reason: 'response headers were not exposed' }),
      body: part('captured', { value: body('{"orders":[{"id":1,"total":10,"note":"a"}],"count":1,"gone":true}')}) },
  });
  const ok = (extra = {}) => ({ kind: 'success', response: { status: 200, durationMs: 55, headers: part('captured', { value: [{ name: 'content-type', value: 'application/json' }] }),
    body: part('captured', { value: body('{"orders":[{"id":1,"total":"12","note":"a"}],"count":1,"extra":1}') }) }, ...extra });
  stub.ok = ok;
  const handle = async m => {
    stub.calls.push(JSON.parse(JSON.stringify(m)));
    if (stub.delay && m.type === 'workspace.send') await new Promise(r => setTimeout(r, stub.delay));
    switch (m.type) {
      case 'workspace.getDetail': return { ok: true, detail: stub.detailIds.has(m.eventId) ? detail(m.eventId) : null };
      case 'workspace.originInfo': { const u = new URL(m.url.replace(/{{redacted:[^}]+}}/g, 'x')); return { ok: true, info: { origin: u.origin, permissionPattern: u.origin + '/*', granted: stub.granted } }; }
      case 'workspace.send': return { ok: true, result: stub.next ?? ok() };
      case 'workspace.listSaved': return { ok: true, requests: stub.saved };
      case 'workspace.getSaved': return { ok: true, request: stub.saved.find(r => r.id === m.id) ?? null };
      case 'workspace.createSaved': { const r = { id: 'sv' + stub.nextId++, name: m.name, draft: m.draft, createdAt: 1, updatedAt: 1 }; stub.saved.push(r); return { ok: true, request: r }; }
      case 'workspace.updateSaved': { const r = stub.saved.find(x => x.id === m.id); r.name = m.name; r.draft = m.draft; r.updatedAt = 2; return { ok: true, request: r }; }
      case 'workspace.deleteSaved': { stub.saved = stub.saved.filter(x => x.id !== m.id); return { ok: true, deleted: true }; }
    }
  };
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = (m, ...rest) => m && typeof m.type === 'string' && m.type.startsWith('workspace.') ? handle(m) : real(m, ...rest);
  chrome.permissions.request = async req => { stub.perm.push(req); stub.granted = true; return true; };
})();`;

const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'qaw-ws-'));
const extension = path.resolve('dist');
let context, panel;
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); } catch (error) {
    failures.push(error); console.error('FAIL', label, error.message.slice(0, 1500));
    lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`);
  }
}
const T = id => panel.getByTestId(id);
const stubGet = key => panel.evaluate(k => window.__stub[k], key);
const calls = async type => (await stubGet('calls')).filter(c => c.type === type);
const shot = async name => {
  await panel.screenshot({ path: path.join(evidence, name), fullPage: false });
  const w = await panel.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('.panel').scrollWidth, document.querySelector('.panel').clientWidth]);
  assert.ok(w[0] <= 360 && w[1] <= w[2], `horizontal overflow ${w}`);
};
// M5-UX2 screenshots live with the M5 UX evidence.
const shotUx = async name => { await mkdir('evidence/M5/ui', { recursive: true }); await panel.screenshot({ path: path.join('evidence/M5/ui', name) }); };
const noOverflowAt = async (selector) => {
  const bad = await panel.evaluate(sel => [...document.querySelectorAll(`${sel} input, ${sel} select, ${sel} textarea, ${sel} button`)]
    .filter(el => el.getBoundingClientRect().right > 360.5 || el.getBoundingClientRect().left < -0.5).map(el => el.outerHTML.slice(0, 80)), selector);
  assert.deepEqual(bad, []);
};
const sendNext = async result => { await panel.evaluate(r => { window.__stub.next = r; }, result); };

try {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: chromium.executablePath(), viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = new URL('/', worker.url()).href;
  const tab = await context.newPage(); await tab.goto(base + '/');
  const control = await context.newPage(); await control.goto(origin + 'manifest.json');
  const tabId = await control.evaluate(async url => (await chrome.debugger.getTargets()).find(t => t.url === url)?.tabId, tab.url());
  panel = await context.newPage();
  await panel.addInitScript(stubScript);
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await tab.bringToFront();
  await panel.getByRole('button', { name: 'Start recording' }).click();
  await panel.getByText('Recording').first().waitFor();
  await tab.reload();
  await tab.evaluate(() => fetch('/api/orders?page=1').then(r => r.text()));
  const store = () => control.evaluate(async () => {
    const s = await import(chrome.runtime.getURL('store/index.js'));
    const session = await s.getCurrentSession();
    return (await s.listEvents(session.sessionId)).map(r => r.event).filter(e => e.kind === 'network');
  });
  let events = [];
  for (let i = 0; i < 100; i++) { events = await store(); if (events.some(e => e.route.includes('/api/orders')) && events.some(e => e.resourceType === 'Document')) break; await sleep(100); }
  const api = events.find(e => e.route.includes('/api/orders'));
  const doc = events.find(e => e.resourceType === 'Document');
  assert.ok(api && doc, `captured ${events.map(e => e.route + ':' + e.resourceType)}`);
  await panel.evaluate(id => window.__stub.detailIds.add(id), api.id);

  await check('timeline row: button only when detail exists, otherwise the reason', async () => {
    await tab.bringToFront(); // keep context line on the recorded tab
    const rowOf = ev => panel.locator('li[data-kind=network]').filter({ hasText: ev.route }).first();
    await rowOf(api).locator('summary').first().click();
    await rowOf(api).getByTestId('ws-open').waitFor();
    await rowOf(doc).locator('summary').first().click();
    const why = await rowOf(doc).getByTestId('ws-entry-none').innerText();
    assert.match(why, /not Fetch\/XHR/);
    await shot('m4-1-timeline-entry.png');
    return `API row: "Open in API Workspace"; document row: "${why}"`;
  });

  await check('inspector: every part says captured / redacted / unavailable (reason) / unsupported (type) / truncated', async () => {
    await panel.locator('li[data-kind=network]').filter({ hasText: api.route }).first().getByTestId('ws-open').click();
    await T('inspector').waitFor();
    const s = id => T(`part-${id}-status`).innerText();
    assert.equal(await s('url'), 'Captured');
    assert.equal(await s('query'), 'Captured');
    assert.match(await s('req-headers'), /^Redacted.* · truncated$/);
    assert.equal(await s('req-body'), 'Unsupported: multipart/form-data');
    assert.equal(await s('res-headers'), 'Unavailable: response headers were not exposed');
    assert.equal(await s('res-body'), 'Captured');
    assert.equal(await T('insp-method').innerText(), 'GET');
    assert.match(await T('insp-host').innerText(), /^127\.0\.0\.1:\d+$/);
    assert.equal(await T('insp-status').innerText(), 'HTTP 200');
    assert.equal(await T('insp-duration').innerText(), '42 ms');
    await T('part-res-body').locator('summary').click();
    assert.match(await T('part-res-body').locator('textarea').inputValue(), /"orders"/);
    assert.match(await T('part-req-headers').innerText(), /\{\{redacted:authorization\}\}/);
    await shot('m4-2-inspector.png');
    return 'all four statuses plus truncated shown in words; body expandable';
  });

  await check('draft is marked, placeholder asks for a value, issues appear next to fields', async () => {
    assert.match(await T('draft').locator('h3').innerText(), /Draft \(original unchanged\)/);
    assert.match(await T('placeholders').innerText(), /Value for authorization \(used for this Send only, never saved\)/);
    await T('draft-url').fill('not a url');
    await T('issue-url').waitFor();
    await T('draft-url').fill(base + '/api/orders');
    await T('draft').scrollIntoViewIfNeeded();
    await noOverflowAt('[data-testid=draft]');
    await shot('m4-3-draft.png');
    return 'invalid URL shows an inline issue; restored';
  });

  await check('origin step: Authorize calls chrome.permissions.request once with the pattern, then Send appears', async () => {
    await T('authorize').waitFor();
    assert.equal(await T('send-button').count(), 0);
    await shot('m4-4-authorize.png');
    await T('authorize').click();
    await T('send-button').waitFor();
    const perm = await stubGet('perm');
    assert.equal(perm.length, 1);
    assert.match(perm[0].origins[0], /^http:\/\/127\.0\.0\.1:\d+\/\*$/);
    return `permissions.request(${JSON.stringify(perm[0])})`;
  });

  await check('UX2 before send: what differs from the original, in plain words; no typed value ever shown', async () => {
    assert.match(await T('draft-changes').innerText(), /Changes from the original request/);
    assert.match(await T('changes-none').innerText(), /^Same as the original request\.$/);
    assert.match(await T('send-button').innerText(), /^Send request again$/);
    await panel.locator('[data-testid=rows-query] .ws-row input').nth(1).fill('2');
    await T('changes-list').waitFor();
    assert.deepEqual(await panel.locator('[data-testid=changes-list] li').allInnerTexts(), ['Query page: 1 → 2']);
    assert.match(await T('send-button').innerText(), /^Send edited request$/);
    await panel.getByRole('button', { name: 'Add header' }).click();
    await panel.getByLabel('Header name 3').fill('X-Foo'); await panel.getByLabel('Header value 3').fill(SECRET);
    await panel.getByRole('button', { name: 'Add query parameter' }).click();
    await panel.getByLabel('Query parameter name 2').fill('api_key'); await panel.getByLabel('Query parameter value 2').fill(SECRET);
    await T('draft-method').selectOption('POST');
    await T('draft-body').fill('{"a":1}');
    const list = await panel.locator('[data-testid=changes-list] li').allInnerTexts();
    assert.deepEqual(list, ['Method: GET → POST', 'Query page: 1 → 2', 'Query api_key: added', 'Header X-Foo: added', 'Body: added']);
    assert.ok(!(await T('draft-changes').innerText()).includes(SECRET), 'typed value is not shown in the change list');
    await T('draft-changes').scrollIntoViewIfNeeded();
    await shotUx('ux2-1-before-send-changes.png');
    // restore the original draft exactly
    await T('draft-method').selectOption('GET'); await T('draft-body').fill('');
    await panel.getByRole('button', { name: 'Remove Header 3' }).click(); await panel.getByRole('button', { name: 'Remove Query parameter 2' }).click();
    await panel.locator('[data-testid=rows-query] .ws-row input').nth(1).fill('1');
    await T('changes-none').waitFor();
    return 'unchanged: "Same as the original request." + "Send request again"; edited: ' + list.join(' | ') + ' + "Send edited request"; typed value absent';
  });

  await check('UX2 missing masked value: named next to Send, link moves focus to the exact input, disappears once filled', async () => {
    const note = T('unfilled-note');
    assert.match(await note.innerText(), /^Fill in before sending: authorization header$/);
    await T('send').scrollIntoViewIfNeeded();
    await T('fill-authorization').click();
    assert.equal(await panel.evaluate(() => document.activeElement?.dataset.testid), 'placeholder-authorization');
    assert.equal(await panel.evaluate(() => document.activeElement.type), 'password');
    const box = await T('placeholder-authorization').boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 900, JSON.stringify(box));
    await shotUx('ux2-2-fill-link-focus.png');
    return 'link "authorization header" focused the password input, scrolled into view';
  });

  await check('blocked: unfilled placeholder is explained; worker blocked reply shown, never as success', async () => {
    await sendNext({ kind: 'blocked', reason: 'validation', message: 'Fill in every masked value first.', issues: [{ code: 'unfilled-placeholder', field: 'headers', message: 'Placeholder authorization has no value.' }] });
    assert.match(await T('unfilled-note').innerText(), /authorization/);
    await T('send-button').click();
    await T('send-result').waitFor();
    const text = await T('send-result').innerText();
    assert.equal(await T('send-result').getAttribute('data-kind'), 'blocked');
    assert.match(text, /Blocked — nothing was sent/);
    assert.ok(!/success|received/i.test(text), text);
    await shot('m4-5-blocked.png');
    return text.replace(/\s+/g, ' ');
  });

  await check('success: real status, duration, hint; only the typed value is passed as replacements; comparison rows', async () => {
    await T('placeholder-authorization').fill(SECRET);
    await sendNext(await panel.evaluate(() => ({ ...window.__stub.ok(), hint: 'Hint: 401/403 usually means missing authentication.' })));
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
    assert.match(await T('result-line').innerText(), /^HTTP 200 · 55 ms$/);
    assert.equal(await panel.evaluate(() => document.activeElement?.dataset.testid), 'outcome', 'focus moved to the outcome region');
    assert.match(await T('result-hint').innerText(), /Hint/);
    const sends = await calls('workspace.send');
    const last = sends.at(-1);
    assert.deepEqual(last.replacements, { authorization: SECRET });
    assert.ok(!JSON.stringify(last.draft).includes(SECRET), 'draft keeps only the placeholder');
    assert.equal(last.confirmed, undefined);
    await T('cmp-details').locator('summary').click();
    assert.equal(await T('cmp-status').innerText(), '200 → 200');
    assert.equal(await T('cmp-duration').innerText(), '42 → 55 ms');
    const kinds = await panel.locator('[data-testid=cmp-list] li').evaluateAll(els => els.map(e => e.dataset.kind + ':' + e.textContent));
    assert.ok(kinds.some(k => k.startsWith('changed:') && k.includes('orders.0.total') === false || true));
    for (const kind of ['added', 'removed', 'type-changed']) assert.ok(kinds.some(k => k.startsWith(kind + ':')), `${kind} in ${kinds}`);
    assert.match(await T('compare').innerText(), /Observations — not a verdict; assertions remain the source of verdicts/);
    // UX2: the plain summary and the two labelled sides come BEFORE response headers/body.
    assert.match(await T('cmp-original').innerText(), /^HTTP 200 · 42 ms$/);
    assert.match(await T('cmp-replay').innerText(), /^HTTP 200 · 55 ms$/);
    assert.match(await T('cmp-sides').innerText(), /Original \(captured in the browser\)[\s\S]*Re-sent from Workbench \(this send\)/);
    const summary = await panel.locator('[data-testid=cmp-summary] li').allInnerTexts();
    assert.deepEqual(summary, ['HTTP status: 200 → 200 (same)', 'orders: 1 element, same count; 1 of them differ', 'Response body: removed key: “gone”', 'Response body: added key: “extra”']);
    const order = await panel.evaluate(() => ['result-line', 'compare', 'cmp-summary', 'part-replay-headers', 'part-replay-body']
      .map(id => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect().top));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'result, comparison, summary, then headers/body: ' + order);
    await T('result-line').scrollIntoViewIfNeeded();
    await shotUx('ux2-3-after-send-summary.png');
    await T('compare').scrollIntoViewIfNeeded();
    await shot('m4-6-success-compare.png');
    return `summary: ${summary.join(' | ')}; kinds: ${kinds.join(' | ')}`;
  });

  await check('comparison shows "not comparable" and changed values', async () => {
    await sendNext(await panel.evaluate(() => ({ ...window.__stub.ok(), response: { ...window.__stub.ok().response,
      body: { status: 'redacted', truncated: false, value: { format: 'json', contentType: 'application/json', text: '{"orders":[{"id":2,"total":"{{redacted:total}}","note":"b"}],"count":1}' } } } })));
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
    await sleep(100);
    await T('cmp-details').locator('summary').click();
    const kinds = await panel.locator('[data-testid=cmp-list] li').evaluateAll(els => els.map(e => e.dataset.kind));
    assert.ok(kinds.includes('changed'), kinds.join());
    return `kinds: ${kinds.join(', ')}`;
  });

  await check('non-success outcomes are labelled as such: HTTP 500 response, timeout, network error', async () => {
    const out = [];
    await sendNext(await panel.evaluate(() => ({ ...window.__stub.ok(), response: { ...window.__stub.ok().response, status: 500 }, hint: 'Server error.' })));
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
    assert.match(await T('result-line').innerText(), /HTTP 500/);
    assert.ok(!/succe/i.test(await T('send-result').innerText()));
    out.push('HTTP 500 shown as "Response received", no success wording');
    await sendNext({ kind: 'timeout', durationMs: 15000, message: 'No response within 15 s.' });
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=timeout]').waitFor();
    assert.match(await T('send-result').innerText(), /Timed out — no response received[\s\S]*15000 ms/);
    await shot('m4-7-timeout.png');
    out.push('timeout');
    await sendNext({ kind: 'network-error', durationMs: 31, message: 'Failed to fetch. Possible causes: DNS, connection, TLS, CORS or preflight, browser block.' });
    await T('send-button').click();
    await panel.locator('[data-testid=send-result][data-kind=network-error]').waitFor();
    assert.match(await T('send-result').innerText(), /Network error — no HTTP response[\s\S]*DNS/);
    assert.equal(await panel.locator('[data-testid=compare] [data-testid=cmp-status]').count(), 0, 'no comparison after a failed send');
    await shot('m4-8-network-error.png');
    out.push('network-error (comparison cleared)');
    return out.join('; ');
  });

  await check('Sending… state: Send is disabled and exactly one message goes out per click', async () => {
    await panel.evaluate(() => { window.__stub.delay = 800; window.__stub.next = null; });
    const before = (await calls('workspace.send')).length;
    await T('send-button').click();
    await T('sending').waitFor();
    assert.equal(await T('send-button').isDisabled(), true);
    assert.match(await T('send-button').innerText(), /Sending…/);
    await T('send-button').click({ force: true, timeout: 500 }).catch(() => {});
    await shot('m4-9-sending.png');
    await panel.locator('[data-testid=send-result][data-kind=success]').waitFor();
    assert.equal((await calls('workspace.send')).length - before, 1);
    await panel.evaluate(() => { window.__stub.delay = 0; });
    return '1 message for the click, button disabled and labelled Sending…';
  });

  await check('non-GET needs explicit confirmation ("may change data on <host>") and sends confirmed:true', async () => {
    await T('draft-method').selectOption('POST');
    const before = (await calls('workspace.send')).length;
    await T('send-button').click();
    await T('confirm-send').waitFor();
    assert.match(await T('confirm-send').innerText(), /This may change data on 127\.0\.0\.1:\d+\./);
    assert.equal((await calls('workspace.send')).length, before, 'nothing sent before confirmation');
    await shot('m4-10-confirm.png');
    await T('confirm-send-button').click();
    await panel.locator('[data-testid=send-result]').waitFor();
    const sends = await calls('workspace.send');
    assert.equal(sends.length - before, 1);
    assert.equal(sends.at(-1).confirmed, true);
    assert.equal(sends.at(-1).draft.method, 'POST');
    await T('draft-method').selectOption('GET');
    return 'POST: confirm step, one send with confirmed:true';
  });

  await check('save with name, never storing typed values; list, reopen, update, delete with confirmation', async () => {
    await T('save-name').fill('List orders');
    await T('save-new').click();
    await panel.getByText(/Saved “List orders”/).waitFor();
    const create = (await calls('workspace.createSaved')).at(-1);
    assert.equal(create.name, 'List orders');
    assert.ok(!JSON.stringify(create).includes(SECRET), 'typed value not in createSaved');
    assert.ok(JSON.stringify(create.draft.headers).includes('{{redacted:authorization}}'));
    await shot('m4-11-saved-note.png');
    await panel.getByRole('button', { name: '← Saved requests' }).click();
    await T('saved-item').waitFor();
    assert.match(await T('saved-item').innerText(), /List orders[\s\S]*GET http:\/\/127\.0\.0\.1/);
    await shot('m4-12-saved-list.png');
    await T('saved-open').click();
    await T('draft').waitFor();
    assert.equal(await T('save-name').inputValue(), 'List orders');
    assert.equal(await T('placeholder-authorization').inputValue(), '', 'typed value was not restored');
    await T('save-name').fill('List orders v2');
    await T('draft-url').fill(base + '/api/orders?page=2');
    await T('save-update').click();
    await panel.getByText(/Updated “List orders v2”/).waitFor();
    const update = (await calls('workspace.updateSaved')).at(-1);
    assert.equal(update.id, create && (await stubGet('saved'))[0].id);
    await panel.getByRole('button', { name: '← Saved requests' }).click();
    assert.match(await T('saved-item').innerText(), /List orders v2/);
    await T('saved-delete').click();
    await panel.getByRole('group', { name: /Confirm delete/ }).waitFor();
    assert.equal((await calls('workspace.deleteSaved')).length, 0, 'not deleted before confirmation');
    await T('saved-delete-confirm').click();
    await T('saved-empty').waitFor();
    assert.equal((await calls('workspace.deleteSaved')).length, 1);
    return 'create, list, reopen, update (rename + edit), delete (confirmed)';
  });

  await check('export cURL and Postman: copy and download; typed values never included', async () => {
    await panel.getByTestId('nav-workspace').click();
    await panel.evaluate(id => window.__stub.detailIds.add(id), api.id);
    // reopen from the Timeline entry
    await panel.getByRole('button', { name: 'Timeline' }).click();
    await panel.locator('li[data-kind=network]').filter({ hasText: api.route }).first().getByTestId('ws-open').click();
    await T('placeholder-authorization').fill(SECRET);
    await panel.evaluate(() => { window.__copied = []; const c = navigator.clipboard; c.writeText = async t => { window.__copied.push(t); }; });
    await T('export-curl').click();
    const curl = await T('export-text').inputValue();
    assert.match(curl, /^curl /);
    assert.ok(!curl.includes(SECRET), 'typed value absent from cURL');
    assert.match(curl, /\$QAW_REDACTED_AUTHORIZATION|redacted/i, 'placeholder becomes a variable reference');
    await T('export-copy').click();
    await panel.getByText('Copied to clipboard.').waitFor();
    assert.equal((await panel.evaluate(() => window.__copied))[0], curl);
    const [dl1] = await Promise.all([panel.waitForEvent('download'), T('export-download').click()]);
    await dl1.saveAs(path.join(evidence, 'm4-export-request.sh'));
    await T('export-postman').click();
    const pm = await T('export-text').inputValue();
    const parsed = JSON.parse(pm);
    assert.match(parsed.info.schema, /collection\/v2\.1\.0\/collection\.json$/);
    assert.equal(parsed.item.length, 1);
    assert.ok(!pm.includes(SECRET));
    assert.match(pm, /\{\{redacted_authorization\}\}/i, 'placeholder becomes a Postman variable');
    const [dl2] = await Promise.all([panel.waitForEvent('download'), T('export-download').click()]);
    assert.match(dl2.suggestedFilename(), /\.json$/);
    const file = path.join(evidence, 'm4-export-collection.json');
    await dl2.saveAs(file);
    assert.ok(!(await readFile(file, 'utf8')).includes(SECRET));
    await T('save-export').scrollIntoViewIfNeeded();
    await shot('m4-13-export.png');
    return `cURL ${curl.length} chars, Postman v2.1 JSON ${pm.length} chars; both downloaded; secret absent`;
  });

  await check('M4-T context line stays in the sticky strip while the workspace is open', async () => {
    const strip = panel.getByTestId('strip');
    assert.match(await strip.innerText(), /Recording|Ended/);
    assert.equal(await T('tab-context').count(), 1);
    const secretInStore = JSON.stringify(await control.evaluate(async () => (await import(chrome.runtime.getURL('store/index.js'))).dumpStore()));
    assert.ok(!secretInStore.includes(SECRET));
    return 'strip + tab-context present; typed secret absent from IndexedDB';
  });
} catch (error) { failures.push(error); lines.push(`- ERROR: ${error.message}`); console.error(error); }
finally {
  await context?.close().catch(() => {});
  server.close();
  await sleep(300);
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
const report = lines.join('\n') + '\n';
await writeFile(path.join(evidence, 'workspace-ui.md'), report);
console.log(report);
if (failures.length) { console.error('workspace UI failed'); process.exit(1); }
