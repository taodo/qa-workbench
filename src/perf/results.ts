import { redactPath } from '../normalize/index.js';
import { REDACTED, redactText } from '../shared/masking.js';
import { scrubEchoes } from '../workspace/privacy.js';
import { CsvError, csvRows } from './csv.js';
import type { CsvRow } from './csv.js';
import type { ImportResult, Metrics, PerfRun, SampleRef, Scenario, Thresholds, ThresholdVerdict } from './types.js';

export const ERROR_SAMPLE_LIMIT = 25;
const jmeterHeader = 'timeStamp,elapsed,label,responseCode,responseMessage,threadName,dataType,success,failureMessage,bytes,sentBytes,grpThreads,allThreads,URL,Latency,IdleTime,Connect';
const jmeterLocalHeader = jmeterHeader.split(',').filter(name =>
  !['responseMessage', 'failureMessage', 'URL'].includes(name)).join(',');
const k6LocalHeader = 'metric_name,timestamp,metric_value,check,error_code,expected_response,group,method,name,proto,scenario,service,status,subproto,tls_version,extra_tags,metadata';
const k6Required = ['metric_name', 'timestamp', 'metric_value', 'name', 'status', 'url'];

interface Sample {
  start: number;
  end: number;
  elapsed: number;
  label: string;
  error?: SampleRef;
}

export interface ImportOptions {
  fileName?: string;
  scenario?: Pick<Scenario, 'id' | 'name' | 'workload' | 'thresholds'>;
  thresholds?: Thresholds;
  /** A terminated local engine may have written only one point of the final k6 sample. */
  partial?: boolean;
}

const units = { p95Ms: 'ms', errorRatePct: '%' } as const;
export function evaluateThresholds(metrics: Metrics, thresholds: Thresholds): ThresholdVerdict[] {
  return (Object.keys(units) as (keyof Thresholds)[]).map(metric => {
    const limit = thresholds[metric];
    const value = metrics[metric];
    if (limit === undefined) return { metric, status: 'NOT_EVALUATED', reason: 'not configured' };
    if (!metrics.samples) return { metric, status: 'NOT_EVALUATED', reason: 'no samples' };
    if (value === null || !Number.isFinite(value)) return { metric, status: 'NOT_EVALUATED', reason: 'metric missing' };
    const unit = units[metric];
    return { metric, status: value <= limit ? 'PASS' : 'FAIL', expected: '≤ ' + limit + ' ' + unit,
      actual: Number(value.toFixed(6)) + ' ' + unit, samples: metrics.samples };
  });
}

function metrics(samples: Sample[]): Metrics {
  let start = Infinity;
  let end = -Infinity;
  let errors = 0;
  for (const sample of samples) {
    start = Math.min(start, sample.start);
    end = Math.max(end, sample.end);
    if (sample.error) errors++;
  }
  const elapsed = samples.map(sample => sample.elapsed).sort((left, right) => left - right);
  const count = samples.length;
  return { samples: count, errors, errorRatePct: count ? (errors / count) * 100 : null,
    p95Ms: count ? elapsed[Math.ceil(count * 0.95) - 1] : null,
    throughputPerSec: count && end > start ? count * 1000 / (end - start) : null };
}

function safeUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol)) return undefined;
    const query = [...url.searchParams.keys()].map(name => encodeURIComponent(redactText(name)) + '=' + REDACTED).join('&');
    return url.origin + redactPath(url.pathname) + (query ? '?' + query : '');
  } catch { return undefined; }
}

const embeddedUrl = /https?:\/\/[^\s<>"']+/gi;
function querySecrets(url: string) {
  try {
    const parsed = new URL(url);
    return [parsed.username, parsed.password, ...parsed.searchParams.values()].filter(Boolean);
  } catch { return []; }
}
const sanitizeText = (value: string, url: string) => {
  const safe = value.replace(embeddedUrl, raw => safeUrl(raw) ?? REDACTED);
  return redactText(safe === value ? scrubEchoes(querySecrets(url))(safe) : safe);
};

function errorRef(index: number, timestamp: number, label: string, code: string, message: string, rawUrl: string): SampleRef {
  const url = safeUrl(rawUrl);
  return { index, timestamp, label, responseCode: sanitizeText(code, ''), message: sanitizeText(message, rawUrl),
    ...(url ? { url } : {}) };
}

function readNumber(value: string, name: string, line: number, integer = false) {
  const parsed = Number(value);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(parsed) ||
      parsed < 0 || (integer && !Number.isSafeInteger(parsed))) {
    throw new CsvError('Invalid ' + name + '.', line);
  }
  return parsed;
}

function* checkedRows(rows: Generator<CsvRow>, width: number) {
  for (const row of rows) {
    if (row.columns.length !== width) throw new CsvError('Expected ' + width + ' CSV columns.', row.line);
    yield row;
  }
}

function jmeter(rows: Generator<CsvRow>, header: string[]): Sample[] {
  const signature = header.join(',');
  if (signature !== jmeterHeader && signature !== jmeterLocalHeader) {
    throw new CsvError('Expected the default or local JMeter JTL CSV header.', 1);
  }
  const at = new Map(header.map((name, index) => [name, index]));
  const get = (row: string[], key: string) => row[at.get(key) ?? -1] ?? '';
  const samples: Sample[] = [];
  for (const { columns, line } of checkedRows(rows, header.length)) {
    const [time, duration, rawLabel, code] = columns;
    const success = get(columns, 'success');
    const start = readNumber(time, 'timeStamp', line, true);
    const elapsed = readNumber(duration, 'elapsed', line, true);
    for (const name of ['bytes', 'sentBytes', 'grpThreads', 'allThreads', 'Latency', 'IdleTime', 'Connect']) {
      readNumber(get(columns, name), name, line, true);
    }
    if (!rawLabel || !code || !['true', 'false'].includes(success)) {
      throw new CsvError('Expected a label, responseCode and success=true or success=false.', line);
    }
    const label = sanitizeText(rawLabel, '');
    samples.push({ start, end: start + elapsed, elapsed, label,
      ...(success === 'false' ? { error: errorRef(samples.length, start, label, code,
        get(columns, 'failureMessage') || get(columns, 'responseMessage') || (signature === jmeterLocalHeader ? (/^\d{3}$/.test(code) ? 'HTTP ' + code : 'HTTP request failed') : ''),
        get(columns, 'URL')) } : {}) });
  }
  return samples;
}

interface K6Point { index: number; line: number; time: number; value: number; fields: string[] }
function k6(rows: Generator<CsvRow>, header: string[], partial: boolean): Sample[] {
  const positions = new Map(header.map((name, index) => [name, index]));
  if (header.join(',') !== k6LocalHeader && (header.slice(0, 3).join(',') !== k6Required.slice(0, 3).join(',') ||
      positions.size !== header.length || k6Required.some(name => !positions.has(name)))) {
    throw new CsvError('Expected k6 CSV columns metric_name, timestamp, metric_value, name, status and url.', 1);
  }
  const col = (row: string[], name: string) => row[positions.get(name) ?? -1] ?? '';
  const durations: { key: string; point: K6Point }[] = [];
  const flags = new Map<string, { used: number; points: K6Point[] }>();
  let index = -1;
  for (const { columns, line } of checkedRows(rows, header.length)) {
    index++;
    const name = columns[0];
    if (!name) throw new CsvError('Expected a metric name.', line);
    // The default k6 CSV timestamp is Unix seconds, recorded when a sample finishes.
    const time = readNumber(columns[1], 'timestamp', line) * 1000;
    const value = readNumber(columns[2], 'metric_value', line);
    if (name !== 'http_req_duration' && name !== 'http_req_failed') continue;
    const key = JSON.stringify([time, ...columns.slice(3)]);
    const point = { index, line, time, value, fields: columns };
    if (name === 'http_req_duration') durations.push({ key, point });
    else {
      if (value !== 0 && value !== 1) throw new CsvError('http_req_failed must be 0 or 1.', line);
      const found = flags.get(key);
      if (found) found.points.push(point);
      else flags.set(key, { used: 0, points: [point] });
    }
  }
  const samples = durations.flatMap(({ key, point }) => {
    const { index, line, time, value: elapsed, fields } = point;
    const flag = flags.get(key);
    const failed = flag?.points[flag.used++];
    if (!failed) {
      if (partial) return [];
      throw new CsvError('No matching http_req_failed for http_req_duration.', line);
    }
    const url = col(fields, 'url');
    const label = sanitizeText(col(fields, 'name') || url || '(unlabeled)', '');
    const code = col(fields, 'status');
    return { start: time - elapsed, end: time, elapsed, label, ...(failed.value === 1 ? {
      error: errorRef(index, time, label, code === '0' ? col(fields, 'error_code') || code : code,
        col(fields, 'error') || (code && code !== '0' ? 'HTTP ' + code : 'HTTP request failed'), url),
    } : {}) };
  });
  for (const { used, points } of flags.values()) {
    if (!partial && used !== points.length) throw new CsvError('No matching http_req_duration for http_req_failed.', points[used].line);
  }
  return samples;
}

function importCsv(text: string, engine: PerfRun['engine'], options: ImportOptions = {}): ImportResult {
  try {
    const rows = csvRows(text);
    const header = rows.next().value;
    if (!header) throw new CsvError('Expected a CSV header.', 1);
    const samples = engine === 'jmeter' ? jmeter(rows, header.columns) : k6(rows, header.columns, options.partial === true);
    const grouped = new Map<string, Sample[]>();
    const errorGroups = new Map<string, { label: string; responseCode: string; count: number }>();
    const capped: SampleRef[] = [];
    for (const sample of samples) {
      const group = grouped.get(sample.label);
      if (group) group.push(sample);
      else grouped.set(sample.label, [sample]);
      if (!sample.error) continue;
      const { label, responseCode } = sample.error;
      const key = JSON.stringify([label, responseCode]);
      const errorGroup = errorGroups.get(key);
      if (errorGroup) errorGroup.count++;
      else errorGroups.set(key, { label, responseCode, count: 1 });
      if (capped.length < ERROR_SAMPLE_LIMIT) capped.push(sample.error);
    }
    const overall = metrics(samples);
    const scenario = options.scenario;
    const thresholds = { ...(options.thresholds ?? scenario?.thresholds) };
    return { ok: true, run: {
      id: crypto.randomUUID(), ...(scenario ? { scenarioId: scenario.id, scenarioName: redactText(scenario.name),
        workload: { ...scenario.workload } } : {}), engine,
      fileName: redactText(options.fileName ?? (engine === 'jmeter' ? 'result.jtl' : 'result.csv')),
      resultFormat: engine === 'jmeter' ? 'jmeter-jtl-csv' : 'k6-csv', importedAt: Date.now(), thresholds,
      overall, perStep: [...grouped].map(([label, group]) => ({ label, metrics: metrics(group) })),
      verdicts: evaluateThresholds(overall, thresholds), errorSamples: capped, errorSamplesTotal: overall.errors,
      errorGroups: [...errorGroups.values()],
    } };
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    return { ok: false, line: error.line, error: 'Line ' + error.line + ': ' + error.message };
  }
}

export const importJmeterCsv = (text: string, options?: ImportOptions) => importCsv(text, 'jmeter', options);
export const importK6Csv = (text: string, options?: ImportOptions) => importCsv(text, 'k6', options);
