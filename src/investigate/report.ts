import { redactText } from '../shared/masking.js';
import { findings, planFinding, readWebSession } from './plan.js';
import type { CheckedItem, SessionReport } from './types.js';

const technical: CheckedItem[] = [
  { id: 'http-4xx-5xx', label: 'HTTP 4xx/5xx', ran: true },
  { id: 'network-failure', label: 'Network failures', ran: true },
  { id: 'console-error', label: 'Console errors', ran: true },
  { id: 'uncaught-exception', label: 'Uncaught exceptions', ran: true },
];

export async function sessionReport(sessionId: string): Promise<SessionReport> {
  const context = findings(await readWebSession(sessionId));
  const { session, profile, assertionCount, summary } = context;
  const assertions: CheckedItem = profile && assertionCount ? {
    id: 'profile-assertions', label: 'Custom assertions', ran: true,
    detail: redactText(profile.name) + ' · ' + assertionCount + (assertionCount === 1 ? ' check' : ' checks'),
  } : {
    id: 'profile-assertions', label: 'Custom assertions did not run', ran: false,
    detail: !profile ? 'No capture profile selected' : !profile.rules.length ? 'No rules configured' : 'No matching requests',
  };
  const plans = await Promise.all(summary.groups.map(async group => [group.key, (await planFinding(context, group.key)).plan]));
  return {
    sessionId, tab: session.tab ?? {}, startedAt: session.startedAt, endedAt: session.endedAt ?? undefined,
    summary, groupCount: summary.groups.length, occurrenceCount: summary.totalOccurrences,
    ...(!summary.groups.length ? { headline: 'No issues found by the checks that ran' } : {}),
    checked: [...technical, assertions],
    investigable: Object.fromEntries(plans),
  };
}
