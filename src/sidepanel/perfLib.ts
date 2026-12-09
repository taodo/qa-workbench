// Single seam between the panel and the M5 core (src/perf, src/summary, src/export, store v5; Sol 6.2).
// TEMPORARY (phase 1): the core functions have not landed. Heavy work (plan export, result import, summary,
// export documents, scenario persistence) goes through one `perf.*` / `summary.*` / `export.*` worker message each,
// the same way `ws()` talks to the M4 worker. Only `validateScenario` and the small helpers below run in the panel.
// At integration this file is re-pointed at the real functions; no other panel file changes.
import type { PerfRun, PlanExport, Scenario, ScenarioIssue, ScenarioStep, ScenarioValidation, ImportResult } from '../perf/types.js';
import type { ExportScope, IssueSummary } from '../summary/types.js';
import type { RequestDraft } from '../workspace/types.js';
import { placeholderNames } from './workspaceLib.js';

export type { ImportResult, PerfRun, PlanExport, Scenario, ScenarioIssue, ScenarioStep, ScenarioValidation };
export type { ExportScope, IssueSummary };

export type Engine = 'jmeter' | 'k6';
export type ExportFormat = 'json' | 'markdown';
export interface ExportFile { text: string; fileName: string; mime: string }

/** One worker round trip. TEMPORARY message names, see the file header. */
async function call<T>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
  const reply = await chrome.runtime.sendMessage({ type, ...payload }) as ({ ok: true } & T) | { ok: false; error: string } | undefined;
  if (!reply) throw new Error('No reply from the Performance Lab worker');
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}

export const perf = {
  getScenario: () => call<{ scenario: Scenario | null }>('perf.getScenario').then(r => r.scenario),
  saveScenario: (scenario: Scenario) => call<{ scenario: Scenario }>('perf.saveScenario', { scenario }).then(r => r.scenario),
  exportPlan: (scenario: Scenario, engine: Engine) => call<{ plan: PlanExport }>('perf.exportPlan', { scenario, engine }).then(r => r.plan),
  importResult: (engine: Engine, fileName: string, text: string, scenarioId?: string) =>
    call<{ result: ImportResult }>('perf.importResult', { engine, fileName, text, scenarioId }).then(r => r.result),
  latestRun: () => call<{ run: PerfRun | null }>('perf.latestRun').then(r => r.run),
  webSummary: (sessionId: string) => call<{ summary: IssueSummary }>('summary.web', { sessionId }).then(r => r.summary),
  runSummary: (runId: string) => call<{ summary: IssueSummary }>('summary.run', { runId }).then(r => r.summary),
  /** `visibleEventIds` is sent only for a filtered web export, so the builder can restrict the timeline data. */
  exportDocument: (kind: 'web-session' | 'performance-run', id: string, format: ExportFormat, scope: ExportScope, visibleEventIds?: string[]) =>
    call<{ file: ExportFile }>('export.document', { kind, id, format, scope, ...(visibleEventIds ? { visibleEventIds } : {}) }).then(r => r.file),
};

export const emptyScenario = (): Scenario => ({
  id: 'default', name: 'Performance scenario', baseUrl: '', variables: [], steps: [],
  workload: { virtualUsers: 5, rampUpSeconds: 10, durationSeconds: 60 },
  thresholds: { p95Ms: 800, errorRatePct: 1 },
  createdAt: Date.now(), updatedAt: Date.now(),
});

/** Variable names a draft needs: `{{redacted:x}}` placeholders (secret) and `${x}` references. */
export const draftSecretNames = placeholderNames;
export const draftReferences = (draft: RequestDraft): string[] => {
  const texts = [draft.url, draft.body ?? '', ...draft.query.flatMap(r => [r.name, r.value]), ...draft.headers.flatMap(r => [r.name, r.value])];
  return [...new Set(texts.flatMap(t => [...t.matchAll(/\$\{([A-Za-z_][\w.-]*)\}/g)].map(m => m[1])))];
};

/** Unique label for a new step. */
export const uniqueLabel = (steps: ScenarioStep[], wanted: string): string => {
  const taken = new Set(steps.map(s => s.label));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.has(`${wanted} (${n})`)) return `${wanted} (${n})`;
};

/** TEMPORARY stand-in for src/perf validateScenario(). Same issue codes as the contract. */
export function validateScenario(s: Scenario): ScenarioValidation {
  const issues: ScenarioIssue[] = [];
  if (!s.steps.length) issues.push({ code: 'no-steps', message: 'Add at least one step.' });
  const relative = s.steps.some(st => st.draft.url.startsWith('/'));
  if ((relative || s.baseUrl.trim()) && !/^https?:\/\/[^/\s]+/i.test(s.baseUrl.trim()))
    issues.push({ code: 'invalid-base-url', message: 'Base URL must start with http:// or https://' + (relative ? ' (a step uses a relative URL).' : '.') });
  const defined = new Set(s.variables.map(v => v.name));
  const seen = new Map<string, number>();
  for (const st of s.steps) seen.set(st.label, (seen.get(st.label) ?? 0) + 1);
  for (const st of s.steps) {
    if (!st.label.trim()) issues.push({ code: 'invalid-step', stepId: st.id, message: 'A step has an empty label.' });
    else if ((seen.get(st.label) ?? 0) > 1) issues.push({ code: 'duplicate-label', stepId: st.id, message: `Step label "${st.label}" is used more than once.` });
    if (!Number.isFinite(st.thinkTimeMs) || st.thinkTimeMs < 0) issues.push({ code: 'invalid-step', stepId: st.id, message: `Step "${st.label}": think time must be 0 ms or more.` });
    for (const name of [...draftSecretNames(st.draft), ...draftReferences(st.draft)])
      if (!defined.has(name)) issues.push({ code: 'missing-variable', stepId: st.id, message: `Missing variable "${name}" used by step "${st.label}".` });
    for (const x of st.extractions)
      if (!x.variable.trim() || !x.jsonPath.filter(Boolean).length || !defined.has(x.variable))
        issues.push({ code: 'undefined-extraction', stepId: st.id, message: `Step "${st.label}": extraction ${x.variable ? `"${x.variable}"` : '(no variable)'} ${!x.jsonPath.filter(Boolean).length ? 'has no JSON path' : 'is not a declared variable'}.` });
  }
  const w = s.workload;
  if (!(w.virtualUsers >= 1) || !(w.rampUpSeconds >= 0) || !(w.durationSeconds >= 1))
    issues.push({ code: 'invalid-workload', message: 'Virtual users must be 1 or more, ramp-up 0 s or more, duration 1 s or more.' });
  if ((s.thresholds.p95Ms !== undefined && !(s.thresholds.p95Ms > 0)) ||
      (s.thresholds.errorRatePct !== undefined && !(s.thresholds.errorRatePct >= 0 && s.thresholds.errorRatePct <= 100)))
    issues.push({ code: 'invalid-threshold', message: 'p95 must be above 0 ms; error rate must be between 0 and 100 %.' });
  return issues.length ? { valid: false, issues } : { valid: true };
}
