export { compareRuns } from './compare.js';

import { fieldType } from '../normalize/index.js';
import { evaluateRequest } from '../rules/index.js';
import { EVENT_VERSION } from '../shared/events.js';
import type { FieldType, Json, NetworkEvent } from '../shared/events.js';
import { REDACTED, redactText } from '../shared/masking.js';
import { draftFromDetail } from '../workspace/index.js';
import { placeholderPattern, sanitizeDraft } from '../workspace/privacy.js';
import type { RequestDetail, RequestDraft, SendResult } from '../workspace/types.js';
import type { CheckFingerprint, CheckResult, RequestFingerprint, StepResult, SuggestChecks, SuiteCheck,
  SuiteStep } from './types.js';

type JsonBody = { value: Json } | { reason: string };

function readJson(body: { format: string; text: string } | null): JsonBody {
  if (body?.format !== 'json') return { reason: 'No readable JSON response body.' };
  try {
    return { value: JSON.parse(body.text) as Json };
  } catch {
    return { reason: 'The response body is not valid JSON.' };
  }
}

const masked = (text: string) => text.includes(REDACTED) || text.replace(placeholderPattern, '') !== text;
const typeLabel: Record<FieldType, string> = {
  array: 'a list', object: 'an object', string: 'a string', number: 'a number', boolean: 'a boolean', null: 'null',
};

export const suggestChecks: SuggestChecks = ({ status, body }) => {
  const successful = status >= 200 && status < 300;
  const suggestions: ReturnType<SuggestChecks> = [{
    check: { id: crypto.randomUUID(), label: 'Expect HTTP ' + status, kind: 'status', values: [status] },
    selected: successful,
    ...(!successful ? { needsConfirmation: true } : {}),
  }];

  const json = readJson(body);
  if ('reason' in json || (typeof json.value === 'string' && masked(json.value))) return suggestions;
  const addType = (name: string, path: string[], type: FieldType, selected: boolean) => {
    suggestions.push({ check: { id: crypto.randomUUID(), label: name + ' is ' + typeLabel[type],
      kind: 'type', path, type }, selected });
  };
  const root = fieldType(json.value);
  addType('Response', [], root, true);
  if (json.value !== null && typeof json.value === 'object' && !Array.isArray(json.value)) {
    for (const [key, value] of Object.entries(json.value)) {
      const type = fieldType(value);
      if (!masked(key) && redactText(key) === key && (type === 'array' || type === 'object')) {
        addType(key, [key], type, false);
      }
    }
  }
  return suggestions;
};

const compareNames = (left: string, right: string) => left < right ? -1 : Number(left > right);

export const requestFingerprint: RequestFingerprint = draft => {
  const safe = sanitizeDraft(draft);
  return JSON.stringify({
    method: safe.method.toUpperCase(),
    url: safe.url,
    // Keep the value order for repeated names, since servers can interpret it.
    query: safe.query.sort((left, right) => compareNames(left.name, right.name)),
    headers: safe.headers.map(({ name, value }) => ({ name: name.toLowerCase(), value }))
      .sort((left, right) => compareNames(left.name, right.name)),
    body: safe.body,
  });
};

export const checkFingerprint: CheckFingerprint = check => check.kind === 'status'
  ? JSON.stringify({ kind: check.kind, values: [...new Set(check.values)].sort((a, b) => a - b) })
  : JSON.stringify({ kind: check.kind, path: check.path, type: check.type });

function checkResult(check: SuiteCheck, verdict: CheckResult['verdict'], actual: Json, reason: string): CheckResult {
  return {
    checkId: check.id, label: check.label, checkFingerprint: checkFingerprint(check),
    verdict, expected: check.kind === 'status' ? [...check.values] : check.type, actual, reason,
  };
}

export function notRunStep(step: SuiteStep): StepResult {
  const safe = sanitizeDraft(step.draft);
  return {
    stepId: step.id, name: step.name, requestFingerprint: requestFingerprint(safe),
    display: { method: safe.method, url: safe.url.replace(placeholderPattern, REDACTED) },
    state: 'not-run', checks: step.checks.map(check => checkResult(check, 'NOT_RUN', null, 'Step has not run.')),
    evidence: null,
  };
}

function readResponse(response: Extract<SendResult, { kind: 'success' }>['response']): JsonBody {
  if (response.body.status === 'unavailable') return { reason: response.body.reason };
  if (!('value' in response.body)) return { reason: 'The response body is not supported as JSON.' };
  return readJson(response.body.value);
}

function evaluateChecks(step: SuiteStep, response: Extract<SendResult, { kind: 'success' }>['response']): CheckResult[] {
  const json = readResponse(response);
  const matcher = { method: step.draft.method, host: '', route: '/' };
  // Adapt the masked Send response for the status and type rule evaluator. It never becomes a capture event.
  const event: NetworkEvent = {
    ...matcher, kind: 'network', version: EVENT_VERSION, sessionId: '', timestamp: 0,
    targetId: '', targetDepth: 0, targetType: 'page', frameId: null, frameType: 'unknown',
    id: step.id, requestId: step.id, status: response.status, durationMs: response.durationMs, mimeType: null,
    body: 'value' in json ? {
      status: 'read', fields: json.value,
      json: { shape: [], selectedPaths: step.checks.flatMap(check => check.kind === 'type' ? [check.path] : []) },
    } : { status: 'unreadable', reason: 'unavailable' },
  };
  const verdicts = evaluateRequest(event, { id: step.id, name: step.name, matcher, fields: [], rules: step.checks }, [])!;
  return step.checks.map((check, index) => {
    if (check.kind === 'type') {
      if ('reason' in json) return checkResult(check, 'INCONCLUSIVE', null, json.reason);
      let value: Json | undefined = json.value;
      for (const key of check.path) {
        if (typeof value === 'string' && masked(value)) break;
        value = value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, key)
          ? value[key] : undefined;
      }
      if (typeof value === 'string' && masked(value) || check.path.some(masked)) {
        return checkResult(check, 'INCONCLUSIVE', null, 'Field value was redacted.');
      }
    }
    const { verdict, actual, reason } = verdicts[index];
    return checkResult(check, verdict, actual, reason);
  });
}

export function evaluateStep(step: SuiteStep, result: SendResult): StepResult {
  const initial = notRunStep(step);
  if (result.kind === 'blocked') {
    const missing = result.issues?.filter(issue => issue.code === 'unfilled-placeholder') ?? [];
    const kind = missing.length ? 'missing-secret' : result.reason === 'permission' ? 'permission' : 'invalid';
    const message = missing.length ? [...new Set(missing.map(issue => issue.message))].join(' ')
      : result.issues?.[0]?.message ?? result.message;
    return { ...initial, state: 'blocked', error: { kind, message },
      checks: initial.checks.map(check => ({ ...check, reason: message })) };
  }
  if (result.kind !== 'success') {
    const reason = 'no response: ' + result.kind + '. ' + result.message;
    return { ...initial, state: 'error', error: { kind: result.kind, message: result.message },
      checks: step.checks.map(check => check.kind === 'status' ? checkResult(check, 'FAIL', reason, reason)
        : checkResult(check, 'INCONCLUSIVE', null, reason)) };
  }

  const { status, durationMs, headers, body } = result.response;
  const checks = evaluateChecks(step, result.response);
  const state = checks.some(check => check.verdict === 'FAIL') ? 'failed'
    : checks.some(check => check.verdict === 'INCONCLUSIVE') ? 'inconclusive' : 'passed';
  return {
    ...initial, state, checks, http: { status, durationMs },
    evidence: { status, durationMs, headers: 'value' in headers ? headers.value : [],
      body: 'value' in body && body.value.format !== 'form' ? { ...body.value, format: body.value.format,
        truncated: body.truncated } : null },
  };
}

export function stepFromDraft(name: string, draft: RequestDraft, source: SuiteStep['source'],
  checks: readonly SuiteCheck[] = [], sourceHadCookie = false): SuiteStep {
  if (draft.method.trim().toUpperCase() !== 'GET') throw new Error('Suites support GET requests only.');
  const hasCookie = (header: { name: string }) => /^cookie2?$/i.test(header.name.trim());
  const warnings = sourceHadCookie || draft.headers.some(hasCookie) ? ['session-cookie' as const] : [];
  return {
    id: crypto.randomUUID(), name: redactText(name.trim()) || 'GET request',
    draft: sanitizeDraft({ ...draft, method: 'GET', headers: draft.headers.filter(header => !hasCookie(header)) }),
    source: { ...source }, checks: structuredClone([...checks]), ...(warnings.length ? { warnings } : {}),
  };
}

export function stepFromDetail(name: string, detail: RequestDetail, checks: readonly SuiteCheck[] = []): SuiteStep {
  return stepFromDraft(name, draftFromDetail(detail), { kind: 'captured', eventId: detail.eventId }, checks,
    'value' in detail.headers && detail.headers.value.some(header => /^cookie2?$/i.test(header.name.trim())));
}
