// M6-U: Set as baseline, the comparison with the baseline at the top of a run result, and the item detail (baseline vs current).
import { useEffect, useState } from 'react';
import { CheckLine, Evidence } from './Suites.js';
import { COMPARE_ORDER, COMPARE_TITLE, errText, failureSentence, stamp, suiteCall } from './suiteLib.js';
import type { CheckComparison, RunComparison, Suite, SuiteRun } from './suiteLib.js';

export interface ComparisonState { cmp: RunComparison | null; error: string | null }

/** Reads the comparison of `run` with the suite's baseline. Pure display data: nothing is recomputed in the panel. */
export function useComparison(suite: Suite, run: SuiteRun): ComparisonState {
  const [state, setState] = useState<ComparisonState>({ cmp: null, error: null });
  const baselineId = suite.baseline?.runId ?? null;
  const settled = run.state !== 'running';
  useEffect(() => {
    setState({ cmp: null, error: null });
    if (!baselineId || !settled || baselineId === run.id) return;
    let alive = true;
    suiteCall<'suite.compare'>({ type: 'suite.compare', suiteId: suite.id, runId: run.id })
      .then(r => { if (alive) setState({ cmp: r.comparison, error: null }); }, e => { if (alive) setState({ cmp: null, error: errText(e) }); });
    return () => { alive = false; };
  }, [suite.id, run.id, baselineId, settled]);
  return state;
}

export function CompareView({ suite, run, cmp, onSuite, onRunsChanged }: {
  suite: Suite; run: SuiteRun; cmp: ComparisonState; onSuite: (s: Suite) => void; onRunsChanged: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isBaseline = suite.baseline?.runId === run.id;
  const setBaseline = async () => {
    setBusy(true); setError(null);
    try {
      const r = await suiteCall<'suite.setBaseline'>({ type: 'suite.setBaseline', suiteId: suite.id, runId: run.id });
      setAsking(false); onSuite(r.suite); onRunsChanged();
    } catch (e) { setError(`Baseline not changed: ${errText(e)}`); } finally { setBusy(false); }
  };
  return (
    <div className="suite-baseline-box" data-testid="compare-box">
      {run.state === 'completed' && !isBaseline && !asking && (
        <div className="actions"><button type="button" data-testid="set-baseline" disabled={busy}
          onClick={() => suite.baseline ? setAsking(true) : void setBaseline()}>Set as baseline</button></div>)}
      {asking && suite.baseline && (
        <div className="confirm" role="group" aria-label="Replace baseline" data-testid="baseline-confirm">
          <p>Replace the baseline from <strong>{stamp(suite.baseline.setAt)}</strong> with this run? Later runs are compared with this one. The old run stays in Recent runs.</p>
          <button type="button" className="primary" data-testid="baseline-confirm-yes" disabled={busy} onClick={() => void setBaseline()}>Replace baseline</button>
          <button type="button" onClick={() => setAsking(false)}>Keep current baseline</button>
        </div>)}
      {run.state === 'completed' && isBaseline && <p className="ok small" data-testid="is-baseline">This run is the baseline. Later runs are compared with it.</p>}
      {run.state === 'stopped' && <p className="hint small" data-testid="baseline-stopped">A stopped run cannot be the baseline. Only a completed run can.</p>}
      {run.state === 'completed' && !suite.baseline && <p className="hint small" data-testid="no-baseline-hint">No baseline yet. Set one when this result is what you expect; later runs are compared with it.</p>}
      {error && <p className="error small" role="alert" data-testid="baseline-error">{error}</p>}
      {cmp.error && <p className="error small" role="alert" data-testid="compare-error">Comparison unavailable: {cmp.error}</p>}
      {cmp.cmp && <ComparisonCard cmp={cmp.cmp} run={run} />}
    </div>
  );
}

function ComparisonCard({ cmp, run }: { cmp: RunComparison; run: SuiteRun }) {
  const [baselineRun, setBaselineRun] = useState<SuiteRun | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const wantsBaseline = cmp.items.some(i => i.label !== 'unchanged');
  useEffect(() => {
    if (!wantsBaseline) return;
    let alive = true;
    suiteCall<'suite.getRun'>({ type: 'suite.getRun', runId: cmp.baselineRunId }).then(r => { if (alive) setBaselineRun(r.run); }, () => { if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, [cmp.baselineRunId, wantsBaseline]);
  const failing = cmp.items.filter(i => i.label === 'new-failure' || i.label === 'still-failing');
  const bad = cmp.counts['new-failure'] > 0;
  const good = !bad && cmp.headline.startsWith('Matches baseline');
  return (
    <section className={`suite-compare ${bad ? 'cmp-bad' : good ? 'cmp-ok' : ''}`} aria-label="Comparison with baseline" data-testid="comparison">
      <h4>Compared with baseline · {stamp(cmp.baselineAt)}</h4>
      <p className="cmp-headline" role="status" data-testid="cmp-headline">{cmp.headline}</p>
      {failing.length > 0 && <ul className="cmp-failing" data-testid="cmp-failing">{failing.map(i => {
        const step = run.steps.find(x => x.stepId === i.stepId);
        return <li key={i.stepId + i.checkId} className="bad" data-testid="cmp-failing-line" data-label={i.label}><strong>{i.stepName}</strong>{' · '}{i.current && step ? failureSentence(step, i.current) : i.checkLabel}</li>;
      })}</ul>}
      {COMPARE_ORDER.map(label => {
        const items = cmp.items.filter(i => i.label === label);
        if (!items.length) return null;
        return (
          <div className="cmp-group" key={label} data-testid="cmp-group" data-label={label}>
            <p><span className={`cmp-label cl-${label}`}>{COMPARE_TITLE[label]}</span> <span className="hint small">{items.length}</span></p>
            <ul className="cmp-items">{items.map(item => <li key={item.stepId + item.checkId}><ItemDetail item={item} run={run} baselineRun={baselineRun} loadFailed={loadFailed} /></li>)}</ul>
          </div>
        );
      })}
      {cmp.counts.unchanged > 0 && <p className="hint small" data-testid="cmp-unchanged">{cmp.counts.unchanged} unchanged (passed before and now).</p>}
    </section>
  );
}

function ItemDetail({ item, run, baselineRun, loadFailed }: { item: CheckComparison; run: SuiteRun; baselineRun: SuiteRun | null; loadFailed: boolean }) {
  const title = item.stepOnly ? item.stepName : `${item.stepName} · ${item.checkLabel}`;
  const currentStep = run.steps.find(s => s.stepId === item.stepId);
  const baselineStep = baselineRun?.steps.find(s => s.stepId === item.stepId);
  return (
    <details data-testid="cmp-item" data-label={item.label}>
      <summary><strong>{title}</strong>{item.reason ? <span className="hint small"> · {item.reason}</span> : null}</summary>
      <div className="cmp-sides">
        <div className="cmp-side" data-testid="cmp-current">
          <p><strong>This run</strong></p>
          {item.current ? <ul className="suite-check-results"><CheckLine check={item.current} step={currentStep} /></ul> : <p className="hint small">Not in this run.</p>}
          {item.current && currentStep && <Evidence evidence={currentStep.evidence} label="This run evidence" />}
        </div>
        <div className="cmp-side" data-testid="cmp-baseline">
          <p><strong>Baseline</strong></p>
          {item.baseline ? <ul className="suite-check-results"><CheckLine check={item.baseline} step={baselineStep} /></ul> : <p className="hint small">Not in the baseline run.</p>}
          {item.baseline && (baselineStep ? <Evidence evidence={baselineStep.evidence} label="Baseline evidence" /> : <p className="hint small">{loadFailed ? 'The baseline run could not be loaded.' : 'Loading baseline evidence…'}</p>)}
        </div>
      </div>
    </details>
  );
}
