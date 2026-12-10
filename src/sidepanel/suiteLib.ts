// Single seam between the panel and the suite core (src/suite, store v6 and the `suite.*` worker routes, Sol 6.2).
// Contract: src/suite/types.ts. Until the core is merged the panel is tested against worker stubs in tests/suite-ui.mjs
// (the stub lives only in the test, never in production code).
import type { Json } from '../shared/events.js';
import type { RequestDraft } from '../workspace/types.js';
import type {
  CheckComparison, CheckResult, CheckSuggestion, CompareLabel, RunComparison, Suite, SuiteCheck, SuiteCommand, SuitePayloads, SuiteReply,
  SuiteRun, SuiteStep, StepResult, StepState,
} from '../suite/types.js';
import { stepFromDraft, suggestChecks } from './suiteCore.js';

export type { RunComparison, CheckComparison, CheckResult, CompareLabel, Suite, SuiteCheck, SuiteRun, SuiteStep, StepResult, StepState };
export { stepFromDraft, suggestChecks };

/** The only way the panel talks to the worker for suites: one `suite.*` message, one reply. */
export async function suiteCall<K extends SuiteCommand['type']>(command: Extract<SuiteCommand, { type: K }>): Promise<SuitePayloads[K]> {
  const reply = await chrome.runtime.sendMessage(command) as SuiteReply<K> | undefined;
  if (!reply) throw new Error('No reply from the suite worker');
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}
export const errText = (e: unknown) => e instanceof Error ? e.message : String(e);

const PLACEHOLDER = /\{\{redacted:([^}]+)\}\}/g;
/** Masked values are shown masked, never as the placeholder syntax. */
export const maskText = (text: string) => text.replace(PLACEHOLDER, (_, name: string) => `[masked: ${name}]`);

export const draftUrl = (draft: RequestDraft) => {
  const rows = draft.query.filter(q => q.name);
  return maskText(draft.url) + (rows.length ? '?' + rows.map(q => `${q.name}=${q.value}`).join('&') : '');
};
export const maskedLine = (draft: RequestDraft) => `${draft.method.toUpperCase()} ${draftUrl(draft)}`;
export const stepPath = (draft: RequestDraft) => { try { return new URL(draft.url.replace(PLACEHOLDER, 'x')).pathname; } catch { return draft.url; } };
export const hostOfDraft = (draft: RequestDraft) => { try { return new URL(draft.url.replace(PLACEHOLDER, 'x')).host; } catch { return ''; } };

/** Placeholder names used by the steps of a suite, first-seen order (the masked values the QA fills before a run). */
export function suitePlaceholders(suite: Suite): string[] {
  const names: string[] = [];
  for (const step of suite.steps) {
    const d = step.draft;
    const texts = [d.url, d.body ?? '', ...d.query.flatMap(r => [r.name, r.value]), ...d.headers.flatMap(r => [r.name, r.value])];
    for (const t of texts) for (const m of t.matchAll(PLACEHOLDER)) if (!names.includes(m[1])) names.push(m[1]);
  }
  return names;
}

export const newId = () => crypto.randomUUID();
const two = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "10 Dec 14:32:05" */
export const stamp = (ms: number) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

export const STATE_LABEL: Record<StepState, string> = {
  passed: 'PASS', failed: 'FAIL', error: 'ERROR', blocked: 'BLOCKED', 'not-run': 'NOT RUN', inconclusive: 'INCONCLUSIVE',
};
export const STATE_ICON: Record<StepState, string> = { passed: '✓', failed: '✗', error: '✗', blocked: '⊘', 'not-run': '–', inconclusive: '?' };
export const VERDICT_ICON = { PASS: '✓', FAIL: '✗', INCONCLUSIVE: '?', NOT_RUN: '–' } as const;

export const show = (v: Json | undefined) => v === undefined ? '—' : typeof v === 'string' ? (v === '' ? '(empty)' : v) : JSON.stringify(v);

const TYPE_WORDS: Record<string, string> = { array: 'a list', object: 'an object', string: 'a string', number: 'a number', boolean: 'a boolean', null: 'null' };
/** The plain sentence for a failed check, from expected and actual ("Expected a list, received an object. HTTP 200."); the core's reason is the fallback. */
export function failureSentence(step: StepResult, check: CheckResult): string {
  const http = step.http ? ` HTTP ${step.http.status}.` : '';
  const { expected, actual } = check;
  if (typeof expected === 'string' && typeof actual === 'string' && expected in TYPE_WORDS && actual in TYPE_WORDS) {
    return `Expected ${TYPE_WORDS[expected]}, received ${TYPE_WORDS[actual]}.${http}`;
  }
  if (typeof expected === 'number' && typeof actual === 'number') return `Expected HTTP ${expected}, received HTTP ${actual}.`;
  const reason = check.reason.trim() || `${check.label}: expected ${show(expected)}, received ${show(actual)}.`;
  return /HTTP \d{3}/.test(reason) || !http ? reason : `${reason.replace(/\.?$/, '.')}${http}`;
}

export function firstProblem(run: SuiteRun): { step: StepResult; check: CheckResult | null } | null {
  for (const step of run.steps) {
    if (step.state !== 'failed' && step.state !== 'error') continue;
    return { step, check: step.checks.find(c => c.verdict === 'FAIL') ?? null };
  }
  return null;
}

export function runCounts(run: SuiteRun): Record<StepState, number> & { total: number; done: number } {
  const c = { passed: 0, failed: 0, error: 0, blocked: 0, 'not-run': 0, inconclusive: 0 } as Record<StepState, number>;
  for (const s of run.steps) c[s.state]++;
  return { ...c, total: run.steps.length, done: run.steps.length - c['not-run'] };
}

export const COMPARE_TITLE: Record<CompareLabel, string> = {
  'new-failure': 'New failure', 'still-failing': 'Still failing', fixed: 'Fixed', changed: 'Changed', added: 'Added',
  removed: 'Removed', 'not-compared': 'Not compared', unchanged: 'Unchanged',
};
export const COMPARE_ORDER: CompareLabel[] = ['new-failure', 'still-failing', 'fixed', 'changed', 'added', 'removed', 'not-compared'];

export type { CheckSuggestion };
