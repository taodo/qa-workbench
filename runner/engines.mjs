import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const win = process.platform === 'win32';
export const javaExecutable = dir => dir && join(dir, 'bin', win ? 'java.exe' : 'java');
export const jmeterJar = dir => dir && join(dir, 'bin', 'ApacheJMeter.jar');
const jmeterProperties = dir => dir && join(dir, 'bin', 'jmeter.properties');
const nullDevice = win ? 'NUL' : '/dev/null';
const k6Tags = 'check,error_code,expected_response,group,method,name,proto,scenario,service,status,subproto,tls_version';
export const resultName = engine => engine === 'jmeter' ? 'result.jtl' : 'result.csv';
export const resultFormat = engine => engine === 'jmeter' ? 'jmeter-jtl-csv' : 'k6-csv';
export const planName = engine => engine === 'jmeter' ? 'plan.jmx' : 'plan.k6.js';

export function fileExists(path) {
  return !!path && (statSync(path, { throwIfNoEntry: false })?.isFile() ?? false);
}

// These processes get no inherited proxies, Java options, or k6 option overrides.
export function engineEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(SYSTEMROOT|WINDIR|TEMP|TMP|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|PATH|LANG)$/i.test(name)));
}

function versionOf(file, args, cwd, pattern) {
  try {
    const output = execFileSync(file, args, { cwd, encoding: 'utf8', env: engineEnv(), windowsHide: true,
      timeout: 12000, stdio: ['ignore', 'pipe', 'pipe'] });
    return pattern.exec(output)?.[1] ?? null;
  } catch {
    return null;
  }
}

const javaArgs = dir => ['-Djava.awt.headless=true', '-Xms64m', '-Xmx512m', '-jar', jmeterJar(dir)];

export function discoverVersions(paths) {
  const versions = {};
  if (fileExists(javaExecutable(paths.java)) && fileExists(jmeterJar(paths.jmeter))) {
    versions.jmeter = versionOf(javaExecutable(paths.java), [...javaArgs(paths.jmeter), '-v', '-j', nullDevice],
      join(paths.jmeter, 'bin'), /\b(\d+\.\d+(?:\.\d+)+)\b/);
  }
  if (fileExists(paths.k6)) versions.k6 = versionOf(paths.k6, ['version'], undefined, /\bk6(?:\.exe)? (v\d+\.\d+\.\d+)\b/i);
  return versions;
}

export function engines(config) {
  const { paths, versions } = config;
  const java = fileExists(javaExecutable(paths.java));
  const jmeter = fileExists(jmeterJar(paths.jmeter)) && fileExists(jmeterProperties(paths.jmeter));
  const k6 = fileExists(paths.k6);
  return [
    java && jmeter && versions.jmeter
      ? { engine: 'jmeter', available: true, version: versions.jmeter }
      : { engine: 'jmeter', available: false, problem: !java
        ? 'Java unavailable. Run npm run runner:setup -- --extension-id <id> --java <dir>.'
        : 'JMeter unavailable. Run npm run runner:setup -- --extension-id <id> --jmeter <dir>.' },
    k6 && versions.k6
      ? { engine: 'k6', available: true, version: versions.k6 }
      : { engine: 'k6', available: false, problem: 'k6 unavailable. Run npm run runner:setup -- --extension-id <id> --k6 <exe>.' },
  ];
}

const jmeterOutput = {
  url: false, response_message: false, assertion_results_failure_message: false,
  autoflush: true, output_format: 'csv', print_field_names: true, timestamp_format: 'ms',
  response_data: false, 'response_data.on_error': false, requestHeaders: false, responseHeaders: false,
};

export function execution(config, engine, names, values) {
  const { paths } = config;
  const env = engineEnv();
  if (engine === 'k6') {
    names.forEach((name, index) => { env[name] = values[index]; });
    return { file: paths.k6, args: ['run', '--quiet', '--no-color', '--no-usage-report', '--system-tags', k6Tags,
      '--out', 'csv=' + resultName(engine), planName(engine)], env };
  }
  const args = [...javaArgs(paths.jmeter), '-p', jmeterProperties(paths.jmeter), '-n', '-t', planName(engine),
    '-l', resultName(engine), '-j', nullDevice, '-Jsummariser.name=',
    ...Object.entries(jmeterOutput).map(([field, value]) => '-Jjmeter.save.saveservice.' + field + '=' + value),
    ...names.map((name, index) => '-J' + name + '=' + values[index])];
  return { file: javaExecutable(paths.java), args, env };
}
