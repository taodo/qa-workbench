import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertionsFixture, expected, flows, secrets } from '../fixtures/assertions.mjs';

// T04 acceptance: findings, Mark Bug, screenshot preview and Copy report, through the panel UI.
// Clipboard reads use the real OS clipboard (PowerShell) and the page API.
const evidence = 'evidence/T04';
await mkdir(evidence, { recursive: true });
const fixture = await assertionsFixture();
const flow = flows[0];
const temp = await realpath(tmpdir());
const userData = await mkdtemp(path.join(temp, 'qa-workbench-t04-'));
const extension = path.resolve('dist');
const binary = chromium.executablePath();
const typedTokens = ['FIXTURE_T04_NOTE_TOKEN_7Q2K', 'FIXTURE_T04_KV_5A1', 'FIXTURE_T04_BEARER_Z9'];
const markers = [...secrets, ...typedTokens];
const lines = [];
const failures = [];
const copiedTexts = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function until(label, fn, attempts = 150) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function check(label, run) {
  try { lines.push(`- PASS ${label}: ${await run()}`); }
  catch (error) { failures.push(error); console.error('FAIL', label, error.message.slice(0, 1800)); lines.push(`- FAIL ${label}: ${error.message.split('\n')[0]}`); }
}
const powershell = (script, sta = false) => {
  const run = spawnSync('powershell', ['-NoProfile', ...(sta ? ['-STA'] : []), '-Command', script], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error('PowerShell failed: ' + run.stderr);
  return run.stdout.trim();
};
let context, tab, panel, control, origin, tabId;
async function openBrowser() {
  context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', executablePath: binary, viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  origin = new URL('/', worker.url()).href;
  tab = await context.newPage();
  await tab.goto(fixture.urls[0]);
  const cdp = await context.newCDPSession(tab);
  const { product } = await cdp.send('Browser.getVersion');
  await cdp.detach();
  control = await context.newPage();
  await control.goto(origin + 'manifest.json');
  tabId = await control.evaluate(async url =>
    (await chrome.debugger.getTargets()).find(target => target.url === url)?.tabId, tab.url());
  assert.ok(tabId);
  return product;
}
// Playwright's Chrome is headless: clipboard writes do not reach the OS clipboard (the native run
// covers that). A spy records the exact text/image handed to the Clipboard API.
const lastCopied = (kind = 'text') => panel.evaluate(kind => window.__copied.findLast(item => item.kind === kind), kind);
const installSpy = () => panel.evaluate(() => {
  if (window.__copied) return;
  window.__copied = [];
  const clipboard = navigator.clipboard;
  const writeText = clipboard.writeText.bind(clipboard);
  const write = clipboard.write.bind(clipboard);
  clipboard.writeText = async text => { window.__copied.push({ kind: 'text', text }); return writeText(text); };
  clipboard.write = async items => {
    for (const item of items) for (const type of item.types) {
      window.__copied.push({ kind: type, size: (await item.getType(type)).size });
    }
    return write(items);
  };
});
const reloadPanel = async () => { await panel.reload(); await installSpy(); };
async function openPanel() {
  panel = await context.newPage();
  await panel.goto(origin + 'sidepanel/index.html?tabId=' + tabId);
  await installSpy();
  await panel.bringToFront();
}
const store = () => control.evaluate(async () => {
  const s = await import(chrome.runtime.getURL('store/index.js'));
  const session = await s.getCurrentSession();
  return {
    session, dump: await s.dumpStore(), extras: await s.dumpExtras(),
    events: session ? (await s.listEvents(session.sessionId)).map(row => row.event) : [],
    attachments: session ? (await s.listAttachments(session.sessionId))
      .map(a => ({ ...a, bytes: btoa(new Uint8Array(a.bytes).reduce((text, byte) => text + String.fromCharCode(byte), '')) })) : [],
  };
});
const statusText = () => panel.locator('role=status').first().innerText();
const card = (id, ruleId) => panel.locator(`li.finding[data-request=${JSON.stringify(id)}][data-rule="${ruleId}"]`);
const copyOf = async cardLocator => {
  await panel.bringToFront();
  await cardLocator.getByRole('button', { name: 'Copy report' }).click();
  await cardLocator.getByTestId('copy-result').waitFor();
  const { text } = await lastCopied();
  copiedTexts.push(text);
  return text;
};
const field = (text, name) => text.match(new RegExp(`^- \\*\\*${name}:\\*\\* (.*)$`, 'm'))?.[1];
const codeValue = value => value?.match(/^`+ ?(.*?) ?`+/)?.[1];

async function seedProfile() {
  const host = new URL(fixture.urls[0]).host;
  const profile = {
    id: 'fixture-profile-t04', name: 'Fixture inventory (T04)',
    matcher: { host, method: 'GET', route: flow.normalized },
    fields: [[flow.array], [flow.link], [flow.value]],
    rules: [
      { id: 'type', kind: 'type', path: [flow.array], type: 'array' },
      { id: 'required', kind: 'required', path: [flow.array] },
      { id: 'compare', kind: 'compare', counterpart: { host, method: 'GET', route: flow.counterpart },
        link: [flow.link], counterpartLink: [flow.otherLink], value: [flow.value],
        counterpartValue: [flow.otherValue], relation: 'eq' },
    ],
  };
  await control.evaluate(async profile => (await import(chrome.runtime.getURL('store/index.js'))).saveProfile(profile), profile);
}
async function recordSession() {
  await openPanel();
  await panel.getByLabel('Capture profile').selectOption({ label: 'Fixture inventory (T04)' });
  await panel.getByRole('button', { name: /^Start (recording|new session)$/ }).click();
  await until('Recording', async () => /Recording/.test(await statusText()));
  const before = fixture.requests.filter(r => r.flow === flow.name && r.phase === 'active').length;
  await tab.evaluate(() => window.runFixture());
  const active = fixture.requests.filter(r => r.flow === flow.name && r.phase === 'active').length - before;
  await until('requests captured', async () => (await store()).events.filter(e => e.kind === 'network').length >= active);
}

const report = {};
try {
  const product = await openBrowser();
  lines.push('# T04 findings, Mark Bug, screenshot and Copy report', '', `Chrome product: ${product}`,
    `Chrome executable: ${binary}`, 'Panel opened as an extension page at 360 px, pinned to the fixture tab with ?tabId.', '');
  await seedProfile();
  await recordSession();
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await until('Ended', async () => /Ended/.test(await statusText()));
  await panel.getByRole('button', { name: /^Findings/ }).click();

  const data = await store();
  const subjects = data.events.filter(e => e.kind === 'network' && e.route === flow.normalized);
  const byKey = new Map(subjects.map(e => [e.body.status === 'read' ? e.body.fields[flow.link] : 5, e]));
  const counterparts = data.events.filter(e => e.kind === 'network' && e.route === flow.counterpart);
  const idOf = key => byKey.get(key).id;
  const outcomeCounts = { PASS: 0, FAIL: 0, INCONCLUSIVE: 0 };
  for (const { outcomes } of expected) for (const outcome of outcomes) outcomeCounts[outcome]++;
  const issues = outcomeCounts.FAIL + outcomeCounts.INCONCLUSIVE;

  await check('findings list: filters and PASS counts', async () => {
    assert.equal(subjects.length, 7, '7 requests share the route');
    assert.equal(new Set(subjects.map(e => e.id)).size, 7);
    const text = await panel.getByTestId('finding-counts').innerText();
    assert.match(text, new RegExp(`PASS ${outcomeCounts.PASS}\\b`));
    assert.match(text, new RegExp(`FAIL ${outcomeCounts.FAIL}\\b`));
    assert.match(text, new RegExp(`INCONCLUSIVE ${outcomeCounts.INCONCLUSIVE}\\b`));
    assert.equal(await panel.locator('li.finding').count(), issues);
    await panel.getByRole('button', { name: /^FAIL \(/ }).click();
    assert.equal(await panel.locator('li.finding').count(), outcomeCounts.FAIL);
    assert.equal(await panel.locator('li.finding[data-verdict="INCONCLUSIVE"]').count(), 0);
    await panel.getByRole('button', { name: /^INCONCLUSIVE \(/ }).click();
    assert.equal(await panel.locator('li.finding').count(), outcomeCounts.INCONCLUSIVE);
    await panel.getByRole('button', { name: /^All issues/ }).click();
    return `fixture table: PASS ${outcomeCounts.PASS}, FAIL ${outcomeCounts.FAIL}, INCONCLUSIVE ${outcomeCounts.INCONCLUSIVE}; panel shows the same, ${issues} cards, filters work`;
  });

  await check('1a Copy "wrong type" FAIL: exact request, not a sibling', async () => {
    const id = idOf(2);
    assert.equal(expected[1].scenario, 'wrong type');
    assert.equal(expected[1].outcomes[0], 'FAIL');
    const item = card(id, 'type');
    await item.locator('summary').first().click();
    const text = await copyOf(item);
    report.wrongType = text;
    assert.equal(codeValue(field(text, 'Request id')), id);
    assert.equal(field(text, 'Verdict'), 'FAIL');
    assert.equal(codeValue(field(text, 'Session')), subjects[0].sessionId, 'session line intact');
    assert.equal(codeValue(field(text, 'Request')), `GET ${subjects[0].host}${flow.normalized}`);
    assert.match(field(text, 'Rule'), new RegExp(`^${flow.array} is array`));
    assert.equal(codeValue(field(text, 'Expected')), '"array"');
    assert.equal(codeValue(field(text, 'Actual')), '"string"');
    for (const sibling of subjects.filter(e => e.id !== id)) assert.ok(!text.includes(sibling.id), 'sibling id in report');
    return `7 requests on ${flow.normalized}; report names ${id.slice(0, 24)}..., verdict FAIL, expected "array", actual "string"; 6 sibling ids absent`;
  });
  await check('1b Copy INCONCLUSIVE findings: reason present', async () => {
    assert.deepEqual(expected[3].outcomes, ['PASS', 'PASS', 'INCONCLUSIVE']);
    const missing = card(idOf(4), 'compare');
    await missing.locator('summary').first().click();
    const text = await copyOf(missing);
    report.inconclusive = text;
    assert.equal(field(text, 'Verdict'), 'INCONCLUSIVE');
    assert.equal(codeValue(field(text, 'Request id')), idOf(4));
    assert.equal(field(text, 'Reason'), 'No matching counterpart');
    assert.ok(!text.includes('**Counterpart:**'));
    assert.deepEqual(expected[4].outcomes, ['INCONCLUSIVE', 'INCONCLUSIVE', 'INCONCLUSIVE']);
    const unreadable = card(idOf(5), 'type');
    await unreadable.locator('summary').first().click();
    const second = await copyOf(unreadable);
    assert.equal(field(second, 'Verdict'), 'INCONCLUSIVE');
    assert.match(field(second, 'Reason'), /unsupported-mime/);
    assert.match(second, /Response body unreadable: unsupported-mime/);
    return 'missing counterpart (reason "No matching counterpart", no counterpart ref) and unreadable body (reason unsupported-mime) copied with the right request ids';
  });
  await check('1c Copy cross-request FAIL: counterpart ref is the exact event', async () => {
    assert.deepEqual(expected[6].outcomes, ['PASS', 'PASS', 'FAIL']);
    const item = card(idOf(7), 'compare');
    await item.locator('summary').first().click();
    const text = await copyOf(item);
    report.crossRequest = text;
    const partner = counterparts.find(e => e.body.fields[flow.otherLink] === 7);
    assert.equal(codeValue(field(text, 'Request id')), idOf(7));
    assert.equal(field(text, 'Verdict'), 'FAIL');
    assert.ok(field(text, 'Counterpart').includes(partner.id), 'counterpart id');
    for (const other of counterparts.filter(e => e.id !== partner.id)) assert.ok(!text.includes(other.id));
    assert.equal(codeValue(field(text, 'Expected')), '{"relation":"eq","value":8}');
    assert.equal(codeValue(field(text, 'Actual')), '12');
    return `counterpart ${partner.id.slice(0, 24)}... (origin 7); expected {"relation":"eq","value":8}, actual 12; other ${counterparts.length - 1} counterparts absent`;
  });

  await check('2a Mark Bug: annotation in report, masked in storage and report', async () => {
    const wrong = card(idOf(2), 'type');
    await panel.bringToFront();
    const note = `Opened the list, clicked save. token=${typedTokens[1]} also ${typedTokens[0]} and Bearer ${typedTokens[2]}`;
    await wrong.getByLabel('What did you do? (short note)').fill(note);
    await wrong.getByRole('button', { name: 'Mark as bug' }).click();
    await wrong.getByTestId('bug-note').waitFor();
    const stored = (await store()).extras.annotations;
    assert.equal(stored.length, 1);
    for (const token of typedTokens) assert.ok(!stored[0].text.includes(token), 'token in stored annotation');
    assert.match(stored[0].text, /Opened the list, clicked save\./);
    assert.match(stored[0].text, /\[REDACTED\]/);
    const text = await copyOf(wrong);
    report.marked = text;
    assert.match(text, /^> Opened the list, clicked save\. token=\[REDACTED\] also \[REDACTED\] and \[REDACTED\]$/m);
    return `stored note: "${stored[0].text}"`;
  });
  await check('2b annotation persists after a panel reload', async () => {
    await reloadPanel();
    await panel.getByRole('button', { name: /^Findings/ }).click();
    const again = card(idOf(2), 'type');
    await again.locator('summary').first().waitFor();
    assert.match(await again.locator('summary').first().innerText(), /Bug marked/);
    await again.locator('summary').first().click();
    assert.match(await again.getByTestId('bug-note').innerText(), /Opened the list, clicked save\./);
    return 'card shows "Bug marked" and the masked note after reload';
  });

  const target = () => card(idOf(2), 'type');
  await check('3a screenshot: preview shown, Discard stores nothing', async () => {
    await panel.bringToFront();
    await target().getByRole('button', { name: 'Take screenshot' }).click();
    await target().getByTestId('shot-preview').waitFor({ timeout: 20000 });
    assert.ok(await target().locator('img[alt="Screenshot preview"]').evaluate(img => img.naturalWidth > 0));
    await target().getByTestId('shot-preview').scrollIntoViewIfNeeded();
    await panel.screenshot({ path: path.join(evidence, 'preview.png') });
    assert.equal((await store()).attachments.length, 0, 'nothing stored while previewing');
    await target().getByRole('button', { name: 'Discard' }).click();
    assert.equal(await target().getByTestId('shot-preview').count(), 0);
    assert.equal((await store()).attachments.length, 0, 'nothing stored after Discard');
    return 'preview rendered (preview.png); IndexedDB attachments 0 while previewing and after Discard';
  });
  await check('3b screenshot: Attach stores exactly one, named in the report, travels as a file', async () => {
    await target().getByRole('button', { name: 'Take screenshot' }).click();
    await target().getByTestId('shot-preview').waitFor({ timeout: 20000 });
    await target().getByRole('button', { name: 'Attach screenshot' }).click();
    await target().getByTestId('shot-attached').waitFor();
    const stored = (await store()).attachments;
    assert.equal(stored.length, 1);
    const attached = stored[0];
    const bytes = Buffer.from(attached.bytes, 'base64');
    assert.deepEqual(bytes.subarray(0, 8), PNG);
    assert.ok(bytes.length > 1000);
    const text = await copyOf(target());
    assert.ok(field(text, 'Screenshot').includes(attached.name), 'report names the file');
    report.withScreenshot = text;
    const [download] = await Promise.all([
      panel.waitForEvent('download'), target().getByRole('button', { name: 'Save file' }).click()]);
    const saved = path.join(evidence, 'saved-' + download.suggestedFilename());
    await download.saveAs(saved);
    assert.equal(download.suggestedFilename(), attached.name);
    assert.ok(Buffer.from(await readFile(saved)).equals(bytes), 'downloaded file differs from the stored image');
    await target().getByRole('button', { name: 'Copy image' }).click();
    await target().getByText('Image copied to the clipboard.').waitFor();
    const handed = await lastCopied('image/png');
    assert.equal(handed.size, bytes.length, 'Clipboard API received the stored PNG');
    const dims = buffer => `${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`;
    const readback = 'headless Chrome does not expose the OS clipboard here; the OS clipboard is verified in the native run';
    assert.equal((await store()).attachments.length, 1, 'still exactly one attachment');
    return `1 attachment ${attached.name} (${bytes.length} bytes, ${dims(bytes)} px); report line: ${field(text, 'Screenshot')}; Save file is byte-identical; Copy image handed the same ${handed.size} bytes to the Clipboard API (${readback})`;
  });

  await check('4 fake tokens: 0 hits in IndexedDB and copied reports', async () => {
    const now = await store();
    const { attachments, ...rest } = now;
    const everything = JSON.stringify({ ...rest, attachmentNames: attachments.map(a => a.name) });
    const reports = copiedTexts.join('\n');
    const hits = markers.filter(marker => everything.includes(marker) || reports.includes(marker));
    assert.deepEqual(hits, []);
    return `${markers.length} markers (2 fixture response tokens, 3 typed into the note) x IndexedDB (sessions, events, profiles, annotations, attachment metadata) and ${copiedTexts.length} copied reports: 0 hits. Image bytes are not text-scanned.`;
  });

  await check('5 clipboard denied: clear error and manual-copy text', async () => {
    await panel.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true, value: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')),
      });
    });
    await target().getByRole('button', { name: 'Copy report' }).click();
    const alert = target().getByTestId('copy-error');
    await alert.waitFor();
    assert.equal(await target().getByTestId('copy-result').count(), 0, 'no success message');
    const message = await alert.innerText();
    assert.match(message, /Could not copy: Write permission denied/);
    const manual = await alert.locator('textarea').inputValue();
    assert.match(manual, /^- \*\*Verdict:\*\* FAIL$/m);
    await alert.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: path.join(evidence, 'clipboard-denied.png') });
    return `error shown: "${message.split('\n')[0]}"; report text offered in a read-only box; no success message (simulated denial: navigator.clipboard.writeText rejects NotAllowedError)`;
  });

  await check('2c Clear session removes annotations and attachments', async () => {
    const before = await store();
    await writeFile(path.join(evidence, 'store-before-clear.json'), JSON.stringify({
      events: before.dump.eventCount, annotations: before.extras.annotations.length,
      attachments: before.extras.attachments.map(a => ({ name: a.name, byteLength: a.byteLength })),
    }, null, 2) + '\n');
    await reloadPanel();
    await panel.getByRole('button', { name: 'Clear session' }).click();
    await panel.getByRole('button', { name: 'Delete session' }).click();
    await until('cleared', async () => (await store()).dump.sessions.length === 0);
    const after = await store();
    await writeFile(path.join(evidence, 'store-after-clear.json'), JSON.stringify({
      events: after.dump.eventCount, annotations: after.extras.annotations.length,
      attachments: after.extras.attachments.length,
    }, null, 2) + '\n');
    assert.equal(before.extras.annotations.length, 1);
    assert.equal(before.extras.attachments.length, 1);
    assert.deepEqual([after.dump.eventCount, after.extras.annotations.length, after.extras.attachments.length], [0, 0, 0]);
    return `before: ${before.dump.eventCount} events, 1 annotation, 1 attachment; after: 0, 0, 0`;
  });
  await panel.close();

  // ---- Second session: live arrival, keyboard, focus and 360 px ----
  await recordSession();
  await panel.getByRole('button', { name: /^Findings/ }).click();
  await check('6 360 px: expected/actual and Copy readable, no horizontal scroll', async () => {
    const first = panel.locator('li.finding').first();
    await first.waitFor();
    const metrics = await panel.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; };
      const cardEl = document.querySelector('li.finding');
      return {
        doc: document.documentElement.scrollWidth, list: document.querySelector('.finding-list').scrollWidth,
        listClient: document.querySelector('.finding-list').clientWidth,
        expact: box(cardEl.querySelector('.expact')), copy: box(cardEl.querySelector('.card-actions button')),
        route: box(cardEl.querySelector('.route')), counts: box(document.querySelector('.counts')),
      };
    });
    assert.ok(metrics.doc <= 360 && metrics.list <= metrics.listClient, JSON.stringify(metrics));
    for (const name of ['expact', 'copy', 'route', 'counts']) {
      assert.ok(metrics[name].left >= 0 && metrics[name].right <= 360, `${name} outside viewport`);
    }
    await panel.screenshot({ path: path.join(evidence, '360-findings.png') });
    await first.locator('summary').first().click();
    await first.getByRole('button', { name: 'Take screenshot' }).scrollIntoViewIfNeeded();
    const open = await panel.evaluate(() => [document.documentElement.scrollWidth,
      document.querySelector('.finding-list').scrollWidth, document.querySelector('.finding-list').clientWidth]);
    assert.ok(open[0] <= 360 && open[1] <= open[2], 'open card overflows: ' + open);
    await panel.screenshot({ path: path.join(evidence, '360-finding-open.png') });
    await first.locator('summary').first().click();
    return `document ${metrics.doc}px, list ${metrics.list}/${metrics.listClient}px; expected/actual, route and Copy inside 0-360; screenshots 360-findings.png, 360-finding-open.png`;
  });
  await check('6 keyboard: Tab/Enter reaches a finding and Copy; focus stays when events arrive', async () => {
    await panel.bringToFront();
    await panel.getByRole('button', { name: /^All issues/ }).focus();
    let reached = false;
    for (let i = 0; i < 4 && !reached; i++) {
      await panel.keyboard.press('Tab');
      reached = await panel.evaluate(() => document.activeElement?.tagName === 'SUMMARY' && !!document.activeElement.closest('li.finding'));
    }
    assert.ok(reached, 'Tab reaches a finding summary');
    await panel.keyboard.press('Enter');
    const focusedKey = () => panel.evaluate(() => {
      const li = document.activeElement?.closest('li.finding');
      return li ? [document.activeElement.tagName, li.dataset.request, li.dataset.rule, li.querySelector('details').open] : null;
    });
    const before = await focusedKey();
    assert.equal(before[3], true, 'Enter opens the finding');
    const events = (await store()).events.length;
    await tab.evaluate(() => fetch('/catalog/v1.2.3/list?key=3&phase=live').then(r => r.arrayBuffer()));
    await until('new event stored', async () => (await store()).events.length > events);
    await until('card for the new request', async () => await panel.locator('li.finding').count() > issues);
    assert.deepEqual(await focusedKey(), before, 'focus and open state unchanged');
    let onCopy = false;
    for (let i = 0; i < 80 && !onCopy; i++) {
      await panel.keyboard.press('Tab');
      onCopy = await panel.evaluate(() => document.activeElement?.textContent === 'Copy report' &&
        document.activeElement.closest('li.finding')?.dataset.request === document.querySelector('li.finding').dataset.request);
    }
    assert.ok(onCopy, 'Tab reaches Copy report');
    const outline = await panel.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.notEqual(outline, 'none');
    await panel.keyboard.press('Enter');
    await panel.locator('li.finding').first().getByTestId('copy-result').waitFor();
    const { text } = await lastCopied();
    assert.match(text, /^- \*\*Verdict:\*\* (FAIL|INCONCLUSIVE)$/m);
    return 'Tab reached a finding summary, Enter opened it, a new request/finding arrived without moving focus or closing it; Tab reached Copy report with a visible outline and Enter copied';
  });
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await until('Ended', async () => /Ended/.test(await statusText()));

  await check('Mark Bug on a timeline request (no rule)', async () => {
    await panel.getByRole('button', { name: 'Timeline' }).click();
    const row = panel.locator('li[data-kind=network]').filter({ hasText: '/outside' }).first();
    await row.locator('summary').first().click();
    await row.getByLabel('What did you do? (short note)').fill('Opened outside page');
    await row.getByRole('button', { name: 'Mark as bug' }).click();
    await row.getByTestId('bug-note').waitFor();
    await row.getByRole('button', { name: 'Copy report' }).click();
    await row.getByTestId('copy-result').waitFor();
    const { text } = await lastCopied();
    report.moment = text;
    assert.equal(field(text, 'Verdict'), 'MARKED BY QA (no rule)');
    assert.match(text, /^> Opened outside page$/m);
    assert.ok(codeValue(field(text, 'Request')).endsWith('/outside'));
    return 'timeline row marked, report copied with the note and no rule fields';
  });

  const samples = {
    'sample-report-wrong-type.md': report.wrongType, 'sample-report-with-screenshot.md': report.withScreenshot,
    'sample-report-inconclusive.md': report.inconclusive, 'sample-report-cross-request.md': report.crossRequest,
    'sample-report-timeline-mark.md': report.moment,
  };
  for (const [name, content] of Object.entries(samples)) {
    for (const marker of markers) assert.ok(!(content ?? '').includes(marker), `marker in ${name}`);
    await writeFile(path.join(evidence, name), content ?? '');
  }
} catch (error) {
  failures.push(error);
  lines.push(`- ERROR: ${error.stack}`);
} finally {
  await context?.close();
  await fixture.close();
  const resolved = await realpath(userData).catch(() => null);
  if (resolved && path.dirname(resolved) === temp && path.basename(resolved).startsWith('qa-workbench-t04-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
lines.push('', 'Copy checks record the exact text or image handed to the Clipboard API (the success message is shown only after the write resolves). Playwright runs Chrome headless, where writes do not reach the OS clipboard, so OS clipboard read-back is proven only in the native run (native-copy.md).');
const text = lines.join('\n') + '\n';
for (const marker of markers) assert.ok(!text.includes(marker), 'marker in comparison.md');
await writeFile(path.join(evidence, 'comparison.md'), text);
console.log(text);
if (failures.length) { console.error('T04 acceptance failed'); process.exit(1); }
