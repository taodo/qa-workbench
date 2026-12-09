import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { evaluateThresholds, importJmeterCsv, importK6Csv, toJmx, toK6 } from '../dist/perf/index.js';

const exec = promisify(execFile);
const support = process.env.QAW_PERF_TOOLS ?? 'D:/DevTools/perf';
const jmeter = path.resolve(support, 'apache-jmeter-5.6.3/bin/jmeter.bat');
const java = path.resolve(support, 'jdk-21.0.13.1+2-jre');
const k6 = path.resolve(support, 'k6-v2.4.0-windows-amd64/k6.exe');
const environment = { ...process.env, JAVA_HOME: java, PATH: path.join(java, 'bin') + path.delimiter + process.env.PATH,
  NO_PROXY: 'localhost,127.0.0.1', K6_NO_USAGE_REPORT: 'true', K6_NO_COLOR: 'true' };

function readSimpleCsv(csv) {
  // Independent check for the deliberately simple smoke fixture, with no data-field commas or newlines.
  const [header, ...lines] = csv.trimEnd().split(/\r?\n/).map(line => line.split(','));
  return lines.map(columns => {
    assert.equal(columns.length, header.length);
    return Object.fromEntries(header.map((key, index) => [key, columns[index]]));
  });
}

function independent(times, errors, starts, ends) {
  const sorted = times.toSorted((a, b) => a - b);
  return { samples: sorted.length, errors, errorRatePct: 100 * errors / sorted.length,
    p95Ms: sorted.filter((_, index) => (index + 1) / sorted.length >= .95)[0],
    throughputPerSec: sorted.length / ((Math.max(...ends) - Math.min(...starts)) / 1000) };
}

const close = (expected, actual) => assert.ok(Math.abs(expected - actual) < 1e-6, expected + ' differs from ' + actual);

export async function runEngines({ scenario, evidence, fixture, call, noTokens }) {
  // Generated plans can only run on the two fixture origins started by the Chrome harness.
  const allowedOrigins = new Set(fixture.urls.map(url => new URL(url).origin));
  for (const { draft } of scenario.steps) {
    assert.ok(allowedOrigins.has(new URL(draft.url, scenario.baseUrl).origin));
  }
  const temporaryRoot = await realpath(tmpdir());
  const cwd = await mkdtemp(path.join(temporaryRoot, 'qaw-engines-'));
  const results = {};
  const wide = scenario.thresholds;
  const strict = { p95Ms: 0, errorRatePct: 0 };
  try {
    for (const engine of ['jmeter', 'k6']) {
      const jmx = engine === 'jmeter';
      const binary = jmx ? jmeter : k6;
      const run = async args => jmx
        ? exec('cmd.exe', ['/d', '/c', binary, ...args], { cwd, env: environment, windowsHide: true })
        : exec(binary, args, { cwd, env: environment, windowsHide: true });
      const plan = (jmx ? toJmx : toK6)(scenario);
      assert.deepEqual((await call({ type: 'perf.exportPlan', engine, scenario })).plan, plan);
      const offset = fixture.requests.length;
      await writeFile(path.join(cwd, plan.fileName), plan.content);
      const version = (await run(jmx ? ['-v'] : ['version'])).stdout.trim();
      assert.match(version, jmx ? /5\.6\.3/ : /v2\.4\.0/);
      if (!jmx) await run(['inspect', plan.fileName]);
      const fileName = jmx ? 'result.jtl' : 'result.csv';
      const variables = plan.secretVariables.flatMap(name => jmx ? ['-J' + name + '=fixture-runtime'] : ['-e', name + '=fixture-runtime']);
      const args = jmx ? ['-n', '-t', plan.fileName, '-l', fileName, '-e', '-o', 'dashboard', ...variables]
        : ['run', '--out', 'csv=' + fileName, '--summary-export', 'k6-summary.json', ...variables, plan.fileName];
      const { stdout, stderr } = await run(args);
      const targetRequests = fixture.requests.slice(offset);
      assert.ok(targetRequests.some(request => request.headers['x-api-key'] === 'fixture-runtime'));
      const posts = targetRequests.filter(request => request.method === 'POST');
      assert.ok(posts.length > 0, 'No POST reached the fixture. ' + stderr.slice(0, 2500));
      for (const post of posts) {
        const json = JSON.parse(post.body);
        assert.equal(json.label, 'Engine fixture');
        assert.equal(json.apiToken, 'fixture-runtime');
      }
      const laterGets = targetRequests.filter(request => request.path === '/work-items/find');
      assert.ok(laterGets.length > 0);
      assert.ok(laterGets.every(request => new URLSearchParams(request.query).get('limit') === '1'),
        'The extracted ID should be sent as the next request limit.');
      const csv = await readFile(path.join(cwd, fileName), 'utf8');
      noTokens([plan.content, csv]);
      assert.ok(!csv.includes('fixture-runtime'), 'Runtime fixture input unexpectedly appeared in the exact result file');
      const parsed = (jmx ? importJmeterCsv : importK6Csv)(csv, { fileName, scenario });
      assert.equal(parsed.ok, true, parsed.error);
      const rows = readSimpleCsv(csv);
      const duration = jmx ? rows : rows.filter(row => row.metric_name === 'http_req_duration');
      const pending = jmx ? [] : rows.filter(row => row.metric_name === 'http_req_failed');
      const times = duration.map(row => Number(jmx ? row.elapsed : row.metric_value));
      const errors = jmx ? rows.filter(row => row.success === 'false').length
        : pending.filter(row => Number(row.metric_value) === 1).length;
      const starts = duration.map((row, index) => jmx ? Number(row.timeStamp) : Number(row.timestamp) * 1000 - times[index]);
      const ends = duration.map((row, index) => jmx ? starts[index] + times[index] : Number(row.timestamp) * 1000);
      const expected = independent(times, errors, starts, ends);
      for (const [field, value] of Object.entries(expected)) close(value, parsed.run.overall[field]);
      assert.ok(errors > 0 && errors < times.length);
      assert.equal(parsed.run.errorSamplesTotal, errors);
      assert.deepEqual(evaluateThresholds(parsed.run.overall, wide).map(v => v.status), ['PASS', 'PASS']);
      assert.deepEqual(evaluateThresholds(parsed.run.overall, strict).map(v => v.status), ['FAIL', 'FAIL']);
      const reported = JSON.parse(await readFile(path.join(cwd, jmx ? 'dashboard/statistics.json' : 'k6-summary.json'), 'utf8'));
      const native = jmx ? {
        samples: reported.Total.sampleCount, errors: reported.Total.errorCount, errorRatePct: reported.Total.errorPct,
        p95Ms: reported.Total.pct2ResTime, throughputPerSec: reported.Total.throughput,
      } : {
        samples: reported.metrics.http_reqs.count, errors: reported.metrics.http_req_failed.passes,
        errorRatePct: reported.metrics.http_req_failed.value * 100, p95Ms: reported.metrics.http_req_duration['p(95)'],
        throughputPerSec: reported.metrics.http_reqs.rate,
      };
      assert.equal(native.samples, expected.samples);
      assert.equal(native.errors, expected.errors);
      assert.ok(Math.abs(native.errorRatePct - expected.errorRatePct) < 0.011);
      const sorted = times.toSorted((a, b) => a - b);
      // JMeter's legacy rank is one-based, while k6 interpolates over zero-based indexes.
      const rank = Math.min(sorted.length - 1, jmx ? (sorted.length + 1) * .95 - 1 : (sorted.length - 1) * .95);
      const lo = Math.max(0, Math.floor(rank));
      const hi = Math.ceil(rank);
      const interpolated = sorted[lo] + (rank - lo) * (sorted[hi] - sorted[lo]);
      close(interpolated, native.p95Ms);
      const { result } = await call({ type: 'perf.importResult', engine, fileName, text: csv, scenarioId: scenario.id });
      assert.equal(result.ok, true, result.error);
      assert.deepEqual(result.run.overall, parsed.run.overall);
      const latest = (await call({ type: 'perf.latestRun' })).run;
      assert.deepEqual(latest, JSON.parse(JSON.stringify(result.run)));
      const { summary } = await call({ type: 'summary.run', runId: latest.id });
      const exported = (await call({ type: 'export.document', kind: 'performance-run', id: latest.id, format: 'json' })).file;
      assert.deepEqual(JSON.parse(exported.text).summary, summary);
      noTokens([latest, summary, exported]);
      await copyFile(path.join(cwd, fileName), path.join(evidence, fileName));
      await copyFile(path.join(cwd, jmx ? 'dashboard/statistics.json' : 'k6-summary.json'),
        path.join(evidence, jmx ? 'jmeter-dashboard-statistics.json' : 'k6-summary.json'));
      await writeFile(path.join(evidence, plan.fileName), plan.content);
      await writeFile(path.join(evidence, engine + '-engine-summary.json'), JSON.stringify(native, null, 2) + '\n');
      results[engine] = { version: version.match(jmx ? /5\.6\.3/ : /k6(?:\.exe)? v2\.4\.0[^\r\n]*/)?.[0],
        command: [binary, ...args].join(' '), columns: csv.split(/\r?\n/, 1)[0], overall: parsed.run.overall,
        independent: expected, native, independentlyInterpolatedP95Ms: interpolated, wide: evaluateThresholds(parsed.run.overall, wide),
        strict: evaluateThresholds(parsed.run.overall, strict), perStep: parsed.run.perStep,
        runtimeSecretResolved: true, extractionResolved: true, persisted: true, rawFixtureTokenHits: 0,
        summaryExcerpt: stdout.split(/\r?\n/).filter(line => /summary =|http_req_duration|http_req_failed|http_reqs/.test(line)).slice(-8) };
      console.log(engine + ' PASS', JSON.stringify(results[engine].overall));
      await writeFile(path.join(evidence, 'engines.json'), JSON.stringify(results, null, 2) + '\n');
    }
  } finally {
    assert.equal(path.dirname(path.resolve(cwd)), temporaryRoot);
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
  }
}
