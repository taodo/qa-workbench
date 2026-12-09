// M5-S issue summary and export contract (lead, 2026-12-09). Additive changes only.
export type IssueSource = 'technical' | 'assertion' | 'performance';

/** One group = same cause. Key = source + kind + method + host + sanitized route + code (HTTP status, rule id or threshold metric).
 *  Performance groups use the sampler/step label instead of method/host/route. */
export interface IssueGroup {
  key: string;
  source: IssueSource;
  /** technical: http-4xx|http-5xx|network-failure|console-error|uncaught-exception; assertion: FAIL;
   *  performance: threshold-fail|sample-error */
  kind: string;
  title: string;
  method?: string;
  host?: string;
  route?: string;
  label?: string;
  code?: string;
  occurrences: number;
  expected?: string;
  actual?: string;
  /** For aggregate thresholds: samples and metric used. */
  metric?: { name: string; samples: number };
  /** Up to 5 openable references: network/console event ids (web) or SampleRef indexes / 'run' (performance). */
  evidenceRefs: string[];
}

export interface NotConcluded {
  /** e.g. INCONCLUSIVE assertion, threshold NOT_EVALUATED */
  kind: string;
  title: string;
  count: number;
  reason: string;
  evidenceRefs: string[];
}

export interface ChecksRun {
  /** Plain statements of which checks actually ran, e.g. "Technical detectors: HTTP 4xx/5xx, network failure, console error, uncaught exception". */
  ran: string[];
  /** Checks that did not run and why, e.g. "Custom assertions: not run (no profile selected)". */
  notRun: string[];
  /** Counts that are NOT defects: skipped requests, unsupported bodies, canceled requests. */
  notDefects: { label: string; count: number }[];
}

export interface IssueSummary {
  scope: { kind: 'web-session'; sessionId: string } | { kind: 'performance-run'; runId: string };
  groups: IssueGroup[];
  totalOccurrences: number;
  notConcluded: NotConcluded[];
  checks: ChecksRun;
}

export interface ExportScope {
  /** 'all' by default; 'filtered' only when the UI passes a filter, with its description. */
  kind: 'all' | 'filtered';
  description?: string;
}

/** JSON export envelope. schemaVersion 1. Built ONLY from stored, sanitized data. */
export interface ExportDocument {
  schemaVersion: 1;
  kind: 'web-session' | 'performance-run';
  generatedAt: string;   // ISO 8601
  id: string;            // session id or run id
  scope: ExportScope;
  context: Record<string, unknown>;   // mode/profile (web) or workload/engine (performance)
  summary: IssueSummary;
  /** web: sanitized timeline events (no request/response bodies); performance: metrics, units, thresholds, verdicts */
  data: Record<string, unknown>;
}
