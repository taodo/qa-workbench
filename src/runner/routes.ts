import { importJmeterCsv, importK6Csv } from '../perf/results.js';
import { getPerfRun, getScenario, savePerfRun } from '../store/index.js';
import { currentRequest, journalFor, remember, rollback } from './journal.js';
import type { RunJournal } from './journal.js';
import { RUNNER_HOST_NAME, RUNNER_PROTOCOL_VERSION } from './types.js';
import type { CollectReply, CurrentReply, HelloReply, LocalPerfRun, ResultChunkReply, RunnerCommand, RunnerErrorCode,
  RunnerFailure, RunnerRequest, RunStartReply, RunStatus, StatusReply } from './types.js';

type Reply = CollectReply | CurrentReply | HelloReply | RunnerFailure | RunStartReply | StatusReply;
type Start = Extract<RunnerCommand, { type: 'runner.start' }>;
type Payload<T> = T extends { protocol: number } ? Omit<T, 'protocol'> : never;
const failure = (code: RunnerErrorCode, message: string): RunnerFailure => ({ ok: false, code, message });
const active = (state: RunStatus['state']) => state === 'preparing' || state === 'running';

async function native<T>(payload: Payload<RunnerRequest>): Promise<T | RunnerFailure> {
  // nativeMessaging is a required permission (lead, 2026-12-10): Chrome does not expose sendNativeMessage to an
  // already-running service worker after an optional grant, so a runtime grant could not work until a restart.
  if (typeof chrome.runtime.sendNativeMessage !== 'function' ||
      !await chrome.permissions.contains({ permissions: ['nativeMessaging'] })) {
    return failure('permission-missing', 'Native Messaging is not available to the extension. Reload QA Workbench in chrome://extensions, then Check again.');
  }
  return new Promise(resolve => {
    chrome.runtime.sendNativeMessage(RUNNER_HOST_NAME, { ...payload, protocol: RUNNER_PROTOCOL_VERSION },
      (reply: T | RunnerFailure | undefined) => {
        const message = chrome.runtime.lastError?.message;
        if (message && /not found|not registered|forbidden|access .*denied|not allowed/i.test(message)) {
          resolve(failure('not-installed', 'Set up the local runner for this extension ID, then connect again.'));
        } else if (message || !reply) {
          resolve(failure('internal', 'The local runner did not reply. Reconnect or rerun setup.'));
        } else resolve(reply);
      });
  });
}

let queue: Promise<unknown> = Promise.resolve();
function queued<T>(work: () => Promise<T>) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

function statusFor(entry: RunJournal) {
  return native<StatusReply>(entry.start ? { type: 'status', runId: entry.start.runId }
    : { type: 'status', requestId: entry.requestId });
}

function accepted(entry: RunJournal, start: RunStartReply) {
  const { pendingScenario: _scenario, pendingSince: _since, ...metadata } = entry;
  return remember({ ...metadata, start });
}

async function current(): Promise<CurrentReply> {
  const id = await currentRequest();
  let entry = id && await journalFor(id) || undefined;
  if (!entry) return { ok: true, current: null };
  let reply = await statusFor(entry);
  if (!entry.start && entry.pendingSince && Date.now() - entry.pendingSince < 2500) {
    const deadline = entry.pendingSince + 2500;
    while (!reply.ok && reply.code === 'unknown-run' && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 180));
      reply = await statusFor(entry);
    }
  }
  if (!reply.ok && reply.code === 'unknown-run' && !entry.start && entry.previous) {
    // The previous worker may have exited before the new host was able to accept the pending request.
    entry = await journalFor(entry.previous);
    if (!entry) return { ok: true, current: null };
    reply = await statusFor(entry);
  }
  if (!reply.ok) return { ok: true, current: null };
  const start = reply.start ?? entry.start;
  if (!start) return { ok: true, current: null };
  if (entry.requestId === id && !entry.start) await accepted(entry, start);
  const run = await getPerfRun(start.runId);
  return { ok: true, current: { start, status: reply.status, scenarioId: entry.scenario.id,
    ...(run ? { collectedRunId: run.id } : {}) } };
}

let inFlight: { requestId: string; result: Promise<RunStartReply | RunnerFailure> } | undefined;

async function begin(message: Start): Promise<RunStartReply | RunnerFailure> {
  const known = await journalFor(message.requestId);
  if (known?.start) return known.start;
  const stored = known?.pendingScenario ?? await getScenario(message.scenarioId);
  if (!stored) return failure('invalid-scenario', 'Save the scenario before running it locally.');
  // The owning session is panel bookkeeping; the runner only accepts the scenario shape it knows.
  const { sessionId: _owner, ...scenario } = stored;
  const { id, name, workload, thresholds } = scenario;
  const previous = await currentRequest();
  const entry = known ?? { requestId: message.requestId, scenario: { id, name, workload, thresholds },
    pendingSince: Date.now(), pendingScenario: scenario,
    ...(previous === undefined ? {} : { previous }) };
  await remember(entry);
  const reply = await native<RunStartReply>({ type: 'run', requestId: message.requestId,
    engine: message.engine, secrets: message.secrets, scenario });
  if (reply.ok) {
    await accepted(entry, reply);
  } else if (reply.code !== 'internal') {
    // A transport error could mean that the host accepted the run before the acknowledgement was lost.
    await rollback(entry);
  }
  return reply;
}

function start(message: Start) {
  if (inFlight?.requestId === message.requestId) return inFlight.result;
  if (inFlight) return Promise.resolve(failure('busy', 'Wait for the active run to finish preparing.'));
  const result = queued(() => begin(message)).finally(() => { inFlight = undefined; });
  inFlight = { requestId: message.requestId, result };
  return result;
}

async function collect(runId: string): Promise<CollectReply | RunnerFailure> {
  const reply = await native<StatusReply>({ type: 'status', runId });
  if (!reply.ok) return reply;
  const { status, start } = reply;
  const outcome = status.state;
  if (outcome === 'preparing' || outcome === 'running') return failure('busy', 'Wait for the local run to finish.');
  const cached = await getPerfRun(runId);
  if (cached) return { ok: true, status, run: cached };
  if (!status.resultBytes) return { ok: true, status, run: null };
  const format = status.engine === 'jmeter' ? 'jmeter-jtl-csv' : 'k6-csv';
  const chunks: string[] = [];
  const utf8 = new TextEncoder();
  let offset = 0;
  for (;;) {
    const part = await native<ResultChunkReply>({ type: 'result', runId, offset });
    if (!part.ok) return part;
    const next = offset + utf8.encode(part.chunk).byteLength;
    if (part.runId !== runId || part.resultFormat !== format || next > status.resultBytes ||
        (part.nextOffset === null ? next !== status.resultBytes : next <= offset || part.nextOffset !== next)) {
      return failure('internal', 'The local runner returned an inconsistent result.');
    }
    chunks.push(part.chunk);
    if (part.nextOffset === null) break;
    offset = next;
  }
  const entry = start && await journalFor(start.requestId);
  const importer = status.engine === 'jmeter' ? importJmeterCsv : importK6Csv;
  const imported = importer(chunks.join(''), { scenario: entry?.scenario, partial: status.partial });
  if (!imported.ok) return failure('internal', 'Could not import the local result. ' + imported.error);
  if (!imported.run.overall.samples) return { ok: true, status, run: null };
  const run: LocalPerfRun = { ...imported.run, id: runId, local: { runId,
    engineVersion: status.engineVersion, outcome, exitCode: status.exitCode ?? null, partial: status.partial,
    targets: start?.targets ?? entry?.start?.targets ?? [], startedAt: status.startedAt, endedAt: status.endedAt ?? Date.now() } };
  await savePerfRun(run);
  return { ok: true, status, run };
}

export const runnerCommands = new Set<RunnerCommand['type']>([
  'runner.hello', 'runner.start', 'runner.status', 'runner.stop', 'runner.collect', 'runner.current',
]);

export async function runner(message: RunnerCommand): Promise<Reply> {
  try {
    switch (message.type) {
      case 'runner.hello': {
        const reply = await native<HelloReply>({ type: 'hello' });
        return reply.ok && reply.protocol !== RUNNER_PROTOCOL_VERSION
          ? failure('protocol-mismatch', 'Update the extension and local companion together.') : reply;
      }
      case 'runner.start': return await start(message);
      case 'runner.status': return await native<StatusReply>({ type: 'status', runId: message.runId });
      case 'runner.stop': return await native<StatusReply>({ type: 'stop', runId: message.runId });
      case 'runner.collect': return await queued(() => collect(message.runId));
      case 'runner.current': return await queued(current);
    }
  } catch {
    return message.type === 'runner.current' ? { ok: true, current: null }
      : failure('internal', 'The Performance Lab could not complete this local runner command.');
  }
}
