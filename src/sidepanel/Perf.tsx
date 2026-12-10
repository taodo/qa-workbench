import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NetworkEvent } from '../shared/events.js';
import type { SavedRequest } from '../workspace/types.js';
import { ws } from './Workspace.js';
import type { Engine, PerfRun, PlanExport, Scenario, ScenarioStep } from './perfLib.js';
import { buildScenario, emptyScenario, moveStep, perf, removeStep, uniqueLabel, validateScenario } from './perfLib.js';
import { download, ExportBar, IssueSummaryCard, useSummary } from './Summary.js';
import type { Metrics, ThresholdVerdict } from '../perf/types.js';
import { HelpButton } from './helpLink.js';
import type { LocalPerfRun } from './runnerLib.js';
import { thresholdVerdict } from './runnerLib.js';
import { RunLocalCard } from './RunLocal.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const num = (n: number | null, digits = 0) => n === null ? 'n/a' : n.toLocaleString('en-US', { maximumFractionDigits: digits });
const originOf = (url: string) => { try { return new URL(url).origin; } catch { return ''; } };
const intOr = (v: string, fallback: number) => v.trim() === '' ? fallback : Number(v);

export const RESULT_FORMAT_LABEL = { 'jmeter-jtl-csv': 'JTL CSV (JMeter default result file, with header row)', 'k6-csv': 'k6 --out csv' } as const;
const ENGINE_LABEL = { jmeter: 'Apache JMeter (JMX)', k6: 'k6' } as const;

/* ---------- Metrics ---------- */

function MetricList({ m, id }: { m: Metrics; id?: string }) {
  return (
    <dl className="facts metrics" data-testid={id}>
      <dt>Samples</dt><dd className="mono" data-m="samples">{num(m.samples)}</dd>
      <dt>Errors</dt><dd className="mono" data-m="errors">{num(m.errors)}</dd>
      <dt>Error rate</dt><dd className="mono" data-m="errorRate">{num(m.errorRatePct, 4)} %</dd>
      <dt>p95</dt><dd className="mono" data-m="p95">{num(m.p95Ms, 3)} ms</dd>
      <dt>Throughput</dt><dd className="mono" data-m="throughput">{num(m.throughputPerSec, 2)} samples/s</dd>
    </dl>
  );
}

const METRIC_NAME = { p95Ms: 'p95 response time', errorRatePct: 'Error rate' } as const;
function Verdicts({ verdicts }: { verdicts: ThresholdVerdict[] }) {
  return (
    <ul className="verdict-list" data-testid="threshold-verdicts">
      {verdicts.map((v, i) => (
        <li key={i} data-status={v.status} data-metric={v.metric} className={`tv tv-${v.status}`}>
          {v.status === 'NOT_EVALUATED'
            ? <><strong>? NOT EVALUATED</strong> · {METRIC_NAME[v.metric]}<br /><span className="hint small">Reason: {v.reason}</span></>
            : <><strong>{v.status === 'PASS' ? '✓ PASS' : '✗ FAIL'}</strong> · {METRIC_NAME[v.metric]}<br />
              <span className="mono wrap">Expected {v.expected} · actual {v.actual} · {num(v.samples)} samples</span></>}
        </li>))}
    </ul>
  );
}

/* ---------- Run results ---------- */

type Focus = { kind: 'run' } | { kind: 'sample'; index: number } | null;

const OUTCOME = { completed: 'Completed', failed: 'Failed', canceled: 'Canceled (stopped by you)', 'timed-out': 'Timed out (hard stop)' } as const;

/** Local runs: what the ENGINE did (LocalEngine) is kept apart from what the THRESHOLDS say about the data (LocalVerdict). */
function LocalEngine({ run }: { run: LocalPerfRun }) {
  const l = run.local; if (!l) return null;
  return (
    <div className="local-engine" data-testid="local-engine" data-outcome={l.outcome}>
      <h4>Engine finished</h4>
      <p><strong data-testid="local-outcome">{OUTCOME[l.outcome]}</strong> · exit code <span className="mono" data-testid="local-exit">{l.exitCode ?? 'n/a'}</span> · {Math.max(0, Math.round((l.endedAt - l.startedAt) / 1000))} s</p>
      <p className="hint small mono wrap">{run.engine === 'jmeter' ? 'JMeter' : 'k6'} {l.engineVersion} · run {l.runId}</p>
      {l.targets.length > 0 && <ul className="mono small" data-testid="local-targets">{l.targets.map((x, i) => <li key={i} className="wrap">{x}</li>)}</ul>}
    </div>
  );
}
function LocalPartial({ run }: { run: LocalPerfRun }) {
  const l = run.local; if (!l?.partial) return null;
  return (
    <p className="notice" data-testid="local-partial" role="note">
      <strong>Partial data.</strong> The run {l.outcome === 'canceled' ? 'was stopped' : l.outcome === 'timed-out' ? 'hit the hard time limit' : 'ended early'}, so these numbers cover only the part that ran
      ({num(run.overall.samples)} samples{run.workload ? `, planned ${run.workload.virtualUsers} users for ${run.workload.durationSeconds} s` : ''}). Thresholds are judged on that part only.
    </p>);
}
function LocalVerdict({ run }: { run: LocalPerfRun }) {
  const verdict = thresholdVerdict(run);
  const failed = run.verdicts.filter(v => v.status === 'FAIL').length;
  return (
    <div className={`local-verdict verdict-${verdict.replace(' ', '-')}`} data-testid="local-verdict" data-verdict={verdict}>
      <p><strong>{verdict === 'PASS' ? '✓ Thresholds PASS' : verdict === 'FAIL' ? '✗ Thresholds FAIL' : '? Thresholds NOT EVALUATED'}</strong>{verdict === 'FAIL' ? ` · ${failed} of ${run.verdicts.length} exceeded` : ''}</p>
      <p className="hint small">The engine finishing is not a PASS. This compares the measured numbers with your limits.</p>
    </div>);
}

function RunResults({ run, focus }: { run: PerfRun; focus: Focus }) {
  const box = useRef<HTMLElement>(null);
  const sampleBox = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focus?.kind === 'run') box.current?.scrollIntoView({ block: 'start' });
    if (focus?.kind === 'sample') sampleBox.current?.scrollIntoView({ block: 'center' });
  }, [focus]);
  const hit = focus?.kind === 'sample' ? run.errorSamples.find(s => s.index === focus.index) : undefined;
  return (
    <section className="ws-card run-results" aria-label="Run results" data-testid="run-results" ref={box} data-focused={focus?.kind === 'run' || undefined}>
      <h3>{(run as LocalPerfRun).local ? 'Local run result' : 'Imported run'} · {run.engine === 'jmeter' ? 'JMeter' : 'k6'}</h3>
      <p className="hint small wrap">{(run as LocalPerfRun).local ? 'Run from this panel, no file imported' : run.fileName}{run.scenarioName ? ` · scenario ${run.scenarioName}` : ''} · {(run as LocalPerfRun).local ? `${run.engine === 'jmeter' ? 'JTL CSV' : 'k6 CSV'} written by the local runner (no URL column)` : RESULT_FORMAT_LABEL[run.resultFormat]}</p>
      <LocalPartial run={run as LocalPerfRun} />
      {run.workload && <p className="hint small mono" data-testid="run-workload">Planned: {run.workload.virtualUsers} virtual users · ramp-up {run.workload.rampUpSeconds} s · duration {run.workload.durationSeconds} s</p>}
      <h4>Overall</h4>
      <MetricList m={run.overall} id="metrics-overall" />
      <h4>Thresholds</h4>
      {(run as LocalPerfRun).local && <LocalVerdict run={run as LocalPerfRun} />}
      <Verdicts verdicts={run.verdicts} />
      <LocalEngine run={run as LocalPerfRun} />
      <h4>Per step</h4>
      {run.perStep.length === 0 && <p className="hint">No per-step data in this result.</p>}
      <ul className="steps-metrics" data-testid="metrics-steps">{run.perStep.map(s => (
        <li key={s.label} data-label={s.label}><strong className="wrap">{s.label}</strong><MetricList m={s.metrics} /></li>))}</ul>
      <h4>Error samples <span className="hint">({run.errorSamples.length} kept of {num(run.errorSamplesTotal)})</span></h4>
      {focus?.kind === 'sample' && !hit && <p className="hint" role="status" data-testid="sample-missing">Sample #{focus.index} is not among the kept error samples.</p>}
      {run.errorSamples.length === 0
        ? <p className="hint">No failed samples.</p>
        : <ol className="samples" data-testid="error-samples">{run.errorSamples.map(s => {
          const on = focus?.kind === 'sample' && focus.index === s.index;
          return (
            <li key={s.index} data-testid="error-sample" data-index={s.index} data-focused={on || undefined} ref={on ? sampleBox : undefined}>
              <span className="mono">#{s.index}</span> <strong className="wrap">{s.label}</strong> <span className="mono bad">{s.responseCode}</span>
              {s.message && <span className="wrap"> · {s.message}</span>}{s.url && <span className="mono wrap"> · {s.url}</span>}
            </li>);
        })}</ol>}
    </section>
  );
}

/* ---------- Import ---------- */

/** Results of the current run (imported or local) with its issue summary and export. Local runs show it right under Run locally. */
function RunOutput({ run, focus, setFocus }: { run: PerfRun; focus: Focus; setFocus: (f: Focus) => void }) {
  const summaryState = useSummary(() => perf.runSummary(run.id), run.id);
  return (
    <>
      <RunResults run={run} focus={focus} />
      {summaryState.error && <p className="error" role="alert" data-testid="run-summary-error">Summary unavailable: {summaryState.error}</p>}
      {summaryState.summary && (
        <IssueSummaryCard summary={summaryState.summary} title="Issue summary for this run"
          openLabel={(g, ref) => ref === 'run' ? 'Open run metrics' : `Open error sample #${ref}`}
          onOpen={(_, ref) => setFocus(ref === 'run' ? { kind: 'run' } : { kind: 'sample', index: Number(ref) })} />)}
      <ExportBar kind="performance-run" id={run.id} noun="run" />
    </>
  );
}

function ImportPanel({ scenarioId, run, setRun, focus, setFocus }: {
  scenarioId: string; run: PerfRun | null; setRun: (run: PerfRun | null) => void; focus: Focus; setFocus: (f: Focus) => void;
}) {
  const [engine, setEngine] = useState<'' | Engine>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!engine) { setError('Choose the engine first. The file format depends on it.'); setFileKey(k => k + 1); return; }
    setBusy(true); setError(null);
    try {
      const text = await file.text();
      const result = await perf.importResult(engine, file.name, text, scenarioId);
      if (result.ok) { setRun(result.run); setFocus(null); } else setError(`Import failed${result.line ? ` at line ${result.line}` : ''}: ${result.error}`);
    } catch (e) { setError(`Import failed: ${msg(e)}`); }
    finally { setBusy(false); setFileKey(k => k + 1); }
  };
  return (
    <>
      <section className="ws-card" aria-label="Import result" data-testid="import-panel">
        <h3>Import result</h3>
        <p className="hint small">Manual path: run the exported plan outside Chrome, then import the result file here. Metrics are computed by this extension from the samples, the same way for both engines.</p>
        <label>Engine that produced the file
          <select data-testid="import-engine" value={engine} onChange={e => { setEngine(e.target.value as '' | Engine); setError(null); }}>
            <option value="">Choose engine…</option>
            <option value="jmeter">Apache JMeter: JTL CSV (.jtl or .csv, with header row)</option>
            <option value="k6">k6: --out csv (.csv)</option>
          </select></label>
        <label>Result file (.jtl or .csv)
          <input key={fileKey} type="file" accept=".jtl,.csv" data-testid="import-file" disabled={busy} onChange={e => void pick(e.target.files?.[0])} /></label>
        {busy && <p role="status" data-testid="import-busy">Reading and computing metrics…</p>}
        {error && <p className="error" role="alert" data-testid="import-error">⚠ {error}</p>}
      </section>
      {run && !(run as LocalPerfRun).local && <RunOutput run={run} focus={focus} setFocus={setFocus} />}
    </>
  );
}

/* ---------- Export plan ---------- */

function PlanPanel({ scenario, issues }: { scenario: Scenario; issues: string[] }) {
  const [engine, setEngine] = useState<Engine>('jmeter');
  const [plan, setPlan] = useState<PlanExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPlan(null); setNote(null); setError(null); }, [engine, scenario]);
  const generate = async () => {
    setBusy(true); setError(null);
    try { setPlan(await perf.exportPlan(scenario, engine)); } catch (e) { setPlan(null); setError(`Export failed: ${msg(e)}`); }
    finally { setBusy(false); }
  };
  const blocked = issues.length > 0;
  return (
    <section className="ws-card" aria-label="Export plan" data-testid="plan-panel">
      <h3>Export plan</h3>
      <div className="actions" role="group" aria-label="Engine">
        <button type="button" aria-pressed={engine === 'jmeter'} data-testid="engine-jmeter" onClick={() => setEngine('jmeter')}>JMX (JMeter, primary)</button>
        <button type="button" aria-pressed={engine === 'k6'} data-testid="engine-k6" onClick={() => setEngine('k6')}>k6</button>
      </div>
      <p className="hint small">{ENGINE_LABEL[engine]}. Secret values are never written to the file: they are passed when you run it.</p>
      {blocked && <p className="error small" role="status" data-testid="export-blocked">Export is blocked: fix the {issues.length} issue{issues.length === 1 ? '' : 's'} listed above first.</p>}
      <button type="button" className="primary" data-testid="plan-generate" disabled={blocked || busy} onClick={() => void generate()}>
        {busy ? 'Preparing…' : `Preview ${engine === 'jmeter' ? '.jmx' : 'k6 script'}`}</button>
      {error && <p className="error small" role="alert" data-testid="plan-error">{error}</p>}
      {plan && (
        <div data-testid="plan-box" data-engine={plan.engine}>
          <h4>Plan text (read it before downloading)</h4>
          <textarea readOnly className="mono" rows={8} aria-label="Plan text" data-testid="plan-text" value={plan.content} />
          <div className="actions"><button type="button" className="primary" data-testid="plan-download" onClick={() => download(plan.fileName, plan.content, plan.engine === 'jmeter' ? 'application/xml' : 'text/javascript')}>Download {plan.fileName}</button></div>
          <h4>Run it outside Chrome</h4>
          <pre className="mono cmd" data-testid="plan-command">{plan.command}</pre>
          <div className="actions"><button type="button" data-testid="plan-copy" onClick={() => navigator.clipboard.writeText(plan.command).then(() => setNote('Command copied.'), e => setNote(`Copy was blocked (${msg(e)}).`))}>Copy command</button></div>
          {note && <p className="hint" role="status" data-testid="plan-note">{note}</p>}
          <dl className="facts">
            <dt>Result format</dt><dd data-testid="plan-format">{RESULT_FORMAT_LABEL[plan.resultFormat]}: import exactly this file below.</dd>
            <dt>Secrets to pass</dt>
            <dd data-testid="plan-secrets">{plan.secretVariables.length
              ? <>{plan.secretVariables.map(n => <span className="chip mono" key={n}>{n}</span>)} <span className="hint small">Add each to the command ({plan.engine === 'jmeter' ? `-J<name>=<value>` : `-e <name>=<value>`}). Not saved, not in the file.</span></>
              : 'None: this scenario has no secret variables.'}</dd>
          </dl>
        </div>)}
    </section>
  );
}

/* ---------- Scenario editor ---------- */

function StepCard({ step, index, last, scenario, update, onMove, onRemove }: {
  step: ScenarioStep; index: number; last: boolean; scenario: Scenario;
  update: (patch: Partial<ScenarioStep>) => void; onMove: (delta: -1 | 1) => void; onRemove: () => void;
}) {
  const declared = new Set(scenario.variables.map(v => v.name));
  const src = (step.source.kind as string) === 'sent' ? 'copy of the request as it was sent in API Workspace' : step.source.kind === 'saved' ? 'copy of a saved request' : step.source.kind === 'captured' ? 'copy of a captured request' : 'manual';
  return (
    <li className="step" data-testid="step" data-label={step.label}>
      <div className="step-head"><span className="badge mono">{index + 1}</span> <span className="mono wrap step-req">{step.draft.method} {step.draft.url}</span></div>
      <p className="hint small">Source: {src}. Editing this step never changes the original.</p>
      <label>Step label (sampler name, used for per-step results)
        <input data-testid="step-label" value={step.label} onChange={e => update({ label: e.target.value })} /></label>
      <label>Think time after this step (ms)
        <input type="number" min={0} step={100} className="mono" data-testid="step-think" value={step.thinkTimeMs} onChange={e => update({ thinkTimeMs: intOr(e.target.value, 0) })} /></label>
      <div className="extractions">
        <strong>Extract from response (JSON path → variable)</strong>
        {step.extractions.map((x, i) => (
          <div className="ws-row ext-row" key={i} data-testid="extraction">
            <input className="mono" aria-label={`JSON path ${i + 1} of ${step.label}`} placeholder="data.token" data-testid="ext-path" value={x.jsonPath.join('.')}
              onChange={e => update({ extractions: step.extractions.map((y, n) => n === i ? { ...y, jsonPath: e.target.value === '' ? [] : e.target.value.split('.') } : y) })} />
            <input className="mono" aria-label={`Variable ${i + 1} of ${step.label}`} placeholder="variable" data-testid="ext-var" list={`vars-${step.id}`} value={x.variable}
              onChange={e => update({ extractions: step.extractions.map((y, n) => n === i ? { ...y, variable: e.target.value } : y) })} />
            <button type="button" aria-label={`Remove extraction ${i + 1} of ${step.label}`} onClick={() => update({ extractions: step.extractions.filter((_, n) => n !== i) })}>×</button>
            {x.variable && !declared.has(x.variable) && <p className="hint small ext-warn">“{x.variable}” is not a declared variable yet (add it under Variables).</p>}
          </div>))}
        <datalist id={`vars-${step.id}`}>{scenario.variables.filter(v => !v.secret).map(v => <option key={v.name} value={v.name} />)}</datalist>
        <button type="button" data-testid="ext-add" onClick={() => update({ extractions: [...step.extractions, { variable: '', jsonPath: [] }] })}>Add extraction</button>
      </div>
      <div className="actions">
        <button type="button" aria-label={`Move ${step.label} up`} data-testid="step-up" disabled={index === 0} onClick={() => onMove(-1)}>↑ Up</button>
        <button type="button" aria-label={`Move ${step.label} down`} data-testid="step-down" disabled={last} onClick={() => onMove(1)}>↓ Down</button>
        <button type="button" className="danger" aria-label={`Remove ${step.label}`} data-testid="step-remove" onClick={onRemove}>Remove</button>
      </div>
    </li>
  );
}

type Pick = { kind: 'saved' | 'captured'; id: string };
function Picker({ captured, add }: { captured: NetworkEvent[]; add: (request: Pick) => Promise<void> }) {
  const [saved, setSaved] = useState<SavedRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'saved' | 'captured'>('saved');
  useEffect(() => {
    ws<'workspace.listSaved'>({ type: 'workspace.listSaved' }).then(r => setSaved(r.requests), e => setError(msg(e)));
  }, []);
  const addPicked = async (request: Pick) => {
    setError(null);
    try { await add(request); } catch (e) { setError(msg(e)); }
  };
  const seen = new Set<string>();
  const rows = captured.filter(ev => { const k = `${ev.method} ${ev.host}${ev.route}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return (
    <section className="ws-card" aria-label="Add steps" data-testid="picker">
      <h3>Add steps</h3>
      <div className="actions" role="group" aria-label="Source">
        <button type="button" aria-pressed={tab === 'saved'} data-testid="pick-tab-saved" onClick={() => setTab('saved')}>Saved requests{saved ? ` (${saved.length})` : ''}</button>
        <button type="button" aria-pressed={tab === 'captured'} data-testid="pick-tab-captured" onClick={() => setTab('captured')}>Captured Fetch/XHR ({rows.length})</button>
      </div>
      {error && <p className="error small" role="alert" data-testid="pick-error">{error}</p>}
      {tab === 'saved' && (saved && saved.length === 0
        ? <p className="hint" data-testid="pick-saved-empty">No saved requests yet. Save one in API Workspace, or pick a captured request.</p>
        : <ul className="saved pick">{saved?.map(item => (
          <li key={item.id} data-testid="pick-saved"><span className="mono wrap">{item.name}<br />{item.draft.method} {item.draft.url}</span>
            <button type="button" data-testid="pick-saved-add" onClick={() => void addPicked({ kind: 'saved', id: item.id })}>Add as step</button></li>))}</ul>)}
      {tab === 'captured' && (rows.length === 0
        ? <p className="hint" data-testid="pick-captured-empty">No captured Fetch/XHR requests in the current session. Record a session first (or use saved requests).</p>
        : <ul className="saved pick">{rows.map(ev => (
          <li key={ev.id} data-testid="pick-captured"><span className="mono wrap">{ev.method} {ev.host}{ev.route}<br />HTTP {ev.status ?? 'no response'}</span>
            <button type="button" data-testid="pick-captured-add" onClick={() => void addPicked({ kind: 'captured', id: ev.id })}>Add as step</button></li>))}</ul>)}
    </section>
  );
}

function Variables({ scenario, set }: { scenario: Scenario; set: (patch: Partial<Scenario>) => void }) {
  const vars = scenario.variables;
  const edit = (i: number, patch: Partial<Scenario['variables'][number]>) => set({ variables: vars.map((v, n) => n === i ? { ...v, ...patch } : v) });
  return (
    <section className="ws-card" aria-label="Variables" data-testid="variables">
      <h3>Variables</h3>
      <p className="hint small">Use <span className="mono">${'{name}'}</span> in a step. Masked <span className="mono">{'{{redacted:name}}'}</span> values become secret variables automatically.</p>
      {vars.length === 0 && <p className="hint" data-testid="vars-empty">No variables.</p>}
      {vars.map((v, i) => (
        <div className="var" key={i} data-testid="variable" data-secret={v.secret}>
          <div className="ws-row var-row">
            <input className="mono" aria-label={`Variable name ${i + 1}`} data-testid="var-name" value={v.name} onChange={e => edit(i, { name: e.target.value })} />
            <label className="check"><input type="checkbox" data-testid="var-secret" checked={v.secret} onChange={e => edit(i, e.target.checked ? { secret: true, defaultValue: undefined } : { secret: false })} /> Secret</label>
            <button type="button" aria-label={`Remove variable ${v.name || i + 1}`} onClick={() => set({ variables: vars.filter((_, n) => n !== i) })}>×</button>
          </div>
          {v.secret
            ? <p className="hint small" data-testid="var-secret-note">Value: provided at run time, never saved.</p>
            : <label>Default value (saved with the scenario)<input className="mono" aria-label={`Default value of ${v.name || i + 1}`} data-testid="var-default" value={v.defaultValue ?? ''} onChange={e => edit(i, { defaultValue: e.target.value })} /></label>}
        </div>))}
      <button type="button" data-testid="var-add" onClick={() => set({ variables: [...vars, { name: '', secret: false, defaultValue: '' }] })}>Add variable</button>
    </section>
  );
}

function Field({ label, unit, value, onChange, testid, optional, step }: {
  label: string; unit: string; value: number | undefined; onChange: (v: number | undefined) => void; testid: string; optional?: boolean; step?: number;
}) {
  return (
    <label className="unit-field">{label}
      <span className="unit-wrap">
        <input type="number" className="mono" data-testid={testid} min={0} step={step ?? 1} value={value ?? ''}
          placeholder={optional ? 'not set' : undefined} onChange={e => onChange(e.target.value === '' ? (optional ? undefined : 0) : Number(e.target.value))} />
        <span className="unit mono" aria-hidden="true">{unit}</span></span>
    </label>
  );
}

export function PerfLabView({ captured, notice, clearNotice }: { captured: NetworkEvent[]; notice?: string | null; clearNotice?: () => void }) {
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [run, setRun] = useState<PerfRun | null>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const dirty = useRef(false);

  useEffect(() => {
    let alive = true;
    perf.getScenario().then(s => { if (alive) setScenario(s ?? emptyScenario()); }, e => { if (alive) { setLoadError(msg(e)); setScenario(emptyScenario()); } });
    perf.latestRun().then(r => { if (alive && r) setRun(r); }, () => {});
    return () => { alive = false; };
  }, []);
  // Autosave the scenario (never secret values: the scenario has none). Debounced.
  useEffect(() => {
    if (!scenario || !dirty.current) return;
    const timer = setTimeout(() => { perf.saveScenario({ ...scenario, updatedAt: Date.now() }).then(() => setSaveNote('Scenario saved in this browser.'), e => setSaveNote(`Not saved: ${msg(e)}`)); }, 400);
    return () => clearTimeout(timer);
  }, [scenario]);

  const set = useCallback((patch: Partial<Scenario>) => { dirty.current = true; setSaveNote(null); setScenario(s => s && { ...s, ...patch }); }, []);
  const issues = useMemo(() => scenario ? validateScenario(scenario) : [], [scenario]);
  if (!scenario) return <p className="hint" role="status">Loading Performance Lab…</p>;

  const addRequest = async (request: Pick) => {
    const built = await buildScenario([request]);
    const first = built.steps[0];
    if (!first) throw new Error('That request could not be turned into a step.');
    dirty.current = true; setSaveNote(null);
    setScenario(current => {
      if (!current) return current;
      const step: ScenarioStep = { ...first, id: crypto.randomUUID(), label: uniqueLabel(current.steps, first.label) };
      // Keep the step absolute when its origin differs from this scenario's base URL.
      if (current.baseUrl && built.baseUrl && built.baseUrl !== current.baseUrl && step.draft.url.startsWith('/'))
        step.draft = { ...step.draft, url: built.baseUrl + step.draft.url };
      const variables = [...current.variables];
      for (const v of built.variables) if (!variables.some(x => x.name === v.name)) variables.push(v);
      return { ...current, steps: [...current.steps, step], variables, baseUrl: current.baseUrl || built.baseUrl };
    });
  };
  const updateStep = (id: string, patch: Partial<ScenarioStep>) => set({ steps: scenario.steps.map(s => s.id === id ? { ...s, ...patch } : s) });
  const flush = async () => { if (scenario) await perf.saveScenario({ ...scenario, updatedAt: Date.now() }); };
  const missing = [...new Set(issues.filter(i => i.code === 'missing-variable').map(i => /"([^"]+)"/.exec(i.message)?.[1] ?? ''))].filter(Boolean);

  return (
    <section className="workspace perf" aria-label="Performance Lab" data-testid="perf-lab">
      <div className="view-head"><h2>Performance Lab</h2><HelpButton section="performance-lab" label="How to use Performance Lab" /></div>
      <p className="hint">Build a load scenario from your requests. With the local runner set up, run it here and read the result in this panel. Without it, export a plan, run it with JMeter or k6 outside Chrome, then import the result. Nothing runs inside the extension itself.</p>
      {notice && (
        <div className="notice" role="status" data-testid="perf-opened-note">
          <p className="wrap">{notice}</p>
          {clearNotice && <button type="button" onClick={clearNotice}>Dismiss</button>}
        </div>)}
      {loadError && <p className="error small" role="alert">Could not load the saved scenario: {loadError}</p>}

      <section className="ws-card" aria-label="Scenario" data-testid="scenario-card">
        <h3>Scenario</h3>
        <label>Name<input data-testid="scn-name" value={scenario.name} onChange={e => set({ name: e.target.value })} /></label>
        <label>Base URL (for steps with a relative URL)<input className="mono" data-testid="scn-base" placeholder="https://host:port" spellCheck={false} value={scenario.baseUrl} onChange={e => set({ baseUrl: e.target.value })} /></label>
        {saveNote && <p className={saveNote.startsWith('Not') ? 'error small' : 'hint small'} role="status" data-testid="scn-note">{saveNote}</p>}
      </section>

      <Picker captured={captured} add={addRequest} />

      <section className="ws-card" aria-label="Steps" data-testid="steps-card">
        <h3>Steps ({scenario.steps.length})</h3>
        {scenario.steps.length === 0
          ? <p className="hint" data-testid="steps-empty">No steps yet. Add saved or captured requests above.</p>
          : <ol className="steps" data-testid="steps">{scenario.steps.map((step, i) => (
            <StepCard key={step.id} step={step} index={i} last={i === scenario.steps.length - 1} scenario={scenario}
              update={patch => updateStep(step.id, patch)}
              onMove={d => set(moveStep(scenario, step.id, i + d))}
              onRemove={() => set(removeStep(scenario, step.id))} />))}</ol>}
      </section>

      <Variables scenario={scenario} set={set} />

      <section className="ws-card" aria-label="Workload and thresholds" data-testid="workload">
        <h3>Workload</h3>
        <div className="unit-grid">
          <Field label="Virtual users" unit="users" testid="wl-vus" value={scenario.workload.virtualUsers} onChange={v => set({ workload: { ...scenario.workload, virtualUsers: v ?? 0 } })} />
          <Field label="Ramp-up" unit="s" testid="wl-ramp" value={scenario.workload.rampUpSeconds} onChange={v => set({ workload: { ...scenario.workload, rampUpSeconds: v ?? 0 } })} />
          <Field label="Duration" unit="s" testid="wl-duration" value={scenario.workload.durationSeconds} onChange={v => set({ workload: { ...scenario.workload, durationSeconds: v ?? 0 } })} />
        </div>
        <h3>Thresholds</h3>
        <div className="unit-grid two">
          <Field label="p95 response time limit" unit="ms" optional testid="th-p95" value={scenario.thresholds.p95Ms} onChange={v => set({ thresholds: { ...scenario.thresholds, p95Ms: v } })} />
          <Field label="Error rate limit" unit="%" optional step={0.1} testid="th-err" value={scenario.thresholds.errorRatePct} onChange={v => set({ thresholds: { ...scenario.thresholds, errorRatePct: v } })} />
        </div>
        <p className="hint small">Leave a threshold empty to not evaluate it. Evaluated on the imported result, not predicted.</p>
      </section>

      <section className="ws-card" aria-label="Validation" data-testid="validation" data-valid={issues.length === 0}>
        <h3>Before export</h3>
        {issues.length === 0
          ? <p className="ok" data-testid="validation-ok">✓ No issues. The scenario can be exported.</p>
          : <>
            <p className="error small" data-testid="validation-count">{issues.length} issue{issues.length === 1 ? '' : 's'} to fix before export.</p>
            {missing.length > 0 && <p data-testid="validation-missing">Missing variables: <span className="mono">{missing.join(', ')}</span></p>}
            <ul data-testid="validation-issues">{issues.map((i, n) => <li key={n} data-code={i.code}>{i.message}</li>)}</ul>
          </>}
      </section>

      <RunLocalCard scenario={scenario} flush={flush} onRun={r => { setRun(r); }} onShowResult={() => setFocus({ kind: 'run' })} />
      {run && (run as LocalPerfRun).local && <RunOutput run={run} focus={focus} setFocus={setFocus} />}
      <PlanPanel scenario={scenario} issues={issues.map(i => i.message)} />
      <ImportPanel scenarioId={scenario.id} run={run} setRun={setRun} focus={focus} setFocus={setFocus} />
    </section>
  );
}
