import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Scenario } from '../perf/types.js';
import type { Engine, HelloReply, LocalPerfRun, RunnerFailure, RunStartReply, RunStatus } from './runnerLib.js';
import {
  computeReadiness, describeFailure, extensionId, hasRunnerPermission, requestRunnerPermission, resolveSteps, runner,
  secretNames, setupCommand, uninstallCommand,
} from './runnerLib.js';

const TERMINAL = new Set(['completed', 'failed', 'canceled', 'timed-out']);
const STAGES = [['preparing', 'Preparing'], ['running', 'Running'], ['analyzing', 'Analyzing']] as const;
const END_LABEL = { completed: 'Completed', failed: 'Failed', canceled: 'Canceled', 'timed-out': 'Timed out' } as const;
const ENGINE_NAME = { jmeter: 'JMeter', k6: 'k6' } as const;
const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const secs = (ms: number) => `${Math.max(0, Math.round(ms / 1000))} s`;

type Phase = 'idle' | 'starting' | 'active' | 'analyzing' | 'done';

export function RunLocalCard({ scenario, flush, onRun, onShowResult }: {
  scenario: Scenario;
  /** Saves the scenario now, so the worker runs exactly what the panel shows. */
  flush: () => Promise<void>;
  onRun: (run: LocalPerfRun) => void;
  onShowResult: () => void;
}) {
  const [hello, setHello] = useState<HelloReply | RunnerFailure | null>(null);
  const [perm, setPerm] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(true);
  const [engine, setEngine] = useState<Engine>('jmeter');
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>('idle');
  const [start, setStart] = useState<RunStartReply | null>(null);
  const [status, setStatus] = useState<RunStatus | null>(null);
  const [startError, setStartError] = useState<{ message: string; fix?: string; details?: string[] } | null>(null);
  const [final, setFinal] = useState<{ status: RunStatus; run: LocalPerfRun | null; error?: string } | null>(null);
  const [stopping, setStopping] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [note, setNote] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const busy = useRef(false);   // one click = one run, even if the click handler runs twice
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    setChecking(true);
    const [p, h] = await Promise.all([hasRunnerPermission(), runner.hello()]);
    if (!alive.current) return;
    setPerm(p); setHello(h); setChecking(false);
    if (h.ok) setEngine(cur => h.engines.find(e => e.engine === cur)?.available ? cur : h.engines.find(e => e.available)?.engine ?? cur);
  }, []);

  const finish = useCallback(async (runId: string, last: RunStatus) => {
    setPhase('analyzing'); setStatus(last);
    let reply = await runner.collect(runId);
    for (let i = 0; i < 6 && !reply.ok && reply.code === 'busy'; i++) { await new Promise(r => setTimeout(r, 500)); reply = await runner.collect(runId); }
    if (!alive.current) return;
    if (!reply.ok) { setFinal({ status: last, run: null, error: reply.message }); setPhase('done'); return; }
    setFinal({ status: reply.status, run: reply.run });
    setStatus(reply.status);
    if (reply.run) { onRun(reply.run); onShowResult(); }
    setPhase('done');
  }, [onRun, onShowResult]);

  // First look, and resume when the panel is reopened while a run is active or just finished.
  useEffect(() => {
    void (async () => {
      await refresh();
      const cur = await runner.current();
      if (!alive.current || !cur.ok || !cur.current) return;
      const c = cur.current;
      setStart(c.start); setStatus(c.status); setEngine(c.start.engine);
      if (!TERMINAL.has(c.status.state)) setPhase('active');
      else if (c.collectedRunId) { setFinal({ status: c.status, run: null }); setPhase('done'); }
      else void finish(c.start.runId, c.status);
    })();
  }, [refresh, finish]);

  // Poll while the run is active; the elapsed clock ticks every second.
  useEffect(() => {
    if (phase !== 'active' || !start) return;
    let misses = 0;
    const timer = setInterval(async () => {
      setNow(Date.now());
      const reply = await runner.status(start.runId);
      if (!alive.current) return;
      if (!reply.ok) { if (++misses >= 5) setLost(true); return; }
      misses = 0; setLost(false); setStatus(reply.status);
      if (TERMINAL.has(reply.status.state)) { clearInterval(timer); void finish(start.runId, reply.status); }
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, start, finish]);

  const readiness = useMemo(() => computeReadiness({ scenario, hello, permission: perm ?? false, engine, secrets }), [scenario, hello, perm, engine, secrets]);
  const ok = hello && hello.ok ? hello : null;
  const steps = useMemo(() => resolveSteps(scenario), [scenario]);
  const names = useMemo(() => secretNames(scenario), [scenario]);
  const running = phase === 'starting' || phase === 'active' || phase === 'analyzing';

  const connect = () => {
    // Must be the first call in the click handler so Chrome sees the user gesture.
    requestRunnerPermission().then(granted => {
      setNote(granted ? null : 'Chrome did not grant native messaging. The runner cannot be reached without it.');
      void refresh();
    }, e => setNote(`Permission request failed: ${msg(e)}`));
  };

  const run = async () => {
    if (busy.current || running || readiness.blockers.length) return;
    busy.current = true;
    const requestId = crypto.randomUUID();
    setPhase('starting'); setStartError(null); setFinal(null); setStart(null); setStatus(null); setLost(false); setNote(null);
    try {
      await flush();
      const used = Object.fromEntries(names.map(n => [n, secrets[n] ?? '']));
      const reply = await runner.start(scenario.id, engine, used, requestId);
      if (!alive.current) return;
      if (!reply.ok) { setStartError(describeFailure(reply, ok)); setPhase('idle'); return; }
      setSecrets({});   // used for this run only: not kept after it was handed over
      setStart(reply); setNow(Date.now()); setPhase('active');
    } catch (e) { setStartError({ message: `Could not start: ${msg(e)}` }); setPhase('idle'); }
    finally { busy.current = false; }
  };

  const stop = async () => {
    if (!start || stopping) return;
    setStopping(true);
    const reply = await runner.stop(start.runId);
    if (!alive.current) return;
    setStopping(false);
    if (!reply.ok) setNote(`Stop failed: ${reply.message}`);
    else { setStatus(reply.status); if (TERMINAL.has(reply.status.state)) void finish(start.runId, reply.status); }
  };

  const stageState = phase === 'analyzing' ? 'analyzing' : status?.state ?? (phase === 'starting' || phase === 'active' ? 'preparing' : null);
  const ended = phase === 'done' && (final?.status.state ?? status?.state);
  const elapsedMs = status ? (status.endedAt ?? now) - status.startedAt : 0;
  const w = scenario.workload; const t = scenario.thresholds;

  return (
    <section className="ws-card run-local" aria-label="Run locally" data-testid="run-local">
      <h3>Run locally</h3>
      <p className="hint small">Runs the scenario on this computer with the JMeter or k6 you already have, then shows the result here. No file to download or import. The manual export below still works without the runner.</p>

      {/* Runner status and first-time setup */}
      {checking && !hello && <p role="status" data-testid="runner-checking">Checking for the local runner…</p>}
      {hello && !ok && (
        <div className="runner-setup" data-testid="runner-setup">
          <p className="error small" role="status" data-testid="runner-status" data-connected="false">✗ Runner not connected: {readiness.blockers[0]?.message}</p>
          <p className="small">First time only: run this once on this computer (Windows), then click “Check again”.</p>
          <dl className="facts">
            <dt>Extension ID</dt><dd className="mono wrap" data-testid="runner-ext-id">{extensionId()}</dd>
          </dl>
          <pre className="mono cmd" data-testid="runner-setup-command">{setupCommand()}</pre>
          <div className="actions">
            <button type="button" data-testid="runner-copy-setup" onClick={() => navigator.clipboard.writeText(setupCommand()).then(() => setNote('Setup command copied.'), e => setNote(`Copy was blocked (${msg(e)}).`))}>Copy command</button>
            {!perm && <button type="button" className="primary" data-testid="runner-connect" onClick={connect}>Connect runner</button>}
            <button type="button" data-testid="runner-recheck" onClick={() => void refresh()} disabled={checking}>Check again</button>
          </div>
          <p className="hint small">“Connect runner” asks Chrome for the native messaging permission (needed once). The setup command registers the runner for this extension only. Remove it later with <span className="mono">{uninstallCommand}</span>.</p>
        </div>)}
      {ok && (
        <div data-testid="runner-ready">
          <p className="ok small" role="status" data-testid="runner-status" data-connected="true">✓ Runner connected (host {ok.hostVersion})</p>
          <ul className="engines" data-testid="runner-engines">{ok.engines.map(e => (
            <li key={e.engine} data-engine={e.engine} data-available={e.available}>
              {e.available ? <>✓ <strong>{ENGINE_NAME[e.engine]}</strong> <span className="mono">{e.version}</span></> : <>✗ <strong>{ENGINE_NAME[e.engine]}</strong> not available{e.problem ? <span className="hint small wrap"> — {e.problem}</span> : null}</>}
            </li>))}</ul>
          <p className="hint small" data-testid="runner-targets">Allowed targets: {(ok.allowedTargets as string[]).map(a => a === 'loopback' ? 'this computer only (localhost, 127.0.0.0/8, [::1])' : a).join(', ')}. Limits: {ok.limits.maxVirtualUsers} users, ramp-up ≤ {ok.limits.maxRampUpSeconds} s, duration ≤ {ok.limits.maxDurationSeconds} s, hard stop after {ok.limits.runTimeoutSeconds} s.</p>
        </div>)}
      {note && <p className="hint small" role="status" data-testid="runner-note">{note}</p>}

      {/* Pre-run confirmation: exactly what will be sent, and where */}
      <section className="prerun" aria-label="Before you run" data-testid="prerun">
        <h4>What will run</h4>
        {steps.length === 0
          ? <p className="hint" data-testid="prerun-empty">No steps yet.</p>
          : <ol className="prerun-steps" data-testid="prerun-steps">{steps.map((s, i) => (
            <li key={i} data-testid="prerun-step">
              <span className="mono wrap"><strong>{s.method}</strong> {s.route}</span><br />
              <span className="hint small">Host <span className="mono" data-testid="prerun-host">{s.host ?? 'unresolved'}</span> · target <span className="mono wrap" data-testid="prerun-origin">{s.origin ?? 'cannot be resolved here (variable in the host)'}</span> · think time {s.think} ms</span>
            </li>))}</ol>}
        <dl className="facts" data-testid="prerun-facts">
          <dt>Engine</dt>
          <dd><div className="actions" role="group" aria-label="Engine to run">
            {(['jmeter', 'k6'] as const).map(e => {
              const info = ok?.engines.find(x => x.engine === e);
              const usable = !ok || !!info?.available;
              return <button key={e} type="button" aria-pressed={engine === e} disabled={!usable || running} data-testid={`run-engine-${e}`}
                title={usable ? undefined : (info?.problem ?? 'Not available')} onClick={() => setEngine(e)}>{ENGINE_NAME[e]}{e === 'jmeter' ? ' (default)' : ''}{ok && !usable ? ' · not available' : ''}</button>;
            })}</div></dd>
          <dt>Virtual users</dt><dd className="mono" data-testid="prerun-vus">{w.virtualUsers} users</dd>
          <dt>Ramp-up</dt><dd className="mono" data-testid="prerun-ramp">{w.rampUpSeconds} s</dd>
          <dt>Duration</dt><dd className="mono" data-testid="prerun-duration">{w.durationSeconds} s</dd>
          <dt>Think time</dt><dd className="mono" data-testid="prerun-think">{steps.length ? steps.map(s => `${s.think} ms`).join(', ') : 'n/a'}</dd>
          <dt>Thresholds</dt>
          <dd className="mono wrap" data-testid="prerun-thresholds">{[t.p95Ms !== undefined ? `p95 ≤ ${t.p95Ms} ms` : null, t.errorRatePct !== undefined ? `error rate ≤ ${t.errorRatePct} %` : null].filter(Boolean).join(' · ') || 'none set (no PASS/FAIL verdict)'}</dd>
        </dl>
        {names.length > 0 && (
          <fieldset className="ws-placeholders" data-testid="run-secrets"><legend>Secret values for this run</legend>
            <p className="hint small">Used for this run only, kept in memory, never saved or exported.</p>
            {names.map(n => (
              <label key={n}>Value for {n}
                <input type="password" autoComplete="off" data-testid={`run-secret-${n}`} disabled={running} value={secrets[n] ?? ''}
                  onChange={e => setSecrets(s => ({ ...s, [n]: e.target.value }))} /></label>))}
          </fieldset>)}
      </section>

      {/* Blockers, each with its fix */}
      {readiness.blockers.length > 0 && !running && (
        <div className="blockers" data-testid="blockers" role="status">
          <p className="error small"><strong>Run is blocked ({readiness.blockers.length}):</strong></p>
          <ul>{readiness.blockers.map((b, i) => (
            <li key={i} data-code={b.code} data-testid="blocker"><span className="wrap">{b.message}</span>{b.fix && <><br /><span className="hint small wrap">Fix: {b.fix}</span></>}</li>))}</ul>
        </div>)}
      {startError && (
        <div className="error small" role="alert" data-testid="run-start-error">
          <strong>The run did not start.</strong> <span className="wrap">{startError.message}</span>
          {startError.details && <ul>{startError.details.map((d, i) => <li key={i} className="mono wrap">{d}</li>)}</ul>}
          {startError.fix && <p className="wrap">Fix: {startError.fix}</p>}
        </div>)}

      <div className="actions">
        <button type="button" className="primary" data-testid="run-local-button" disabled={running || readiness.blockers.length > 0} onClick={() => void run()}>
          {phase === 'starting' ? 'Preparing…' : running ? 'Running…' : phase === 'done' ? 'Run locally again' : 'Run locally'}</button>
        {phase === 'active' && start && !(status && TERMINAL.has(status.state)) && (
          <button type="button" className="danger" data-testid="run-stop" disabled={stopping} onClick={() => void stop()}>{stopping ? 'Stopping…' : 'Stop'}</button>)}
      </div>
      {!running && <p className="hint small">One click starts exactly one run with the settings above.</p>}

      {/* Progress: Preparing → Running → Analyzing → Completed / Failed / Canceled / Timed out */}
      {(running || phase === 'done') && (
        <div className="run-progress" data-testid="run-progress" data-state={ended || stageState || ''} role="status" aria-live="polite">
          <ol className="stages" aria-label="Run progress">
            {STAGES.map(([key, label]) => {
              const current = !ended && stageState === key;
              const passed = ended || (stageState === 'running' && key === 'preparing') || (stageState === 'analyzing' && key !== 'analyzing');
              return <li key={key} data-stage={key} data-current={current || undefined} data-done={passed || undefined} aria-current={current ? 'step' : undefined}>{passed ? '✓ ' : current ? '● ' : '○ '}{label}</li>;
            })}
            <li data-stage="end" data-current={ended ? true : undefined} aria-current={ended ? 'step' : undefined} data-testid="run-end">
              {ended ? `● ${END_LABEL[ended as keyof typeof END_LABEL] ?? ended}` : '○ Completed / Failed / Canceled / Timed out'}</li>
          </ol>
          {start && <p className="mono small wrap" data-testid="run-info">{ENGINE_NAME[start.engine]} {start.engineVersion} · run {start.runId}</p>}
          {start && start.targets.length > 0 && (
            <ul className="mono small" data-testid="run-targets" aria-label="Targets being hit">{start.targets.map((x, i) => <li key={i} className="wrap">{x}</li>)}</ul>)}
          {(phase === 'active' || phase === 'analyzing') && status && (
            <p className="mono" data-testid="run-elapsed">Elapsed {secs(elapsedMs)} of about {w.rampUpSeconds + w.durationSeconds} s planned</p>)}
          {phase === 'analyzing' && <p data-testid="run-analyzing">Reading the result file and computing metrics…</p>}
          {lost && <p className="error small" role="alert" data-testid="run-lost">Lost contact with the runner. The run may still be active; keep this panel open or reopen it to resume.</p>}
        </div>)}

      {phase === 'done' && final && (
        <div data-testid="run-done" data-state={final.status.state}>
          {final.error && <p className="error small" role="alert" data-testid="run-collect-error">The run ended ({END_LABEL[final.status.state as keyof typeof END_LABEL] ?? final.status.state}) but its result could not be read: {final.error}
            <button type="button" onClick={() => void finish(final.status.runId, final.status)}>Try again</button></p>}
          {!final.error && !final.run && !final.status.resultBytes && (
            <div className="error small" role="status" data-testid="run-no-data">
              <p><strong>No samples were collected.</strong> {final.status.state === 'canceled' ? 'The run was stopped before the engine produced a result.' : 'The engine ended before producing a result.'}</p>
              {final.status.exitCode !== undefined && <p className="mono">Exit code {final.status.exitCode ?? 'n/a'}</p>}
              {final.status.messageTail?.length ? <pre className="mono cmd" data-testid="run-tail">{final.status.messageTail.join('\n')}</pre> : null}
            </div>)}
          {final.run && <p className="hint small" data-testid="run-done-note">The result is shown below.</p>}
        </div>)}
    </section>
  );
}
