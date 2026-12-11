import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ERROR_SAMPLE_LIMIT, evaluateThresholds, importJmeterCsv, importK6Csv, moveStep, removeStep,
  renameStep, scenarioFromRequests, toJmx, toK6, usedVariableNames, validateScenario } from '../dist/perf/index.js';
import { exportPerfRun, exportWebSession, toMarkdown } from '../dist/export/index.js';
import { summarizePerfRun, summarizeWebSession } from '../dist/summary/index.js';

const fakeToken = 'FixtureOnly219_Secret';
const savedRequest = {
  id: 'saved-1', name: 'Fetch request', createdAt: 1, updatedAt: 2,
  draft: { method: 'GET', url: 'http://localhost:4713/orders', body: null,
    headers: [{ name: 'Authorization', value: 'Bearer ' + fakeToken }],
    query: [{ name: 'token', value: '{{redacted:token}}' }] },
};

test('scenario copy, labels, reorder, remove, rename, secret conversion and source integrity', () => {
  const source = JSON.stringify(savedRequest);
  const scenario = scenarioFromRequests([savedRequest, savedRequest]);
  assert.equal(scenario.baseUrl, 'http://localhost:4713');
  assert.deepEqual(scenario.steps.map(step => step.label), ['Fetch request', 'Fetch request (2)']);
  assert.deepEqual(scenario.variables.map(({ name, secret }) => [name, secret]).sort(),
    [['authorization', true], ['token', true]]);
  assert.equal(scenario.steps[0].draft.url, '/orders');
  assert.equal(scenario.steps[0].draft.query[0].value, '${token}');
  assert.equal(scenario.steps[0].draft.headers[0].value, '${authorization}');
  const [first, second] = scenario.steps;
  const moved = moveStep(scenario, first.id, 1);
  assert.equal(moved.steps[0].id, second.id);
  const renamed = renameStep(moved, first.id, 'changed');
  assert.equal(renamed.steps[1].label, 'changed');
  assert.deepEqual(removeStep(renamed, second.id).steps.map(step => step.label), ['changed']);
  scenario.steps[0].draft.query[0].value = 'edited';
  assert.equal(scenario.steps[1].draft.query[0].value, '${token}');
  assert.equal(JSON.stringify(savedRequest), source);
});

test('validation lists all missing names, checks extraction order, blocks malformed JSON, and keeps distinct references', () => {
  const scenario = scenarioFromRequests([savedRequest, savedRequest]);
  scenario.variables.push({ name: 'fromPrevious', secret: false });
  const [first, second] = scenario.steps;
  first.extractions = [{ variable: 'fromPrevious', jsonPath: ['result', '0'] }, { variable: 'undefined', jsonPath: ['id'] }];
  second.draft.query.push({ name: 'a', value: '${missingA}-${missingB}-${missingA}' },
    { name: 'b', value: '${fromPrevious}' });
  scenario.variables = scenario.variables.filter(variable => variable.name !== 'token');
  const issues = validateScenario(scenario);
  assert.deepEqual(issues.filter(issue => issue.code === 'missing-variable' && issue.stepId === second.id)
    .map(issue => issue.message), ['Missing variable "token".', 'Missing variable "missingA".', 'Missing variable "missingB".']);
  assert.equal(issues.filter(issue => issue.code === 'undefined-extraction').length, 1);
  assert.ok(validateScenario(moveStep(scenario, second.id, 0)).some(issue => /fromPrevious/.test(issue.message)));
  second.draft.body = '{"incomplete":';
  assert.ok(validateScenario(scenario).some(issue => /malformed JSON/.test(issue.message)));
  assert.throws(() => toJmx(scenario), /missingA/);
});

test('plans resolve secrets only through the command and keep target, step labels, and engine structure', () => {
  const scenario = scenarioFromRequests([savedRequest]);
  scenario.steps[0].label = 'a<"&\' b';
  scenario.steps[0].thinkTimeMs = 250;
  scenario.variables.find(variable => variable.secret).defaultValue = fakeToken;
  scenario.steps[0].draft.headers.push({ name: 'X-Api-Key', value: '${x-api-key}' }, { name: 'X-Other-Key', value: '${QAW_x_api_key}' });
  scenario.variables.push({ name: 'x-api-key', secret: true }, { name: 'QAW_x_api_key', secret: true });
  const jmx = toJmx(scenario);
  const k6 = toK6(scenario);
  assert.match(jmx.content, /testname="a&lt;&quot;&amp;&apos; b"/);
  assert.match(jmx.content, /<ConstantTimer /);
  assert.ok(jmx.content.includes('${__P(authorization)}'));
  assert.match(k6.content, /tags: \{ name: "a</);
  assert.match(k6.content, /sleep\(0\.25\)/);
  assert.match(k6.content, /__ENV\[name\]/);
  assert.ok(k6.secretVariables.includes('QAW_x_api_key_2'));
  assert.ok(k6.command.includes('-e QAW_x_api_key_2='));
  assert.ok(!JSON.stringify([jmx, k6]).includes(fakeToken));
});

const jtlHeader = 'timeStamp,elapsed,label,responseCode,responseMessage,threadName,dataType,success,failureMessage,bytes,sentBytes,grpThreads,allThreads,URL,Latency,IdleTime,Connect';
const jtlRow = (index, elapsed, success = true, label = 'List', message = 'OK') =>
  [1000 + index * 100, elapsed, label, success ? '200' : '500', '"' + message.replaceAll('"', '""') + '"',
    'Thread 1-1', 'text', String(success), '', 100, 50, 1, 1,
    'https://example.test/reset/' + fakeToken + '?a=not-allowed', 3, 0, 1].join(',');
const k6Header = 'metric_name,timestamp,metric_value,name,status,url';
const k6Url = 'https://example.test/items?private=keep-out';
const k6Row = (name, value, label = 'List', status = '500') => [name, 1000, value, label, status, k6Url].join(',');

test('JMeter parses quoted multiline fields, measures nearest rank, masks errors, and retains true counts', () => {
  const csv = [jtlHeader, ...Array.from({ length: 20 }, (_, index) =>
    jtlRow(index, index + 1, index !== 19, 'List', 'token=' + fakeToken + ',\n echo not-allowed'))].join('\r\n');
  const parsed = importJmeterCsv('\uFEFF' + csv, { thresholds: { p95Ms: 19, errorRatePct: 4 } });
  assert.equal(parsed.ok, true, parsed.error);
  const { run } = parsed;
  assert.deepEqual(run.overall, { samples: 20, errors: 1, errorRatePct: 5, p95Ms: 19, throughputPerSec: 20000 / 1920 });
  assert.deepEqual(run.perStep, [{ label: 'List', metrics: run.overall }]);
  assert.equal(run.errorSamples[0].index, 19);
  assert.match(run.errorSamples[0].url, /reset\/:redacted\?a=\[REDACTED\]/);
  assert.ok(!JSON.stringify(run).includes(fakeToken));
  assert.ok(!JSON.stringify(run).includes('not-allowed'));
  assert.deepEqual(run.verdicts.map(v => v.status), ['PASS', 'FAIL']);
  const repeat = importJmeterCsv([jtlHeader, ...Array.from({ length: 50 }, (_, index) => jtlRow(index, 30, false,
    index < 26 ? 'List' : 'Different'))].join('\n')).run;
  assert.equal(repeat.errorSamples.length, ERROR_SAMPLE_LIMIT);
  assert.equal(repeat.errorSamplesTotal, 50);
  assert.deepEqual(summarizePerfRun(repeat).groups.map(group => group.occurrences), [26, 24]);
  const report = exportPerfRun(repeat);
  assert.deepEqual(JSON.parse(JSON.stringify(report)).summary, summarizePerfRun(repeat));
  assert.match(toMarkdown(report), /50 errors/);
  assert.deepEqual(report.data.units, { samples: 'count', errors: 'count', errorRatePct: '%', p95Ms: 'ms', throughputPerSec: 'samples/s' });
});

test('k6 pairs request durations and failures using tags, regardless of row order', () => {
  const parsed = importK6Csv([k6Header, k6Row('http_req_failed', 1), k6Row('http_req_duration', 30),
    k6Row('http_req_duration', 20, 'Other', '200'), k6Row('http_req_failed', 0, 'Other', '200')].join('\n'));
  assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual(parsed.run.overall, { samples: 2, errors: 1, errorRatePct: 50, p95Ms: 30, throughputPerSec: 2 / .03 });
  assert.deepEqual(parsed.run.perStep.map(step => [step.label, step.metrics.errors]), [['List', 1], ['Other', 0]]);
  assert.equal(parsed.run.errorSamples[0].index, 1);
  assert.ok(!JSON.stringify(parsed).includes('keep-out'));
});

test('CSV format errors identify the physical line and zero or missing samples produce reasons', () => {
  for (const [parser, input, line] of [
    [importJmeterCsv, '<xml />', 1], [importJmeterCsv, jtlHeader + '\nnot,enough,columns', 2],
    [importJmeterCsv, jtlHeader + '\n' + jtlRow(0, NaN), 2], [importJmeterCsv, jtlHeader + '\n"unterminated', 2],
    [importK6Csv, jtlHeader, 1], [importK6Csv, k6Header + '\n' + k6Row('http_req_duration', 30), 2],
    [importK6Csv, k6Header + '\n' + k6Row('http_req_failed', 9), 2],
  ]) {
    const result = parser(input);
    assert.equal(result.ok, false);
    assert.equal(result.line, line);
    assert.match(result.error, new RegExp('Line ' + line));
  }
  const empty = importJmeterCsv(jtlHeader, { thresholds: { p95Ms: 10 } }).run;
  assert.deepEqual(empty.verdicts.map(v => v.reason), ['no samples', 'not configured']);
  assert.equal(evaluateThresholds({ ...empty.overall, samples: 1 }, { p95Ms: 10 })[0].reason, 'metric missing');
});

const event = (id, route, status, extra = {}) => ({
  version: 3, sessionId: 'session', timestamp: 1000, kind: 'network', id, requestId: id,
  targetId: 'page', targetType: 'page', targetDepth: 0, frameId: 'f', frameType: 'main',
  method: 'GET', host: 'example.test', route, status, durationMs: 1, mimeType: 'application/json',
  body: { status: 'read', fields: { result: 1, token: fakeToken }, json: { selectedPaths: [['result']], shape: [] } },
  ...extra,
});

test('web grouping splits routes and rules, retains HTTP 200 assertion failures, and keeps non-defects distinct', () => {
  const profile = { id: 'profile', name: 'Fixture', matcher: { host: 'example.test', method: 'GET', route: '/:route' },
    rules: [{ id: 'type1', kind: 'type', path: ['result'], type: 'string' },
      { id: 'type2', kind: 'type', path: ['result'], type: 'boolean' }] };
  const events = [...Array.from({ length: 7 }, (_, i) => event('a' + i, '/a', 500)),
    event('b0', '/b', 500), event('success', '/c', 200),
    event('unsupported', '/a', 200, { body: { status: 'unreadable', reason: 'unsupported-mime' } }),
    event('skipped', '/outside/a', 200),
    event('canceled', '/a', 500, { failure: { canceled: true, errorText: 'canceled' } })];
  const summary = summarizeWebSession(events, profile);
  assert.deepEqual(summarizeWebSession(events, profile), summary);
  assert.deepEqual(summary.groups.filter(group => group.source === 'technical').map(group => [group.route, group.occurrences]),
    [['/a', 7], ['/b', 1]]);
  assert.deepEqual(summary.groups.filter(group => group.route === '/c').map(group => group.code), ['type1', 'type2']);
  assert.equal(summary.groups[0].evidenceRefs.length, 5);
  assert.equal(summary.notConcluded.length, 2);
  assert.equal(summary.totalOccurrences, 26);
  assert.equal(summary.checks.notDefects.length, 3);
  const doc = exportWebSession(events, profile, { scope: { kind: 'filtered', description: 'Only HTTP 500' }, generatedAt: 0 });
  const json = JSON.stringify(doc);
  const markdown = toMarkdown(doc);
  assert.deepEqual(JSON.parse(json).summary, summary);
  assert.equal(doc.data.events.length, events.length);
  assert.equal(doc.schemaVersion, 1);
  assert.ok(!json.includes(fakeToken) && !markdown.includes(fakeToken));
  assert.ok(!doc.data.events.some(row => 'body' in row || 'headers' in row));
  assert.match(markdown, /Evidence/);
  const clean = exportWebSession([event('pass', '/a', 200)], null);
  assert.equal(clean.scope.kind, 'all');
  assert.equal(clean.summary.groups.length, 0);
  assert.ok(clean.summary.checks.notRun.some(check => check.includes('no profile')));
  assert.match(toMarkdown(clean), /No issues observed in the checks that ran/);
});

test('only variables the steps reference are secret inputs and plan secrets (stale variables are ignored)', () => {
  const scenario = scenarioFromRequests([savedRequest]);
  scenario.variables.push({ name: 'path-3', secret: true }, { name: 'x-dqa-account', secret: true });
  const used = usedVariableNames(scenario);
  assert.ok(!used.has('path-3') && !used.has('x-dqa-account'));
  for (const plan of [toJmx(scenario), toK6(scenario)]) {
    assert.ok(!plan.secretVariables.some(name => /path-3|x-dqa-account/.test(name)), JSON.stringify(plan.secretVariables));
    assert.ok(!plan.content.includes('x-dqa-account'));
  }
});
