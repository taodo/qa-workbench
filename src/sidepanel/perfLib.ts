// Single seam between the panel and the M5 core (src/perf, src/summary, src/export, store v5).
// Heavy work (plan export, result import, summary, export documents, scenario persistence) goes through one
// `perf.*` / `summary.*` / `export.*` worker message each, like `ws()` for M4. Pure helpers come from src/perf.
import type { PerfRun, PlanExport, Scenario, ScenarioIssue, ScenarioStep, ImportResult } from '../perf/types.js';
import type { ExportScope, IssueSummary } from '../summary/types.js';

export type { ImportResult, PerfRun, PlanExport, Scenario, ScenarioIssue, ScenarioStep };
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
  /** Always the whole session/run; an active UI filter is only noted in `scope.description`. */
  exportDocument: (kind: 'web-session' | 'performance-run', id: string, format: ExportFormat, scope: ExportScope) =>
    call<{ file: ExportFile }>('export.document', { kind, id, format, scope }).then(r => r.file),
};

export const emptyScenario = (): Scenario => ({
  id: 'default', name: 'Performance scenario', baseUrl: '', variables: [], steps: [],
  workload: { virtualUsers: 5, rampUpSeconds: 10, durationSeconds: 60 },
  thresholds: { p95Ms: 800, errorRatePct: 1 },
  createdAt: Date.now(), updatedAt: Date.now(),
});

/** Unique label for a step added to an existing scenario. */
export const uniqueLabel = (steps: ScenarioStep[], wanted: string): string => {
  const taken = new Set(steps.map(s => s.label));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken.has(`${wanted} (${n})`)) return `${wanted} (${n})`;
};

export const buildScenario = (requests: { kind: 'saved' | 'captured'; id: string }[], name?: string) =>
  call<{ scenario: Scenario }>('perf.buildScenario', { requests, ...(name ? { name } : {}) }).then(r => r.scenario);

// Real core (src/perf): validation and step helpers. `validateScenario` returns ScenarioIssue[]; empty = valid.
export { validateScenario, moveStep, removeStep } from '../perf/index.js';
