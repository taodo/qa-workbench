import { redactPath } from '../normalize/index.js';
import type { PerfRun } from '../perf/types.js';
import type { Profile } from '../profiles/index.js';
import { deriveFindings, describeRule } from '../report/index.js';
import type { CaptureEvent, Json, NetworkEvent } from '../shared/events.js';
import { maskJson, redactText } from '../shared/masking.js';
import { bodyAvailability, technicalFindings } from '../technical/index.js';
import type { IssueGroup, IssueSummary, NotConcluded } from './types.js';
export type * from './types.js';

const EVIDENCE_LIMIT = 5;
const refs = (values: string[]) => [...new Set(values)].slice(0, EVIDENCE_LIMIT);
const printable = (value: Json) => redactText(typeof value === 'string' ? value : JSON.stringify(maskJson(value)));
export const safeRoute = (route: string) => redactPath(route.split(/[?#]/, 1)[0]);

function requestIdentity(event: NetworkEvent | undefined) {
  return event ? { method: redactText(event.method), host: redactText(event.host), route: safeRoute(event.route) } : {};
}

function addGroup(groups: Map<string, IssueGroup>, fields: Omit<IssueGroup, 'key'>) {
  const { source, kind, method, host, route, code, label } = fields;
  const key = JSON.stringify(source === 'performance' ? [source, kind, label, code] : [source, kind, method, host, route, code]);
  const group = groups.get(key);
  if (group) {
    group.occurrences += fields.occurrences;
    group.evidenceRefs = refs([...group.evidenceRefs, ...fields.evidenceRefs]);
  } else groups.set(key, { ...fields, key, evidenceRefs: refs(fields.evidenceRefs) });
  return key;
}

const priority: Record<string, number> = {
  'http-5xx': 0, 'network-failure': 1, FAIL: 2, 'threshold-fail': 2, 'uncaught-exception': 3,
  'http-4xx': 4, 'sample-error': 4, 'console-error': 5,
};
function result(summary: Omit<IssueSummary, 'groups' | 'totalOccurrences'>, issues: Map<string, IssueGroup>): IssueSummary {
  const groups = [...issues.values()].sort((a, b) =>
    (priority[a.kind] ?? 9) - (priority[b.kind] ?? 9) || b.occurrences - a.occurrences);
  return { ...summary, groups, totalOccurrences: groups.reduce((count, group) => count + group.occurrences, 0) };
}

export function summarizeWebSession(events: readonly CaptureEvent[], profile: Profile | null,
  sessionId = events[0]?.sessionId ?? ''): IssueSummary {
  return webSummary(events, profile, sessionId).summary;
}

/** Collect full occurrence membership when a caller needs to resolve an original finding. */
export function webSummary(events: readonly CaptureEvent[], profile: Profile | null, sessionId: string,
  occurrences?: Map<string, string[]>) {
  const session = events.filter(event => event.sessionId === sessionId);
  const groups = new Map<string, IssueGroup>();
  const add = (fields: Omit<IssueGroup, 'key'>, eventId: string) => {
    const key = addGroup(groups, fields);
    if (!occurrences) return;
    const previous = occurrences.get(key);
    if (previous) previous.push(eventId);
    else occurrences.set(key, [eventId]);
  };
  const requests = new Map<string, NetworkEvent>();
  for (const event of session) {
    if (event.kind === 'network' && !requests.has(event.id)) requests.set(event.id, event);
  }
  for (const finding of technicalFindings(session)) {
    const event = requests.get(finding.eventId);
    const http = finding.kind === 'http-4xx' || finding.kind === 'http-5xx';
    add({ source: 'technical', kind: finding.kind, title: finding.title, ...requestIdentity(event),
      ...(http ? { code: String(event?.status), actual: String(event?.status) } : {}),
      occurrences: 1, evidenceRefs: finding.evidenceRefs }, finding.eventId);
  }
  const notConcluded = new Map<string, NotConcluded>();
  const checks: IssueSummary['checks'] = {
    ran: ['Technical detectors: HTTP 4xx/5xx, network failure, console error, uncaught exception'],
    notRun: [], notDefects: [],
  };
  const count = (label: string, total: number) => {
    if (total) checks.notDefects.push({ label, count: total });
  };
  const eligible = [...requests.values()].filter(event => !event.failure?.canceled);
  count('Canceled requests', requests.size - eligible.length);
  count('Unsupported response bodies', eligible.filter(event => bodyAvailability(event).category === 'unsupported-type').length);
  let assertionCount = 0;
  if (profile?.rules.length) {
    const findings = deriveFindings(session.filter(event => event.kind !== 'network' || !event.failure?.canceled), profile);
    assertionCount = findings.counts.PASS + findings.counts.FAIL + findings.counts.INCONCLUSIVE;
    if (findings.checked) checks.ran.push('Custom assertions: ' + redactText(profile.name));
    else checks.notRun.push('Custom assertions: not run (no matching requests)');
    count('Skipped requests', findings.skipped);
    for (const { event, rule, verdict } of findings.findings) {
      const code = redactText(verdict.ruleId);
      const title = redactText(rule ? describeRule(rule) : verdict.ruleId);
      if (verdict.verdict === 'FAIL') {
        add({ source: 'assertion', kind: 'FAIL', code, title, ...requestIdentity(event),
          occurrences: 1, expected: printable(verdict.expected), actual: printable(verdict.actual),
          evidenceRefs: verdict.evidenceRefs }, event.id);
      } else {
        const key = JSON.stringify([code, requestIdentity(event), verdict.reason]);
        const prior = notConcluded.get(key);
        if (prior) {
          prior.count++;
          prior.evidenceRefs = refs([...prior.evidenceRefs, ...verdict.evidenceRefs]);
        } else notConcluded.set(key, { kind: 'INCONCLUSIVE', title, reason: redactText(verdict.reason),
          count: 1, evidenceRefs: refs(verdict.evidenceRefs) });
      }
    }
  } else checks.notRun.push(profile
    ? 'Custom assertions: not run (no rules configured)' : 'Custom assertions: not run (no profile selected)');
  return {
    summary: result({ scope: { kind: 'web-session', sessionId }, checks, notConcluded: [...notConcluded.values()] }, groups),
    assertionCount,
  };
}

const thresholdNames = { p95Ms: 'p95 response time', errorRatePct: 'Error rate' } as const;
export function summarizePerfRun(run: PerfRun): IssueSummary {
  const groups = new Map<string, IssueGroup>();
  const notConcluded: NotConcluded[] = [];
  const checks: IssueSummary['checks'] = { ran: [], notRun: [], notDefects: [] };
  if (run.overall.samples) checks.ran.push('Imported sample checks: request outcomes and elapsed time');
  else checks.notRun.push('Imported sample checks: not run (no samples)');
  for (const verdict of run.verdicts) {
    const title = thresholdNames[verdict.metric] + ' threshold';
    if (verdict.status === 'NOT_EVALUATED') {
      notConcluded.push({ kind: verdict.status, title, reason: redactText(verdict.reason), count: 1, evidenceRefs: ['run'] });
      checks.notRun.push(title + ' (' + redactText(verdict.reason) + ')');
    } else {
      checks.ran.push(title + ' (' + verdict.samples + ' samples)');
      if (verdict.status === 'FAIL') addGroup(groups, { source: 'performance', kind: 'threshold-fail',
        title, code: verdict.metric, occurrences: 1, expected: redactText(verdict.expected), actual: redactText(verdict.actual),
        metric: { name: verdict.metric, samples: verdict.samples }, evidenceRefs: ['run'] });
    }
  }
  for (const entry of run.errorGroups ?? run.perStep.map(({ label, metrics }) =>
    ({ label, responseCode: '', count: metrics.errors }))) {
    const { label, responseCode, count } = entry;
    if (!count) continue;
    addGroup(groups, { source: 'performance', kind: 'sample-error', title: responseCode ? 'Sample error ' + responseCode : 'Sample error',
      label, code: responseCode || undefined, actual: responseCode || undefined, occurrences: count,
      evidenceRefs: run.errorSamples.filter(sample => sample.label === label && (!responseCode || sample.responseCode === responseCode))
        .map(sample => String(sample.index)) });
  }
  return result({ scope: { kind: 'performance-run', runId: run.id }, checks, notConcluded }, groups);
}
