import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LIMITS } from '../runner/config.mjs';
import { chunkFile, frame, readRequest } from '../runner/framing.mjs';
import { Readable } from 'node:stream';
import { normalizeOrigin, parseHttpUrl, targetAllowed } from '../runner/targets.mjs';
import { prepareRun } from '../runner/validation.mjs';
import { importJmeterCsv, importK6Csv } from '../dist/perf/results.js';
import { addSentRequest } from '../dist/perf/scenario.js';
import { scrubEchoes } from '../dist/workspace/privacy.js';
import { draftFor, fakeSecret, scenarioFor } from './runner-helpers.mjs';

const config = { limits: LIMITS, allowedTargets: ['loopback'] };
const check = (scenario, secrets = {}, settings = config) =>
  prepareRun({ scenario, secrets, engine: 'jmeter', requestId: 'unit' }, settings);
const codeIs = code => error => error.reply?.code === code;

test('allows only canonical loopback and explicitly configured origins', async () => {
  const loopbackLookup = async () => [{ address: '::1' }, { address: '127.0.0.12' }];
  for (const url of ['http://[0:0:0:0:0:0:0:1]:99', 'https://127.43.255.5', 'http://LOCALHOST', 'http://localhost.:65000']) {
    assert.equal(await targetAllowed(parseHttpUrl(url), ['loopback'], loopbackLookup), true, url);
  }
  for (const url of ['http://128.0.0.1', 'http://local.host', 'http://localhost.example.test',
    'http://[::ffff:127.0.0.1]', 'http://0.0.0.0']) {
    assert.equal(await targetAllowed(parseHttpUrl(url), ['loopback'], loopbackLookup), false, url);
  }
  assert.equal(await targetAllowed(parseHttpUrl('http://localhost'), ['loopback'],
    async () => [{ address: '127.0.0.1' }, { address: '192.0.2.1' }]), false);
  assert.equal(normalizeOrigin('HTTPS://Service.Example.test:443/'), 'https://service.example.test');
  assert.equal(await targetAllowed(parseHttpUrl('https://service.example.test:444/p'), ['https://service.example.test']), false);
  assert.equal(await targetAllowed(parseHttpUrl('https://service.example.test/p'), ['https://service.example.test']), true);
  for (const url of ['http://localhost@service.example.test', 'http://@localhost', 'http://localhost\\@service.example.test',
    'http://localhost:65536', 'http://127.0.0.1:0', 'http://localhost:90@127.0.0.1', 'ftp://127.0.0.1']) assert.throws(() => parseHttpUrl(url));
  for (const url of ['http://127.0.0.1/a', 'http://127.0.0.1?', 'http://127.0.0.1#']) assert.throws(() => normalizeOrigin(url));
});

test('rejects unknown fields, unsafe templates, invalid targets, excessive workload, and missing secrets', async () => {
  const scenario = scenarioFor('http://127.0.0.9:4713', undefined, { secret: true });
  const secrets = { token: fakeSecret, 'header-secret': fakeSecret };
  const ready = await check(scenario, secrets);
  assert.deepEqual(ready.targets, ['GET http://127.0.0.9:4713/inventory?limit=2&token=%5Bredacted%5D']);
  await assert.rejects(check(scenario), error => error.reply.code === 'missing-secret' &&
    error.reply.details.includes('token') && error.reply.details.includes('header-secret'));
  await assert.rejects(check(scenario, { ...secrets, arbitrary: 'x' }), codeIs('invalid-scenario'));
  await assert.rejects(check({ ...scenario, script: 'unexpected' }, secrets), codeIs('invalid-scenario'));
  await assert.rejects(check({ ...scenario, workload: { ...scenario.workload, virtualUsers: 11 } }, secrets), codeIs('workload-over-limit'));
  await assert.rejects(check({ ...scenario, baseUrl: 'https://example.test' }, secrets),
    error => error.reply.code === 'target-not-allowed' && error.reply.details[0] === 'https://example.test');
  for (const url of ['//example.test/test', '/\\example.test/path', 'http://127.0.0.1:4713@example.test/path']) {
    const bad = structuredClone(scenario);
    bad.steps[0].draft.url = url;
    await assert.rejects(check(bad, secrets), codeIs('invalid-scenario'));
  }
  const bad = structuredClone(scenario);
  bad.steps[0].draft.headers.push({ name: '${token}', value: 'x' });
  await assert.rejects(check(bad, secrets), codeIs('invalid-scenario'));
});

test('uses the sanitized sent snapshot and appends without modifying the current scenario', () => {
  const draft = draftFor('http://127.0.0.1:4713', undefined, true);
  const copy = structuredClone(draft);
  const fresh = addSentRequest(null, draft, 'new', 'sent-event');
  assert.deepEqual(fresh.steps[0].source, { kind: 'sent', eventId: 'sent-event' });
  assert.deepEqual(fresh.workload, { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 });
  assert.deepEqual(fresh.thresholds, { p95Ms: 1000, errorRatePct: 5 });
  assert.equal(fresh.steps[0].draft.query[0].value, '2');
  const next = addSentRequest(fresh, draftFor('http://[::1]:4713'), 'append');
  assert.deepEqual(next.steps[0], fresh.steps[0]);
  assert.notEqual(next.steps[1].label, fresh.steps[0].label);
  assert.equal(next.steps[1].draft.url, 'http://[::1]:4713/inventory');
  const withSecrets = addSentRequest(fresh, draftFor('http://[::1]:4713', undefined, true), 'append');
  assert.deepEqual(withSecrets.steps[0], fresh.steps[0]);
  assert.ok(withSecrets.variables.some(variable => variable.name === 'token-sent'));
  assert.equal(withSecrets.steps[1].draft.query[1].value, '${token-sent}');
  assert.deepEqual(draft, copy);
  assert.throws(() => addSentRequest(fresh, draft, 'new'));
});

test('accepts only the complete local result headers and can import incomplete k6 pairs when partial', () => {
  const jtl = 'timeStamp,elapsed,label,responseCode,threadName,dataType,success,bytes,sentBytes,grpThreads,allThreads,Latency,IdleTime,Connect\n';
  const jtlRow = '1700000000000,12,GET inventory,500,group,text,false,20,4,1,1,2,0,0\n';
  const jmeter = importJmeterCsv(jtl + jtlRow);
  assert.equal(jmeter.run.overall.errors, 1);
  assert.deepEqual(jmeter.run.errorSamples.map(({ message, url }) => [message, url]), [['HTTP 500', undefined]]);
  assert.equal(importJmeterCsv((jtl + jtlRow).replace(',Latency', '')).ok, false);
  const k6 = 'metric_name,timestamp,metric_value,check,error_code,expected_response,group,method,name,proto,scenario,service,status,subproto,tls_version,extra_tags,metadata\n';
  const row = ',,,true,,GET,GET inventory,HTTP/1.1,workload,,200,,,,\n';
  const duration = 'http_req_duration,1700000000,12' + row;
  const flag = 'http_req_failed,1700000000,0' + row;
  assert.equal(importK6Csv(k6 + duration + flag).run.overall.samples, 1);
  assert.equal(importK6Csv(k6 + duration).ok, false);
  assert.equal(importK6Csv(k6 + duration, { partial: true }).run.overall.samples, 0);
  assert.equal(importK6Csv(k6.replace('tls_version,', '') + duration + flag).ok, false);
});

test('frames one request and chunks multibyte UTF-8 without splitting a character', async () => {
  const input = { type: 'hello', protocol: 1 };
  const bytes = frame(input);
  assert.deepEqual(await readRequest(Readable.from([bytes.subarray(0, 2), bytes.subarray(2)])), input);
  await assert.rejects(readRequest(Readable.from([Buffer.concat([bytes, bytes])])));
  const temp = await mkdtemp(join(tmpdir(), 'runner-chunks-'));
  try {
    const path = join(temp, 'result.csv');
    const text = 'a'.repeat(128 * 1024 - 1) + '🚀' + '\r\n"\\'.repeat(100000);
    await writeFile(path, text);
    let offset = 0;
    let complete = '';
    while (offset !== null) {
      const part = chunkFile(path, offset, Buffer.byteLength(text));
      assert.ok(frame(part).length < 1024 * 1024);
      complete += part.chunk;
      offset = part.nextOffset;
    }
    assert.equal(complete, text);
    assert.throws(() => chunkFile(path, -1, Buffer.byteLength(text)));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('redacts raw, percent-encoded, form-encoded and JSON-escaped echoes', () => {
  const secret = fakeSecret + ' "☃';
  const variants = [secret, encodeURIComponent(secret),
    new URLSearchParams({ value: secret }).toString().slice(6), JSON.stringify(secret).slice(1, -1)];
  const scrub = scrubEchoes([secret]);
  for (const text of variants) assert.equal(scrub('prefix ' + text + ' suffix'), 'prefix [REDACTED] suffix');
});
