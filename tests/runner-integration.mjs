import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { apiFixture } from '../fixtures/api.mjs';
import { LIMITS } from '../runner/config.mjs';
import { discoverVersions, execution, resultName } from '../runner/engines.mjs';
import { RUNNER_DB_NAME } from '../dist/runner/journal.js';
import { dumpStore, listPerfRuns, listScenarios } from '../dist/store/index.js';
import { draftFor, fakeSecret, framed, scenarioFor, secretHits, until } from './runner-helpers.mjs';

const paths = {
  jmeter: process.env.QAW_TEST_JMETER ?? 'D:\\DevTools\\perf\\apache-jmeter-5.6.3',
  java: process.env.QAW_TEST_JAVA ?? 'D:\\DevTools\\perf\\jdk-21.0.13.1+2-jre',
  k6: process.env.QAW_TEST_K6 ?? 'D:\\DevTools\\perf\\k6-v2.4.0-windows-amd64\\k6.exe',
};
const secretValues = { token: fakeSecret, 'header-secret': fakeSecret };
const terminal = new Set(['completed', 'failed', 'canceled', 'timed-out']);
const sender = { id: 'runner-test' };

// The fixture scenarios have unquoted sampler names and status fields. This calculation deliberately
// reads the raw file directly and does not call the production parser or metric helpers.
function independent(text, engine) {
  const [fields, ...data] = text.trim().split(/\r?\n/).map(row => row.split(','));
  const col = name => fields.indexOf(name);
  const samples = [];
  let errors = 0;
  if (engine === 'jmeter') {
    for (const row of data) {
      const start = Number(row[col('timeStamp')]), elapsed = Number(row[col('elapsed')]);
      samples.push({ start, end: start + elapsed, elapsed });
      if (row[col('success')] === 'false') errors++;
    }
  } else {
    for (const row of data) {
      if (row[0] === 'http_req_duration') {
        const end = Number(row[1]) * 1000, elapsed = Number(row[2]);
        samples.push({ start: end - elapsed, end, elapsed });
      }
      if (row[0] === 'http_req_failed' && Number(row[2]) === 1) errors++;
    }
  }
  const window = Math.max(...samples.map(item => item.end)) - Math.min(...samples.map(item => item.start));
  const elapsed = samples.map(item => item.elapsed).sort((a, b) => a - b);
  return { samples: samples.length, errors, errorRatePct: errors / samples.length * 100,
    p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1], throughputPerSec: samples.length * 1000 / window };
}

function readJournal() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(RUNNER_DB_NAME);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const entries = db.transaction('journal').objectStore('journal').getAll();
      entries.onsuccess = () => { db.close(); resolve(entries.result); };
      entries.onerror = () => { db.close(); reject(entries.error); };
    };
  });
}

test('native runner and background routes against local fixture servers', { timeout: 150000 }, async t => {
  const versions = discoverVersions(paths);
  assert.equal(versions.jmeter, '5.6.3', 'Install JMeter 5.6.3 and set QAW_TEST_JAVA / QAW_TEST_JMETER if needed.');
  assert.equal(versions.k6, 'v2.4.0', 'Install k6 v2.4.0 and set QAW_TEST_K6 if needed.');
  const root = await mkdtemp(join(tmpdir(), 'qaw-runner-integration-'));
  const env = { ...process.env, LOCALAPPDATA: root };
  const home = join(root, 'QAWorkbench', 'runner');
  const runDir = id => join(home, 'runs', id);
  const baseConfig = { paths, versions, limits: { ...LIMITS }, allowedTargets: ['loopback'] };
  let listener;
  let allowNative = false;
  let nativeStarts = 0;
  let dropStartReply = false;
  const native = message => framed(message, env);
  const route = message => new Promise(resolve => {
    assert.equal(listener(message, sender, resolve), true);
  });
  globalThis.chrome = {
    sidePanel: { setPanelBehavior: async () => {} },
    permissions: { contains: async () => allowNative },
    runtime: { id: sender.id, onMessage: { addListener: callback => { listener = callback; } },
      sendNativeMessage: (name, message, callback) => {
        assert.equal(name, 'com.qaworkbench.runner');
        if (message.type === 'run') nativeStarts++;
        void native(message).then(reply => {
          if (message.type === 'run' && dropStartReply) {
            dropStartReply = false;
            callback(undefined);
          } else callback(reply);
        }, () => callback(undefined));
      } },
  };

  let fixture;
  let slow;
  let slowRequests = 0;
  let outside;
  let outsideRequests = 0;
  let redirect;
  const startMessage = (requestId, scenario, engine = 'jmeter', secrets = {}) =>
    ({ type: 'run', engine, requestId, secrets, scenario });
  const waitState = runId => until(async () => {
    const reply = await native({ type: 'status', runId });
    assert.equal(reply.ok, true);
    return terminal.has(reply.status.state) && reply.status;
  });
  const saveConfig = (current = baseConfig) => writeFile(join(home, 'config.json'), JSON.stringify(current));

  try {
    await mkdir(home, { recursive: true });
    await import('../dist/background/index.js');
    fixture = await apiFixture({ ports: [0, 0], ipv4Only: true });
    const origin = new URL(fixture.urls[0]).origin;
    t.diagnostic('Flow D at ' + origin + ', JMeter ' + versions.jmeter + ', k6 ' + versions.k6);

    await t.test('permission, installation, protocol and capability responses', async () => {
      assert.equal((await route({ type: 'runner.hello' })).code, 'permission-missing');
      allowNative = true;
      assert.equal((await route({ type: 'runner.hello' })).code, 'not-installed');
      await saveConfig();
      assert.equal((await native({ type: 'hello', protocol: 77 })).code, 'protocol-mismatch');
      const hello = await route({ type: 'runner.hello' });
      assert.deepEqual(hello.engines, [{ engine: 'jmeter', available: true, version: versions.jmeter },
        { engine: 'k6', available: true, version: versions.k6 }]);
    });

    await t.test('rejects unallowed targets, missing secrets, unknown commands and an unavailable Java runtime', async () => {
      const forbidden = await native(startMessage('bad-origin', scenarioFor('http://192.0.2.44:4713')));
      assert.equal(forbidden.code, 'target-not-allowed');
      assert.deepEqual(forbidden.details, ['http://192.0.2.44:4713']);
      const missing = await native(startMessage('missing-secret', scenarioFor(origin, undefined, { secret: true })));
      assert.equal(missing.code, 'missing-secret');
      assert.deepEqual(missing.details.sort(), ['header-secret', 'token']);
      assert.equal((await native({ type: 'shell', command: 'unsupported' })).code, 'invalid-scenario');
      await saveConfig({ ...baseConfig, paths: { ...paths, java: join(root, 'missing-java') } });
      const unavailable = await native(startMessage('unavailable', scenarioFor(origin)));
      assert.equal(unavailable.code, 'engine-unavailable');
      assert.match(unavailable.message, /Java unavailable/);
      await saveConfig();
    });

    await t.test('the sent-request route saves the sent snapshot and refuses to replace a populated scenario', async () => {
      const sentDraft = draftFor(origin);
      const request = { type: 'perf.addSentRequest', mode: 'new', draft: sentDraft, sourceEventId: 'last-send' };
      const made = await route(request);
      assert.equal(made.ok, true);
      assert.equal(made.scenario.steps[0].draft.query[0].value, '2');
      assert.deepEqual(made.scenario.steps[0].source, { kind: 'sent', eventId: 'last-send' });
      assert.deepEqual(made.scenario.workload, { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 });
      assert.equal((await route(request)).ok, false);
      const appended = await route({ ...request, mode: 'append', draft: draftFor(origin, '/inventory/error') });
      assert.equal(appended.scenario.steps.length, 2);
      assert.deepEqual(appended.scenario.steps[0], made.scenario.steps[0]);
    });

    for (const engine of ['jmeter', 'k6']) {
      for (const knownError of [false, true]) {
        await t.test(engine + (knownError ? ' known HTTP failures' : ' clean Flow D'), async () => {
          const scenario = scenarioFor(origin, knownError ? '/inventory/error' : '/inventory',
            { secret: true, duration: 3 });
          const requestId = 'routes-' + engine + '-' + knownError;
          await route({ type: 'perf.saveScenario', scenario });
          const msg = { type: 'runner.start', scenarioId: scenario.id, engine, requestId, secrets: secretValues };
          const sentBefore = nativeStarts;
          const [start, duplicate] = await Promise.all([route(msg), route(msg)]);
          assert.equal(start.ok, true, JSON.stringify(start));
          assert.deepEqual(duplicate, start);
          assert.equal(nativeStarts - sentBefore, 1);
          assert.match(start.targets[0], /token=%5Bredacted%5D$/);
          const direct = await native(startMessage(requestId, scenario, engine, secretValues));
          assert.deepEqual(direct, start);
          const recovered = await native({ type: 'status', requestId });
          assert.deepEqual(recovered.start, start);
          const byRoute = await route({ type: 'runner.status', runId: start.runId });
          assert.deepEqual(byRoute.start, start);
          // A scenario edit after launch must not change the saved run's original thresholds.
          await route({ type: 'perf.saveScenario', scenario: { ...scenario, thresholds: { errorRatePct: 100 } } });
          const status = await waitState(start.runId);
          assert.equal(status.state, 'completed', JSON.stringify(status));
          const file = join(runDir(start.runId), resultName(engine));
          const text = await readFile(file, 'utf8');
          assert.equal((await secretHits(runDir(start.runId))).hits, 0);
          const standalone = independent(text, engine);
          const collection = await route({ type: 'runner.collect', runId: start.runId });
          assert.equal(collection.ok, true, JSON.stringify(collection));
          const run = collection.run;
          assert.deepEqual(run.overall, standalone);
          assert.ok(run.overall.samples > 0);
          assert.equal(run.overall.errorRatePct, knownError ? 100 : 0);
          assert.deepEqual(run.verdicts.find(item => item.metric === 'errorRatePct'),
            { metric: 'errorRatePct', status: knownError ? 'FAIL' : 'PASS', expected: '≤ 0 %',
              actual: (knownError ? '100' : '0') + ' %', samples: standalone.samples });
          assert.equal(run.local.engineVersion, versions[engine]);
          assert.equal(run.local.partial, false);
          assert.deepEqual((await route({ type: 'runner.collect', runId: start.runId })).run, run);
          const current = await route({ type: 'runner.current' });
          assert.equal(current.current.collectedRunId, run.id);
          assert.equal(current.current.scenarioId, scenario.id);
          const summary = await route({ type: 'summary.run', runId: run.id });
          assert.equal(summary.ok, true);
          const exports = [];
          for (const format of ['json', 'markdown']) {
            const exported = await route({ type: 'export.document', kind: 'performance-run', id: run.id, format });
            assert.equal(exported.ok, true);
            assert.ok(!exported.file.text.includes(fakeSecret), format + ' export contains a secret');
            assert.ok(exported.file.text.includes(versions[engine]));
            assert.ok(exported.file.text.includes(origin));
            if (format === 'json') assert.deepEqual(JSON.parse(exported.file.text).context.local, run.local);
            exports.push(format);
          }
          assert.ok(fixture.requests.some(item => item.path === (knownError ? '/inventory/error' : '/inventory') &&
            item.headers['x-test-secret'] === fakeSecret && item.query.some(([key, value]) =>
              key === 'token' && value === fakeSecret)), 'The fixture did not receive both runtime secrets');
          t.diagnostic(JSON.stringify({ engine, knownError, target: start.targets[0], metrics: standalone,
            verdict: run.verdicts[1], exports, runFiles: (await readdir(runDir(start.runId))).sort(),
            resultHeader: text.split(/\r?\n/, 1)[0] }));
        });
      }
    }

    await t.test('lost start acknowledgement recovers by requestId and does not persist runtime secrets', async () => {
      const scenario = scenarioFor(origin, '/inventory', { secret: true });
      await route({ type: 'perf.saveScenario', scenario });
      dropStartReply = true;
      const lost = await route({ type: 'runner.start', scenarioId: scenario.id, engine: 'k6',
        requestId: 'lost-reply', secrets: secretValues });
      assert.equal(lost.code, 'internal');
      const current = await route({ type: 'runner.current' });
      assert.equal(current.current.start.requestId, 'lost-reply');
      assert.equal(current.current.scenarioId, scenario.id);
      await waitState(current.current.start.runId);
      const recovered = await route({ type: 'runner.collect', runId: current.current.start.runId });
      assert.equal(recovered.ok, true);
      assert.ok(recovered.run.overall.samples > 0);
    });

    await t.test('simultaneous native requests share one run; Stop kills the engine and preserves partial samples', async () => {
      const scenario = scenarioFor(origin, '/inventory', { duration: 15, thinkTime: 125 });
      const request = startMessage('cancel', scenario);
      const [one, two] = await Promise.all([native(request), native(request)]);
      assert.equal(one.ok, true, JSON.stringify(one));
      assert.deepEqual(two, one);
      assert.equal((await native(startMessage('busy-other', scenario))).code, 'busy');
      assert.equal((await route({ type: 'runner.collect', runId: one.runId })).code, 'busy');
      await until(async () => {
        const { status } = await native({ type: 'status', runId: one.runId });
        return status.state === 'running' && status.resultBytes > 500;
      });
      const { enginePid, supervisorPid } = JSON.parse(await readFile(join(runDir(one.runId), 'status.json'), 'utf8'));
      assert.ok(enginePid > 0 && supervisorPid > 0);
      const stopped = await route({ type: 'runner.stop', runId: one.runId });
      assert.equal(stopped.ok, true);
      const status = await waitState(one.runId);
      assert.equal(status.state, 'canceled');
      assert.equal(status.partial, true);
      assert.throws(() => process.kill(enginePid, 0), /ESRCH/);
      await until(() => {
        try { process.kill(supervisorPid, 0); return false; } catch (error) { return error.code === 'ESRCH'; }
      });
      const imported = await route({ type: 'runner.collect', runId: one.runId });
      assert.equal(imported.ok, true, JSON.stringify(imported));
      assert.ok(imported.run.overall.samples > 0);
      assert.equal(imported.run.local.partial, true);
      t.diagnostic(JSON.stringify({ canceled: status.state, processExited: true, supervisorExited: true,
        retainedSamples: imported.run.overall.samples }));
    });

    await t.test('hard timeout stops a real JMeter process blocked on a loopback fixture', async () => {
      slow = createServer(() => { slowRequests++; });
      slow.listen(0, '127.0.0.1');
      await once(slow, 'listening');
      await saveConfig({ ...baseConfig, limits: { ...LIMITS, runTimeoutSeconds: 5 } });
      const scenario = scenarioFor('http://127.0.0.1:' + slow.address().port, '/hang');
      const start = await native(startMessage('timeout', scenario));
      assert.equal(start.ok, true);
      const status = await waitState(start.runId);
      assert.equal(status.state, 'timed-out', JSON.stringify(status));
      assert.equal(status.partial, true);
      assert.ok(slowRequests > 0);
      const { enginePid } = JSON.parse(await readFile(join(runDir(start.runId), 'status.json'), 'utf8'));
      assert.throws(() => process.kill(enginePid, 0), /ESRCH/);
      assert.match(status.messageTail[0], /time limit/);
      t.diagnostic(JSON.stringify({ timedOut: status.state, heldRequests: slowRequests, engineExited: true }));
    });

    await t.test('engine nonzero exit produces a failed status and no collected samples', async () => {
      await saveConfig({ ...baseConfig, paths: { ...paths, k6: process.execPath } });
      const start = await native(startMessage('failure', scenarioFor(origin), 'k6'));
      assert.equal(start.ok, true);
      const status = await waitState(start.runId);
      assert.equal(status.state, 'failed');
      assert.equal(status.partial, true);
      assert.ok(status.exitCode);
      assert.match(status.messageTail[0], /exited with code/);
      const collected = await route({ type: 'runner.collect', runId: start.runId });
      assert.equal(collected.run, null);
      await saveConfig();
    });

    await t.test('both engines decline redirects to an origin outside the allow-list', async () => {
      outside = createServer((_req, res) => { outsideRequests++; res.end(); });
      outside.listen(0, '127.0.0.1');
      await once(outside, 'listening');
      const target = 'http://localhost:' + outside.address().port;
      redirect = createServer((_req, res) => res.writeHead(302, { Location: target }).end());
      redirect.listen(0, '127.0.0.1');
      await once(redirect, 'listening');
      const admitted = 'http://127.0.0.1:' + redirect.address().port;
      await saveConfig({ ...baseConfig, allowedTargets: [admitted] });
      for (const engine of ['jmeter', 'k6']) {
        const start = await native(startMessage('redirect-' + engine, scenarioFor(admitted), engine));
        assert.equal(start.ok, true);
        assert.equal((await waitState(start.runId)).state, 'completed');
      }
      assert.equal(outsideRequests, 0);
      await saveConfig();
    });

    await t.test('retention and disk, IndexedDB, and export scans contain zero fake-secret hits', async () => {
      const extra = await native(startMessage('retention-newest', scenarioFor(origin), 'k6'));
      assert.equal(extra.ok, true);
      assert.equal((await waitState(extra.runId)).state, 'completed');
      const runs = await readdir(join(home, 'runs'));
      assert.equal(runs.length, 10);
      const pruned = await native(startMessage('routes-jmeter-false', scenarioFor(origin)));
      assert.equal(pruned.ok, true);
      assert.ok(!runs.includes(pruned.runId));
      assert.equal((await native({ type: 'status', runId: pruned.runId })).code, 'unknown-run');
      const scan = await secretHits(home);
      assert.equal(scan.hits, 0);
      for (const [name, data] of [['app IndexedDB', [await dumpStore(), await listScenarios(), await listPerfRuns()]], ['runner IndexedDB', await readJournal()]]) {
        assert.ok(!JSON.stringify(data).includes(fakeSecret), name + ' contains a secret');
      }
      const argv = ['jmeter', 'k6'].map(engine => {
        const names = engine === 'jmeter' ? ['qaw.runtime.0', 'qaw.runtime.1'] : ['QAW_RUNTIME_0', 'QAW_RUNTIME_1'];
        const { file, args } = execution(baseConfig, engine, names, ['<masked>', '<masked>']);
        return { file, args, ...(engine === 'k6' ? { env: names.map(name => name + '=<masked>') } : {}) };
      });
      t.diagnostic(JSON.stringify({ keptRuns: runs.length, diskFiles: scan.files, diskHits: scan.hits,
        indexedDbHits: 0, exportHits: 0, spawnedCommands: argv, pathRoot: relative(root, home) }));
    });
  } finally {
    for (const server of [slow, redirect, outside].filter(Boolean)) {
      server.close();
      server.closeAllConnections();
    }
    await fixture?.close();
    await setTimeout(300);
    await rm(root, { recursive: true, force: true });
  }
});
