import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { config, exclusive, inactive, PROTOCOL, VERSION } from './config.mjs';
import { engines, resultFormat } from './engines.mjs';
import { chunkFile, frame, readRequest } from './framing.mjs';
import { toJmx, toK6 } from './perf.mjs';
import { Rejected, prepareRun, requestIdOk } from './validation.mjs';
import { createRun, listRuns, loadReceipt, loadRun, pruneRuns, refreshRun, requestStop, resultPath,
  runIdOk, saveReceipt, saveRun } from './runs.mjs';

const supervisor = fileURLToPath(new URL('./supervisor.mjs', import.meta.url));
const failure = (code, message) => ({ ok: false, code, message });
const unknown = () => failure('unknown-run', 'The runner has no record of this run.');
const keys = {
  hello: ['type', 'protocol'],
  run: ['type', 'protocol', 'requestId', 'engine', 'scenario', 'secrets'],
  status: ['type', 'protocol', 'runId', 'requestId'],
  stop: ['type', 'protocol', 'runId'],
  result: ['type', 'protocol', 'runId', 'offset'],
};

async function startRun(message) {
  return exclusive(async () => {
    if (!requestIdOk(message.requestId)) return failure('invalid-scenario', 'Provide a valid request ID.');
    const existing = listRuns().map(refreshRun);
    const duplicate = loadReceipt(message.requestId) ?? existing.find(run => run.start.requestId === message.requestId)?.start;
    if (duplicate) return duplicate;
    if (existing.some(run => !inactive(run.status.state))) return failure('busy', 'Stop or finish the active local run first.');
    const current = config();
    if (!current) return failure('not-installed', 'Set up the local runner first.');
    const { scenario, targets } = await prepareRun(message, current);
    const { engine, requestId, secrets } = message;
    const info = engines(current).find(item => item.engine === engine);
    if (!info.available) return failure('engine-unavailable', info.problem);
    const plan = (engine === 'jmeter' ? toJmx : toK6)(scenario, { local: true });
    const values = scenario.variables.filter(item => item.secret).map(({ name }) => secrets[name]);
    const payload = frame({ plan: plan.content, runtimeNames: plan.secretVariables, values });
    const runId = randomUUID();
    const start = { ok: true, runId, requestId, engine, engineVersion: info.version, targets };
    frame(start);
    const run = { start, status: { runId, state: 'preparing', engine, engineVersion: info.version,
      startedAt: Date.now(), partial: false, resultBytes: 0 } };
    createRun(runId);
    const child = spawn(process.execPath, [supervisor, runId],
      { detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    try {
      child.on('error', () => {});
      if (!child.pid) throw new Error('Could not spawn supervisor');
      run.supervisorPid = child.pid;
      saveRun(run);
      saveReceipt(start);
      await new Promise((resolve, reject) => {
        child.stdin.once('error', reject);
        child.stdin.end(payload, resolve);
      });
    } catch {
      Object.assign(run.status, { state: 'failed', endedAt: Date.now(), exitCode: null, partial: true,
        messageTail: ['The local runner could not start its supervisor.'] });
      saveRun(run);
    } finally {
      child.unref();
    }
    try { pruneRuns(); } catch { /* A concurrent result read may briefly keep an old file open. */ }
    return start;
  });
}

async function dispatch(message) {
  if (!message || typeof message.type !== 'string' || !Object.hasOwn(keys, message.type) ||
      Object.keys(message).some(key => !keys[message.type].includes(key))) {
    return failure('invalid-scenario', 'Unknown or malformed runner message.');
  }
  if (message.protocol !== PROTOCOL) return failure('protocol-mismatch', 'Update the extension and local companion together.');
  const current = config();
  if (!current) return failure('not-installed', 'Set up the local runner first.');
  if (message.type === 'hello') return { ok: true, hostVersion: VERSION, protocol: PROTOCOL,
    engines: engines(current), allowedTargets: current.allowedTargets, limits: current.limits,
    allowCommand: 'npm run runner:allow -- <origin>' };
  if (message.type === 'run') return startRun(message);
  const { runId, requestId } = message;
  const found = runIdOk(runId) && requestId === undefined ? loadRun(runId) :
    message.type === 'status' && runId === undefined && requestIdOk(requestId)
      ? listRuns().find(run => run.start.requestId === requestId) : null;
  if (!found) return unknown();
  let run = refreshRun(found);
  if (message.type === 'stop' && !inactive(run.status.state)) {
    requestStop(run.status.runId);
    // Usually return the canceled state immediately; clients can poll on slower machines.
    for (let attempt = 0; attempt < 10 && !inactive(run.status.state); attempt++) {
      await setTimeout(100);
      run = refreshRun(loadRun(run.status.runId));
    }
  }
  if (message.type !== 'result') return { ok: true, status: run.status, start: run.start };
  if (!inactive(run.status.state)) return failure('busy', 'Wait for the engine to finish before collecting its result.');
  const { engine, resultBytes: size } = run.status;
  if (!Number.isSafeInteger(message.offset) || message.offset < 0 || message.offset > size) {
    return failure('internal', 'Invalid result offset.');
  }
  return { ok: true, runId, resultFormat: resultFormat(engine),
    ...chunkFile(resultPath(runId, engine), message.offset, size) };
}

let response;
try {
  response = await dispatch(await readRequest(process.stdin));
} catch (error) {
  response = error instanceof Rejected ? error.reply : failure('internal', 'The local runner could not complete this request.');
}
try {
  process.stdout.write(frame(response), () => process.exit(0));
} catch {
  process.stdout.write(frame(failure('internal', 'The runner reply exceeded the message limit.')), () => process.exit(0));
}
