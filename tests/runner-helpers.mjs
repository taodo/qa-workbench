import { spawn } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { frame } from '../runner/framing.mjs';
import { scenarioFromRequests } from '../dist/perf/scenario.js';

export const fakeSecret = 'QAW_FAKE_SECRET_7781';
export const draftFor = (origin, route = '/inventory', secret = false) => ({
  method: 'GET', url: origin + route, body: null,
  query: [{ name: 'limit', value: '2' }, ...(secret ? [{ name: 'token', value: '{{redacted:token}}' }] : [])],
  headers: secret ? [{ name: 'X-Test-Secret', value: '{{redacted:header-secret}}' }] : [],
});
export function scenarioFor(origin, route, { secret = false, duration = 2, thinkTime = 55 } = {}) {
  const scenario = scenarioFromRequests([draftFor(origin, route, secret)]);
  scenario.workload = { virtualUsers: 2, rampUpSeconds: 1, durationSeconds: duration };
  scenario.thresholds = { errorRatePct: 0 };
  scenario.steps[0].thinkTimeMs = thinkTime;
  return scenario;
}

export function framed(message, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['runner/host.mjs'], { env, windowsHide: true, stdio: 'pipe' });
    const response = [];
    child.stdout.on('data', chunk => response.push(chunk));
    child.stderr.resume();
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      try {
        const bytes = Buffer.concat(response);
        if (code || bytes.length < 4 || bytes.readUInt32LE() !== bytes.length - 4) {
          throw new Error('The native host did not return a single valid frame.');
        }
        resolve(JSON.parse(bytes.subarray(4)));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(frame({ protocol: 1, ...message }));
  });
}

export async function until(check, deadline = 25000) {
  const end = Date.now() + deadline;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for runner state.');
    await setTimeout(180);
  }
}

export async function filesAt(root) {
  const files = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    files.push(...(entry.isDirectory() ? await filesAt(path) : [path]));
  }
  return files;
}

export async function secretHits(root) {
  const paths = await filesAt(root);
  const forms = ['utf8', 'utf16le'].map(encoding => Buffer.from(fakeSecret, encoding));
  let count = 0;
  for (const path of paths) {
    const body = await readFile(path);
    count += Number(forms.some(form => body.includes(form)));
  }
  return { files: paths.length, hits: count };
}
