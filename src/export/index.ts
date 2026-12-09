import type { PerfRun } from '../perf/types.js';
import type { Profile } from '../profiles/index.js';
import { code, eventKey } from '../report/index.js';
import type { CaptureEvent } from '../shared/events.js';
import { redactText } from '../shared/masking.js';
import { safeRoute, summarizePerfRun, summarizeWebSession } from '../summary/index.js';
import type { ExportDocument, ExportScope, IssueGroup } from '../summary/types.js';
import { bodyAvailability } from '../technical/index.js';

interface ExportOptions {
  scope?: ExportScope;
  generatedAt?: number;
}

export interface WebExportOptions extends ExportOptions {
  sessionId?: string;
}

// Export always covers the whole session/run. A description (e.g. an active UI filter note) is kept for both kinds.
const scopeFor = (scope?: ExportScope): ExportScope => {
  const description = scope?.description?.trim();
  if (scope?.kind === 'filtered') return { kind: 'filtered', description: redactText(description || 'Visible selection') };
  return description ? { kind: 'all', description: redactText(description) } : { kind: 'all' };
};

function timelineEvent(event: CaptureEvent) {
  const base = { version: event.version, kind: event.kind, sessionId: event.sessionId, timestamp: event.timestamp };
  if (event.kind === 'capture-status') return { ...base, tabId: event.tabId, status: event.status,
    ...(event.status === 'interrupted' ? { reason: redactText(event.reason) } : {}) };
  const target = { ...base, id: eventKey(event), targetId: event.targetId, targetType: event.targetType,
    targetDepth: event.targetDepth, frameId: event.frameId, frameType: event.frameType };
  if (event.kind === 'console') return { ...target, source: event.source, level: event.level,
    messages: event.messages.map(message => redactText(message)) };
  const availability = bodyAvailability(event);
  return { ...target, requestId: event.requestId, method: redactText(event.method), host: redactText(event.host),
    route: safeRoute(event.route), status: event.status, durationMs: event.durationMs, mimeType: event.mimeType,
    resourceType: event.resourceType, isOnePixelGif: event.isOnePixelGif,
    bodyAvailability: { category: availability.category, reason: redactText(availability.reason) },
    ...(event.failure ? { failure: { canceled: event.failure.canceled, errorText: redactText(event.failure.errorText),
      blockedReason: event.failure.blockedReason && redactText(event.failure.blockedReason) } } : {}) };
}

export function exportWebSession(events: readonly CaptureEvent[], profile: Profile | null,
  options: WebExportOptions = {}): ExportDocument {
  const id = options.sessionId ?? events[0]?.sessionId ?? '';
  const scope = scopeFor(options.scope);
  const session = events.filter(event => event.sessionId === id);
  return { schemaVersion: 1, kind: 'web-session', generatedAt: new Date(options.generatedAt ?? Date.now()).toISOString(),
    id, scope, context: { mode: profile ? 'custom assertions' : 'monitoring-only',
      profile: profile ? { id: profile.id, name: redactText(profile.name) } : null },
    summary: summarizeWebSession(session, profile, id),
    data: { events: session.map(timelineEvent), totalEvents: session.length, includedEvents: session.length } };
}

const units = { samples: 'count', errors: 'count', errorRatePct: '%', p95Ms: 'ms', throughputPerSec: 'samples/s' };
export function exportPerfRun(run: PerfRun, options: ExportOptions = {}): ExportDocument {
  return { schemaVersion: 1, kind: 'performance-run', generatedAt: new Date(options.generatedAt ?? Date.now()).toISOString(),
    id: run.id, scope: scopeFor(options.scope), context: { engine: run.engine, resultFormat: run.resultFormat,
      fileName: run.fileName, importedAt: run.importedAt, scenarioId: run.scenarioId, scenarioName: run.scenarioName,
      workload: run.workload, workloadUnits: { virtualUsers: 'count', rampUpSeconds: 's', durationSeconds: 's' } },
    summary: summarizePerfRun(run),
    data: { units, overall: run.overall, perStep: run.perStep, thresholds: run.thresholds, verdicts: run.verdicts,
      errorSamples: run.errorSamples, errorSamplesTotal: run.errorSamplesTotal } };
}

function groupLine(group: IssueGroup) {
  const target = group.label ?? (group.method ? group.method + ' ' + group.host + group.route : '');
  const location = target ? ' on ' + code(target) : '';
  return '- ' + code(group.title) + location + ' (' + group.occurrences + ' occurrences)' +
    (group.expected !== undefined ? '. Expected ' + code(group.expected) : '') +
    (group.actual !== undefined ? '. Observed ' + code(group.actual) : '') +
    (group.metric ? ' across ' + group.metric.samples + ' samples' : '') +
    (group.evidenceRefs.length ? '. Evidence ' + group.evidenceRefs.map(code).join(', ') : '');
}

export function toMarkdown(doc: ExportDocument): string {
  const { summary } = doc;
  const perf = doc.kind === 'performance-run';
  const lines = ['# ' + (perf ? 'Performance run' : 'Web session'), '', '- ID ' + code(doc.id),
    '- Exported ' + code(doc.generatedAt), '- Scope ' + code(doc.scope.description ?? doc.scope.kind),
    '- ' + summary.groups.length + ' issue groups across ' + summary.totalOccurrences + ' occurrences'];
  if (perf) {
    const totals = doc.data.overall as PerfRun['overall'];
    lines.push('- ' + code(String(doc.context.engine)) + ' · ' + totals.samples + ' samples · ' + totals.errors + ' errors',
      '- p95 ' + (totals.p95Ms === null ? 'unavailable' : totals.p95Ms + ' ms') +
      ' · Error rate ' + (totals.errorRatePct === null ? 'unavailable' : Number(totals.errorRatePct.toFixed(4)) + '%') +
      ' · Throughput ' + (totals.throughputPerSec === null ? 'unavailable' : Number(totals.throughputPerSec.toFixed(4)) + ' samples/s'));
    for (const verdict of doc.data.verdicts as PerfRun['verdicts']) {
      if (verdict.status !== 'NOT_EVALUATED') lines.push('- ' + code(verdict.metric) + ' ' + verdict.status +
        '. Expected ' + code(verdict.expected) + '. Observed ' + code(verdict.actual) + ' across ' + verdict.samples + ' samples');
    }
  } else lines.push('- ' + doc.data.includedEvents + ' of ' + doc.data.totalEvents + ' timeline events included');
  lines.push('', '## Issues to review', '');
  if (!summary.groups.length) lines.push(summary.checks.ran.length ? 'No issues observed in the checks that ran.' : 'No checks produced an issue verdict.');
  else lines.push(...summary.groups.map(groupLine));
  if (perf) {
    const samples = (doc.data.errorSamples as PerfRun['errorSamples']).slice(0, 5);
    if (samples.length) lines.push('', '## Sample evidence', '', ...samples.map(sample =>
      '- Row index ' + sample.index + ' · ' + code(sample.label) + ' · ' + code(sample.responseCode + ' ' + sample.message) +
      (sample.url ? ' · ' + code(sample.url) : '')));
  } else {
    const ids = new Set(summary.groups.slice(0, 5).flatMap(group => group.evidenceRefs.slice(0, 1)));
    const samples = (doc.data.events as ReturnType<typeof timelineEvent>[]).filter(event => 'id' in event && ids.has(event.id));
    if (samples.length) lines.push('', '## Sample evidence', '', ...samples.map(sample =>
      '- ' + code(('id' in sample ? sample.id : '') + ' · ' + new Date(sample.timestamp).toISOString()) +
      ('route' in sample ? ' · ' + code(sample.method + ' ' + sample.host + sample.route + ' HTTP ' + (sample.status ?? 'unavailable')) : '')));
  }
  lines.push('', '## Checks', '', ...summary.checks.ran.map(check => '- Ran ' + code(check)),
    ...summary.checks.notRun.map(check => '- ' + code(check)),
    ...summary.checks.notDefects.map(({ label, count }) => '- ' + code(label) + ' (' + count + ')'));
  if (summary.notConcluded.length) lines.push('', '## No verdict', '', ...summary.notConcluded.map(item =>
    '- ' + code(item.title) + ' (' + item.count + '). ' + code(item.reason) +
    (item.evidenceRefs.length ? ' · Evidence ' + item.evidenceRefs.map(code).join(', ') : '')));
  return lines.join('\n') + '\n';
}
