// Single seam between the panel and the M5-R local runner (service-worker routes `runner.*`, `perf.addSentRequest`).
// Contract: src/runner/types.ts (amendment 1). The routes are Sol's; until they are merged the panel is tested against
// worker stubs in tests/runner-ui.mjs (the stub lives only in the test, never in production code).
// Nothing here talks to the companion directly: the service worker owns chrome.runtime.sendNativeMessage.
import type { RequestDraft } from '../workspace/types.js';
import type { Scenario } from '../perf/types.js';
import type {
  CollectReply, CurrentReply, Engine, EngineInfo, HelloReply, LocalPerfRun, RunReadiness, RunStartReply, RunnerErrorCode,
  RunnerFailure, StatusReply,
} from '../runner/types.js';
import { validateScenario } from '../perf/index.js';

export type { CollectReply, CurrentReply, Engine, EngineInfo, HelloReply, LocalPerfRun, RunReadiness, RunStartReply, RunnerErrorCode, RunnerFailure, StatusReply };
export type { CurrentRun, LocalRunInfo, PanelRunState, RunStatus } from '../runner/types.js';

/** Replies from the worker can also be a bare `{ ok:false, error }` (route missing, worker error): normalize to RunnerFailure. */
async function call<T extends { ok: true }>(message: Record<string, unknown>): Promise<T | RunnerFailure> {
  let reply: unknown;
  try { reply = await chrome.runtime.sendMessage(message); } catch (e) {
    return { ok: false, code: 'internal', message: e instanceof Error ? e.message : String(e) };
  }
  const r = reply as ({ ok: true } & T) | { ok: false; code?: RunnerErrorCode; message?: string; error?: string; details?: string[] } | undefined;
  if (!r) return { ok: false, code: 'internal', message: 'No reply from the local runner route of the worker.' };
  if (r.ok) return r as T;
  return { ok: false, code: r.code ?? 'internal', message: r.message ?? r.error ?? 'The worker returned an error.', ...(r.details ? { details: r.details } : {}) };
}

export const runner = {
  hello: () => call<HelloReply>({ type: 'runner.hello' }),
  start: (scenarioId: string, engine: Engine, secrets: Record<string, string>, requestId: string) =>
    call<RunStartReply>({ type: 'runner.start', scenarioId, engine, secrets, requestId }),
  status: (runId: string) => call<StatusReply>({ type: 'runner.status', runId }),
  stop: (runId: string) => call<StatusReply>({ type: 'runner.stop', runId }),
  collect: (runId: string) => call<CollectReply>({ type: 'runner.collect', runId }),
  current: () => call<CurrentReply>({ type: 'runner.current' }),
};

/** Adds the request exactly as last sent to the scenario. The route saves the scenario and returns it. */
export async function addSentRequest(draft: RequestDraft, mode: 'new' | 'append', sourceEventId?: string): Promise<Scenario> {
  const reply = await chrome.runtime.sendMessage({ type: 'perf.addSentRequest', draft, mode, ...(sourceEventId ? { sourceEventId } : {}) }) as
    { ok: true; scenario: Scenario } | { ok: false; error: string } | undefined;
  if (!reply) throw new Error('No reply from the Performance Lab worker');
  if (!reply.ok) throw new Error(reply.error);
  return reply.scenario;
}

/* ---------- Setup help ---------- */

export const extensionId = (): string => chrome.runtime.id;
export const setupCommand = (id: string = extensionId()): string => `npm run runner:setup -- --extension-id ${id}`;
export const uninstallCommand = 'npm run runner:uninstall';

/** Must be the FIRST call in the click handler so Chrome sees the user gesture. */
export const requestRunnerPermission = (): Promise<boolean> => chrome.permissions.request({ permissions: ['nativeMessaging'] });
export const hasRunnerPermission = (): Promise<boolean> => chrome.permissions.contains({ permissions: ['nativeMessaging'] }).catch(() => false);

/* ---------- Pre-run summary: what exactly will be hit ---------- */

export interface ResolvedStep {
  label: string; method: string;
  /** null when the URL cannot be resolved here (e.g. a variable in the host). The companion stays authoritative. */
  origin: string | null; host: string | null; route: string;
  think: number;
}

const stripVars = (s: string) => s.replace(/\$\{[^}]*\}/g, 'x');

/** Step URL resolved against the scenario base URL, exactly as the runner will resolve it (it does not rewrite hosts). */
export function resolveSteps(scenario: Scenario): ResolvedStep[] {
  return scenario.steps.map(step => {
    const raw = step.draft.url;
    const absolute = raw.startsWith('/') ? scenario.baseUrl.replace(/\/+$/, '') + raw : raw;
    let origin: string | null = null; let host: string | null = null; let route = raw;
    try {
      const u = new URL(stripVars(absolute));
      origin = u.origin; host = u.host;
      // Show the route with variables intact; path only, query names/values come from the structured rows.
      const at = absolute.indexOf(u.host);
      const afterHost = at >= 0 ? absolute.slice(at + u.host.length) : u.pathname;
      route = afterHost.split('?')[0] || '/';
    } catch { /* unresolved */ }
    const query = step.draft.query.filter(q => q.name).map(q => `${q.name}=${q.value}`).join('&');
    return { label: step.label, method: step.draft.method.toUpperCase(), origin, host, route: query ? `${route}?${query}` : route, think: step.thinkTimeMs };
  });
}

const LOOPBACK_HOSTS = new Set(['localhost', '[::1]', '::1']);
export function isLoopback(origin: string): boolean {
  try {
    const h = new URL(origin).hostname.toLowerCase();
    return LOOPBACK_HOSTS.has(h) || /^127\.\d+\.\d+\.\d+$/.test(h);
  } catch { return false; }
}
export const targetAllowed = (origin: string, allowed: string[]): boolean =>
  (allowed.includes('loopback') && isLoopback(origin)) || allowed.includes(origin);

/** The runner:allow command for one origin, derived from the one the runner reported. */
export const allowCommandFor = (hello: HelloReply, origin: string): string => {
  const at = hello.allowCommand.indexOf(' -- ');
  return `${at >= 0 ? hello.allowCommand.slice(0, at) : 'npm run runner:allow'} -- ${origin}`;
};

export const secretNames = (scenario: Scenario): string[] => scenario.variables.filter(v => v.secret && v.name).map(v => v.name);

export const REASON_FIX: Record<string, string> = {
  'not-installed': 'Run the setup command below once on this computer, then click “Check again”.',
  'permission-missing': 'Click “Connect runner” and allow native messaging for this extension.',
};

/** Every blocker with its fix, before Run. `hello` is null/failure when the runner is not reachable. */
export function computeReadiness(opts: {
  scenario: Scenario; hello: HelloReply | RunnerFailure | null; permission: boolean; engine: Engine; secrets: Record<string, string>;
}): RunReadiness {
  const { scenario, hello, permission, engine, secrets } = opts;
  const blockers: RunReadiness['blockers'] = [];
  const ok = hello && hello.ok ? hello : null;
  if (!ok) {
    const code: RunnerErrorCode = !permission ? 'permission-missing' : hello && !hello.ok ? hello.code : 'not-installed';
    blockers.push({ code, message: !permission ? 'Native messaging permission is not granted.' : (hello && !hello.ok ? hello.message : 'The local runner is not reachable.'), fix: REASON_FIX[code] ?? 'See the message above, then click “Check again”.' });
  }
  if (scenario.steps.length === 0) blockers.push({ code: 'no-steps', message: 'The scenario has no steps.', fix: 'Add a step from API Workspace (Test performance) or the picker above.' });
  else for (const issue of validateScenario(scenario)) {
    if (issue.code === 'no-steps') continue;
    blockers.push({ code: 'invalid-scenario', message: issue.message, fix: 'Fix it in the scenario above (see “Before export”).' });
  }
  if (ok) {
    const info = ok.engines.find(e => e.engine === engine);
    if (!info?.available) blockers.push({ code: 'engine-unavailable', message: `${engine === 'jmeter' ? 'JMeter' : 'k6'} is not available to the runner.`, fix: info?.problem ?? 'Install it, then run the setup command again with its path.' });
    const w = scenario.workload; const l = ok.limits;
    const over: string[] = [];
    if (w.virtualUsers > l.maxVirtualUsers) over.push(`${w.virtualUsers} virtual users (limit ${l.maxVirtualUsers})`);
    if (w.rampUpSeconds > l.maxRampUpSeconds) over.push(`ramp-up ${w.rampUpSeconds} s (limit ${l.maxRampUpSeconds} s)`);
    if (w.durationSeconds > l.maxDurationSeconds) over.push(`duration ${w.durationSeconds} s (limit ${l.maxDurationSeconds} s)`);
    if (over.length) blockers.push({ code: 'workload-over-limit', message: `The workload is over the runner limit: ${over.join(', ')}.`, fix: 'Lower the workload above.' });
    const allowed = ok.allowedTargets as string[];
    const bad = [...new Set(resolveSteps(scenario).map(s => s.origin).filter((o): o is string => !!o && !targetAllowed(o, allowed)))];
    for (const origin of bad) blockers.push({ code: 'target-not-allowed', message: `${origin} is not an allowed load-test target. Sending a request from API Workspace does not allow it.`, fix: `Run on this computer: ${allowCommandFor(ok, origin)}` });
  }
  const missing = secretNames(scenario).filter(n => !secrets[n]);
  if (missing.length) blockers.push({ code: 'missing-secret', message: `Value needed for: ${missing.join(', ')}.`, fix: 'Type each value in the field with that exact name below. It is used for this run only.' });
  return { connected: !!ok, engines: ok?.engines ?? [], blockers, ...(ok ? { limits: ok.limits } : {}) };
}

/** Plain-language text for a failure returned by runner.start / collect, with the fix when there is one. */
export function describeFailure(f: RunnerFailure, hello: HelloReply | null): { message: string; fix?: string; details?: string[] } {
  switch (f.code) {
    case 'busy': return { message: 'Another local run is already active.', fix: 'Wait for it to finish or stop it. Only one run is active at a time.' };
    case 'target-not-allowed': return { message: f.message, details: f.details, fix: hello && f.details?.[0] ? `Run on this computer: ${allowCommandFor(hello, f.details[0])}` : 'Add the target with the runner:allow command, then try again.' };
    case 'missing-secret': return { message: f.message, details: f.details, fix: 'Type a value for each name listed.' };
    case 'workload-over-limit': return { message: f.message, details: f.details, fix: 'Lower the workload.' };
    case 'engine-unavailable': return { message: f.message, details: f.details, fix: 'Install the engine and run the setup command again with its path.' };
    case 'not-installed': case 'permission-missing': return { message: f.message, fix: REASON_FIX[f.code] };
    default: return { message: f.message, ...(f.details ? { details: f.details } : {}) };
  }
}

/** Overall threshold result, separate from whether the engine finished. */
export function thresholdVerdict(run: { verdicts: { status: string }[] }): 'PASS' | 'FAIL' | 'NOT EVALUATED' {
  if (run.verdicts.some(v => v.status === 'FAIL')) return 'FAIL';
  if (run.verdicts.length > 0 && run.verdicts.every(v => v.status === 'PASS')) return 'PASS';
  if (run.verdicts.some(v => v.status === 'PASS')) return 'PASS';
  return 'NOT EVALUATED';
}
