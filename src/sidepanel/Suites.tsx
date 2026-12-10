import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { RequestDraft, NameValue } from '../workspace/types.js';
import type { StepEvidence } from '../suite/types.js';
import type { OriginInfo } from '../workspace/types.js';
import { HelpButton } from './helpLink.js';
import { ws } from './Workspace.js';
import {
  errText, failureSentence, firstProblem, hostOfDraft, maskedLine, maskText, newId, runCounts, show, stamp, stepFromDraft, stepPath,
  STATE_ICON, STATE_LABEL, suggestChecks, suiteCall, suitePlaceholders, VERDICT_ICON,
} from './suiteLib.js';
import type { CheckResult, CheckSuggestion, Suite, SuiteCheck, SuiteRun, SuiteStep, StepResult } from './suiteLib.js';
import { CompareView, useComparison } from './SuiteCompare.js';

/** Opens the Suites view (set by App), optionally at one suite. */
export const SuitesOpenContext = createContext<((suiteId?: string) => void) | null>(null);

/* ---------------- A + B: Add to suite ---------------- */

export interface SuiteSample {
  draft: RequestDraft;
  /** The response the QA saw for exactly this request. Checks are suggested from it. */
  response: { status: number; body: { format: string; text: string } | null } | null;
  source: SuiteStep['source'];
  sessionCookie?: boolean;
}

const defaultStepName = (draft: RequestDraft) => `${draft.method.toUpperCase()} ${stepPath(draft)}`;

/** Button (or the reason it is not available) + the inline sheet. */
export function AddToSuite({ sample, testid = 'add-to-suite' }: { sample: SuiteSample | null; testid?: string }) {
  const [open, setOpen] = useState(false);
  if (!sample) return <p className="hint small" data-testid={`${testid}-none`}>Add to suite: send the request once first, so checks can be suggested from its real response.</p>;
  const method = sample.draft.method.toUpperCase();
  if (method !== 'GET') return <p className="hint small" data-testid={`${testid}-why`}>Add to suite is not available: suites run GET requests only in this version, and this request is {method}.</p>;
  if (!sample.response) return <p className="hint small" data-testid={`${testid}-none`}>Add to suite: this request got no HTTP response, so there is nothing to suggest checks from.</p>;
  return (
    <div className="suite-add" data-testid={`${testid}-box`}>
      {!open && <button type="button" data-testid={testid} onClick={() => setOpen(true)}>Add to suite</button>}
      {open && <AddSheet sample={sample} close={() => setOpen(false)} />}
    </div>
  );
}

function AddSheet({ sample: opened, close }: { sample: SuiteSample; close: () => void }) {
  // Frozen when the sheet opens: later re-renders, edits or a new Send never change what is being added.
  const [sample] = useState(opened);
  const openSuites = useContext(SuitesOpenContext);
  const [suites, setSuites] = useState<Suite[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState(() => defaultStepName(sample.draft));
  const response = sample.response!;
  const [suggestions] = useState<CheckSuggestion[]>(() => suggestChecks(response));
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(suggestions.map(s => [s.check.id, s.selected])));
  const [status, setStatus] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<string>('');
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [done, setDone] = useState<{ suiteId: string; suiteName: string } | null>(null);

  useEffect(() => {
    let alive = true;
    suiteCall<'suite.list'>({ type: 'suite.list' }).then(r => {
      if (!alive) return;
      const list = [...r.suites].sort((a, b) => b.updatedAt - a.updatedAt);
      setSuites(list); setChoice(list[0]?.id ?? '__new');
      setNewName(`${hostOfDraft(sample.draft) || 'API'} regression`);
    }, e => { if (alive) setLoadError(errText(e)); });
    return () => { alive = false; };
  }, [sample.draft]);

  const isNew = choice === '__new';
  const non2xx = response.status < 200 || response.status >= 300;
  const statusSuggestion = suggestions.find(s => s.check.kind === 'status');
  /** The expected status the QA confirmed for a non-2xx sample: ticking the box is the confirmation. */
  const chosen: SuiteCheck[] = suggestions.filter(s => picked[s.check.id]).map(s => {
    if (s.check.kind !== 'status') return s.check;
    const n = Number(status[s.check.id] ?? s.check.values[0]);
    return { ...s.check, values: [n], label: `Expect HTTP ${n}` };
  });
  const badStatus = chosen.find(c => c.kind === 'status' && !(Number.isInteger(c.values[0]) && c.values[0] >= 100 && c.values[0] <= 599));
  const needConfirm = non2xx && !!statusSuggestion && !picked[statusSuggestion.check.id];
  const problem = !name.trim() ? 'Give the step a name.'
    : chosen.length === 0 ? 'Pick at least one check. HTTP 200 alone is not a test of the content.'
      : badStatus ? 'The expected HTTP status must be a number from 100 to 599.'
        : needConfirm ? `This sample returned HTTP ${response.status}. Confirm the status you expect before saving.`
          : isNew && !newName.trim() ? 'Give the new suite a name.' : null;

  const save = async () => {
    if (problem || saving) return;
    setSaving(true); setSaveError(null);
    try {
      const step = stepFromDraft(name, sample.draft, sample.source, chosen, !!sample.sessionCookie);
      const now = Date.now();
      let suite: Suite;
      if (isNew) suite = { id: newId(), name: newName.trim(), steps: [step], baseline: null, createdAt: now, updatedAt: now };
      else {
        const { suite: current } = await suiteCall<'suite.get'>({ type: 'suite.get', id: choice });
        if (!current) throw new Error('That suite no longer exists.');
        suite = { ...current, steps: [...current.steps, step], updatedAt: now };
      }
      const saved = await suiteCall<'suite.save'>({ type: 'suite.save', suite });
      setDone({ suiteId: saved.suite.id, suiteName: saved.suite.name });
    } catch (e) { setSaveError(`Not added: ${errText(e)}`); } finally { setSaving(false); }
  };

  if (done) return (
    <div className="ws-card suite-sheet" role="status" data-testid="suite-added">
      <p className="ok"><strong>Added to “{done.suiteName}”.</strong> It is saved as it was sent; nothing was sent again.</p>
      <div className="actions">
        {openSuites && <button type="button" className="primary" data-testid="suite-added-open" onClick={() => openSuites(done.suiteId)}>Open suite</button>}
        <button type="button" onClick={close}>Close</button>
      </div>
    </div>
  );

  return (
    <section className="ws-card suite-sheet" aria-label="Add to suite" data-testid="suite-sheet">
      <h3>Add to suite</h3>
      <label>Step name<input data-testid="step-name" value={name} onChange={e => setName(e.target.value)} /></label>
      <p className="mono wrap small" data-testid="will-send">Will send: {maskedLine(sample.draft)}</p>
      {sample.sessionCookie && <p className="notice small" role="note" data-testid="cookie-warning">
        This request was captured with a session cookie. Suites send without page cookies, so the server may answer differently (for example HTTP 401). Add an Authorization header in API Workspace if it needs one.</p>}
      <fieldset className="suite-checks" data-testid="suggested-checks">
        <legend>What this step checks</legend>
        {suggestions.map(s => {
          const isStatus = s.check.kind === 'status';
          return (
            <div key={s.check.id} className="suite-check-row">
              <label className="check"><input type="checkbox" checked={!!picked[s.check.id]}
                onChange={e => setPicked(p => ({ ...p, [s.check.id]: e.target.checked }))} data-testid={`check-${s.check.id}`} />
                {isStatus && s.needsConfirmation ? 'I expect this HTTP status:' : s.check.label}</label>
              {isStatus && s.needsConfirmation && (
                <input className="mono suite-status" inputMode="numeric" aria-label="Expected HTTP status" data-testid="confirm-status"
                  value={status[s.check.id] ?? String(s.check.kind === 'status' ? s.check.values[0] : '')}
                  onChange={e => setStatus(v => ({ ...v, [s.check.id]: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />)}
            </div>
          );
        })}
      </fieldset>
      {non2xx && <p className="notice small" role="note" data-testid="non2xx-note">This sample returned HTTP {response.status}, not a success. Tick the box only if that is the status you expect every time.</p>}
      {loadError ? <p className="error small" role="alert">Could not load suites: {loadError}</p> : suites && (
        <label>Suite<select data-testid="suite-picker" value={choice} onChange={e => setChoice(e.target.value)}>
          {suites.map(s => <option key={s.id} value={s.id}>{s.name} ({s.steps.length} step{s.steps.length === 1 ? '' : 's'})</option>)}
          <option value="__new">New suite…</option>
        </select></label>)}
      {suites && isNew && <label>New suite name<input data-testid="new-suite-name" value={newName} onChange={e => setNewName(e.target.value)} /></label>}
      {problem && <p className="hint small" role="status" data-testid="sheet-problem">{problem}</p>}
      {saveError && <p className="error small" role="alert" data-testid="sheet-error">{saveError}</p>}
      <div className="actions">
        <button type="button" className="primary" data-testid="sheet-save" disabled={!!problem || saving || !suites} onClick={() => void save()}>{saving ? 'Saving…' : 'Save to suite'}</button>
        <button type="button" onClick={close}>Cancel</button>
      </div>
    </section>
  );
}

/* ---------------- C: Suites view ---------------- */

export function SuitesView({ openId, setOpenId }: { openId: string | null; setOpenId: (id: string | null) => void }) {
  return (
    <section className="workspace suites" aria-label="Suites" data-testid="suites">
      <div className="view-head"><h2>Suites</h2><HelpButton section="suites" label="How to use Suites" /></div>
      {openId ? <SuiteDetail key={openId} id={openId} onBack={() => setOpenId(null)} /> : <SuiteList onOpen={setOpenId} />}
    </section>
  );
}

function SuiteList({ onOpen }: { onOpen: (id: string) => void }) {
  const [suites, setSuites] = useState<Suite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    suiteCall<'suite.list'>({ type: 'suite.list' }).then(r => { if (alive) setSuites([...r.suites].sort((a, b) => b.updatedAt - a.updatedAt)); }, e => { if (alive) setError(errText(e)); });
    return () => { alive = false; };
  }, []);
  return (
    <section className="ws-card" aria-label="Suite list" data-testid="suite-list">
      {error && <p className="error" role="alert">Could not load suites: {error}</p>}
      {!error && !suites && <p className="hint">Loading suites…</p>}
      {suites && suites.length === 0 && <p className="hint" data-testid="suite-empty">No suites yet. Open a GET request in the Timeline or API Workspace and choose <strong>Add to suite</strong>.</p>}
      {suites && suites.length > 0 && <>
        <p className="hint small">A suite is a short list of GET requests with checks. Run suite sends them one by one and tells you which check passed or failed.</p>
        <ul className="saved">{suites.map(s => (
          <li key={s.id} data-testid="suite-item">
            <strong>{s.name}</strong>
            <span className="hint small">{s.steps.length} step{s.steps.length === 1 ? '' : 's'}{s.baseline ? ` · Baseline: ${stamp(s.baseline.setAt)}` : ' · No baseline'}</span>
            <div className="actions"><button type="button" data-testid="suite-open" onClick={() => onOpen(s.id)}>Open</button></div>
          </li>))}</ul></>}
    </section>
  );
}

const useAlive = () => { const ref = useRef(true); useEffect(() => () => { ref.current = false; }, []); return ref; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function SuiteDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const alive = useAlive();
  const [suite, setSuite] = useState<Suite | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [run, setRun] = useState<SuiteRun | null>(null);
  const [runs, setRuns] = useState<SuiteRun[]>([]);
  const [runError, setRunError] = useState<string | null>(null);
  const [origins, setOrigins] = useState<OriginInfo[] | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const busy = useRef(false);
  const requestRef = useRef<string>('');

  const reloadRuns = useCallback(async () => {
    try { const r = await suiteCall<'suite.listRuns'>({ type: 'suite.listRuns', suiteId: id }); if (alive.current) setRuns([...r.runs].sort((a, b) => b.startedAt - a.startedAt)); } catch { /* history is secondary */ }
  }, [id, alive]);
  const reloadSuite = useCallback(async () => {
    const r = await suiteCall<'suite.get'>({ type: 'suite.get', id });
    if (!alive.current) return null;
    if (!r.suite) setLoadError('That suite no longer exists.'); else setSuite(r.suite);
    return r.suite;
  }, [id, alive]);
  useEffect(() => {
    void reloadSuite().catch(e => { if (alive.current) setLoadError(errText(e)); });
    void reloadRuns();
    // Open on the latest run so a reload shows the last result (runs are stored, nothing is re-sent).
    suiteCall<'suite.listRuns'>({ type: 'suite.listRuns', suiteId: id }).then(r => {
      const latest = [...r.runs].sort((a, b) => b.startedAt - a.startedAt)[0];
      if (latest && alive.current) setRun(current => current ?? latest);
    }, () => undefined);
  }, [id, reloadSuite, reloadRuns, alive]);

  const persist = async (next: Suite, message?: string) => {
    try {
      const r = await suiteCall<'suite.save'>({ type: 'suite.save', suite: { ...next, updatedAt: Date.now() } });
      if (alive.current) { setSuite(r.suite); if (message) setNote(message); }
      return true;
    } catch (e) { if (alive.current) setNote(`Not saved: ${errText(e)}`); return false; }
  };

  const names = useMemo(() => suite ? suitePlaceholders(suite) : [], [suite]);
  // Run needs host access for every origin it sends to. Authorizing is one click per origin, made here, never at run time.
  const urlKey = suite ? JSON.stringify([...new Set(suite.steps.map(s => s.draft.url))]) : '';
  useEffect(() => {
    if (!urlKey) return;
    let alive = true;
    const byOrigin = new Map<string, string>();
    for (const url of JSON.parse(urlKey) as string[]) { try { byOrigin.set(new URL(url.replace(/\{\{redacted:[^}]+\}\}/g, 'x')).origin, url); } catch { /* an invalid URL is reported by the run */ } }
    Promise.all([...byOrigin.values()].map(url => ws<'workspace.originInfo'>({ type: 'workspace.originInfo', url }).then(r => r.info)))
      .then(list => { if (alive) setOrigins(list); }, e => { if (alive) setOriginError(errText(e)); });
    return () => { alive = false; };
  }, [urlKey]);
  const authorize = (info: OriginInfo) => {
    // Must be the first call in the click handler so Chrome sees the user gesture.
    chrome.permissions.request({ origins: [info.permissionPattern] }).then(granted => {
      setOrigins(list => list && list.map(o => o.origin === info.origin ? { ...o, granted } : o));
      setOriginError(granted ? null : `Chrome did not grant access to ${info.origin}. Run cannot send to it.`);
    }, e => setOriginError(errText(e)));
  };
  const unauthorized = (origins ?? []).filter(o => !o.granted);
  const missing = names.filter(n => !values[n]);

  const startRun = async () => {
    if (!suite || busy.current || missing.length) return;
    busy.current = true; setRunning(true); setStopping(false); setRunError(null); setNote(null);
    const requestId = newId(); requestRef.current = requestId;
    const replacements = Object.fromEntries(names.map(n => [n, values[n]]));
    setValues({}); // memory only, cleared as soon as the run was handed to the worker
    let polling = true;
    const poll = (async () => {
      while (polling && alive.current) {
        await sleep(350);
        try {
          const r = await suiteCall<'suite.listRuns'>({ type: 'suite.listRuns', suiteId: id });
          const mine = r.runs.find(x => x.requestId === requestId);
          if (mine && polling && alive.current) setRun(mine);
        } catch { /* keep polling */ }
      }
    })();
    try {
      let { run: current } = await suiteCall<'suite.run'>({ type: 'suite.run', suiteId: id, requestId, replacements });
      while (current.state === 'running' && alive.current) {
        setRun(current); await sleep(350);
        const r = await suiteCall<'suite.getRun'>({ type: 'suite.getRun', runId: current.id });
        if (r.run) current = r.run;
      }
      if (alive.current) setRun(current);
    } catch (e) { if (alive.current) setRunError(errText(e)); } finally {
      polling = false; await poll; busy.current = false;
      if (alive.current) { setRunning(false); setStopping(false); await reloadSuite().catch(() => null); await reloadRuns(); }
    }
  };
  const stop = async () => {
    if (!run || stopping) return;
    setStopping(true);
    try { const r = await suiteCall<'suite.stop'>({ type: 'suite.stop', runId: run.id }); if (alive.current) setRun(r.run); } catch (e) { if (alive.current) setRunError(errText(e)); }
  };

  if (loadError) return <section className="ws-card"><p className="error" role="alert">{loadError}</p><button type="button" onClick={onBack}>Back to suites</button></section>;
  if (!suite) return <p className="hint">Loading suite…</p>;

  const steps = suite.steps;
  const removeStep = async (stepId: string) => { setRemoving(null); setEditing(null); await persist({ ...suite, steps: steps.filter(s => s.id !== stepId) }, 'Step removed. Earlier results keep it in their history.'); };
  const saveStep = async (next: SuiteStep) => { if (await persist({ ...suite, steps: steps.map(s => s.id === next.id ? next : s) }, `Saved “${next.name}”.`)) setEditing(null); };

  return (
    <div className="ws-editor" data-testid="suite-detail">
      <section className="ws-card" aria-label="Suite" data-testid="suite-header">
        <button type="button" className="link" data-testid="suite-back" onClick={onBack}>← All suites</button>
        {renaming === null
          ? <div className="suite-title"><h3 data-testid="suite-name">{suite.name}</h3><button type="button" data-testid="suite-rename" onClick={() => setRenaming(suite.name)}>Rename</button></div>
          : <form className="suite-title" onSubmit={e => { e.preventDefault(); if (renaming.trim()) void persist({ ...suite, name: renaming.trim() }).then(() => setRenaming(null)); }}>
            <input aria-label="Suite name" data-testid="suite-rename-input" value={renaming} onChange={e => setRenaming(e.target.value)} autoFocus />
            <button type="submit" className="primary" disabled={!renaming.trim()}>Save</button><button type="button" onClick={() => setRenaming(null)}>Cancel</button></form>}
        <BaselineLine suite={suite} />
        <p className="hint small">{steps.length} step{steps.length === 1 ? '' : 's'}. Run sends each one once, in this order, without page cookies.</p>
      </section>

      <section className="ws-card" aria-label="Steps" data-testid="suite-steps">
        <h3>What Run suite will send</h3>
        {steps.length === 0 && <p className="hint" data-testid="steps-empty">This suite has no steps. Add a GET request from the Timeline or API Workspace.</p>}
        <ol className="suite-steps">{steps.map((s, i) => (
          <li key={s.id} data-testid="suite-step" data-step-id={s.id}>
            {editing === s.id ? <StepEditor step={s} onSave={saveStep} onCancel={() => setEditing(null)} /> : <>
              <p><strong data-testid="step-title">{i + 1}. {s.name}</strong></p>
              <p className="mono wrap small" data-testid="step-request">{maskedLine(s.draft)}</p>
              {s.warnings?.includes('session-cookie') && <p className="notice small" role="note" data-testid="step-cookie-warning">Captured with a session cookie. Suites send without page cookies, so the server may answer differently.</p>}
              <ul className="suite-check-list" data-testid="step-checks">{s.checks.map(c => <li key={c.id}>{c.label}</li>)}</ul>
              {removing === s.id
                ? <div className="confirm" role="group" aria-label="Confirm remove step"><p>Remove “{s.name}” from this suite?</p>
                  <button type="button" className="danger" data-testid="step-remove-confirm" onClick={() => void removeStep(s.id)}>Remove step</button>
                  <button type="button" onClick={() => setRemoving(null)}>Cancel</button></div>
                : <div className="actions"><button type="button" data-testid="step-edit" disabled={running} onClick={() => setEditing(s.id)}>Edit</button>
                  <button type="button" data-testid="step-remove" disabled={running} onClick={() => setRemoving(s.id)}>Remove</button></div>}
            </>}
          </li>))}</ol>
      </section>

      <section className="ws-card" aria-label="Run suite" data-testid="suite-run-card">
        <h3>Run</h3>
        {origins && origins.length > 0 && (
          <div className="suite-origins" data-testid="run-origins">
            {origins.map(o => <p key={o.origin} className="mono wrap small" data-testid="run-origin" data-granted={o.granted}>
              {o.origin} · {o.granted ? 'authorized' : 'not authorized'}
              {!o.granted && <> <button type="button" className="primary" data-testid="authorize-run" onClick={() => authorize(o)}>Authorize {o.origin}</button></>}</p>)}
          </div>)}
        {originError && <p className="error small" role="alert" data-testid="origin-error">{originError}</p>}
        {names.length > 0 && (
          <fieldset className="ws-placeholders" data-testid="run-values">
            <legend>Values to fill (masked in the saved steps)</legend>
            <p className="hint small">Used for this run only, kept in memory and cleared when the run starts. Never saved or exported.</p>
            {names.map(n => <label key={n}>Value for {n}<input className="mono" type="password" autoComplete="off" data-testid={`run-value-${n}`} value={values[n] ?? ''} disabled={running}
              onChange={e => setValues(v => ({ ...v, [n]: e.target.value }))} /></label>)}
          </fieldset>)}
        <div className="actions">
          <button type="button" className="primary" data-testid="run-suite" disabled={running || steps.length === 0 || missing.length > 0 || unauthorized.length > 0 || !origins} onClick={() => void startRun()}>{running ? 'Running…' : 'Run suite'}</button>
          {running && <button type="button" className="danger" data-testid="stop-run" disabled={!run || stopping} onClick={() => void stop()}>{stopping ? 'Stopping…' : 'Stop'}</button>}
        </div>
        {missing.length > 0 && !running && <p className="hint small" data-testid="run-missing">Fill in {missing.join(', ')} to run.</p>}
        {runError && <p className="error small" role="alert" data-testid="run-error">Run failed: {runError}</p>}
        {note && <p className={note.startsWith('Not saved') ? 'error small' : 'hint small'} role="status" data-testid="suite-note">{note}</p>}
      </section>

      {run && <RunResult key={run.id} suite={suite} run={run} onSuite={s => setSuite(s)} onRunsChanged={reloadRuns} />}
      {runs.length > 0 && (
        <section className="ws-card" aria-label="Recent runs" data-testid="run-history">
          <h3>Recent runs</h3>
          <ul className="saved">{runs.slice(0, 6).map(r => {
            const c = runCounts(r);
            return <li key={r.id} data-testid="run-item" data-run-id={r.id}>
              <span className="mono small">{stamp(r.startedAt)} · {r.state}{suite.baseline?.runId === r.id ? ' · baseline' : ''}</span>
              <span className="hint small">{c.passed} PASS · {c.failed + c.error} FAIL{c.blocked ? ` · ${c.blocked} blocked` : ''}{c['not-run'] ? ` · ${c['not-run']} not run` : ''}</span>
              <div className="actions"><button type="button" data-testid="run-open" disabled={running} onClick={() => setRun(r)}>Open</button></div></li>;
          })}</ul>
        </section>)}
      <section className="ws-card" aria-label="Delete suite">
        {deleting
          ? <div className="confirm" role="group" aria-label="Confirm delete suite"><p>Delete “{suite.name}”, its steps, runs and baseline?</p>
            <button type="button" className="danger" data-testid="suite-delete-confirm" onClick={async () => { try { await suiteCall<'suite.delete'>({ type: 'suite.delete', id }); onBack(); } catch (e) { setNote(`Not deleted: ${errText(e)}`); setDeleting(false); } }}>Delete suite</button>
            <button type="button" onClick={() => setDeleting(false)}>Cancel</button></div>
          : <button type="button" data-testid="suite-delete" disabled={running} onClick={() => setDeleting(true)}>Delete suite</button>}
      </section>
    </div>
  );
}

function BaselineLine({ suite }: { suite: Suite }) {
  return suite.baseline
    ? <p className="mono small" data-testid="baseline-line">Baseline: {stamp(suite.baseline.setAt)}</p>
    : <p className="hint small" data-testid="baseline-line">No baseline yet. Set one from a completed run to see what changes later.</p>;
}

function StepEditor({ step, onSave, onCancel }: { step: SuiteStep; onSave: (s: SuiteStep) => void; onCancel: () => void }) {
  const [name, setName] = useState(step.name);
  const [query, setQuery] = useState<NameValue[]>(step.draft.query);
  const [checks, setChecks] = useState<SuiteCheck[]>(step.checks);
  const [statusText, setStatusText] = useState<Record<string, string>>(() => Object.fromEntries(step.checks.filter(c => c.kind === 'status').map(c => [c.id, c.kind === 'status' ? c.values.join(', ') : ''])));
  const parsed = (c: SuiteCheck) => c.kind === 'status' ? (statusText[c.id] ?? '').split(/[ ,]+/).filter(Boolean).map(Number) : [];
  const badStatus = checks.some(c => c.kind === 'status' && (parsed(c).length === 0 || parsed(c).some(n => !Number.isInteger(n) || n < 100 || n > 599)));
  const problem = !name.trim() ? 'Give the step a name.' : checks.length === 0 ? 'A step needs at least one check.' : badStatus ? 'Expected HTTP status must be numbers from 100 to 599.' : null;
  const save = () => {
    if (problem) return;
    const nextChecks = checks.map(c => c.kind === 'status' ? { ...c, values: parsed(c), label: `Expect HTTP ${parsed(c).join(' or ')}` } : c);
    onSave({ ...step, name: name.trim(), draft: { ...step.draft, query: query.filter(q => q.name || q.value) }, checks: nextChecks });
  };
  return (
    <div className="suite-edit" data-testid="step-editor">
      <label>Step name<input data-testid="edit-step-name" value={name} onChange={e => setName(e.target.value)} /></label>
      <p className="mono wrap small">{step.draft.method.toUpperCase()} {maskText(step.draft.url)}</p>
      <div className="ws-rows" data-testid="edit-query">
        <strong className="small">Query</strong>
        {query.map((row, i) => (
          <div className="ws-row" key={i}>
            <input className="mono" aria-label={`Query name ${i + 1}`} value={row.name} onChange={e => setQuery(query.map((r, n) => n === i ? { ...r, name: e.target.value } : r))} />
            <input className="mono" aria-label={`Query value ${i + 1}`} value={row.value} onChange={e => setQuery(query.map((r, n) => n === i ? { ...r, value: e.target.value } : r))} />
            <button type="button" aria-label={`Remove query ${i + 1}`} onClick={() => setQuery(query.filter((_, n) => n !== i))}>×</button>
          </div>))}
        <button type="button" onClick={() => setQuery([...query, { name: '', value: '' }])}>Add query</button>
      </div>
      <strong className="small">Checks</strong>
      {checks.map(c => (
        <div className="suite-check-row" key={c.id} data-testid="edit-check">
          {c.kind === 'status'
            ? <label>Expect HTTP status<input className="mono suite-status" data-testid="edit-status" value={statusText[c.id] ?? ''} onChange={e => setStatusText(v => ({ ...v, [c.id]: e.target.value.replace(/[^\d, ]/g, '') }))} /></label>
            : <span>{c.label}</span>}
          <button type="button" aria-label={`Remove check ${c.label}`} onClick={() => setChecks(checks.filter(x => x.id !== c.id))}>×</button>
        </div>))}
      {problem && <p className="hint small" role="status" data-testid="edit-problem">{problem}</p>}
      <div className="actions"><button type="button" className="primary" data-testid="edit-save" disabled={!!problem} onClick={save}>Save step</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

/* ---------------- Run result ---------------- */

const StateBadge = ({ state }: { state: StepResult['state'] }) => (
  <span className={`suite-state ss-${state}`} data-testid="step-state" data-state={state}><span aria-hidden="true">{STATE_ICON[state]}</span> {STATE_LABEL[state]}</span>
);

export function Evidence({ evidence, label = 'Evidence' }: { evidence: StepEvidence | null; label?: string }) {
  if (!evidence) return <p className="hint small">{label}: no response was received.</p>;
  return (
    <details className="suite-evidence" data-testid="evidence">
      <summary>{label}: HTTP {evidence.status} · {Math.round(evidence.durationMs)} ms</summary>
      <p className="small"><strong>Response headers</strong> (sensitive values masked)</p>
      {evidence.headers.length ? <ul className="kv mono">{evidence.headers.map((h, i) => <li key={i}><span className="k">{h.name}</span>: <span className="v">{h.value}</span></li>)}</ul> : <p className="hint small">None.</p>}
      <p className="small"><strong>Response body</strong>{evidence.body?.truncated ? ' (truncated)' : ''}</p>
      {evidence.body ? <pre className="mono suite-body">{evidence.body.text}</pre> : <p className="hint small">The body was not readable.</p>}
    </details>
  );
}

export function CheckLine({ check, step }: { check: CheckResult; step?: StepResult }) {
  return (
    <li className={`suite-check v-${check.verdict}`} data-testid="check-result" data-verdict={check.verdict}>
      <p><strong><span aria-hidden="true">{VERDICT_ICON[check.verdict]}</span> {check.verdict.replace('_', ' ')}</strong> · {check.label}</p>
      <dl className="facts small">
        <dt>Expected</dt><dd className="mono">{show(check.expected)}</dd>
        <dt>Actual</dt><dd className="mono">{show(check.actual)}</dd>
      </dl>
      {check.verdict === 'FAIL' && step ? <p className="small" data-testid="check-sentence">{failureSentence(step, check)}</p> : check.reason && <p className="hint small">{check.reason}</p>}
    </li>
  );
}

function RunResult({ suite, run, onSuite, onRunsChanged }: { suite: Suite; run: SuiteRun; onSuite: (s: Suite) => void; onRunsChanged: () => void }) {
  const c = runCounts(run);
  const problem = firstProblem(run);
  const isBaseline = suite.baseline?.runId === run.id;
  const comparison = useComparison(suite, run);
  const headline = run.state === 'running' ? `Running… ${c.done} of ${c.total} done`
    : run.state === 'stopped' ? `Stopped: ${c.done} of ${c.total} done, ${c['not-run']} not run`
      : problem ? `${c.failed + c.error} of ${c.total} steps failed` : c.passed === c.total ? `All ${c.total} steps passed their checks` : `${c.passed} of ${c.total} steps passed`;
  return (
    <section className="ws-card suite-result" aria-label="Run result" data-testid="run-result" data-run-state={run.state} data-run-id={run.id}>
      <h3>Result · {stamp(run.startedAt)}{isBaseline ? ' · baseline' : ''}</h3>
      <CompareView suite={suite} run={run} cmp={comparison} onSuite={onSuite} onRunsChanged={onRunsChanged} />
      <p className={`suite-headline ${problem ? 'bad' : run.state === 'completed' && c.passed === c.total ? 'ok' : ''}`} role="status" data-testid="run-headline">{headline}</p>
      <p className="hint small" data-testid="run-counts">{c.passed} PASS · {c.failed + c.error} FAIL · {c.inconclusive} inconclusive · {c.blocked} blocked · {c['not-run']} not run</p>
      {problem && (
        <div className="suite-first notice" data-testid="first-failure">
          <p><strong>First failure: {problem.step.name}</strong></p>
          <p data-testid="first-failure-reason">{problem.check ? failureSentence(problem.step, problem.check) : problem.step.error?.message ?? 'The request failed.'}</p>
        </div>)}
      <ol className="suite-steps">{run.steps.map((s, i) => (
        <li key={s.stepId} data-testid="result-step" data-state={s.state}>
          <details open={s.state === 'failed' || s.state === 'error'}>
            <summary><StateBadge state={s.state} /> <strong>{i + 1}. {s.name}</strong></summary>
            <p className="mono wrap small">{s.display.method} {maskText(s.display.url)}{s.http ? ` · HTTP ${s.http.status} · ${Math.round(s.http.durationMs)} ms` : ''}</p>
            {s.error && <p className={s.state === 'blocked' ? 'notice small' : 'error small'}>{s.error.message}</p>}
            {s.state === 'not-run' && <p className="hint small">Not run: {run.state === 'stopped' ? 'the run was stopped before this step.' : 'waiting for its turn.'}</p>}
            {s.checks.length > 0 && <ul className="suite-check-results">{s.checks.map(k => <CheckLine key={k.checkId} check={k} step={s} />)}</ul>}
            {s.state !== 'not-run' && s.state !== 'blocked' && <Evidence evidence={s.evidence} />}
          </details>
        </li>))}</ol>
    </section>
  );
}
