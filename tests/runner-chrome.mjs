import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { apiFixture } from '../fixtures/api.mjs';
import { fakeSecret, framed, scenarioFor, secretHits, until } from './runner-helpers.mjs';

const base = await mkdtemp(join(tmpdir(), 'qaw-runner-chrome-'));
const local = join(base, 'local');
const extension = join(base, 'extension');
const profile = join(base, 'profile');
const env = { ...process.env, LOCALAPPDATA: local };
const hostName = 'com.qaworkbench.runner';
const registryPaths = ['Google\\Chrome', 'Chromium'].map(browser =>
  'HKCU\\SOFTWARE\\' + browser + '\\NativeMessagingHosts\\' + hostName);
const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');

function registry(path, view) {
  try {
    return execFileSync(reg, ['query', path, '/ve', '/reg:' + view], { windowsHide: true, stdio: 'pipe' }).toString();
  } catch (error) {
    if (error.status === 1) return null;
    throw error;
  }
}

function runSetup(...args) {
  return execFileSync(process.execPath, ['runner/setup.mjs', ...args], { env, encoding: 'utf8', windowsHide: true });
}

const launch = () => chromium.launchPersistentContext(profile, {
  channel: 'chromium', executablePath: chromium.executablePath(), headless: true, env,
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
});

async function control(context) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/manifest.json');
  return {
    extensionId, page,
    route: message => page.evaluate(input => chrome.runtime.sendMessage(input), message),
  };
}

let context;
let fixture;
let ipv4Fixture;
let installed = false;
try {
  // Do not replace a registration absent from this isolated test.
  for (const key of registryPaths) for (const view of ['32', '64']) {
    assert.equal(registry(key, view), null, 'A native host is already registered in this view.');
  }
  await cp('dist', extension, { recursive: true });
  const path = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  assert.ok(manifest.optional_permissions.includes('nativeMessaging'));
  // Exercise the real Chrome pipes without depending on user interaction with the permission dialog.
  manifest.optional_permissions = manifest.optional_permissions.filter(name => name !== 'nativeMessaging');
  manifest.permissions.push('nativeMessaging');
  await writeFile(path, JSON.stringify(manifest));
  context = await launch();
  let connection = await control(context);
  const cdp = await context.newCDPSession(connection.page);
  const browser = (await cdp.send('Browser.getVersion')).product;
  await cdp.detach();

  const missing = await connection.route({ type: 'runner.hello' });
  assert.equal(missing.code, 'not-installed', JSON.stringify(missing));
  installed = true;
  const setup = runSetup('setup', '--extension-id', connection.extensionId);
  const registrations = registryPaths.flatMap(key => ['32', '64'].map(view => {
    assert.match(registry(key, view), /com\.qaworkbench\.runner\.json/);
    return { key, view };
  }));
  const host = join(local, 'QAWorkbench', 'runner');
  const nativeManifest = JSON.parse(await readFile(join(host, 'host', hostName + '.json'), 'utf8'));
  assert.deepEqual(nativeManifest.allowed_origins, ['chrome-extension://' + connection.extensionId + '/']);
  const chromiumKey = registryPaths[1];
  for (const view of ['32', '64']) {
    if (registry(chromiumKey, view)) execFileSync(reg, ['delete', chromiumKey, '/f', '/reg:' + view], { stdio: 'pipe' });
  }
  const hello = await connection.route({ type: 'runner.hello' });
  for (const view of ['32', '64']) execFileSync(reg, ['add', chromiumKey, '/ve', '/t', 'REG_SZ', '/d',
    join(host, 'host', hostName + '.json'), '/f', '/reg:' + view], { stdio: 'pipe' });
  assert.equal(hello.ok, true, JSON.stringify(hello));
  assert.equal(hello.engines.find(info => info.engine === 'jmeter').version, '5.6.3');
  assert.equal(hello.engines.find(info => info.engine === 'k6').version, 'v2.4.0');
  const admitted = 'http://127.0.0.2:9999';
  assert.match(runSetup('allow', admitted), /Allowed/);
  assert.ok((await connection.route({ type: 'runner.hello' })).allowedTargets.includes(admitted));
  assert.match(runSetup('disallow', admitted), /Disallowed/);
  assert.deepEqual((await connection.route({ type: 'runner.hello' })).allowedTargets, ['loopback']);

  async function completedStatus(runId) {
    return until(async () => {
      const reply = await connection.route({ type: 'runner.status', runId });
      assert.equal(reply.ok, true);
      if (['failed', 'canceled', 'timed-out'].includes(reply.status.state)) throw new Error(JSON.stringify(reply.status));
      return reply.status.state === 'completed' && reply.status;
    }, 35000);
  }

  ipv4Fixture = await apiFixture({ ports: [0, 0], ipv4Only: true });
  const demo = scenarioFor(new URL(ipv4Fixture.urls[0]).origin, '/inventory', { duration: 10 });
  demo.workload.rampUpSeconds = 2;
  await connection.route({ type: 'perf.saveScenario', scenario: demo });
  const jmeterStart = await connection.route({ type: 'runner.start', engine: 'jmeter',
    scenarioId: demo.id, requestId: 'chrome-jmeter-demo', secrets: {} });
  assert.equal(jmeterStart.ok, true, JSON.stringify(jmeterStart));
  await completedStatus(jmeterStart.runId);
  const jmeterResult = await connection.route({ type: 'runner.collect', runId: jmeterStart.runId });
  assert.equal(jmeterResult.ok, true);
  assert.ok(jmeterResult.run.overall.samples > 0);
  assert.equal(jmeterResult.run.overall.errors, 0);
  assert.equal(jmeterResult.run.verdicts[1].status, 'PASS');

  fixture = await apiFixture({ ports: [0, 0] });
  const origin = 'http://[::1]:' + new URL(fixture.urls[0]).port;
  const scenario = scenarioFor(origin, '/inventory', { secret: true, duration: 10 });
  scenario.workload.rampUpSeconds = 2;
  const saved = await connection.route({ type: 'perf.saveScenario', scenario });
  assert.equal(saved.ok, true);
  const start = await connection.route({ type: 'runner.start', engine: 'k6',
    scenarioId: scenario.id, requestId: 'chrome-demo', secrets: { token: fakeSecret, 'header-secret': fakeSecret } });
  assert.equal(start.ok, true, JSON.stringify(start));
  await until(async () => (await connection.route({ type: 'runner.status', runId: start.runId })).status?.state === 'running');
  const workerSession = await context.newCDPSession(connection.page);
  const { targetInfos } = await workerSession.send('Target.getTargets');
  const worker = targetInfos.find(info => info.type === 'service_worker' &&
    info.url === 'chrome-extension://' + connection.extensionId + '/background/index.js');
  assert.ok(worker, 'The extension service worker has no DevTools target.');
  assert.equal((await workerSession.send('Target.closeTarget', { targetId: worker.targetId })).success, true);
  await until(async () => !(await workerSession.send('Target.getTargets')).targetInfos.some(info =>
    info.targetId === worker.targetId));
  const outside = await framed({ type: 'status', runId: start.runId }, env);
  assert.equal(outside.status.state, 'running', JSON.stringify(outside));
  await workerSession.detach();
  const current = await connection.route({ type: 'runner.current' });
  assert.equal(current.current.start.runId, start.runId);
  assert.ok(['preparing', 'running', 'completed'].includes(current.current.status.state));
  const status = await completedStatus(start.runId);
  const completed = await connection.route({ type: 'runner.collect', runId: start.runId });
  assert.equal(completed.ok, true, JSON.stringify(completed));
  assert.ok(completed.run?.overall.samples > 0);
  assert.equal(completed.run.overall.errors, 0);
  const exported = await connection.route({ type: 'export.document', kind: 'performance-run', id: start.runId, format: 'json' });
  assert.ok(!exported.file.text.includes(fakeSecret), 'A runtime secret appeared in export.');
  const dbScan = await connection.page.evaluate(async marker => {
    const databases = await indexedDB.databases();
    let hits = 0;
    for (const { name } of databases) {
      const found = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of found.objectStoreNames) {
        const values = await new Promise((resolve, reject) => {
          const request = found.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        hits += Number(JSON.stringify(values).includes(marker));
      }
      found.close();
    }
    return { databases: databases.length, hits };
  }, fakeSecret);
  assert.equal(dbScan.hits, 0);
  const scan = await secretHits(host);
  assert.equal(scan.hits, 0);
  await context.close();
  context = undefined;
  const uninstall = runSetup('uninstall');
  installed = false;
  for (const { key, view } of registrations) assert.equal(registry(key, view), null);
  await assert.rejects(readFile(join(host, 'config.json')), { code: 'ENOENT' });
  console.log(JSON.stringify({ browser, setup: setup.trim(), uninstall: uninstall.trim(), registrations,
    usedGoogleKeyWithoutChromiumKey: true, jmeter: { targets: jmeterStart.targets, metrics: jmeterResult.run.overall },
    targets: start.targets, stateWhileServiceWorkerStopped: outside.status.state,
    stateAfterRestart: current.current.status.state, resultBytes: status.resultBytes,
    metrics: completed.run.overall, local: completed.run.local, runnerFiles: scan, indexedDb: dbScan, exportHits: 0 }, null, 2));
} finally {
  await context?.close();
  await fixture?.close();
  await ipv4Fixture?.close();
  if (installed) {
    try { runSetup('uninstall'); } catch (error) { console.error('Test cleanup could not uninstall: ' + error.message); }
  }
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
