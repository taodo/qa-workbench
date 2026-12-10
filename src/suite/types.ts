// API Regression Automation + M6 suite-run compare: lead contract (Architecture.md, "API Regression Automation + M6").
// Workers may ADD fields/types here; do not rename or remove. Everything is generic: no app-specific names.
import type { FieldType, Json } from '../shared/events.js';
import type { NameValue, PlaceholderValues, RequestDraft } from '../workspace/types.js';

/* ---------------- definition ---------------- */

export type SuiteCheck = { id: string; label: string } & (
  /** e.g. label "Expect HTTP 200" */
  | { kind: 'status'; values: number[] }
  /** path [] = the response root. e.g. "Response is a list", "items is a list" */
  | { kind: 'type'; path: string[]; type: FieldType }
);

export type StepWarning = 'session-cookie';

export interface SuiteStep {
  /** Stable for the life of the step. Renaming or reordering never changes it; a removed id is never reused. */
  id: string;
  name: string;
  /** GET only in V1. Snapshot: for a Send result, exactly the request that was sent. Masked values stay {{redacted:name}}. */
  draft: RequestDraft;
  checks: SuiteCheck[];
  source: { kind: 'sent' | 'captured' | 'saved'; eventId?: string; savedId?: string };
  warnings?: StepWarning[];
}

export interface BaselineRef { runId: string; setAt: number }

export interface Suite {
  id: string;
  name: string;
  steps: SuiteStep[];
  /** Set only by an explicit "Set as baseline" on a completed run. Never automatic. */
  baseline: BaselineRef | null;
  createdAt: number;
  updatedAt: number;
}

/** A check proposed from a real response, before the QA saves it. */
export interface CheckSuggestion {
  check: SuiteCheck;
  selected: boolean;
  /** True for a status check suggested from a non-2xx sample: the QA must confirm the expected status before saving. */
  needsConfirmation?: boolean;
}

/* ---------------- run ---------------- */

export type CheckVerdict = 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'NOT_RUN';
export interface CheckResult {
  checkId: string;
  label: string;
  checkFingerprint: string;
  verdict: CheckVerdict;
  expected: Json;
  actual: Json;
  reason: string;
}

export type StepState = 'passed' | 'failed' | 'inconclusive' | 'error' | 'blocked' | 'not-run';
export interface StepEvidence {
  status: number;
  durationMs: number;
  /** Masked with the M4 masker. */
  headers: NameValue[];
  /** Masked, capped like Send. null when the body was not readable. */
  body: { format: 'json' | 'text'; contentType: string; text: string; truncated: boolean } | null;
}
export interface StepResult {
  stepId: string;
  name: string;
  requestFingerprint: string;
  /** Display only, placeholders shown masked. */
  display: { method: string; url: string };
  state: StepState;
  http?: { status: number; durationMs: number };
  error?: { kind: 'timeout' | 'network-error' | 'permission' | 'missing-secret' | 'invalid' | 'stopped'; message: string };
  checks: CheckResult[];
  evidence: StepEvidence | null;
}

export type RunState = 'running' | 'completed' | 'stopped';
export interface SuiteRun {
  id: string;
  suiteId: string;
  suiteName: string;
  requestId: string;
  startedAt: number;
  endedAt?: number;
  state: RunState;
  /** One entry per suite step, in suite order, present from the start (state 'not-run'). */
  steps: StepResult[];
}

/* ---------------- M6 compare ---------------- */

export type CompareLabel = 'new-failure' | 'still-failing' | 'fixed' | 'unchanged' | 'changed' | 'added' | 'removed' | 'not-compared';
export interface CheckComparison {
  stepId: string;
  stepName: string;
  checkId: string;
  checkLabel: string;
  /** True for an event on a step with no individual checks. */
  stepOnly?: true;
  label: CompareLabel;
  /** Plain reason, required for 'changed' and 'not-compared' (e.g. "Request changed since the baseline", "Not run: the run was stopped"). */
  reason?: string;
  baseline: CheckResult | null;
  current: CheckResult | null;
}
export interface RunComparison {
  suiteId: string;
  baselineRunId: string;
  baselineAt: number;
  currentRunId: string;
  items: CheckComparison[];
  counts: Record<CompareLabel, number>;
  /** "1 new failure · 1 still failing · 1 fixed" or "Matches baseline · No new failures". */
  headline: string;
}

/* ---------------- routes ---------------- */

export type SuiteCommand =
  | { type: 'suite.list' }
  | { type: 'suite.get'; id: string }
  | { type: 'suite.save'; suite: Suite }
  | { type: 'suite.delete'; id: string }
  /** Secrets travel only in this message, memory only. requestId de-duplicates double clicks. */
  | { type: 'suite.run'; suiteId: string; requestId: string; replacements?: PlaceholderValues }
  | { type: 'suite.stop'; runId: string }
  | { type: 'suite.getRun'; runId: string }
  | { type: 'suite.listRuns'; suiteId: string }
  | { type: 'suite.setBaseline'; suiteId: string; runId: string }
  | { type: 'suite.compare'; suiteId: string; runId: string };

export interface SuitePayloads {
  'suite.list': { suites: Suite[] };
  'suite.get': { suite: Suite | null };
  'suite.save': { suite: Suite };
  'suite.delete': { deleted: boolean };
  'suite.run': { run: SuiteRun };
  'suite.stop': { run: SuiteRun };
  'suite.getRun': { run: SuiteRun | null };
  'suite.listRuns': { runs: SuiteRun[] };
  'suite.setBaseline': { suite: Suite };
  /** comparison null when the suite has no baseline (or it is this run). */
  'suite.compare': { comparison: RunComparison | null };
}

export type SuiteReply<T extends SuiteCommand['type'] = SuiteCommand['type']> =
  | ({ ok: true } & SuitePayloads[T])
  | { ok: false; error: string };

/* ---------------- pure functions (src/suite/index.ts, Sol) ---------------- */

export type SuggestChecks = (response: { status: number; body: { format: string; text: string } | null }) => CheckSuggestion[];
export type RequestFingerprint = (draft: RequestDraft) => string;
export type CheckFingerprint = (check: SuiteCheck) => string;
export type CompareRuns = (baseline: SuiteRun, current: SuiteRun, at: { baselineAt: number }) => RunComparison;
