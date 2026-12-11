import { isJsonMime, redactPath } from '../normalize/index.js';
import { redactText } from '../shared/masking.js';
import { draftFromDetail, httpUrl, validateDraft } from '../workspace/index.js';
import { getContentType, placeholderPattern, sanitizeDraft } from '../workspace/privacy.js';
import type { RequestDetail, RequestDraft, SavedRequest } from '../workspace/types.js';
import type { Scenario, ScenarioIssue, ScenarioStep } from './types.js';

export const variablePattern = /\$\{([A-Za-z0-9_.~-]+)\}/g;
const variableName = /^[A-Za-z0-9_.~-]+$/;
const reference = (name: string) => '${' + name + '}';

function mapDraft(draft: RequestDraft, map: (value: string) => string): RequestDraft {
  const rows = (pairs: RequestDraft['query']) => pairs.map(({ name, value }) => ({ name: map(name), value: map(value) }));
  return { ...draft, url: map(draft.url), query: rows(draft.query), headers: rows(draft.headers),
    body: draft.body === null ? null : map(draft.body) };
}

/** Names of the ${variables} that the current steps actually reference. */
export function usedVariableNames(scenario: Pick<Scenario, 'steps'>): Set<string> {
  const names = new Set<string>();
  for (const step of scenario.steps) {
    mapDraft(step.draft, value => {
      for (const match of value.matchAll(variablePattern)) names.add(match[1]!);
      return value;
    });
  }
  return names;
}

const absolute = (url: string, base: string) => url.startsWith('/') && !url.startsWith('//')
  ? new URL(base).origin + url : url;

export function normalizeScenario(input: Scenario): Scenario {
  const scenario = structuredClone(input);
  const variables = new Map(scenario.variables.map(variable => [variable.name, variable]));
  for (const variable of scenario.variables) {
    if (variable.secret) delete variable.defaultValue;
    else if (variable.defaultValue !== undefined && redactText(variable.defaultValue) !== variable.defaultValue) {
      variable.secret = true;
      delete variable.defaultValue;
    }
  }
  for (const step of scenario.steps) {
    const originalUrl = step.draft.url;
    const relative = originalUrl.startsWith('/') && !originalUrl.startsWith('//');
    const references = new Map<string, string>();
    const existingNames = new Set<string>();
    mapDraft(step.draft, value => {
      for (const match of value.matchAll(placeholderPattern)) existingNames.add(match[1]);
      return value;
    });
    const protectedDraft = mapDraft(step.draft, value => value.replace(variablePattern, (_, name: string) => {
      let marker = 'qaw-var-' + references.size;
      while (existingNames.has(marker) || references.has(marker)) marker += '-';
      references.set(marker, name);
      return '{{redacted:' + marker + '}}';
    }));
    let url = protectedDraft.url;
    try { url = absolute(url, scenario.baseUrl); } catch { /* reported by validation */ }
    const safe = sanitizeDraft({ ...protectedDraft, url });
    if (relative && safe.url) safe.url = safe.url.slice(new URL(safe.url).origin.length);
    step.draft = mapDraft(safe, value => value.replace(placeholderPattern, (_, name: string) => {
      const explicit = references.get(name);
      if (explicit !== undefined) return reference(explicit);
      const current = variables.get(name);
      if (current) {
        current.secret = true;
        delete current.defaultValue;
      } else variables.set(name, { name, secret: true });
      return reference(name);
    }));
    step.label = redactText(step.label).trim();
  }
  scenario.variables = [...variables.values()];
  scenario.name = redactText(scenario.name).trim();
  // Retain invalid input for validation without preserving URL credentials or query data.
  try {
    const base = httpUrl(scenario.baseUrl);
    scenario.baseUrl = base.search || base.hash ? '' : base.origin;
  } catch { scenario.baseUrl = ''; }
  return scenario;
}

export function scenarioFromRequests(requests: readonly (SavedRequest | RequestDetail | RequestDraft)[],
  name = 'Performance scenario'): Scenario {
  const now = Date.now();
  const labels = new Set<string>();
  let baseUrl = '';
  const steps = requests.map((request): ScenarioStep => {
    const raw = 'draft' in request ? request.draft : 'eventId' in request ? draftFromDetail(request) : request;
    const draft = structuredClone(raw);
    let pathname = '';
    try {
      const url = httpUrl(draft.url);
      baseUrl ||= url.origin;
      pathname = redactPath(url.pathname);
      if (url.origin === baseUrl) draft.url = draft.url.replace(/^https?:\/\/[^/?#]+/i, '') || '/';
      if (draft.url.startsWith('?')) draft.url = '/' + draft.url;
    } catch { /* malformed URLs are flagged before export */ }
    const labelBase = redactText(('name' in request ? request.name : draft.method + ' ' + pathname).trim()) || 'Request';
    let label = labelBase;
    for (let suffix = 2; labels.has(label); suffix++) label = labelBase + ' (' + suffix + ')';
    labels.add(label);
    return { id: crypto.randomUUID(), label, draft, thinkTimeMs: 0, extractions: [],
      source: 'draft' in request ? { kind: 'saved', savedId: request.id } : draft.sourceEventId
        ? { kind: 'captured', eventId: draft.sourceEventId } : { kind: 'manual' } };
  });
  return normalizeScenario({ id: crypto.randomUUID(), name, baseUrl, variables: [], steps,
    workload: { virtualUsers: 2, rampUpSeconds: 2, durationSeconds: 10 }, thresholds: {}, createdAt: now, updatedAt: now });
}

/** Add the sanitized snapshot that produced the displayed API Workspace response. */
export function addSentRequest(current: Scenario | null, draft: RequestDraft, mode: 'new' | 'append',
  sourceEventId?: string): Scenario {
  if ((mode !== 'new' && mode !== 'append') || (sourceEventId !== undefined && typeof sourceEventId !== 'string')) {
    throw new Error('Choose how to add the sent request.');
  }
  if (mode === 'new' && current?.steps.length) throw new Error('Choose Append to add to the existing scenario.');
  if (mode === 'append' && !current) throw new Error('There is no existing scenario to append to.');
  const incoming = scenarioFromRequests([draft]);
  const scenario = mode === 'new'
    // Demo preset (Tao, 2026-12-10): 2 VU, 2 s ramp-up, 10 s; example thresholds so the first run shows verdicts. All editable.
    ? { ...incoming, id: 'default', steps: [], variables: [], thresholds: { p95Ms: 1000, errorRatePct: 5 } }
    : { ...current!, steps: [...current!.steps], variables: [...current!.variables] };
  const [step] = incoming.steps;
  if (!step.draft.url || !incoming.baseUrl) throw new Error('The sent request has no valid HTTP(S) URL.');
  scenario.baseUrl ||= incoming.baseUrl;
  if (scenario.baseUrl !== incoming.baseUrl) step.draft.url = incoming.baseUrl + step.draft.url;
  const eventId = sourceEventId ?? step.draft.sourceEventId;
  step.source = eventId ? { kind: 'sent', eventId } : { kind: 'sent' };
  const baseLabel = step.label;
  for (let suffix = 2; scenario.steps.some(existing => existing.label === step.label); suffix++) {
    step.label = baseLabel + ' (' + suffix + ')';
  }
  for (const variable of incoming.variables) {
    const existing = scenario.variables.find(item => item.name === variable.name);
    if (!existing) {
      scenario.variables.push(variable);
    } else {
      let name = variable.name + '-sent';
      for (let suffix = 2; scenario.variables.some(item => item.name === name) ||
        incoming.variables.some(item => item.name === name); suffix++) name = variable.name + '-sent-' + suffix;
      step.draft = mapDraft(step.draft, value => value.replace(variablePattern, (ref, key: string) =>
        key === variable.name ? reference(name) : ref));
      scenario.variables.push({ ...variable, name });
    }
  }
  return { ...scenario, steps: [...scenario.steps, step], updatedAt: Date.now() };
}

export function moveStep(scenario: Scenario, stepId: string, index: number): Scenario {
  const steps = [...scenario.steps];
  const from = steps.findIndex(step => step.id === stepId);
  if (from < 0 || !Number.isInteger(index) || index < 0 || index >= steps.length || from === index) return scenario;
  const [step] = steps.splice(from, 1);
  steps.splice(index, 0, step);
  return { ...scenario, steps };
}

export const removeStep = (scenario: Scenario, stepId: string): Scenario =>
  ({ ...scenario, steps: scenario.steps.filter(step => step.id !== stepId) });

export const renameStep = (scenario: Scenario, stepId: string, label: string): Scenario =>
  ({ ...scenario, steps: scenario.steps.map(step => step.id === stepId ? { ...step, label: label.trim() } : step) });

export function validateScenario(input: Scenario): ScenarioIssue[] {
  const scenario = normalizeScenario(input);
  const issues: ScenarioIssue[] = [];
  const issue = (code: ScenarioIssue['code'], message: string, stepId?: string) =>
    issues.push({ code, message, ...(stepId === undefined ? {} : { stepId }) });
  if (!scenario.steps.length) issue('no-steps', 'Add at least one request.');
  if (!scenario.baseUrl && (input.baseUrl.trim() || input.steps.some(step => step.draft.url.startsWith('/')))) issue('invalid-base-url', 'Enter an HTTP(S) base URL without credentials, query or fragment.');
  const { virtualUsers, rampUpSeconds, durationSeconds } = scenario.workload;
  if (![virtualUsers, rampUpSeconds, durationSeconds].every(Number.isSafeInteger) ||
      virtualUsers < 1 || rampUpSeconds < 0 || durationSeconds < 1 || rampUpSeconds > durationSeconds) {
    issue('invalid-workload', 'Use positive whole VUs and duration. Ramp-up must be between zero and duration.');
  }
  for (const [name, limit] of [['p95Ms', scenario.thresholds.p95Ms], ['errorRatePct', scenario.thresholds.errorRatePct]] as const) {
    if (limit !== undefined && (!Number.isFinite(limit) || limit < 0 || (name === 'errorRatePct' && limit > 100))) {
      issue('invalid-threshold', 'Enter a valid limit for ' + name + '.');
    }
  }
  const variables = new Map(scenario.variables.map(variable => [variable.name, variable]));
  const available = new Set(scenario.variables
    .filter(variable => variable.secret || variable.defaultValue !== undefined).map(variable => variable.name));
  const labels = new Set<string>();
  for (const step of scenario.steps) {
    if (!step.label || !Number.isSafeInteger(step.thinkTimeMs) || step.thinkTimeMs < 0) {
      issue('invalid-step', 'Enter a step label and a non-negative whole think time.', step.id);
    }
    if (labels.has(step.label)) issue('duplicate-label', 'Step labels must be unique: ' + step.label, step.id);
    labels.add(step.label);
    const missing = new Set<string>();
    const original = input.steps.find(candidate => candidate.id === step.id)!.draft;
    let unsupportedTemplate = false;
    mapDraft(original, value => {
      for (const [, name] of value.matchAll(placeholderPattern)) {
        if (!input.variables.some(variable => variable.name === name)) missing.add(name);
      }
      unsupportedTemplate ||= value.replace(variablePattern, '').includes('${') || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
      return value;
    });
    if (unsupportedTemplate) issue('invalid-step', 'Use only named variable references and valid text in requests.', step.id);
    if (original.body !== null && (isJsonMime(getContentType(original.headers)) || /^\s*[[{]/.test(original.body))) {
      try { JSON.parse(original.body.replace(variablePattern, 'variable')); }
      catch { issue('invalid-step', 'Fix the malformed JSON request body.', step.id); }
    }
    const substituted = mapDraft(step.draft, value => value.replace(variablePattern, (_, name: string) => {
      if (!available.has(name)) missing.add(name);
      return 'variable';
    }));
    for (const name of missing) issue('missing-variable', 'Missing variable "' + name + '".', step.id);
    const authority = /^[a-z]+:\/\/([^/?#]+)/i.exec(original.url)?.[1] ?? '';
    if (authority.match(variablePattern) || authority.match(placeholderPattern)) issue('invalid-step', 'Use an explicit HTTP hostname and port.', step.id);
    try { substituted.url = absolute(substituted.url, scenario.baseUrl); } catch { /* inspected below */ }
    const validation = validateDraft(substituted);
    if (!validation.valid) for (const invalid of validation.issues) issue('invalid-step', invalid.message, step.id);
    const mapped = new Set<string>();
    for (const { variable, jsonPath } of step.extractions) {
      if (!variables.has(variable) || !variableName.test(variable) || variables.get(variable)?.secret || mapped.has(variable) ||
          jsonPath.some(part => !part || /['\\\u0000-\u001f]/.test(part))) {
        issue('undefined-extraction', 'Invalid extraction for variable: ' + redactText(variable), step.id);
      } else {
        available.add(variable);
        mapped.add(variable);
      }
    }
  }
  for (const variable of scenario.variables) {
    if (variable.defaultValue?.includes('${')) issue('invalid-step', 'Use literal defaults for scenario variables.');
    if (!variableName.test(variable.name)) issue('invalid-step', 'Use letters, numbers, dots, hyphens or underscores in variable names.');
  }
  return issues;
}
