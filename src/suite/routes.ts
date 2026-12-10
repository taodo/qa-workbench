import { redactText } from '../shared/masking.js';
import { deleteSuite, getSuite, getSuiteComparisonRuns, getSuiteRun, listSuiteRuns, listSuites, saveSuite,
  setSuiteBaseline } from '../store/index.js';
import { compareRuns, stepFromDraft } from './index.js';
import { recoverSuiteRuns, runSuite, stopSuiteRun } from './runner.js';
import type { Suite, SuiteCheck, SuiteCommand, SuiteReply } from './types.js';

export const suiteCommands = new Set<SuiteCommand['type']>([
  'suite.list', 'suite.get', 'suite.save', 'suite.delete', 'suite.run', 'suite.stop', 'suite.getRun', 'suite.listRuns',
  'suite.setBaseline', 'suite.compare',
]);

const fieldTypes = ['array', 'object', 'string', 'number', 'boolean', 'null'];

function sanitizeCheck(check: SuiteCheck): SuiteCheck {
  const common = { id: check.id, label: redactText(check.label.trim()) };
  if (check.kind === 'status' && check.values.length && check.values.every(value =>
    Number.isInteger(value) && value >= 100 && value <= 599)) {
    return { ...common, kind: 'status', values: [...new Set(check.values)] };
  }
  if (check.kind === 'type' && fieldTypes.includes(check.type) &&
      check.path.every(key => redactText(key) === key)) {
    return { ...common, kind: 'type', path: [...check.path], type: check.type };
  }
  throw new Error('Enter a supported HTTP status or JSON type check.');
}

function requireUniqueIds(entries: { id: string }[], label: string) {
  if (entries.some(entry => typeof entry.id !== 'string' || !entry.id) ||
      new Set(entries.map(entry => entry.id)).size !== entries.length) {
    throw new Error('Each ' + label + ' must have a unique ID.');
  }
}

function sanitizeSuite(input: Suite): Suite {
  const name = redactText(input.name.trim());
  if (!input.id || !name) throw new Error('Enter a suite ID and name.');
  requireUniqueIds(input.steps, 'step');
  const steps = input.steps.map(step => {
    requireUniqueIds(step.checks, 'check in a step');
    const { kind, eventId, savedId } = step.source;
    if (!['sent', 'captured', 'saved'].includes(kind)) throw new Error('Select a supported request source.');
    const source = { kind, ...(eventId ? { eventId } : {}), ...(savedId ? { savedId } : {}) };
    const safe = stepFromDraft(step.name, step.draft, source, step.checks.map(sanitizeCheck),
      step.warnings?.includes('session-cookie'));
    return { ...safe, id: step.id };
  });
  return { id: input.id, name, steps, baseline: null, createdAt: input.createdAt, updatedAt: input.updatedAt };
}

export async function suiteRoute(message: SuiteCommand): Promise<SuiteReply> {
  try {
    await recoverSuiteRuns();
    switch (message.type) {
      case 'suite.list': return { ok: true, suites: await listSuites() };
      case 'suite.get': return { ok: true, suite: await getSuite(message.id) };
      case 'suite.save': return { ok: true, suite: await saveSuite(sanitizeSuite(message.suite)) };
      case 'suite.delete': return { ok: true, deleted: await deleteSuite(message.id) };
      case 'suite.run': return { ok: true, run: await runSuite(message.suiteId, message.requestId, message.replacements) };
      case 'suite.stop': return { ok: true, run: await stopSuiteRun(message.runId) };
      case 'suite.getRun': return { ok: true, run: await getSuiteRun(message.runId) };
      case 'suite.listRuns': return { ok: true, runs: await listSuiteRuns(message.suiteId) };
      case 'suite.setBaseline': return { ok: true, suite: await setSuiteBaseline(message.suiteId, message.runId) };
      case 'suite.compare': {
        const runs = await getSuiteComparisonRuns(message.suiteId, message.runId);
        return { ok: true, comparison: runs && compareRuns(runs.baseline, runs.current, { baselineAt: runs.ref.setAt }) };
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The suite command could not be completed.' };
  }
}
