// Seam between the panel/popup and the RI core (src/investigate/types.ts: ui.*, report.get, investigate.*).
// One worker round trip per call. Reply shapes assumed here (the contract lists only the commands):
//   ui.getMode -> { ok, mode }          ui.status -> { ok, status: RecordingStatus }      ui.takeIntent -> { ok, intent: PanelIntent | null }
//   ui.setMode / ui.start / ui.stop / ui.clear -> { ok }   (start may also return status)
//   report.get -> { ok, report }        investigate.plan -> { ok, plan }   investigate.run -> { ok, result }   investigate.list -> { ok, results }
import type { InvestigatePlan, InvestigateResult, PanelIntent, RecordingStatus, SessionReport, UiCommand, UiMode } from '../investigate/types.js';
import type { PlaceholderValues } from '../workspace/types.js';

export type { InvestigatePlan, InvestigateResult, PanelIntent, RecordingStatus, SessionReport, UiMode };

async function call<T>(message: Record<string, unknown>): Promise<T> {
  const reply = await chrome.runtime.sendMessage(message) as ({ ok: true } & T) | { ok: false; error: string } | undefined;
  if (!reply) throw new Error('No reply from the Workbench worker');
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}

export const ui = {
  getMode: () => call<{ mode: UiMode }>({ type: 'ui.getMode' } satisfies UiCommand).then(r => r.mode),
  setMode: (mode: UiMode) => call<object>({ type: 'ui.setMode', mode } satisfies UiCommand).then(() => undefined),
  status: () => call<{ status: RecordingStatus }>({ type: 'ui.status' } satisfies UiCommand).then(r => r.status),
  start: (tabId: number) => call<object>({ type: 'ui.start', tabId } satisfies UiCommand).then(() => undefined),
  stop: (sessionId: string) => call<object>({ type: 'ui.stop', sessionId } satisfies UiCommand).then(() => undefined),
  clear: (sessionId: string) => call<object>({ type: 'ui.clear', sessionId } satisfies UiCommand).then(() => undefined),
  takeIntent: () => call<{ intent: PanelIntent | null }>({ type: 'ui.takeIntent' } satisfies UiCommand).then(r => r.intent ?? null),
};

export const investigate = {
  report: (sessionId: string) => call<{ report: SessionReport }>({ type: 'report.get', sessionId }).then(r => r.report),
  plan: (sessionId: string, groupKey: string) => call<{ plan: InvestigatePlan }>({ type: 'investigate.plan', sessionId, groupKey }).then(r => r.plan),
  run: (sessionId: string, groupKey: string, requestId: string, replacements?: PlaceholderValues) =>
    call<{ result: InvestigateResult }>({ type: 'investigate.run', sessionId, groupKey, requestId, replacements, confirmed: true }).then(r => r.result),
  list: (sessionId: string) => call<{ results: InvestigateResult[] }>({ type: 'investigate.list', sessionId }).then(r => r.results),
};

export const VERDICT_LABEL = {
  reproduced: 'Reproduced', 'not-reproduced': 'Not reproduced on this attempt', inconclusive: 'Inconclusive', 'not-replayed': 'Not replayed',
} as const;
export const VERDICT_ICON = { reproduced: '✗', 'not-reproduced': '✓', inconclusive: '?', 'not-replayed': '–' } as const;

/** Plain-text report of the whole session, built only from the stored report (no bodies, no typed values). */
export function reportText(report: SessionReport, results: Map<string, InvestigateResult>, when: (ts: number) => string): string {
  const out = [`# Session report`, '', `Website: ${[report.tab.title, report.tab.host].filter(Boolean).join(' · ') || 'unknown'}`,
    `Recorded: ${when(report.startedAt)}${report.endedAt ? ' – ' + when(report.endedAt) : ''}`,
    `${report.groupCount} issue group${report.groupCount === 1 ? '' : 's'} · ${report.occurrenceCount} occurrence${report.occurrenceCount === 1 ? '' : 's'}`, ''];
  if (!report.summary.groups.length) out.push('No issues found by the checks that ran.', '');
  for (const g of report.summary.groups) {
    out.push(`## ${g.title} × ${g.occurrences}`, g.method ? `- Request: ${g.method} ${g.host ?? ''}${g.route ?? ''}` : '', g.expected !== undefined ? `- Expected: ${g.expected}` : '', g.actual !== undefined ? `- Actual: ${g.actual}` : '');
    const r = results.get(g.key);
    if (r) out.push(`- Investigation: ${r.headline}. ${r.explanation} (${r.requestsSent} request${r.requestsSent === 1 ? '' : 's'} sent)`);
    out.push('');
  }
  out.push('## Checked', ...report.checked.map(c => `- ${c.ran ? '✓' : '–'} ${c.label}${c.detail ? ': ' + c.detail : ''}`));
  return out.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n') + '\n';
}
