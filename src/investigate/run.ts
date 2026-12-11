import { normalizeBody } from '../normalize/index.js';
import { captureFields } from '../profiles/index.js';
import type { Profile, Rule } from '../profiles/index.js';
import { evaluateRequest } from '../rules/index.js';
import type { CaptureEvent, NetworkEvent } from '../shared/events.js';
import { maskJson, REDACTED, redactText } from '../shared/masking.js';
import { getCurrentSession, getInvestigation, saveInvestigation } from '../store/index.js';
import { evaluateStep } from '../suite/index.js';
import type { CheckResult, SuiteCheck } from '../suite/types.js';
import { placeholderValue } from '../workspace/index.js';
import { placeholderPattern, scrubEchoes } from '../workspace/privacy.js';
import { getOriginInfo, sendRequest } from '../workspace/send.js';
import type { PlaceholderValues, RequestDraft, SendResult } from '../workspace/types.js';
import { findings, planFinding, readWebSession, ruleCheck, statusCheck } from './plan.js';
import type { InvestigateCommand, InvestigateResult, InvestigateVerdict } from './types.js';

type RunCommand = Extract<InvestigateCommand, { type: 'investigate.run' }>;
type Reply = Extract<SendResult, { kind: 'success' }>['response'];

const headlines: Record<InvestigateVerdict, string> = {
  reproduced: 'Reproduced',
  'not-reproduced': 'Not reproduced on this attempt',
  inconclusive: 'Inconclusive',
  'not-replayed': 'Not replayed',
};

function replayExcerpt(body: Reply['body'], replacements: PlaceholderValues): string | undefined {
  if (!('value' in body) || body.truncated || !body.value.text) return undefined;
  // Workspace has already masked the full body. Use its echo masker again after replacing template labels for display.
  try {
    const values = Object.values(replacements).filter(value => typeof value === 'string' && value.trim());
    const scrub = scrubEchoes(values);
    const masked = scrub(body.value.text.replace(placeholderPattern, REDACTED));
    const excerpt = masked.slice(0, 300).replace(/[\uD800-\uDBFF]$/, '');
    // A typed value can coincide with the redaction marker itself.
    return values.some(value => excerpt.includes(value)) ? undefined : excerpt;
  } catch {
    return undefined;
  }
}

function evaluateResponse(event: NetworkEvent, response: Reply, draft: RequestDraft, rule: Rule | undefined,
  profile: Profile | null, related: CaptureEvent[]): CheckResult[] {
  const start = event.status === null ? 200 : Math.floor(event.status / 100) * 100;
  const status: SuiteCheck = { ...statusCheck, kind: 'status', values: Array.from({ length: 100 }, (_, i) => start + i) };
  const suiteChecks: SuiteCheck[] = [status];
  if (rule?.kind === 'type') suiteChecks.push({ ...rule, ...ruleCheck(rule) });
  const evaluated = evaluateStep({
    id: event.id, name: status.label, draft, checks: suiteChecks, source: { kind: 'captured', eventId: event.id },
  }, { kind: 'success', response }).checks;
  const expectedClass = start / 100 + 'xx';
  evaluated[0] = { ...evaluated[0], checkFingerprint: 'http-class:' + expectedClass, expected: expectedClass,
    reason: evaluated[0].verdict === 'PASS' ? 'HTTP status matched the expected class.' : 'HTTP status changed class.' };
  if (!rule || rule.kind === 'type' || !profile) return evaluated;

  const replayProfile: Profile = { ...profile, rules: [rule] };
  const body = response.body;
  const replay: NetworkEvent = {
    ...event, status: response.status, durationMs: response.durationMs, failure: undefined,
    body: 'value' in body && body.value.format === 'json' && !body.truncated
      ? normalizeBody(body.value.text.replace(placeholderPattern, REDACTED), body.value.contentType, captureFields(replayProfile))
      : { status: 'unreadable', reason: 'unavailable' },
  };
  const assertion = evaluateRequest(replay, replayProfile, related)?.[0];
  if (assertion) {
    const { id, label } = ruleCheck(rule);
    evaluated.push({ checkId: id, label, checkFingerprint: id, verdict: assertion.verdict,
      expected: maskJson(assertion.expected), actual: maskJson(assertion.actual), reason: redactText(assertion.reason) });
  }
  return evaluated;
}

function explainResponse(response: Reply, original: NetworkEvent, checks: CheckResult[], rule?: Rule):
  { verdict: InvestigateVerdict; explanation: string } {
  const { status, body } = response;
  const originalHttp = original.status === null ? 'the original request failed without an HTTP status.'
    : 'the original failure was HTTP ' + original.status + '.';
  if ((status === 401 || status === 403) && original.status !== 401 && original.status !== 403) {
    return { verdict: 'inconclusive',
      explanation: 'Replay was blocked by authentication (HTTP ' + status + '); ' + originalHttp };
  }
  const unreadable = !('value' in body) || body.truncated;
  if (checks.some(check => check.verdict === 'INCONCLUSIVE') ||
      (unreadable && !(body.status === 'unavailable' && body.reason === 'The response has no body.'))) {
    const inconclusive = checks.find(check => check.verdict === 'INCONCLUSIVE');
    return { verdict: 'inconclusive', explanation: inconclusive
      ? 'The replay check could not be evaluated. ' + inconclusive.reason
      : 'The replay response body could not be read.' };
  }
  const sameClass = checks[0].verdict === 'PASS';
  const succeeded = status >= 200 && status < 300;
  if (rule && !sameClass) return { verdict: 'inconclusive',
    explanation: 'The replay returned HTTP ' + status + ', a different status class from the original request.' };
  if (rule) {
    const assertion = checks[1];
    if (assertion?.verdict === 'FAIL') return { verdict: 'reproduced', explanation: 'The original assertion failed on the replay response.' };
    if (assertion?.verdict === 'PASS' && succeeded) return { verdict: 'not-reproduced',
      explanation: 'The replay returned HTTP ' + status + ' and the original assertion passed.' };
    return { verdict: 'inconclusive', explanation: 'The replay did not confirm whether the original assertion is fixed.' };
  }
  if (original.status !== null && original.status >= 400 && sameClass) {
    return { verdict: 'reproduced', explanation: 'The replay returned HTTP ' + status + ', in the same error class as the original failure.' };
  }
  if (succeeded) return { verdict: 'not-reproduced',
    explanation: 'The replay returned HTTP ' + status + ' without the original failure.' };
  return { verdict: 'inconclusive', explanation: 'The replay returned HTTP ' + status + '; ' + originalHttp };
}

async function attempt(message: RunCommand): Promise<InvestigateResult> {
  const { sessionId, groupKey, requestId, replacements = {}, confirmed } = message;
  const context = findings(await readWebSession(sessionId));
  const { event, group, plan, rule } = await planFinding(context, groupKey);
  const base = {
    id: crypto.randomUUID(), sessionId, groupKey, requestId, at: Date.now(), originalEventId: plan.eventId,
    original: { status: event?.status ?? undefined, summary: group.title },
  };
  const result = (verdict: InvestigateVerdict, explanation: string, details: Pick<InvestigateResult,
    'requestsSent' | 'checks' | 'replay' | 'needsOrigin' | 'needsValues'>): InvestigateResult =>
    ({ ...base, verdict, headline: headlines[verdict], explanation, ...details });
  const notReplayed = (explanation: string, needs: Pick<InvestigateResult, 'needsOrigin' | 'needsValues'> = {}) =>
    result('not-replayed', explanation, { requestsSent: 0, checks: [], ...needs });
  if (!plan.replayable || !event || !plan.draft) {
    return notReplayed(plan.explanation ?? 'The original request could not be replayed.');
  }
  const needsValues = plan.needsValues?.filter(name => placeholderValue(replacements, name) === undefined);
  if (plan.needsOrigin || needsValues?.length) {
    const requirements = [
      plan.needsOrigin ? 'Allow access to the request origin.' : '',
      needsValues?.length ? 'Fill the redacted values for ' + needsValues.join(', ') + '.' : '',
    ].filter(Boolean);
    return notReplayed(requirements.join(' '), {
      ...(plan.needsOrigin ? { needsOrigin: plan.needsOrigin } : {}),
      ...(needsValues?.length ? { needsValues } : {}),
    });
  }
  if ((await getCurrentSession())?.sessionId !== sessionId) throw new Error('The web session is no longer available.');
  const sent = await sendRequest({ type: 'workspace.send', draft: plan.draft, replacements, confirmed },
    { getOnly: true, redirect: 'error', cache: 'no-store' });
  if (sent.kind === 'blocked') {
    const origin = sent.reason === 'permission' ? await getOriginInfo(plan.draft.url) : undefined;
    return notReplayed(sent.issues?.[0]?.message ?? sent.message,
      origin ? { needsOrigin: origin.permissionPattern.slice(0, -2) } : {});
  }
  if (sent.kind !== 'success') {
    return result('inconclusive', sent.message, { requestsSent: 1, checks: [],
      replay: { durationMs: sent.durationMs, error: sent.message } });
  }
  const { status, durationMs } = sent.response;
  const checks = evaluateResponse(event, sent.response, plan.draft, rule, context.profile, context.events);
  const { verdict, explanation } = explainResponse(sent.response, event, checks, rule);
  const excerpt = replayExcerpt(sent.response.body, replacements);
  return result(verdict, explanation, {
    requestsSent: 1, replay: { status, durationMs, ...(excerpt ? { excerpt } : {}) }, checks,
  });
}

const groupsInFlight = new Map<string, Promise<InvestigateResult>>();
const requestsInFlight = new Map<string, Promise<InvestigateResult>>();

export async function runInvestigation(message: RunCommand): Promise<InvestigateResult> {
  const { sessionId, groupKey, requestId } = message;
  if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 200) {
    throw new Error('A valid investigation request ID is required.');
  }
  const group = JSON.stringify([sessionId, groupKey]);
  const request = JSON.stringify([sessionId, groupKey, requestId]);
  const pending = requestsInFlight.get(request);
  if (pending) return pending;
  const current = groupsInFlight.get(group);
  const operation = (async () => {
    const stored = await getInvestigation(sessionId, groupKey, requestId);
    if (stored) return stored;
    const shared = current ?? groupsInFlight.get(group);
    if (shared) {
      const result = await shared;
      await saveInvestigation(result, requestId);
      return result;
    }
    const started = attempt(message).then(async result => {
      await saveInvestigation(result);
      return result;
    }).finally(() => { groupsInFlight.delete(group); });
    groupsInFlight.set(group, started);
    return started;
  })().finally(() => { requestsInFlight.delete(request); });
  requestsInFlight.set(request, operation);
  return operation;
}
