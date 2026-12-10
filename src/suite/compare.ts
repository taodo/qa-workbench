import type { CheckComparison, CheckResult, CompareLabel, CompareRuns, StepResult, SuiteRun } from './types.js';

const headlineLabels = [
  ['new-failure', 'new failure', 'new failures'],
  ['still-failing', 'still failing', 'still failing'],
  ['fixed', 'fixed', 'fixed'],
  ['changed', 'changed', 'changed'],
  ['added', 'added', 'added'],
  ['removed', 'removed', 'removed'],
  ['not-compared', 'not compared', 'not compared'],
] as const;

type Classification = Pick<CheckComparison, 'label' | 'reason'>;

function unavailable(run: SuiteRun, step: StepResult, check: CheckResult | null): string | null {
  if (run.state === 'stopped') return 'the run was stopped';
  if (step.state === 'not-run') return 'the step has not run';
  if (step.state === 'blocked') return step.error?.message ?? 'the step was blocked';
  if (!check) return 'the step has no checks';
  if (check.verdict === 'NOT_RUN') return check.reason || 'the check has not run';
  if (check.verdict === 'INCONCLUSIVE') return check.reason || 'the result is inconclusive';
  return null;
}

function classify(baseline: SuiteRun, current: SuiteRun, beforeStep?: StepResult, afterStep?: StepResult,
  before: CheckResult | null = null, after: CheckResult | null = null): Classification {
  if (!beforeStep) return { label: 'added' };
  if (!afterStep) return { label: 'removed' };
  if (beforeStep.requestFingerprint !== afterStep.requestFingerprint) {
    return { label: 'changed', reason: 'Request changed since the baseline.' };
  }
  if (before && after && before.checkFingerprint !== after.checkFingerprint) {
    return { label: 'changed', reason: 'Check changed since the baseline.' };
  }
  if (!before && after) return { label: 'added' };
  if (before && !after) return { label: 'removed' };
  const beforeReason = unavailable(baseline, beforeStep, before);
  const afterReason = unavailable(current, afterStep, after);
  if (beforeReason || afterReason) {
    const reasons = [];
    if (beforeReason) reasons.push('Baseline: ' + beforeReason);
    if (afterReason) reasons.push('Current run: ' + afterReason);
    return { label: 'not-compared', reason: reasons.join(' · ') };
  }
  if (before?.verdict === 'FAIL') return { label: after?.verdict === 'FAIL' ? 'still-failing' : 'fixed' };
  return { label: after?.verdict === 'FAIL' ? 'new-failure' : 'unchanged' };
}

function matchById<T>(before: T[], after: T[], id: (entry: T) => string): [T | undefined, T | undefined][] {
  const previous = new Map(before.map(entry => [id(entry), entry]));
  const pairs: [T | undefined, T | undefined][] = after.map(entry => {
    const key = id(entry);
    const match = previous.get(key);
    previous.delete(key);
    return [match, entry];
  });
  for (const entry of previous.values()) pairs.push([entry, undefined]);
  return pairs;
}

export const compareRuns: CompareRuns = (baseline, current, { baselineAt }) => {
  const items: CheckComparison[] = [];
  const counts: Record<CompareLabel, number> = {
    'new-failure': 0, 'still-failing': 0, fixed: 0, unchanged: 0, changed: 0, added: 0, removed: 0, 'not-compared': 0,
  };
  for (const [beforeStep, afterStep] of matchById(baseline.steps, current.steps, step => step.stepId)) {
    const step = afterStep ?? beforeStep!;
    const checks = matchById(beforeStep?.checks ?? [], afterStep?.checks ?? [], check => check.checkId);
    if (!checks.length) checks.push([undefined, undefined]);
    for (const [before, after] of checks) {
      const check = after ?? before;
      const result = classify(baseline, current, beforeStep, afterStep, before, after);
      items.push({
        stepId: step.stepId, stepName: step.name, checkId: check?.checkId ?? '',
        checkLabel: check?.label ?? 'Step', ...(!check ? { stepOnly: true } : {}),
        ...result, baseline: before ?? null, current: after ?? null,
      });
      counts[result.label]++;
    }
  }
  const labels = headlineLabels.flatMap(([key, singular, plural]) =>
    counts[key] ? [counts[key] + ' ' + (counts[key] === 1 ? singular : plural)] : []);
  return {
    suiteId: current.suiteId, baselineRunId: baseline.id, baselineAt, currentRunId: current.id, items, counts,
    headline: labels.length ? labels.join(' · ') : 'Matches baseline · No new failures',
  };
};
