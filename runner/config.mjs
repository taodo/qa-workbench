import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout } from 'node:timers/promises';

export const NAME = 'com.qaworkbench.runner';
export const VERSION = '1.0.0';
export const PROTOCOL = 1;
export const ROOT = join(process.env.LOCALAPPDATA ?? homedir(), 'QAWorkbench', 'runner');
export const LIMITS = Object.freeze({
  maxVirtualUsers: 10, maxRampUpSeconds: 30, maxDurationSeconds: 60, runTimeoutSeconds: 90,
});
export const KEEP_RUNS = 10;
export const MAX_RESULT = 48 * 1024 * 1024;
export const runsPath = join(ROOT, 'runs');
export const receiptsPath = join(ROOT, 'receipts');
export const configPath = join(ROOT, 'config.json');
export const inactive = state => state !== 'preparing' && state !== 'running';

export function writeJson(path, value) {
  const scratch = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(scratch, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(scratch, path);
  } finally {
    rmSync(scratch, { force: true });
  }
}

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export function config() {
  return readJson(configPath);
}

// The OS releases an exclusive IPC address when a host exits, even if Chrome terminates it.
// No commands are accepted on the socket. It serializes admission and setup/config writes.
export async function exclusive(work) {
  mkdirSync(ROOT, { recursive: true });
  const key = createHash('sha256').update(resolve(ROOT).toLowerCase()).digest('hex').slice(0, 32);
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\qaw-runner-' + key : '\0qaw-runner-' + key;
  const deadline = Date.now() + 4000;
  for (;;) {
    const lock = createServer(socket => socket.destroy());
    try {
      await new Promise((ok, fail) => {
        lock.once('error', fail);
        lock.listen(address, ok);
      });
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || Date.now() >= deadline) throw error;
      await setTimeout(40);
      continue;
    }
    try {
      return await work();
    } finally {
      await new Promise(ok => lock.close(ok));
    }
  }
}
