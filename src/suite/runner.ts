import { scrubEchoes } from '../workspace/privacy.js';
import { sendRequest } from '../workspace/send.js';
import type { PlaceholderValues, SendResult } from '../workspace/types.js';
import { claimSuiteRun, getSuiteRun, saveSuiteRun, stopOrphanedSuiteRuns } from '../store/index.js';
import { evaluateStep, notRunStep } from './index.js';
import type { Suite, SuiteRun, SuiteStep } from './types.js';

interface ActiveRun {
  control: { stopRequested: boolean };
  finished: Promise<SuiteRun>;
}

const activeRuns = new Map<string, ActiveRun>();
let recovered: Promise<void> | undefined;

export function recoverSuiteRuns(): Promise<void> {
  recovered ??= stopOrphanedSuiteRuns().catch(error => {
    recovered = undefined;
    throw error;
  });
  return recovered;
}

async function sendStep(step: SuiteStep, replacements: PlaceholderValues, values: string[]): Promise<SendResult> {
  try {
    const result = await sendRequest({ type: 'workspace.send', draft: step.draft, replacements },
      { redirect: 'error', getOnly: true, additionalMaskedValues: values });
    if (result.kind === 'blocked' && result.reason === 'permission') {
      const origin = new URL(step.draft.url).origin;
      return { ...result, message: 'Allow access to ' + origin + ' before running this step.' };
    }
    return result;
  } catch {
    return { kind: 'network-error', durationMs: 0, message: 'The request could not be sent.' };
  }
}

async function execute(run: SuiteRun, suite: Suite, control: ActiveRun['control'],
  replacements: PlaceholderValues): Promise<SuiteRun> {
  const values = Object.values(replacements).filter((value): value is string => typeof value === 'string');
  const scrub = scrubEchoes(values);
  try {
    for (const [index, step] of suite.steps.entries()) {
      if (control.stopRequested) break;
      const result = await sendStep(step, replacements, values);
      if (result.kind === 'blocked') {
        result.message = scrub(result.message);
        result.issues = result.issues?.map(issue => ({ ...issue, message: scrub(issue.message) }));
      }
      run.steps[index] = evaluateStep(step, result);
      await saveSuiteRun(run);
    }
  } catch {
    // If progress could not be persisted, stop rather than send another request.
    control.stopRequested = true;
  }
  run.state = control.stopRequested ? 'stopped' : 'completed';
  run.endedAt = Date.now();
  await saveSuiteRun(run);
  return run;
}

export async function runSuite(suiteId: string, requestId: string, replacements: PlaceholderValues = {}): Promise<SuiteRun> {
  if (!requestId.trim()) throw new Error('A run request ID is required.');
  await recoverSuiteRuns();
  const { run, suite } = await claimSuiteRun(suiteId, requestId, stored => ({
    id: crypto.randomUUID(), suiteId, suiteName: stored.name, requestId,
    startedAt: Date.now(), state: 'running', steps: stored.steps.map(notRunStep),
  }));
  if (suite) {
    const control = { stopRequested: false };
    const finished = execute(structuredClone(run), suite, control, replacements).finally(() => activeRuns.delete(run.id));
    // The caller receives the durable initial snapshot. Stop can still await the execution.
    void finished.catch(() => {});
    activeRuns.set(run.id, { control, finished });
  }
  return run;
}

export async function stopSuiteRun(runId: string): Promise<SuiteRun> {
  await recoverSuiteRuns();
  const active = activeRuns.get(runId);
  if (active) {
    active.control.stopRequested = true;
    return active.finished;
  }
  const run = await getSuiteRun(runId);
  if (!run) throw new Error('The suite run no longer exists.');
  return run;
}
