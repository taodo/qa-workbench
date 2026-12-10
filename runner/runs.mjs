import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { inactive, KEEP_RUNS, readJson, receiptsPath, runsPath, writeJson } from './config.mjs';
import { resultName } from './engines.mjs';

export const runIdOk = value => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export const runPath = id => {
  if (!runIdOk(id)) throw new Error('Invalid run ID');
  return join(runsPath, id);
};
export const statePath = id => join(runPath(id), 'status.json');
export const loadRun = id => runIdOk(id) ? readJson(statePath(id)) : null;
export const saveRun = run => writeJson(statePath(run.status.runId), run);
export const resultPath = (id, engine) => join(runPath(id), resultName(engine));
export const resultBytes = (id, engine) => statSync(resultPath(id, engine), { throwIfNoEntry: false })?.size ?? 0;
export const stopping = id => !!statSync(join(runPath(id), 'stop'), { throwIfNoEntry: false });
export const requestStop = id => writeFileSync(join(runPath(id), 'stop'), '');
export const createRun = id => {
  mkdirSync(runsPath, { recursive: true });
  mkdirSync(runPath(id));
};

export function listRuns() {
  mkdirSync(runsPath, { recursive: true });
  return readdirSync(runsPath, { withFileTypes: true }).filter(entry => entry.isDirectory() && runIdOk(entry.name))
    .map(entry => loadRun(entry.name)).filter(Boolean)
    .sort((a, b) => b.status.startedAt - a.status.startedAt);
}

const receiptPath = requestId => join(receiptsPath, createHash('sha256').update(requestId).digest('hex') + '.json');
export const loadReceipt = requestId => readJson(receiptPath(requestId));
export function saveReceipt(start) {
  mkdirSync(receiptsPath, { recursive: true });
  writeJson(receiptPath(start.requestId), start);
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

export function refreshRun(run) {
  const { status } = run;
  if (inactive(status.state)) return run;
  if (alive(run.supervisorPid) || (!run.supervisorPid && Date.now() - status.startedAt < 8000)) {
    return { ...run, status: { ...status, resultBytes: resultBytes(status.runId, status.engine) } };
  }
  // With a live engine but no supervisor, fail closed rather than admit a second run.
  if (alive(run.enginePid)) return run;
  return { ...run, status: { ...status, state: 'failed', endedAt: Date.now(), exitCode: null,
    partial: true, resultBytes: 0, messageTail: ['The local runner supervisor exited unexpectedly.'] } };
}

export function pruneRuns() {
  for (const run of listRuns().slice(KEEP_RUNS)) {
    if (inactive(refreshRun(run).status.state)) rmSync(runPath(run.status.runId), { recursive: true, force: true });
  }
}
