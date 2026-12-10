import { spawn, execFile } from 'node:child_process';
import { closeSync, openSync, readSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { config, MAX_RESULT } from './config.mjs';
import { execution, planName } from './engines.mjs';
import { readRequest } from './framing.mjs';
import { scrubEchoes } from './perf.mjs';
import { loadRun, resultBytes, resultPath, runPath, saveRun, stopping } from './runs.mjs';

const cut = 32 * 1024;
const windows = process.platform === 'win32';
const execute = promisify(execFile);

export async function killTree(pid) {
  if (windows) {
    const tool = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    await execute(tool, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
  } else process.kill(-pid, 'SIGKILL');
}

function completedRows(id, engine) {
  const size = resultBytes(id, engine);
  if (!size) return 0;
  const path = resultPath(id, engine);
  const fd = openSync(path, 'r');
  const buffer = Buffer.alloc(4096);
  try {
    for (let end = Math.min(size, MAX_RESULT); end > 0;) {
      const start = Math.max(0, end - buffer.length);
      const length = readSync(fd, buffer, 0, end - start, start);
      const newline = buffer.subarray(0, length).lastIndexOf(10);
      if (newline === -1) {
        end = start;
        continue;
      }
      const bytes = start + newline + 1;
      if (bytes !== size) truncateSync(path, bytes);
      return bytes;
    }
  } finally {
    closeSync(fd);
  }
  truncateSync(path, 0);
  return 0;
}

async function supervise(id) {
  const { plan, runtimeNames, values } = await readRequest(process.stdin);
  const run = loadRun(id);
  const { status } = run;
  const { engine } = status;
  let child;
  let state = 'failed';
  let exitCode = null;
  let reason;
  let timer;
  let output = Buffer.alloc(0);
  let omitOutput = false;
  let scrub = text => text;
  try {
    scrub = scrubEchoes(values);
    const activeConfig = config();
    const cwd = runPath(id);
    const deadline = status.startedAt + activeConfig.limits.runTimeoutSeconds * 1000;
    writeFileSync(join(cwd, planName(engine)), plan, { mode: 0o600, flag: 'wx' });
    if (stopping(id)) {
      state = 'canceled';
    } else if (Date.now() >= deadline) {
      state = 'timed-out';
      reason = 'The engine exceeded the runner time limit.';
    } else {
      const { file, args, env } = execution(activeConfig, engine, runtimeNames, values);
      child = spawn(file, args, { env, cwd, windowsHide: true, detached: !windows,
        stdio: ['ignore', 'pipe', 'pipe'] });
      const closed = new Promise(resolve => child.once('close', resolve));
      child.on('error', () => { reason = 'The configured engine could not start. Verify the setup paths.'; });
      const capture = chunk => {
        if (omitOutput) return;
        if (output.length + chunk.length > cut) {
          omitOutput = true;
          output = Buffer.alloc(0);
        } else output = Buffer.concat([output, chunk]);
      };
      child.stdout.on('data', capture);
      child.stderr.on('data', capture);
      if (child.pid) {
        status.state = 'running';
        run.enginePid = child.pid;
        saveRun(run);
      }
      let termination;
      let treeKill;
      let stoppingTree = false;
      timer = setInterval(async () => {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null || stoppingTree) return;
        if (stopping(id)) termination = 'canceled';
        else if (Date.now() >= deadline) {
          termination = 'timed-out';
          reason = 'The engine exceeded the runner time limit.';
        } else if (resultBytes(id, engine) > MAX_RESULT) {
          termination = 'failed';
          reason = 'The engine exceeded the runner result-size limit.';
        }
        if (termination) {
          stoppingTree = true;
          try {
            treeKill = killTree(child.pid);
            await treeKill;
          } catch {
            // Retry while the process is still alive. The final state is written after it closes.
            stoppingTree = false;
          }
        }
      }, 100);
      exitCode = await closed;
      await treeKill?.catch(() => {});
      const oversized = resultBytes(id, engine) > MAX_RESULT;
      if (oversized) reason = 'The engine exceeded the runner result-size limit.';
      const failedToRun = /Error in NonGUIDriver|An error occurred:|Error in the JMeter engine/i.test(output.toString('utf8'));
      if (failedToRun) reason = 'JMeter could not execute the test plan. Verify the engine setup.';
      state = termination ?? (stopping(id) ? 'canceled' :
        exitCode === 0 && !oversized && !failedToRun ? 'completed' : 'failed');
    }
  } catch {
    reason = 'The runner could not prepare or supervise the configured engine.';
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      await killTree(child.pid).catch(() => {});
    }
  } finally {
    clearInterval(timer);
    const partial = state !== 'completed';
    let bytes = partial ? completedRows(id, engine) : resultBytes(id, engine);
    if (bytes && state === 'failed' && !run.enginePid) bytes = 0;
    Object.assign(status, { state, endedAt: Date.now(), exitCode, partial, resultBytes: bytes });
    if (state === 'failed' || state === 'timed-out') {
      // Keep only classified diagnostics. Output can encode an echoed value in ways literal redaction can't identify.
      const safe = scrub(output.toString('utf8'));
      const category = /OutOfMemoryError|out of memory/i.test(safe) ? 'The engine reported insufficient memory.' :
        /could not find or load main class|unable to access jarfile/i.test(safe) ? 'Java could not load JMeter.' :
        /could not initialize|initializ(?:e|ation).*error/i.test(safe) ? 'The engine reported an initialization error.' :
        null;
      status.messageTail = [reason ?? 'The engine exited with code ' + (exitCode ?? 'unknown') + '.',
        ...(category ? [category] : [])];
    }
    saveRun(run);
  }
}

try {
  await supervise(process.argv[2]);
} catch {
  // The one-shot host will detect a supervisor that could not initialize.
  process.exitCode = 1;
}
