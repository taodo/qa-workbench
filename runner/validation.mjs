import { normalizeOrigin, parseHttpUrl, targetAllowed } from './targets.mjs';
import { normalizeScenario, validateScenario, variablePattern } from './perf.mjs';
import { scrubEchoes } from './perf.mjs';

export class Rejected extends Error {
  constructor(code, message, details) {
    super(message);
    this.reply = { ok: false, code, message, ...(details?.length ? { details } : {}) };
  }
}

const string = value => typeof value === 'string';
const number = Number.isFinite;
const optional = check => value => value === undefined || check(value);
const array = (check, max = 128) => value => Array.isArray(value) && value.length <= max && value.every(check);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const shape = schema => value => record(value) &&
  Object.keys(value).every(key => Object.hasOwn(schema, key)) &&
  Object.entries(schema).every(([key, check]) => check(Object.hasOwn(value, key) ? value[key] : undefined));

const staticText = value => string(value) && !value.includes('${') && !/[\u0000-\u001f\u007f]/.test(value);
const variableName = value => string(value) && /^[A-Za-z0-9_.~-]{1,80}$/.test(value);
const pair = shape({ name: string, value: string });
const sources = {
  saved: shape({ kind: kind => kind === 'saved', savedId: staticText }),
  captured: shape({ kind: kind => kind === 'captured', eventId: staticText }),
  manual: shape({ kind: kind => kind === 'manual' }),
  sent: shape({ kind: kind => kind === 'sent', eventId: optional(staticText) }),
};
const source = value => Object.hasOwn(sources, value?.kind) && sources[value.kind](value);
const draft = shape({
  sourceEventId: optional(staticText), method: staticText, url: string, query: array(pair),
  headers: array(item => pair(item) && staticText(item.name) &&
    !item.name.includes('{{') && !/^x-(?:http-method(?:-override)?|method-override)$/i.test(item.name.trim())),
  body: value => value === null || string(value),
});
const variable = shape({
  name: variableName, secret: value => typeof value === 'boolean', defaultValue: optional(staticText),
});
const step = shape({
  id: staticText, label: staticText, source, draft, thinkTimeMs: number,
  extractions: array(shape({ variable: variableName, jsonPath: array(staticText, 32) }), 20),
});
const scenarioShape = shape({
  id: staticText, name: staticText, baseUrl: staticText, variables: array(variable), steps: array(step, 50),
  workload: shape({ virtualUsers: number, rampUpSeconds: number, durationSeconds: number }),
  thresholds: shape({ p95Ms: optional(number), errorRatePct: optional(number) }),
  createdAt: number, updatedAt: number,
});

export const requestIdOk = value => string(value) && /^[A-Za-z0-9._~-]{1,128}$/.test(value);
export const engineOk = value => value === 'jmeter' || value === 'k6';

export async function prepareRun(input, config) {
  const { scenario, secrets, engine, requestId } = input;
  if (!engineOk(engine) || !requestIdOk(requestId) || !record(secrets) || !scenarioShape(scenario) ||
      new Set(scenario.steps.map(item => item.id)).size !== scenario.steps.length ||
      new Set(scenario.variables.map(item => item.name)).size !== scenario.variables.length ||
      scenario.variables.some(item => item.secret && item.defaultValue !== undefined)) {
    throw new Rejected('invalid-scenario', 'Send a structured Performance Lab scenario with an engine and request ID.');
  }
  const max = config.limits;
  const { virtualUsers, rampUpSeconds, durationSeconds } = scenario.workload;
  if (virtualUsers > max.maxVirtualUsers || rampUpSeconds > max.maxRampUpSeconds ||
      durationSeconds > max.maxDurationSeconds || durationSeconds >= max.runTimeoutSeconds ||
      scenario.steps.some(item => item.thinkTimeMs > max.runTimeoutSeconds * 1000)) {
    throw new Rejected('workload-over-limit', 'Reduce virtual users, ramp-up, duration, or think time to the runner limits.');
  }
  let normalized;
  try {
    if (scenario.baseUrl) normalizeOrigin(scenario.baseUrl);
    for (const { draft: item } of scenario.steps) {
      if (item.url.startsWith('/')) {
        if (/^\/[\\/]|[\\\s]/u.test(item.url) || !scenario.baseUrl) throw new Error('Invalid relative URL.');
      } else parseHttpUrl(item.url);
    }
    normalized = normalizeScenario(scenario);
  } catch {
    throw new Rejected('invalid-scenario', 'Enter explicit HTTP(S) targets without credentials or backslashes.');
  }
  const issues = [...validateScenario(scenario), ...validateScenario(normalized)];
  if (issues.length) throw new Rejected('invalid-scenario', 'Fix the Performance Lab scenario before running.',
    [...new Set(issues.map(item => item.code))]);
  const declared = new Set(normalized.variables.filter(item => item.secret).map(item => item.name));
  if (Object.entries(secrets).some(([key, value]) => !declared.has(key) || !string(value) ||
      value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value) || !value.isWellFormed())) {
    throw new Rejected('invalid-scenario', 'Use the declared secret fields and single-line text up to 4096 characters.');
  }
  const missing = [...declared].filter(name => !Object.hasOwn(secrets, name) || !secrets[name].trim());
  if (missing.length) throw new Rejected('missing-secret', 'Fill the required runtime secrets.', missing);

  const targets = [];
  const extracted = new Set(normalized.steps.flatMap(item => item.extractions.map(extraction => extraction.variable)));
  const origins = new Map();
  const display = value => value.replace(variablePattern, (_, name) => {
    const entry = normalized.variables.find(item => item.name === name);
    if (entry?.secret) return '[redacted]';
    return extracted.has(name) ? '[runtime:' + name + ']' : entry?.defaultValue ?? '[runtime:' + name + ']';
  });
  const redact = scrubEchoes(Object.values(secrets));
  for (const { draft: item } of normalized.steps) {
    const absolute = item.url.startsWith('/') ? normalized.baseUrl + item.url : item.url;
    const url = parseHttpUrl(absolute);
    origins.set(url.origin, url);
    // Parse the authority independently and keep variable placeholders in the route until masking.
    const path = absolute.replace(/^https?:\/\/[^/]+/i, '') || '/';
    // Substitution in a path is percent-encoded by both exporters.
    const route = path.replace(variablePattern, (reference, name) => declared.has(name)
      ? '[redacted]' : encodeURIComponent(display(reference)));
    const query = item.query.map(({ name, value }) =>
      encodeURIComponent(display(name)) + '=' + encodeURIComponent(display(value))).join('&');
    targets.push(redact(item.method + ' ' + url.origin + route + (query ? '?' + query : '')));
  }
  const denied = (await Promise.all([...origins.values()].map(async url =>
    await targetAllowed(url, config.allowedTargets) ? null : url.origin))).filter(Boolean);
  if (denied.length) throw new Rejected('target-not-allowed', 'Add the target with npm run runner:allow -- <origin>.', denied);
  return { scenario: normalized, targets };
}
