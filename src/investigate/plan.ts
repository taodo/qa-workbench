import type { IssueGroup, InvestigatePlan, NoReplayReason } from './types.js';
import type { Rule } from '../profiles/index.js';
import { describeRule, eventKey } from '../report/index.js';
import type { CaptureEvent, NetworkEvent } from '../shared/events.js';
import { redactText } from '../shared/masking.js';
import { getCurrentSession, getRequestDetail, getSessionProfile, listEvents } from '../store/index.js';
import { webSummary } from '../summary/index.js';
import { draftFromDetail, isReplayableGet, requiredPlaceholderNames, validateDraft } from '../workspace/index.js';
import { getOriginInfo } from '../workspace/send.js';

export async function readWebSession(sessionId: string) {
  const session = await getCurrentSession();
  if (!session || session.sessionId !== sessionId || session.state === 'recording') throw new Error('Select a completed web session.');
  const [rows, profile] = await Promise.all([listEvents(sessionId), getSessionProfile(sessionId)]);
  if (!rows.length) throw new Error('The web session is no longer available.');
  return { session, profile, events: rows.map(row => row.event) };
}

export function findings(context: Awaited<ReturnType<typeof readWebSession>>) {
  const { events, session, profile } = context;
  const occurrences = new Map<string, string[]>();
  const { summary, assertionCount } = webSummary(events, profile, session.sessionId, occurrences);
  const byId = new Map<string, Exclude<CaptureEvent, { kind: 'capture-status' }>>();
  for (const event of events) {
    if (event.kind !== 'capture-status') byId.set(eventKey(event), event);
  }
  return { ...context, summary, assertionCount, occurrences, byId };
}

type SessionFindings = ReturnType<typeof findings>;
type PlannedFinding = { plan: InvestigatePlan; group: IssueGroup; event?: NetworkEvent; rule?: Rule };

export const statusCheck = { id: 'http-status', label: 'HTTP status class' };
export const ruleCheck = (rule: Rule) => ({ id: 'profile:' + redactText(rule.id), label: redactText(describeRule(rule)) });

export async function planFinding(context: SessionFindings, groupKey: string): Promise<PlannedFinding> {
  const group = context.summary.groups.find(item => item.key === groupKey);
  if (!group) throw new Error('This finding is no longer available in the selected session.');
  const sessionId = context.session.sessionId;
  const occurrences = (context.occurrences.get(groupKey) ?? []).slice().reverse()
    .flatMap(id => context.byId.get(id) ?? [])
    .sort((left, right) => right.timestamp - left.timestamp);
  const latest = occurrences[0];
  const refused = (reason: NoReplayReason, explanation: string): PlannedFinding => ({
    group, event: latest?.kind === 'network' ? latest : undefined,
    plan: { sessionId, groupKey, replayable: false, reason, explanation,
      eventId: latest ? eventKey(latest) : group.evidenceRefs[0], checks: [] },
  });
  if (latest?.kind === 'console') {
    const label = latest.source === 'exceptionThrown' ? 'An uncaught exception' : 'A console error';
    return refused('console', label + ' does not have an HTTP request to replay.');
  }
  if (!latest) return refused('no-request-data', 'The original request data is no longer available.');
  if (latest.method.toUpperCase() !== 'GET') {
    return refused('not-get', 'Only GET requests can be replayed. The original request used ' + redactText(latest.method) + '.');
  }
  const rule = group.source === 'assertion'
    ? context.profile?.rules.find(item => redactText(item.id) === group.code) : undefined;
  if (group.source === 'assertion' && !rule) return refused('no-request-data', 'The original assertion is no longer available.');

  for (const event of occurrences) {
    if (event.kind !== 'network' || event.method.toUpperCase() !== 'GET') continue;
    const detail = await getRequestDetail(event.id);
    if (!detail || detail.sessionId !== sessionId || !('value' in detail.url)) continue;
    const draft = draftFromDetail(detail);
    if (!isReplayableGet(draft)) return refused('unsafe', 'The captured request cannot safely be replayed as GET.');
    const validation = validateDraft(draft);
    if (!validation.valid && validation.issues.some(issue => issue.code !== 'unfilled-placeholder')) {
      return refused('unsafe', 'The captured request cannot be replayed with the retained data.');
    }
    const origin = await getOriginInfo(draft.url);
    const needsValues = requiredPlaceholderNames(draft);
    const checks = [statusCheck, ...(rule ? [ruleCheck(rule)] : [])];
    return { group, event, rule, plan: { sessionId, groupKey, replayable: true, eventId: event.id, draft, checks,
      ...(origin.granted ? {} : { needsOrigin: origin.permissionPattern.slice(0, -2) }),
      ...(needsValues.length ? { needsValues } : {}),
    } };
  }
  return refused('no-request-data', 'No captured GET request data is available for this finding.');
}
