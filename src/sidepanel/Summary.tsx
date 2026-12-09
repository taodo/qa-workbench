import { useEffect, useState } from 'react';
import type { ExportFile, ExportFormat, ExportScope, IssueSummary } from './perfLib.js';
import { perf } from './perfLib.js';
import type { IssueGroup } from '../summary/types.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);

export const download = (name: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const SOURCE_LABEL = { technical: 'Technical', assertion: 'Assertion', performance: 'Performance' } as const;

/** Hook: summary of an ended web session or an imported run. Derived by the core each time; never stored by the panel. */
export function useSummary(load: (() => Promise<IssueSummary>) | null, key: string): { summary: IssueSummary | null; error: string | null } {
  const [state, setState] = useState<{ key: string; summary: IssueSummary | null; error: string | null }>({ key: '', summary: null, error: null });
  useEffect(() => {
    if (!load) return;
    let alive = true;
    load().then(summary => { if (alive) setState({ key, summary, error: null }); },
      e => { if (alive) setState({ key, summary: null, error: msg(e) }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { summary: null, error: null };
}

export type EvidenceOpen = (group: IssueGroup, ref: string) => void;

/** M5-S summary. Totals are never affected by timeline filters. */
export function IssueSummaryCard({ summary, title, onOpen, openLabel, onOpenFindings }: {
  summary: IssueSummary; title: string; onOpen: EvidenceOpen; openLabel: (group: IssueGroup, ref: string, index: number) => string;
  onOpenFindings?: (group: IssueGroup) => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const zero = summary.groups.length === 0;
  return (
    <section className="summary issue-summary" aria-label={title} data-testid="issue-summary">
      <h2>{title}</h2>
      <p className="sum-line" data-testid="sum-line">
        <span className="mono" data-testid="sum-groups">{summary.groups.length}</span> issue group{summary.groups.length === 1 ? '' : 's'} ·{' '}
        <span className="mono" data-testid="sum-occurrences">{summary.totalOccurrences}</span> occurrence{summary.totalOccurrences === 1 ? '' : 's'}
        {summary.notConcluded.length > 0 && <> · <span className="mono" data-testid="sum-nc-count">{summary.notConcluded.length}</span> not concluded</>}
      </p>
      <p className="hint small" data-testid="sum-filter-note">Filters do not change these totals. The summary always covers the whole {title.toLowerCase().includes('run') ? 'run' : 'session'}.</p>
      {zero && (
        <p className="sum-zero" data-testid="sum-zero">
          {summary.checks.ran.length
            ? <>No issues found by: {summary.checks.ran.join('; ')}. This does not mean there are no defects: other checks did not run or cannot see them.</>
            : 'No issues found, but no checks ran, so this says nothing about quality.'}
        </p>
      )}
      {!zero && (
        <ol className="groups" data-testid="groups">
          {summary.groups.map(g => {
            const open = openKey === g.key;
            return (
              <li key={g.key} className="group" data-testid="group" data-source={g.source} data-kind={g.kind}>
                <button type="button" className="group-head" aria-expanded={open} data-testid="group-open"
                  onClick={() => setOpenKey(open ? null : g.key)}>
                  <span className={`source source-${g.source}`}>{SOURCE_LABEL[g.source]}</span>{' '}
                  <strong className="wrap">{g.title}</strong>{' '}
                  <span className="badge mono" data-testid="group-count">× {g.occurrences}</span>
                </button>
                {open && (
                  <div className="group-body" data-testid="group-body">
                    <dl className="facts">
                      <dt>Kind</dt><dd className="mono">{g.kind}{g.code ? ` · ${g.code}` : ''}</dd>
                      {g.method && <><dt>Request</dt><dd className="mono wrap">{g.method} {g.host}{g.route}</dd></>}
                      {g.label && <><dt>Step</dt><dd className="mono wrap">{g.label}</dd></>}
                      {g.expected !== undefined && <><dt>Expected</dt><dd className="mono wrap">{g.expected}</dd></>}
                      {g.actual !== undefined && <><dt>Actual</dt><dd className="mono wrap">{g.actual}</dd></>}
                      {g.metric && <><dt>Metric</dt><dd className="mono">{g.metric.name} over {g.metric.samples} samples</dd></>}
                    </dl>
                    <div className="actions">
                      {g.evidenceRefs.map((ref, i) => <button type="button" key={ref + i} data-testid="evidence-open" onClick={() => onOpen(g, ref)}>{openLabel(g, ref, i)}</button>)}
                      {onOpenFindings && g.source !== 'performance' && <button type="button" data-testid="evidence-findings" onClick={() => onOpenFindings(g)}>Open in Findings</button>}
                    </div>
                    {g.evidenceRefs.length < g.occurrences && <p className="hint small">Showing evidence for {g.evidenceRefs.length} of {g.occurrences} occurrences.</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <h3 className="sum-h">Not concluded <span className="hint">(not defects)</span></h3>
      {summary.notConcluded.length
        ? <ul data-testid="not-concluded">{summary.notConcluded.map((n, i) => (
          <li key={i} data-kind={n.kind}><span className="v-INCONCLUSIVE" aria-hidden="true">? </span><strong>{n.title}</strong>{' '}
            <span className="mono">× {n.count}</span><br /><span className="hint small">Reason: {n.reason}</span></li>))}</ul>
        : <p className="hint small" data-testid="not-concluded-none">Nothing was left inconclusive.</p>}
      <h3 className="sum-h">Checks</h3>
      <ul data-testid="checks-ran">{summary.checks.ran.map((r, i) => <li key={i}><span className="ok" aria-hidden="true">✓ </span>Ran: {r}</li>)}
        {summary.checks.ran.length === 0 && <li>No checks ran.</li>}</ul>
      {summary.checks.notRun.length > 0 && <ul data-testid="checks-notrun">{summary.checks.notRun.map((r, i) => <li key={i}><span className="v-INCONCLUSIVE" aria-hidden="true">– </span>Did not run: {r}</li>)}</ul>}
      <h3 className="sum-h">Not defects</h3>
      {summary.checks.notDefects.length
        ? <ul data-testid="not-defects">{summary.checks.notDefects.map((d, i) => <li key={i}><span className="mono">{d.count}</span> {d.label}</li>)}</ul>
        : <p className="hint small" data-testid="not-defects-none">None counted.</p>}
    </section>
  );
}

/** Export session / Export run: JSON or Markdown, download or copy. States the scope when a filter is active. */
export function ExportBar({ kind, id, noun, filter }: {
  kind: 'web-session' | 'performance-run'; id: string; noun: 'session' | 'run';
  /** Present only while a timeline filter is active. */
  filter?: { description: string; visibleEventIds: string[]; shown: number; total: number };
}) {
  const [scopeKind, setScopeKind] = useState<'all' | 'filtered'>('all');
  const [file, setFile] = useState<(ExportFile & { format: ExportFormat; scope: ExportScope }) | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scope: ExportScope = filter && scopeKind === 'filtered' ? { kind: 'filtered', description: filter.description } : { kind: 'all' };
  useEffect(() => { if (!filter) setScopeKind('all'); }, [filter]);
  useEffect(() => { setFile(null); setNote(null); }, [id]);

  const make = async (format: ExportFormat) => {
    setBusy(true); setNote(null);
    try {
      const out = await perf.exportDocument(kind, id, format, scope, scope.kind === 'filtered' ? filter?.visibleEventIds : undefined);
      setFile({ ...out, format, scope });
    } catch (e) { setFile(null); setNote(`Export failed: ${msg(e)}`); }
    finally { setBusy(false); }
  };
  return (
    <section className="ws-card export-bar" aria-label={`Export ${noun}`} data-testid="export-session">
      <h3>Export {noun}</h3>
      <p className="hint small">Built from stored, sanitized data only: no request or response bodies, cookies, Authorization values or anything you typed.</p>
      {filter
        ? <fieldset className="scope" data-testid="export-scope-choice"><legend>A timeline filter is active ({filter.shown} of {filter.total} requests shown)</legend>
          <label className="check"><input type="radio" name="scope" checked={scopeKind === 'all'} onChange={() => setScopeKind('all')} /> Whole {noun} (default)</label>
          <label className="check"><input type="radio" name="scope" data-testid="scope-filtered" checked={scopeKind === 'filtered'} onChange={() => setScopeKind('filtered')} /> Only what the filter shows: <span className="wrap">{filter.description}</span></label>
          <p className="hint small">The issue summary inside the export always covers the whole {noun}.</p></fieldset>
        : <p className="hint small" data-testid="export-scope">Scope: whole {noun}.</p>}
      <div className="actions">
        <button type="button" data-testid="export-json" disabled={busy} onClick={() => void make('json')}>Export JSON</button>
        <button type="button" data-testid="export-md" disabled={busy} onClick={() => void make('markdown')}>Export Markdown</button>
      </div>
      {note && <p className={note.startsWith('Export failed') ? 'error small' : 'hint'} role="status" data-testid="sum-export-note">{note}</p>}
      {file && (
        <div data-testid="sum-export-box">
          <p><strong>{file.format === 'json' ? 'JSON (schemaVersion 1)' : 'Markdown'}</strong> · <span data-testid="sum-export-scope">scope: {file.scope.kind === 'all' ? `whole ${noun}` : `filtered: ${file.scope.description}`}</span></p>
          <textarea readOnly className="mono" rows={7} aria-label={`${noun} export text`} data-testid="sum-export-text" value={file.text} />
          <div className="actions">
            <button type="button" data-testid="sum-export-copy" onClick={() => navigator.clipboard.writeText(file.text).then(() => setNote('Copied to clipboard.'), e => setNote(`Export failed: copy was blocked (${msg(e)}).`))}>Copy</button>
            <button type="button" data-testid="sum-export-download" onClick={() => download(file.fileName, file.text, file.mime)}>Download {file.fileName}</button>
          </div>
        </div>
      )}
    </section>
  );
}
