// M5 Performance Lab contract (lead, 2026-12-09). Additive changes only; list them in worker_done.
import type { LocalRunInfo } from '../runner/types.js';
import type { RequestDraft } from '../workspace/types.js';

/** A scenario step is a COPY of an M4 draft. Editing a step never changes the source saved request or capture. */
export interface ScenarioStep {
  id: string;
  /** Sampler label in JMeter and the `name` tag in k6. Unique within the scenario. Used for grouping results. */
  label: string;
  source: { kind: 'saved'; savedId: string } | { kind: 'captured'; eventId: string } | { kind: 'manual' } | { kind: 'sent'; eventId?: string };
  /** URL is relative to Scenario.baseUrl when it starts with "/", absolute otherwise. `${name}` references variables. */
  draft: RequestDraft;
  /** Pause after this step, milliseconds. */
  thinkTimeMs: number;
  /** Explicit mapping: take a JSON value from this step's response into a variable for later steps. */
  extractions: { variable: string; jsonPath: string[] }[];
}

/** Input variables. `{{redacted:x}}` placeholders from M4 become secret variables. Secret values are never stored or exported. */
export interface ScenarioVariable {
  name: string;
  secret: boolean;
  /** Default value for non-secret variables only. Always undefined for secrets. */
  defaultValue?: string;
}

export interface Workload {
  virtualUsers: number;      // count
  rampUpSeconds: number;     // seconds
  durationSeconds: number;   // seconds
}

export interface Thresholds {
  /** p95 response time limit in milliseconds (sample elapsed time). Absent = not configured. */
  p95Ms?: number;
  /** Error-rate limit in percent (0–100) of samples. Absent = not configured. */
  errorRatePct?: number;
}

export interface Scenario {
  id: string;
  name: string;
  baseUrl: string;
  variables: ScenarioVariable[];
  steps: ScenarioStep[];
  workload: Workload;
  thresholds: Thresholds;
  createdAt: number;
  updatedAt: number;
  /** Session that built this working scenario; cleared together with it. */
  sessionId?: string;
}

export interface ScenarioIssue {
  code: 'no-steps' | 'invalid-base-url' | 'invalid-step' | 'duplicate-label' | 'missing-variable' |
    'undefined-extraction' | 'invalid-workload' | 'invalid-threshold';
  stepId?: string;
  message: string;
}
export type ScenarioValidation = { valid: true } | { valid: false; issues: ScenarioIssue[] };

/** Export output: the file text plus the exact command QA runs. Secrets appear only as -J properties / env variables. */
export interface PlanExport {
  engine: 'jmeter' | 'k6';
  fileName: string;          // e.g. "<scenario>.jmx" / "<scenario>.k6.js"
  content: string;
  /** Exact command, with result output in the ONE supported import format. */
  command: string;
  resultFormat: 'jmeter-jtl-csv' | 'k6-csv';
  secretVariables: string[];
}

/** Metrics are computed by OUR parser from samples (one method for both engines, documented in Architecture.md). */
export interface Metrics {
  samples: number;
  errors: number;
  /** percent 0–100, null when samples = 0 */
  errorRatePct: number | null;
  /** milliseconds, nearest-rank p95 over sample elapsed times; null when samples = 0 */
  p95Ms: number | null;
  /** samples per second over the run window (first sample start → last sample end); null when window is 0 */
  throughputPerSec: number | null;
}

export type ThresholdVerdict =
  | { metric: 'p95Ms' | 'errorRatePct'; status: 'PASS' | 'FAIL'; expected: string; actual: string; samples: number }
  | { metric: 'p95Ms' | 'errorRatePct'; status: 'NOT_EVALUATED'; reason: string };

/** A failed sample kept as evidence (sanitized: URL path redacted, query values and messages masked). */
export interface SampleRef {
  index: number;             // 0-based data row index in the imported file
  timestamp: number;
  label: string;
  responseCode: string;
  message: string;
  url?: string;
}

export interface PerfRun {
  id: string;
  scenarioId?: string;
  scenarioName?: string;
  engine: 'jmeter' | 'k6';
  resultFormat: PlanExport['resultFormat'];
  fileName: string;
  importedAt: number;
  workload?: Workload;
  thresholds: Thresholds;
  overall: Metrics;
  perStep: { label: string; metrics: Metrics }[];
  verdicts: ThresholdVerdict[];
  /** Failed samples kept for evidence, capped; `errorSamplesTotal` is the true count. */
  errorSamples: SampleRef[];
  errorSamplesTotal: number;
  /** Complete counts by sampler and response code, independent of the evidence cap. */
  errorGroups?: { label: string; responseCode: string; count: number }[];
  local?: LocalRunInfo;
}

export type ImportResult = { ok: true; run: PerfRun } | { ok: false; error: string; line?: number };
