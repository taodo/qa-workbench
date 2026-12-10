// M5-R Local runner contract (lead, 2026-12-10). Shared by the native companion (runner/), the service worker
// routes (src/background) and the panel (src/sidepanel). Additive changes only; list them in worker_done.
//
// Trust model: the companion trusts only the extension IDs written at setup (Chrome enforces allowed_origins).
// It accepts a STRUCTURED scenario, never a script, shell command or executable path. It generates the plan
// itself with the same exporters (src/perf/plans.ts), runs only the engine configured at setup via an argument
// list, and only against origins in its own allow-list (loopback by default; more only via the CLI on the QA's
// machine). API Workspace host permissions never grant load-test targets.
import type { Metrics, PerfRun, Scenario, ThresholdVerdict, Workload } from '../perf/types.js';

export const RUNNER_HOST_NAME = 'com.qaworkbench.runner';
export const RUNNER_PROTOCOL_VERSION = 1;

export type Engine = 'jmeter' | 'k6';

export interface EngineInfo {
  engine: Engine;
  available: boolean;
  /** e.g. "5.6.3" or "v2.4.0"; present when available. */
  version?: string;
  /** Plain reason + the fix, when not available (e.g. "Java not found: run npm run runner:setup -- --java <dir>"). */
  problem?: string;
}

export interface RunnerLimits {
  maxVirtualUsers: number;
  maxRampUpSeconds: number;
  maxDurationSeconds: number;
  /** Hard stop: the companion kills the engine process tree after this, whatever the workload says. */
  runTimeoutSeconds: number;
}

/** Normalized origin, e.g. "http://localhost:4713", "http://[::1]:4713". Loopback hosts may be listed as "loopback". */
export type AllowedTarget = 'loopback' | string;

export type RunState = 'preparing' | 'running' | 'completed' | 'failed' | 'canceled' | 'timed-out';
/** The panel adds 'analyzing' (importing the result) between the companion's terminal state and display. */
export type PanelRunState = RunState | 'analyzing';

export type RunnerErrorCode =
  | 'not-installed'        // chrome.runtime.lastError: host not found / not allowed
  | 'permission-missing'   // nativeMessaging unavailable to the extension (required permission; reload the extension)
  | 'protocol-mismatch'
  | 'engine-unavailable'
  | 'target-not-allowed'
  | 'workload-over-limit'
  | 'invalid-scenario'
  | 'missing-secret'
  | 'busy'                 // a run is already active (one active run at a time)
  | 'unknown-run'
  | 'internal';

// ---------- Messages: extension -> companion (chrome.runtime.sendNativeMessage, one message per call) ----------
export type RunnerRequest =
  | { type: 'hello'; protocol: number }
  | {
      type: 'run';
      protocol: number;
      /** Client-generated id; the companion de-duplicates on it, so a repeated request never starts a second run. */
      requestId: string;
      engine: Engine;
      /** Secrets are absent from the scenario (as always); values travel only in `secrets`. */
      scenario: Scenario;
      /** name -> value for the scenario's secret variables. Memory only: never written to disk, never logged. */
      secrets: Record<string, string>;
    }
  | { type: 'status'; protocol: number; runId: string }
  /** Recovery (amendment 1): look a run up by the client requestId when the SW died before the run reply arrived. */
  | { type: 'status'; protocol: number; requestId: string }
  | { type: 'stop'; protocol: number; runId: string }
  /** Result file in chunks (native host -> Chrome messages are capped at 1 MB). */
  | { type: 'result'; protocol: number; runId: string; offset: number };

// ---------- Replies: companion -> extension ----------
export type RunnerFailure = { ok: false; code: RunnerErrorCode; message: string; details?: string[] };

export type HelloReply = {
  ok: true; hostVersion: string; protocol: number;
  engines: EngineInfo[]; allowedTargets: AllowedTarget[]; limits: RunnerLimits;
  /** Where the QA adds a target, shown verbatim in the panel, e.g. "npm run runner:allow -- https://staging.example.test". */
  allowCommand: string;
};

export type RunStartReply = {
  ok: true; runId: string; requestId: string;
  /** What will actually be hit, after base URL resolution, e.g. ["GET http://[::1]:4713/inventory?limit=2"]. Query values of secrets are masked. */
  targets: string[];
  engine: Engine; engineVersion: string;
};

export interface RunStatus {
  runId: string;
  state: RunState;
  engine: Engine;
  engineVersion: string;
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  /** True when the result covers only part of the planned workload (stopped, timed out, engine failed mid-run). */
  partial: boolean;
  /** Bytes of result available so far (0 = none). */
  resultBytes: number;
  /** Short, redacted engine output tail for failed/timed-out runs. */
  messageTail?: string[];
}
/** `start` (amendment 1) repeats the run acknowledgement so a recovering SW gets runId, targets and engine version. */
export type StatusReply = { ok: true; status: RunStatus; start?: RunStartReply };
export type ResultChunkReply = {
  ok: true; runId: string;
  resultFormat: 'jmeter-jtl-csv' | 'k6-csv';
  chunk: string; nextOffset: number | null;
};
export type RunnerReply = HelloReply | RunStartReply | StatusReply | ResultChunkReply | RunnerFailure;

// ---------- Service-worker routes used by the panel (src/background) ----------
export type RunnerCommand =
  | { type: 'runner.hello' }
  /** Starts one run for the saved scenario. The worker refuses while another run is in flight from this extension. */
  | { type: 'runner.start'; scenarioId: string; engine: Engine; secrets: Record<string, string>; requestId: string }
  | { type: 'runner.status'; runId: string }
  | { type: 'runner.stop'; runId: string }
  /** Fetches the full result, imports it with the existing importer and stores the run (PerfRun with `local`). */
  | { type: 'runner.collect'; runId: string }
  /** The active or most recent local run, so a reopened panel can resume showing it. */
  | { type: 'runner.current' };

// ---------- Route replies (amendment 1, 2026-12-10; agreed with Sol and Sonnet) ----------
// The companion does NOT rewrite hosts: RunStartReply.targets are the step URLs resolved against baseUrl
// ("METHOD origin/path?query", secret query values masked). The panel may pre-compute the same origins before Run;
// the companion stays authoritative (target-not-allowed with details = offending origins).
// runner.hello -> HelloReply | RunnerFailure   (SW itself returns not-installed / permission-missing failures)
// runner.start -> RunStartReply | RunnerFailure (missing-secret: details = variable names)
// runner.status, runner.stop -> StatusReply | RunnerFailure
// runner.collect -> CollectReply | RunnerFailure ('busy' while the run is not terminal)
// runner.current -> CurrentReply
// perf.addSentRequest { draft, sourceEventId?, mode: 'new' | 'append' } -> { ok: true; scenario } (the route SAVES it)
/** `run` is null when the result has no samples (e.g. engine died first); the panel then shows status + messageTail. */
export type CollectReply = { ok: true; status: RunStatus; run: LocalPerfRun | null };
export interface CurrentRun {
  start: RunStartReply;
  status: RunStatus;
  scenarioId: string;
  /** PerfRun id once the worker imported the result, so a reopened panel shows it without a second collect. */
  collectedRunId?: string;
}
export type CurrentReply = { ok: true; current: CurrentRun | null };

/** Additive on PerfRun: set for runs produced by the local runner; absent for manual imports. */
export interface LocalRunInfo {
  runId: string;
  engineVersion: string;
  outcome: 'completed' | 'failed' | 'canceled' | 'timed-out';
  exitCode: number | null;
  partial: boolean;
  /** What the run hit, as shown before Run. */
  targets: string[];
  startedAt: number;
  endedAt: number;
}
export type LocalPerfRun = PerfRun & { local?: LocalRunInfo };

/** Panel-side readiness, computed before Run. Every blocker is shown with its fix before the button enables. */
export interface RunReadiness {
  connected: boolean;
  engines: EngineInfo[];
  blockers: { code: RunnerErrorCode | 'no-steps'; message: string; fix?: string }[];
  limits?: RunnerLimits;
}

// Re-exported for convenience.
export type { Metrics, ThresholdVerdict, Workload };
