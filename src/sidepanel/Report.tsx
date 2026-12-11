import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { IssueGroup } from '../summary/types.js';
import type { RequestDetail } from '../workspace/types.js';
import { AddToSuite } from './Suites.js';
import { capturedSample, WorkspaceOpenContext, ws } from './Workspace.js';
import { ExportBar } from './Summary.js';
import { HelpButton } from './helpLink.js';
import { clock, duration } from './format.js';
import { investigate, reportText, ui, VERDICT_ICON } from './reportLib.js';
import type { InvestigatePlan, InvestigateResult, RecordingStatus, SessionReport } from './reportLib.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const SOURCE_LABEL = { technical: 'Technical', assertion: 'Assertion', performance: 'Performance' } as const;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "GET https://host/path?x=…" with masked placeholders shown as … (what one click sends). */
const sendLine = (plan: InvestigatePlan) => {
  const d = plan.draft;
  if (!d) return '';
  const hide = (s: string) => s.replace(/\{\{redacted:[^}]+\}\}/g, '…');
  const q = d.query.filter(p => p.name).map(p => `${hide(p.name)}=${hide(p.value)}`).join('&');
  return `${d.method.toUpperCase()} ${hide(d.url)}${q ? '?' + q : ''}`;
};

type Load = { state: 'loading' } | { state: 'finishing' } | { state: 'error'; error: string } | { state: 'ready'; report: SessionReport };

/** Session report. Every button below captures `sessionId` and the group key at render and never reads the current tab, filter or session. */
export function ReportView({ sessionId, onTimeline, onEvidence }: {
  sessionId: string;
  onTimeline: (group: IssueGroup) => void;
  onEvidence: (group: IssueGroup, ref: string) => void;
}) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [results, setResults] = useState<Map<string, InvestigateResult>>(new Map());
  const [copied, setCopied] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const top = useRef<HTMLElement>(null);
  const ready = load.state === 'ready';
  // The report is the point of Stop: bring it to the top of the panel once it is there.
  // Back to the very top, so the status strip and the view switch above the report stay in view (scrollIntoView would hide them).
  useEffect(() => {
    if (!ready) return;
    for (let el: HTMLElement | null = top.current; el; el = el.parentElement) el.scrollTop = 0;
    window.scrollTo(0, 0);
  }, [ready]);

  useEffect(() => {
    let alive = true;
    setLoad({ state: 'loading' });
    (async () => {
      // "Finishing…" while Stop is still flushing events, then the report is read once.
      for (let i = 0; i < 100 && alive; i++) {
        const status: RecordingStatus | null = await ui.status().catch(() => null);
        if (!status?.finishing) break;
        setLoad({ state: 'finishing' });
        await new Promise(r => setTimeout(r, 300));
      }
      if (!alive) return;
      try {
        const [report, list] = await Promise.all([investigate.report(sessionId), investigate.list(sessionId).catch(() => [] as InvestigateResult[])]);
        if (!alive) return;
        const latest = new Map<string, InvestigateResult>();
        for (const r of [...list].sort((a, b) => a.at - b.at)) if (r.sessionId === sessionId) latest.set(r.groupKey, r);
        setResults(latest);
        setLoad({ state: 'ready', report });
      } catch (e) { if (alive) setLoad({ state: 'error', error: msg(e) }); }
    })();
    return () => { alive = false; };
  }, [sessionId, reloads]);

  const copy = useCallback(async (report: SessionReport) => {
    const text = reportText(report, results, ts => clock(ts));
    try { await navigator.clipboard.writeText(text); setCopied('Report copied to the clipboard.'); } catch (e) { setCopied(`Could not copy: ${msg(e)}`); }
  }, [results]);

  if (load.state === 'loading') return <section className="report" aria-label="Session report" data-testid="report"><p className="hint" role="status" data-testid="report-loading">Loading the report…</p></section>;
  if (load.state === 'finishing') return <section className="report" aria-label="Session report" data-testid="report"><p className="hint" role="status" data-testid="report-finishing">Finishing… saving the last events of the recording.</p></section>;
  if (load.state === 'error') return (
    <section className="report" aria-label="Session report" data-testid="report">
      <p className="error" role="alert" data-testid="report-error">The report is not available: {load.error}</p>
      <div className="actions"><button type="button" onClick={() => setReloads(n => n + 1)}>Try again</button></div>
    </section>
  );

  const { report } = load;
  const groups = report.summary.groups;
  const site = [report.tab.title, report.tab.host].filter(Boolean).join(' · ') || 'Unknown page';
  const length = report.endedAt ? duration(report.endedAt - report.startedAt) : null;
  return (
    <section className="report" ref={top} aria-label="Session report" data-testid="report" data-session-id={report.sessionId}>
      <div className="view-head"><h2>Session report</h2><HelpButton section="report" label="How to use the report" /></div>
      <p className="report-site wrap" data-testid="report-site"><strong>{site}</strong></p>
      <p className="hint" data-testid="report-time">Recorded {clock(report.startedAt)}{report.endedAt ? ` – ${clock(report.endedAt)}` : ''}{length ? ` (${length})` : ''}</p>
      <p className="sum-line" data-testid="report-counts">
        <span className="mono" data-testid="report-groups">{report.groupCount}</span> issue group{report.groupCount === 1 ? '' : 's'} ·{' '}
        <span className="mono" data-testid="report-occurrences">{report.occurrenceCount}</span> occurrence{report.occurrenceCount === 1 ? '' : 's'}
      </p>
      {groups.length === 0 && <p className="report-clean" data-testid="report-clean">No issues found by the checks that ran.</p>}
      <ol className="report-groups" data-testid="report-groups-list">
        {groups.map(g => <ReportGroup key={g.key} sessionId={report.sessionId} group={g} plan={report.investigable[g.key]}
          result={results.get(g.key) ?? null} onResult={r => setResults(m => new Map(m).set(g.key, r))}
          onTimeline={onTimeline} onEvidence={onEvidence} />)}
      </ol>
      <h3 className="sum-h">What Workbench checked</h3>
      <ul className="report-checked" data-testid="report-checked">
        {report.checked.map(c => <li key={c.id} data-ran={c.ran} data-check={c.id}>
          <span className={c.ran ? 'ok' : 'v-INCONCLUSIVE'} aria-hidden="true">{c.ran ? '✓ ' : '– '}</span>
          <span className="sr-only">{c.ran ? 'Ran: ' : 'Did not run: '}</span>{c.label}{c.detail ? <span className="hint small"> · {c.detail}</span> : null}
        </li>)}
        {report.checked.length === 0 && <li>No checks ran, so this report says nothing about quality.</li>}
      </ul>
      <div className="actions report-actions">
        <button type="button" data-testid="report-copy" onClick={() => void copy(report)}>Copy report</button>
      </div>
      {copied && <p className="hint" role="status" data-testid="report-copied">{copied}</p>}
      <ExportBar kind="web-session" id={report.sessionId} noun="session" />
    </section>
  );
}

/* ---------------- one issue group + Investigate failure ---------------- */

type Phase = { name: 'idle' } | { name: 'planning' } | { name: 'plan'; plan: InvestigatePlan } | { name: 'running'; plan: InvestigatePlan } | { name: 'error'; error: string };

function ReportGroup({ sessionId, group, plan: known, result, onResult, onTimeline, onEvidence }: {
  sessionId: string; group: IssueGroup; plan: InvestigatePlan | undefined; result: InvestigateResult | null;
  onResult: (r: InvestigateResult) => void; onTimeline: (g: IssueGroup) => void; onEvidence: (g: IssueGroup, ref: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const [values, setValues] = useState<Record<string, string>>({});
  const [granted, setGranted] = useState(false);
  const [originError, setOriginError] = useState<string | null>(null);
  const busy = useRef(false);   // double-click guard: one click = one send
  const groupKey = group.key;     // captured at render

  const begin = async () => {
    if (busy.current) return;
    busy.current = true;
    setPhase({ name: 'planning' });
    try {
      // Fresh plan on every click: the core re-checks origin permission and values; the report's copy may be older.
      const plan = await investigate.plan(sessionId, groupKey).catch(e => { if (known) return known; throw e; });
      if (!plan.replayable) {
        // Nothing to ask for and nothing to send: the core explains why (0 requests).
        const r = await investigate.run(sessionId, groupKey, crypto.randomUUID());
        onResult(r); setPhase({ name: 'idle' });
      } else { setGranted(!plan.needsOrigin); setValues({}); setPhase({ name: 'plan', plan }); }
    } catch (e) { setPhase({ name: 'error', error: msg(e) }); }
    finally { busy.current = false; }
  };
  const authorize = (origin: string) => {
    // First call in the click handler so Chrome sees the user gesture.
    chrome.permissions.request({ origins: [origin.replace(/\/*$/, '') + '/*'] }).then(ok => {
      setGranted(ok); setOriginError(ok ? null : 'Chrome did not grant access to this origin. Nothing can be sent to it.');
    }, e => setOriginError(msg(e)));
  };
  const send = async (plan: InvestigatePlan) => {
    if (busy.current) return;
    busy.current = true;
    const requestId = crypto.randomUUID();
    const typed = Object.fromEntries((plan.needsValues ?? []).map(n => [n, values[n] ?? '']));
    setValues({});   // typed values never stay in the panel after the hand-over
    setPhase({ name: 'running', plan });
    try {
      const r = await investigate.run(sessionId, groupKey, requestId, Object.keys(typed).length ? typed : undefined);
      onResult(r); setPhase({ name: 'idle' });
    } catch (e) { setPhase({ name: 'error', error: msg(e) }); }
    finally { busy.current = false; }
  };

  const running = phase.name === 'running' || phase.name === 'planning';
  return (
    <li className="group report-group" data-testid="report-group" data-key={groupKey} data-source={group.source} data-kind={group.kind}>
      <p className="group-title">
        <span className={`source source-${group.source}`}>{SOURCE_LABEL[group.source]}</span>{' '}
        <strong className="wrap" data-testid="group-error">{group.title}</strong>{' '}
        <span className="badge mono" data-testid="group-count">× {group.occurrences}</span>
      </p>
      {group.method && <p className="mono wrap report-endpoint" data-testid="group-endpoint">{group.method} {group.host}{group.route}</p>}
      {group.expected !== undefined && <p className="small wrap" data-testid="group-expected">Expected <span className="mono">{group.expected}</span>{group.actual !== undefined && <>, actual <span className="mono">{group.actual}</span></>}</p>}
      <div className="actions card-buttons">
        <button type="button" className="primary" data-testid="investigate" disabled={running || phase.name === 'plan'}
          aria-describedby={`inv-hint-${groupKey}`} onClick={() => void begin()}>{running ? 'Investigating…' : 'Investigate failure'}</button>
        <button type="button" data-testid="view-timeline" onClick={() => onTimeline(group)}>View timeline</button>
        {group.evidenceRefs[0] && <button type="button" data-testid="open-evidence" onClick={() => onEvidence(group, group.evidenceRefs[0])}>Open evidence</button>}
      </div>
      <p className="hint small" id={`inv-hint-${groupKey}`}>Sends at most one safe GET request. Nothing else is run.</p>
      {phase.name === 'error' && <p className="error small" role="alert" data-testid="investigate-error">Could not investigate: {phase.error}</p>}
      {(phase.name === 'plan' || phase.name === 'running') && (() => {
        const plan = phase.plan;
        const needs = plan.needsValues ?? [];
        const ready = granted && needs.every(n => (values[n] ?? '') !== '');
        return (
          <div className="inv-plan ws-card" role="group" aria-label="What Investigate failure will send" data-testid="inv-plan">
            <p className="mono wrap" data-testid="inv-will-send">Will send once: {sendLine(plan)}</p>
            {plan.needsOrigin && !granted && <>
              <p className="small" data-testid="inv-origin">Needs permission to send to <span className="mono">{plan.needsOrigin}</span>.</p>
              <button type="button" data-testid="inv-authorize" onClick={() => authorize(plan.needsOrigin!)}>Authorize {plan.needsOrigin}</button>
              {originError && <p className="error small" role="alert">{originError}</p>}
            </>}
            {plan.needsOrigin && granted && <p className="ok small" data-testid="inv-origin-ok">✓ {plan.needsOrigin} is authorized.</p>}
            {needs.length > 0 && <fieldset className="ws-placeholders" data-testid="inv-values">
              <legend>Type the masked values for this one request (kept only until you click Send, never stored)</legend>
              {needs.map(n => <label key={n}>{n}
                <input type="password" autoComplete="off" data-testid={`inv-value-${n}`} value={values[n] ?? ''} disabled={phase.name === 'running'}
                  onChange={e => setValues(v => ({ ...v, [n]: e.target.value }))} /></label>)}
            </fieldset>}
            <div className="actions">
              <button type="button" className="primary" data-testid="inv-send" disabled={!ready || phase.name === 'running'} onClick={() => void send(plan)}>
                {phase.name === 'running' ? 'Sending…' : 'Send once and check'}</button>
              <button type="button" data-testid="inv-cancel" disabled={phase.name === 'running'} onClick={() => setPhase({ name: 'idle' })}>Cancel</button>
            </div>
          </div>
        );
      })()}
      {result && phase.name !== 'running' && <VerdictCard result={result} group={group} plan={known} onEvidence={onEvidence} />}
    </li>
  );
}

function VerdictCard({ result, group, plan, onEvidence }: { result: InvestigateResult; group: IssueGroup; plan: InvestigatePlan | undefined; onEvidence: (g: IssueGroup, ref: string) => void }) {
  const open = useContext(WorkspaceOpenContext);
  const eventId = result.originalEventId ?? plan?.eventId ?? group.evidenceRefs[0];
  const excerpt = (result.replay as { excerpt?: string } | undefined)?.excerpt;
  return (
    <div className={`inv-result verdict-${result.verdict}`} role="status" data-testid="investigate-result" data-verdict={result.verdict} data-requests-sent={result.requestsSent}>
      <p className="inv-headline"><span aria-hidden="true">{VERDICT_ICON[result.verdict]} </span><strong data-testid="inv-headline">{result.headline}</strong></p>
      <p className="wrap" data-testid="inv-explanation">{result.explanation}</p>
      <p className="hint small" data-testid="inv-sent">{plural(result.requestsSent, 'request')} sent{result.requestsSent === 0 ? ' by this check' : ''}.</p>
      <dl className="facts inv-facts">
        <dt>Original</dt><dd className="wrap" data-testid="inv-original">{result.original.summary}{result.original.status !== undefined && !result.original.summary.includes(String(result.original.status)) ? ` (HTTP ${result.original.status})` : ''}</dd>
        {result.replay && <>
          <dt>This attempt</dt>
          <dd className="wrap" data-testid="inv-replay">{result.replay.error ? result.replay.error
            : `HTTP ${result.replay.status ?? 'no response'}${result.replay.durationMs !== undefined ? ` · ${Math.round(result.replay.durationMs)} ms` : ''}`}</dd>
          {excerpt && <><dt>Response</dt><dd className="mono wrap" data-testid="inv-excerpt">{excerpt}</dd></>}
        </>}
      </dl>
      {result.checks.length > 0 && <ul className="inv-checks" data-testid="inv-checks">{result.checks.map(c => c.checkFingerprint.startsWith('http-class:') ? (
        // The status-class check asks "same failure as before?": PASS under a red Reproduced reads as a contradiction, so it is worded as that question.
        <li key={c.checkId} data-verdict={c.verdict} data-testid="inv-same-failure"><strong>Same failure as the original</strong>: {c.verdict === 'PASS' ? 'yes' : 'no'}
          <span className="hint small wrap"> · HTTP {String(c.actual)}{result.original.status !== undefined ? `, original HTTP ${result.original.status}` : ''}</span></li>
      ) : (
        <li key={c.checkId} data-verdict={c.verdict}><strong>{c.label}</strong>: {c.verdict}
          <span className="hint small wrap"> · expected {JSON.stringify(c.expected)}, actual {JSON.stringify(c.actual)}{c.reason ? ` · ${c.reason}` : ''}</span></li>))}</ul>}
      <div className="actions card-buttons">
        {result.verdict === 'not-replayed' && eventId && <button type="button" data-testid="inv-open-evidence" onClick={() => onEvidence(group, eventId)}>Open evidence</button>}
        {eventId && result.verdict !== 'not-replayed' && open && <button type="button" data-testid="inv-open-workspace" onClick={() => open(eventId)}>Open in API Workspace</button>}
        {eventId && result.verdict !== 'not-replayed' && <ResultSuiteAdd eventId={eventId} />}
      </div>
    </div>
  );
}

/** Add to suite from the investigated request (user-initiated, the existing sheet). */
function ResultSuiteAdd({ eventId }: { eventId: string }) {
  const [detail, setDetail] = useState<RequestDetail | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    ws<'workspace.getDetail'>({ type: 'workspace.getDetail', eventId }).then(r => { if (alive) setDetail(r.detail); }, () => { if (alive) setDetail(null); });
    return () => { alive = false; };
  }, [eventId]);
  if (detail === undefined) return null;
  return <AddToSuite sample={detail ? capturedSample(detail) : null} testid="inv-add-to-suite" />;
}
