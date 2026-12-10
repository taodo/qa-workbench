import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, configPath, exclusive, inactive, LIMITS, NAME, receiptsPath, ROOT, runsPath, writeJson } from './config.mjs';
import { discoverVersions, engines, fileExists, javaExecutable, jmeterJar } from './engines.mjs';
import { listRuns, refreshRun } from './runs.mjs';
import { normalizeOrigin } from './targets.mjs';

const sourceDir = fileURLToPath(new URL('.', import.meta.url));
const hostDir = join(ROOT, 'host');
const manifestPath = join(hostDir, NAME + '.json');
const keys = ['Google\\Chrome', 'Chromium'].map(browser =>
  'HKCU\\SOFTWARE\\' + browser + '\\NativeMessagingHosts\\' + NAME);
const cli = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');

function registry(args, optional = false) {
  try {
    return execFileSync(cli, args, { windowsHide: true, stdio: 'pipe' }).toString();
  } catch (error) {
    if (optional && error.status === 1) return null;
    throw new Error('Could not update the Windows native host registration.');
  }
}

function registrations() {
  return keys.flatMap(key => ['32', '64'].map(view => [key, '/reg:' + view]));
}

function options(args) {
  const ids = [];
  const paths = {};
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = args.slice(index, index + 2);
    if (!value || value.startsWith('--')) throw new Error('Missing value for ' + flag);
    if (flag === '--extension-id' && /^[a-p]{32}$/.test(value)) ids.push(value);
    else if (['--java', '--jmeter', '--k6'].includes(flag)) paths[flag.slice(2)] = resolve(value);
    else throw new Error('Unknown option or invalid extension ID: ' + flag);
  }
  if (!ids.length) throw new Error('Supply at least one --extension-id (32 letters a–p).');
  return { ids: [...new Set(ids)], paths };
}

function detect(paths, old = {}) {
  const tools = 'D:\\DevTools\\perf';
  const dirs = existsSync(tools) ? readdirSync(tools).sort().reverse().map(name => join(tools, name)) : [];
  const candidates = (name, valid, fallback) => paths[name] ?? [old[name], ...fallback].find(valid) ?? null;
  return {
    java: candidates('java', dir => fileExists(javaExecutable(dir)), [process.env.JAVA_HOME, ...dirs]),
    jmeter: candidates('jmeter', dir => fileExists(jmeterJar(dir)), [process.env.JMETER_HOME, ...dirs]),
    k6: candidates('k6', fileExists, [
      process.env.K6_EXE, ...dirs.map(dir => join(dir, 'k6.exe')),
      ...(process.env.Path ?? process.env.PATH ?? '').split(';').filter(Boolean).map(dir => join(dir, 'k6.exe')),
    ]),
  };
}

function ensureIdle() {
  if (listRuns().some(run => !inactive(refreshRun(run).status.state))) throw new Error('Stop or finish the local run first.');
}

async function setup(args) {
  const { ids, paths } = options(args);
  const previous = config();
  const detected = detect(paths, previous?.paths);
  const next = { paths: detected, versions: discoverVersions(detected),
    allowedTargets: previous?.allowedTargets ?? ['loopback'], limits: LIMITS };
  if (/[%\r\n]/.test(process.execPath)) throw new Error('Install Node in a path without percent signs or newlines.');
  mkdirSync(hostDir, { recursive: true });
  // Bundle only the shared perf modules so the installed host can run without the checkout or npm dependencies.
  const { build } = await import('esbuild');
  await build({ entryPoints: [join(sourceDir, 'perf.mjs')], outfile: join(hostDir, 'perf.mjs'),
    bundle: true, format: 'esm', platform: 'node', target: 'node22', logLevel: 'silent' });
  for (const name of ['host', 'config', 'engines', 'framing', 'runs', 'supervisor', 'targets', 'validation']) {
    copyFileSync(join(sourceDir, name + '.mjs'), join(hostDir, name + '.mjs'));
  }
  const launcher = join(hostDir, 'host.cmd');
  writeFileSync(launcher, '@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "NODE_OPTIONS="\r\n"' +
    process.execPath + '" "%~dp0host.mjs"\r\n');
  writeJson(manifestPath, { name: NAME, description: 'QA Workbench local performance runner', path: launcher,
    type: 'stdio', allowed_origins: ids.map(id => 'chrome-extension://' + id + '/') });
  writeJson(configPath, next);
  for (const [key, view] of registrations()) registry(['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f', view]);
  console.log('Installed ' + NAME + ' for ' + ids.join(', '));
  for (const item of engines(next)) console.log(item.engine + ' — ' + (item.version ?? item.problem));
}

function uninstall(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--keep-runs')) throw new Error('Use --keep-runs to retain results.');
  for (const [key, view] of registrations()) {
    const existing = registry(['query', key, '/ve', view], true);
    if (existing?.toLowerCase().includes(manifestPath.toLowerCase())) registry(['delete', key, '/f', view]);
  }
  rmSync(hostDir, { recursive: true, force: true });
  rmSync(configPath, { force: true });
  if (!args.length) {
    rmSync(runsPath, { recursive: true, force: true });
    rmSync(receiptsPath, { recursive: true, force: true });
  }
  console.log(args.length ? 'Runner uninstalled. Run directories kept.' : 'Runner and run directories removed.');
}

function changeTargets(allow, args) {
  if (args.length !== 1) throw new Error('Supply one HTTP(S) origin.');
  const origin = normalizeOrigin(args[0]);
  const current = config();
  if (!current) throw new Error('Set up the runner first.');
  const allowed = new Set(current.allowedTargets);
  if (allow) allowed.add(origin);
  else allowed.delete(origin);
  writeJson(configPath, { ...current, allowedTargets: [...allowed] });
  console.log((allow ? 'Allowed ' : 'Disallowed ') + origin);
}

try {
  const [action, ...args] = process.argv.slice(2);
  if (process.platform !== 'win32') throw new Error('Runner setup is supported on Windows.');
  await exclusive(async () => {
    if (action === 'setup' || action === 'uninstall') ensureIdle();
    switch (action) {
      case 'setup': await setup(args); break;
      case 'uninstall': uninstall(args); break;
      case 'allow':
      case 'disallow': changeTargets(action === 'allow', args); break;
      default: throw new Error('Choose setup, uninstall, allow, or disallow.');
    }
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
