import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { NetworkEvent } from '../shared/events.js';
import type {
  ComparisonResult, DetailPart, DraftIssue, NameValue, OriginInfo, RequestDetail, RequestDraft, ResponseDetail,
  SavedRequest, SendResult, WorkspaceCommand, WorkspacePayloads, WorkspaceReply,
} from '../workspace/types.js';
import { compareResponses, draftFromDetail, placeholderNames, toCurl, toPostmanCollection, validateDraft } from './workspaceLib.js';
import { describeDraftChanges, describePlaceholders } from './draftChanges.js';
import { summarizeResponses } from './responseSummary.js';
import { HelpButton } from './helpLink.js';
import { perf } from './perfLib.js';
import { addSentRequest } from './runnerLib.js';
import { getUiState, setUiState } from '../store/index.js';
import { sanitizeDraft } from '../workspace/privacy.js';
import { AddToSuite } from './Suites.js';
import type { SuiteSample } from './Suites.js';

export type WorkspaceTarget = { kind: 'home' } | { kind: 'event'; eventId: string } | { kind: 'saved'; id: string };
export const WorkspaceOpenContext = createContext<((eventId: string) => void) | null>(null);
/** Opens Performance Lab (set by App) with a short note shown at the top of the lab. */
export const PerfOpenContext = createContext<((notice: string) => void) | null>(null);

/** The only way the panel talks to the worker: one `workspace.*` message, one reply. */
export async function ws<K extends WorkspaceCommand['type']>(command: Extract<WorkspaceCommand, { type: K }>): Promise<WorkspacePayloads[K]> {
  const reply = await chrome.runtime.sendMessage(command) as WorkspaceReply<K> | undefined;
  if (!reply) throw new Error('No reply from the API Workspace worker');
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}
const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const draftKey = (d: RequestDraft) => JSON.stringify([d.method.toUpperCase(), d.url, d.query, d.headers, d.body]);
const hostOfUrl = (url: string) => { try { return new URL(url.replace(/\{\{redacted:[^}]+\}\}/g, 'x')).host; } catch { return null; } };

/* ---------- Timeline entry ---------- */

/** Shown inside an opened timeline row: the button when a detail exists, otherwise the reason it does not. */
export function WorkspaceEntry({ event, open }: { event: NetworkEvent; open: (eventId: string) => void }) {
  const [state, setState] = useState<'loading' | 'yes' | 'no' | { error: string }>('loading');
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  useEffect(() => {
    let alive = true;
    ws<'workspace.getDetail'>({ type: 'workspace.getDetail', eventId: event.id })
      .then(r => { if (alive) { setDetail(r.detail); setState(r.detail ? 'yes' : 'no'); } }, e => { if (alive) setState({ error: msg(e) }); });
    return () => { alive = false; };
  }, [event.id]);
  if (state === 'loading') return <p className="hint small" data-testid="ws-entry">Checking for inspectable detail…</p>;
  if (state === 'yes') return <>
    <button type="button" data-testid="ws-open" onClick={() => open(event.id)}>Open in API Workspace</button>
    {detail && <AddToSuite sample={capturedSample(detail)} testid="tl-add-to-suite" />}
  </>;
  const reason = typeof state === 'object' ? `API Workspace unavailable: ${state.error}`
    : event.resourceType && event.resourceType !== 'Fetch' && event.resourceType !== 'XHR'
      ? `No inspectable detail: this request is ${event.resourceType}, not Fetch/XHR.`
      : 'No inspectable detail stored for this request (captured before M4, or the detail was not kept).';
  return <p className="hint small" data-testid="ws-entry-none">{reason}</p>;
}

/** A captured request as an Add-to-suite sample: its draft, and the response the QA saw. */
export function capturedSample(detail: RequestDetail): SuiteSample | null {
  const r = detail.response;
  const body = r.body.status === 'captured' || r.body.status === 'redacted' ? r.body.value : null;
  const cookie = (detail.headers.status === 'captured' || detail.headers.status === 'redacted') && detail.headers.value.some(h => /^cookie$/i.test(h.name));
  return {
    draft: draftFromDetail(detail), source: { kind: 'captured', eventId: detail.eventId }, sessionCookie: cookie,
    response: r.status === null ? null : { status: r.status, body: body ? { format: body.format, text: body.text } : null },
  };
}

/* ---------- Detail parts ---------- */

export const partLabel = (part: { status: string; reason?: string; contentType?: string; truncated: boolean }): string => {
  let base: string;
  if (part.status === 'captured') base = 'Captured';
  else if (part.status === 'redacted') base = 'Redacted (sensitive values masked)';
  else if (part.status === 'unavailable') base = `Unavailable: ${part.reason}`;
  else base = `Unsupported: ${part.contentType}`;
  return part.truncated ? `${base} · truncated` : base;
};

function Part<T>({ id, label, part, children }: { id: string; label: string; part: DetailPart<T>; children: (value: T) => React.ReactNode }) {
  const has = part.status === 'captured' || part.status === 'redacted';
  return (
    <div className="ws-part" data-testid={`part-${id}`} data-status={part.status}>
      <div className="ws-part-head"><strong>{label}</strong>{' '}
        <span className={`ws-badge ws-${part.status}`} data-testid={`part-${id}-status`}>{partLabel(part)}</span></div>
      {has && children((part as { value: T }).value)}
    </div>
  );
}
const Pairs = ({ rows }: { rows: NameValue[] }) => rows.length
  ? <ul className="kv mono">{rows.map((r, i) => <li key={i}><span className="k">{r.name}</span>: <span className="v">{r.value}</span></li>)}</ul>
  : <p className="hint small">None.</p>;
const BodyText = ({ text, format }: { text: string; format: string }) => (
  <details className="ws-body"><summary>Show {format} body ({text.length} characters)</summary>
    <textarea readOnly className="mono" rows={7} value={text} aria-label={`${format} body text`} /></details>
);
const bodyOf = (part: DetailPart<{ text: string; format: string }>, id: string, label: string) => (
  <Part id={id} label={label} part={part}>{v => <BodyText text={v.text} format={v.format} />}</Part>
);

function Inspector({ detail }: { detail: RequestDetail }) {
  const r = detail.response;
  const url = detail.url.status === 'captured' || detail.url.status === 'redacted' ? detail.url.value : null;
  return (
    <section className="ws-card" aria-label="Request inspector" data-testid="inspector">
      <h3>Captured request</h3>
      <dl className="facts">
        <dt>Method</dt><dd className="mono" data-testid="insp-method">{detail.method}</dd>
        <dt>Host</dt><dd className="mono" data-testid="insp-host">{(url && hostOfUrl(url)) ?? 'unavailable'}</dd>
      </dl>
      <Part id="url" label="URL" part={detail.url}>{v => <p className="mono wrap">{v}</p>}</Part>
      <Part id="query" label="Query" part={detail.query}>{v => <Pairs rows={v} />}</Part>
      <Part id="req-headers" label="Request headers" part={detail.headers}>{v => <Pairs rows={v} />}</Part>
      {bodyOf(detail.body, 'req-body', 'Request body')}
      <h3>Captured response</h3>
      <dl className="facts">
        <dt>Status</dt><dd className="mono" data-testid="insp-status">{r.status === null ? 'No response' : `HTTP ${r.status}`}</dd>
        <dt>Duration</dt><dd className="mono" data-testid="insp-duration">{Math.round(r.durationMs)} ms</dd>
      </dl>
      <Part id="res-headers" label="Response headers" part={r.headers}>{v => <Pairs rows={v} />}</Part>
      {bodyOf(r.body, 'res-body', 'Response body')}
    </section>
  );
}

/* ---------- Draft editor ---------- */

const Issues = ({ issues, field }: { issues: DraftIssue[]; field: DraftIssue['field'] }) => (
  <>{issues.filter(i => i.field === field && i.code !== 'unfilled-placeholder').map((i, n) =>
    <p key={n} className="error small" role="alert" data-testid={`issue-${field}`}>{i.message}</p>)}</>
);

function Rows({ rows, set, label, field }: { rows: NameValue[]; set: (rows: NameValue[]) => void; label: string; field: string }) {
  return (
    <div className="ws-rows" data-testid={`rows-${field}`}>
      {rows.map((row, i) => (
        <div className="ws-row" key={i}>
          <input className="mono" aria-label={`${label} name ${i + 1}`} value={row.name} onChange={e => set(rows.map((r, n) => n === i ? { ...r, name: e.target.value } : r))} />
          <input className="mono" aria-label={`${label} value ${i + 1}`} value={row.value} onChange={e => set(rows.map((r, n) => n === i ? { ...r, value: e.target.value } : r))} />
          <button type="button" aria-label={`Remove ${label} ${i + 1}`} onClick={() => set(rows.filter((_, n) => n !== i))}>×</button>
        </div>
      ))}
      <button type="button" onClick={() => set([...rows, { name: '', value: '' }])}>Add {label.toLowerCase()}</button>
    </div>
  );
}

/* ---------- Result and compare ---------- */

function ResultView({ result, sendError, between }: { result: SendResult | null; sendError: string | null; between?: React.ReactNode }) {
  if (sendError) return <p className="error" role="alert" data-testid="send-error">Workspace worker error (nothing was sent): {sendError}</p>;
  if (!result) return null;
  if (result.kind === 'success') {
    const r = result.response;
    return (
      <div className="ws-result" data-testid="send-result" data-kind="success">
        <h3>Response received</h3>
        <p className="mono" data-testid="result-line">HTTP {r.status} · {Math.round(r.durationMs)} ms</p>
        <p className="hint small">A response arrived from the server. The HTTP status is not a test verdict.</p>
        {result.hint && <p className="notice" data-testid="result-hint">{result.hint}</p>}
        {between}
        <Part id="replay-headers" label="Response headers" part={r.headers}>{v => <Pairs rows={v} />}</Part>
        {bodyOf(r.body, 'replay-body', 'Response body')}
      </div>
    );
  }
  if (result.kind === 'blocked') {
    const why = { validation: 'the draft is not valid', permission: 'this origin is not authorized', confirmation: 'confirmation is required' }[result.reason];
    return (
      <div className="ws-result bad-border" data-testid="send-result" data-kind="blocked" role="alert">
        <h3>Blocked — nothing was sent</h3>
        <p>Reason: {why}. {result.message}</p>
        {result.issues?.length ? <ul>{result.issues.map((i, n) => <li key={n}>{i.field}: {i.message}</li>)}</ul> : null}
      </div>
    );
  }
  const timeout = result.kind === 'timeout';
  return (
    <div className="ws-result bad-border" data-testid="send-result" data-kind={result.kind} role="alert">
      <h3>{timeout ? 'Timed out — no response received' : 'Network error — no HTTP response'}</h3>
      <p className="mono">After {Math.round(result.durationMs)} ms</p>
      <p>{result.message}</p>
    </div>
  );
}

const show = (v: unknown) => v === undefined ? '—' : JSON.stringify(v);
const KIND_LABEL = { added: 'Added', removed: 'Removed', changed: 'Changed', 'type-changed': 'Type changed', 'not-comparable': 'Not comparable' } as const;
const num = (n: number | null) => n === null ? 'n/a' : String(Math.round(n));

function Compare({ comparison, hasOriginal, original, replay }: {
  comparison: ComparisonResult | null; hasOriginal: boolean; original: ResponseDetail | null; replay: ResponseDetail | null;
}) {
  const summary = comparison && original && replay ? summarizeResponses(comparison, original, replay) : null;
  const side = (r: ResponseDetail) => `${r.status === null ? 'No response' : `HTTP ${r.status}`} · ${Math.round(r.durationMs)} ms`;
  return (
    <section className="ws-compare" aria-label="Comparison" data-testid="compare">
      <h3>What the server returned differently</h3>
      <p className="hint small">Observations — not a verdict; assertions remain the source of verdicts.</p>
      {!hasOriginal && <p className="hint" data-testid="compare-none">No original response to compare with (opened without a captured request).</p>}
      {hasOriginal && !comparison && <p className="hint" data-testid="compare-wait">Send the request to see what the server returns this time compared with the original.</p>}
      {comparison && original && replay && <>
        <dl className="facts" data-testid="cmp-sides">
          <dt>Original (captured in the browser)</dt><dd className="mono" data-testid="cmp-original">{side(original)}</dd>
          <dt>Re-sent from Workbench (this send)</dt><dd className="mono" data-testid="cmp-replay">{side(replay)}</dd>
        </dl>
        {summary && (
          <ul className="cmp-summary" data-testid="cmp-summary">
            {summary.lines.map((line, i) => <li key={i}><strong>{line.label}:</strong> <span className="mono wrap">{line.text}</span></li>)}
            {summary.hidden > 0 && <li className="hint" data-testid="cmp-more">+{summary.hidden} more (see Detailed differences)</li>}
          </ul>)}
        <details className="ws-body" data-testid="cmp-details">
          <summary>Detailed differences ({comparison.json.length})</summary>
          <dl className="facts">
            <dt>Status</dt><dd className="mono" data-testid="cmp-status">{num(comparison.status.original)} → {num(comparison.status.replay)}</dd>
            <dt>Duration</dt><dd className="mono" data-testid="cmp-duration">{num(comparison.durationMs.original)} → {num(comparison.durationMs.replay)} ms</dd>
          </dl>
          {comparison.json.length === 0
            ? <p data-testid="cmp-none">No JSON differences observed.</p>
            : <ul className="cmp-list" data-testid="cmp-list">{comparison.json.map((o, i) => (
              <li key={i} data-kind={o.kind}>
                <span className={`ws-badge cmp-${o.kind}`}>{KIND_LABEL[o.kind]}</span>{' '}
                <span className="mono wrap">{o.path.length ? o.path.join('.') : '(whole body)'}</span>
                {o.kind === 'changed' && <span className="mono wrap"> {show(o.original)} → {show(o.replay)}</span>}
                {o.kind === 'type-changed' && <span className="mono"> {o.originalType} → {o.replayType}</span>}
                {o.kind === 'added' && <span className="mono wrap"> {show(o.replay)}</span>}
                {o.kind === 'removed' && <span className="mono wrap"> was {show(o.original)}</span>}
                {o.kind === 'not-comparable' && <span className="hint small"> masked or unavailable on one side</span>}
              </li>))}</ul>}
        </details>
      </>}
    </section>
  );
}

/* ---------- Editor view ---------- */

const download = (name: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

interface SavedDraft { key: string; draft: RequestDraft; name: string }
const targetKey = (target: WorkspaceTarget) => JSON.stringify(target);

function WorkspaceEditor({ target, onHome, sessionId }: { target: Exclude<WorkspaceTarget, { kind: 'home' }>; onHome: () => void; sessionId?: string }) {
  const [loaded, setLoaded] = useState<'loading' | 'ready' | { error: string }>('loading');
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [draft, setDraft] = useState<RequestDraft | null>(null);
  const [saved, setSaved] = useState<SavedRequest | null>(null);
  const [name, setName] = useState('');
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [origin, setOrigin] = useState<OriginInfo | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [blockedIssues, setBlockedIssues] = useState<DraftIssue[]>([]);
  const [replayed, setReplayed] = useState<ResponseDetail | null>(null);
  const [exported, setExported] = useState<{ label: string; text: string; file: string; type: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<{ draft: RequestDraft; result: SendResult } | null>(null);
  const [perfAsk, setPerfAsk] = useState<number | null>(null);
  const [perfBusy, setPerfBusy] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);
  const [sendFirst, setSendFirst] = useState(false);
  const openPerf = useContext(PerfOpenContext);
  const busy = useRef(false);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;

  useEffect(() => {
    let alive = true;
    setLastSent(null); setPerfAsk(null); setPerfError(null); setSendFirst(false);
    setLoaded('loading'); setDetail(null); setDraft(null); setSaved(null); setResult(null); setReplayed(null);
    setReplacements({}); setConfirming(false); setExported(null); setNote(null); setSendError(null);
    (async () => {
      try {
        if (target.kind === 'event') {
          const { detail } = await ws<'workspace.getDetail'>({ type: 'workspace.getDetail', eventId: target.eventId });
          if (!alive) return;
          if (!detail) throw new Error('This request has no inspectable detail.');
          setDetail(detail); setDraft(draftFromDetail(detail)); setName('');
        } else {
          const { request } = await ws<'workspace.getSaved'>({ type: 'workspace.getSaved', id: target.id });
          if (!alive) return;
          if (!request) throw new Error('That saved request no longer exists.');
          setSaved(request); setDraft(request.draft); setName(request.name);
          if (request.draft.sourceEventId) {
            const { detail } = await ws<'workspace.getDetail'>({ type: 'workspace.getDetail', eventId: request.draft.sourceEventId }).catch(() => ({ detail: null }));
            if (alive) setDetail(detail);
          }
        }
        // Same session, panel reopened: bring back the edits made before it closed (never typed secret values).
        const stored = sessionRef.current ? (await getUiState<{ draft: SavedDraft }>(sessionRef.current).catch((): { draft?: SavedDraft } => ({}))).draft : undefined;
        if (alive && stored && stored.key === targetKey(target)) { setDraft(stored.draft); setName(stored.name); }
        if (alive) setLoaded('ready');
      } catch (e) { if (alive) setLoaded({ error: msg(e) }); }
    })();
    return () => { alive = false; };
  }, [target]);

  // Keep the edited draft for this session only. Leaving the editor in the panel discards it; closing the panel does not.
  useEffect(() => {
    if (!sessionId || loaded !== 'ready' || !draft) return;
    const timer = setTimeout(() => {
      void setUiState<{ draft: SavedDraft }>(sessionId, { draft: { key: targetKey(target), draft: sanitizeDraft(draft), name } }).catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [sessionId, loaded, draft, name, target]);
  useEffect(() => () => { if (sessionId) void setUiState<{ draft: SavedDraft }>(sessionId, { draft: undefined }).catch(() => {}); }, [sessionId]);

  const url = draft?.url ?? '';
  useEffect(() => {
    setOrigin(null); setOriginError(null);
    if (!hostOfUrl(url)) return;
    let alive = true;
    const timer = setTimeout(() => {
      ws<'workspace.originInfo'>({ type: 'workspace.originInfo', url }).then(
        r => { if (alive) setOrigin(r.info); }, e => { if (alive) setOriginError(msg(e)); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [url]);

  const names = useMemo(() => draft ? placeholderNames(draft) : [], [draft]);
  const used = useMemo(() => Object.fromEntries(names.filter(n => replacements[n]).map(n => [n, replacements[n]])), [names, replacements]);
  const live = useMemo(() => {
    if (!draft) return [] as DraftIssue[];
    const v = validateDraft(draft, used);
    return v.valid ? [] : v.issues;
  }, [draft, used]);
  const issues = useMemo(() => [...live, ...blockedIssues.filter(b => !live.some(l => l.code === b.code && l.field === b.field && l.message === b.message))], [live, blockedIssues]);
  // Baseline for "what changed": the captured original when there is one, else the saved request as stored.
  const baseline = useMemo<{ draft: RequestDraft; kind: 'captured' | 'saved' } | null>(() => {
    if (detail) return { draft: draftFromDetail(detail), kind: 'captured' };
    return saved ? { draft: saved.draft, kind: 'saved' } : null;
  }, [detail, saved]);
  const changes = useMemo(() => baseline && draft ? describeDraftChanges(baseline.draft, draft) : [], [baseline, draft]);
  const missingAll = useMemo(() => draft ? describePlaceholders(draft) : [], [draft]);
  const resultBox = useRef<HTMLDivElement>(null);
  // After a Send, bring the outcome into view and tell assistive tech where it is.
  useEffect(() => { if (result || sendError) resultBox.current?.focus(); }, [result, sendError]);
  const comparison = useMemo<ComparisonResult | null>(() => {
    if (!detail || !replayed) return null;
    try { return compareResponses(detail.response, replayed); } catch { return null; }
  }, [detail, replayed]);

  const edit = (patch: Partial<RequestDraft>) => { setDraft(d => d && { ...d, ...patch }); setBlockedIssues([]); setConfirming(false); setExported(null); setNote(null); };

  if (loaded === 'loading') return <p className="hint" role="status">Loading request…</p>;
  if (typeof loaded === 'object' || !draft) return (
    <div className="ws-card"><p className="error" role="alert" data-testid="ws-load-error">{typeof loaded === 'object' ? loaded.error : 'Nothing to show.'}</p>
      <button type="button" onClick={onHome}>Back to saved requests</button></div>);

  const method = draft.method.toUpperCase();
  const needsConfirm = !SAFE_METHODS.includes(method);
  const host = hostOfUrl(draft.url) ?? 'this host';
  const unfilled = names.filter(n => !replacements[n]);
  const missing = missingAll.filter(m => unfilled.includes(m.name));
  const sendLabel = changes.length > 0 ? 'Send edited request' : 'Send request again';

  const doSend = async (confirmed: boolean) => {
    if (busy.current) return;
    busy.current = true; setSending(true); setConfirming(false); setSendError(null); setResult(null); setBlockedIssues([]);
    try {
      const { result } = await ws<'workspace.send'>({ type: 'workspace.send', draft, replacements: used, ...(confirmed ? { confirmed: true } : {}) });
      setResult(result);
      // Remember exactly what was sent: the draft with its placeholders (typed replacement values are NOT part of it).
      if (result.kind === 'success') setLastSent({ draft: structuredClone(draft), result });
      setReplayed(result.kind === 'success' ? result.response : null);
      if (result.kind === 'blocked' && result.issues) setBlockedIssues(result.issues);
    } catch (e) { setSendError(msg(e)); setReplayed(null); }
    finally { busy.current = false; setSending(false); }
  };
  const fillTarget = (name: string) => {
    const input = document.querySelector<HTMLInputElement>(`[data-testid="placeholder-${CSS.escape(name)}"]`);
    if (!input) return;
    input.scrollIntoView({ block: 'center' });
    input.focus();
  };
  const authorize = () => {
    if (!origin) return;
    // Must be the first call in the click handler so Chrome sees the user gesture.
    chrome.permissions.request({ origins: [origin.permissionPattern] }).then(granted => {
      setOrigin(o => o && { ...o, granted });
      setOriginError(granted ? null : 'Chrome did not grant access to this origin. Nothing can be sent to it.');
    }, e => setOriginError(msg(e)));
  };
  const save = async (asNew: boolean) => {
    setNote(null);
    try {
      if (!name.trim()) throw new Error('Enter a name first.');
      if (!asNew && saved) {
        const { request } = await ws<'workspace.updateSaved'>({ type: 'workspace.updateSaved', id: saved.id, name: name.trim(), draft });
        setSaved(request); setNote(`Updated “${request.name}”. Values typed for placeholders were not saved.`);
      } else {
        const { request } = await ws<'workspace.createSaved'>({ type: 'workspace.createSaved', name: name.trim(), draft });
        setSaved(request); setNote(`Saved “${request.name}”. Values typed for placeholders were not saved.`);
      }
    } catch (e) { setNote(`Not saved: ${msg(e)}`); }
  };
  const doExport = (kind: 'curl' | 'postman') => {
    try {
      setExported(kind === 'curl'
        ? { label: 'cURL', text: toCurl(draft), file: 'request.sh', type: 'text/x-shellscript' }
        : { label: 'Postman Collection v2.1', text: toPostmanCollection([draft], name.trim() || `${method} ${host}`), file: 'request.postman_collection.json', type: 'application/json' });
      setNote(null);
    } catch (e) { setNote(`Export failed: ${msg(e)}`); }
  };

  // Test performance: always the request as last sent (lastSent), never the current draft.
  const sameAsSent = !!lastSent && draftKey(lastSent.draft) === draftKey(draft);
  // Add to suite: the request exactly as last sent (never the edited draft), from a saved request too.
  const sentSample: SuiteSample | null = lastSent && lastSent.result.kind === 'success' ? (() => {
    const r = lastSent.result.response;
    const body = r.body.status === 'captured' || r.body.status === 'redacted' ? r.body.value : null;
    const matchesSaved = !!saved && draftKey(saved.draft) === draftKey(lastSent.draft);
    return {
      draft: lastSent.draft, response: { status: r.status, body: body ? { format: body.format, text: body.text } : null },
      source: matchesSaved ? { kind: 'saved' as const, savedId: saved!.id } : { kind: 'sent' as const, ...(lastSent.draft.sourceEventId ? { eventId: lastSent.draft.sourceEventId } : {}) },
      sessionCookie: !!detail && (detail.headers.status === 'captured' || detail.headers.status === 'redacted') && detail.headers.value.some(h => /^cookie$/i.test(h.name)),
    };
  })() : lastSent ? { draft: lastSent.draft, response: null, source: { kind: 'sent' as const } } : null;
  const startCheckSend = () => {
    setSendFirst(true);
    if (origin && !origin.granted) { authorize(); return; }
    if (missing.length) { fillTarget(missing[0].name); return; }
    if (needsConfirm) setConfirming(true); else void doSend(false);
  };
  const addToLab = async (mode: 'new' | 'append') => {
    if (!lastSent || perfBusy) return;
    setPerfBusy(true); setPerfError(null);
    try {
      await addSentRequest(lastSent.draft, mode, lastSent.draft.sourceEventId);
      const sent = `${lastSent.draft.method.toUpperCase()} ${hostOfUrl(lastSent.draft.url) ?? ''}`;
      setPerfAsk(null);
      openPerf?.(`${mode === 'append' ? 'Added to the scenario' : 'New scenario'}: the request as it was sent (${sent}${new URL(lastSent.draft.url.replace(/\{\{redacted:[^}]+\}\}/g, 'x')).pathname}). Edits made in API Workspace after that send are not included. Your original capture, draft and saved requests were not changed.`);
    } catch (e) { setPerfError(`Could not add the request to the scenario: ${msg(e)}`); }
    finally { setPerfBusy(false); }
  };
  const testPerformance = async () => {
    if (!lastSent || perfBusy) return;
    setPerfBusy(true); setPerfError(null);
    try {
      const scenario = await perf.getScenario();
      const n = scenario?.steps.length ?? 0;
      if (n > 0) { setPerfAsk(n); setPerfBusy(false); return; }
    } catch (e) { setPerfError(`Could not read the current scenario: ${msg(e)}`); setPerfBusy(false); return; }
    setPerfBusy(false);
    await addToLab('new');
  };

  const showAuthorize = origin && !origin.granted;
  const noteBad = !!note && (note.startsWith('Not saved') || note.startsWith('Export'));
  return (
    <div className="ws-editor">
      <div className="actions"><button type="button" onClick={onHome}>← Saved requests</button></div>
      {detail ? <Inspector detail={detail} /> : <p className="hint" data-testid="no-original">No captured original is available for this request.</p>}

      <section className="ws-card ws-draft" aria-label="Draft" data-testid="draft">
        <h3>Draft (original unchanged)</h3>
        <p className="hint small">Edits apply to this draft only. The captured request and its response stay as recorded.</p>
        <div className="ws-line">
          <label>Method<select data-testid="draft-method" value={method} onChange={e => edit({ method: e.target.value })}>
            {(METHODS.includes(method) ? METHODS : [method, ...METHODS]).map(m => <option key={m}>{m}</option>)}</select></label>
          <label className="grow">URL<input className="mono" data-testid="draft-url" value={draft.url} onChange={e => edit({ url: e.target.value })} spellCheck={false} /></label>
        </div>
        <Issues issues={issues} field="method" /><Issues issues={issues} field="url" />
        <h4>Query</h4><Rows rows={draft.query} label="Query parameter" field="query" set={query => edit({ query })} /><Issues issues={issues} field="query" />
        <h4>Headers</h4><Rows rows={draft.headers} label="Header" field="headers" set={headers => edit({ headers })} /><Issues issues={issues} field="headers" />
        <h4>Body</h4>
        <textarea className="mono" data-testid="draft-body" rows={6} aria-label="Request body" value={draft.body ?? ''} spellCheck={false}
          onChange={e => edit({ body: e.target.value === '' ? null : e.target.value })} />
        <Issues issues={issues} field="body" />
        {names.length > 0 && (
          <fieldset className="ws-placeholders" data-testid="placeholders"><legend>Masked values to fill in</legend>
            <p className="hint small">Sensitive values were masked when captured and are never restored. They are used for this send only, never saved or exported. Send is blocked until each one is filled.</p>
            {names.map(n => (
              <label key={n}>Value for {n} (used for this Send only, never saved)
                <input type="password" autoComplete="off" data-testid={`placeholder-${n}`} value={replacements[n] ?? ''}
                  onChange={e => { setReplacements(r => ({ ...r, [n]: e.target.value })); setBlockedIssues([]); }} /></label>))}
          </fieldset>)}
      </section>

      <section className="ws-card" aria-label="Send" data-testid="send">
        <h3>Send</h3>
        <section className="ws-changes" aria-label="Changes from the original request" data-testid="draft-changes">
          <h4>{baseline?.kind === 'saved' ? 'Changes from the saved request' : 'Changes from the original request'}</h4>
          {baseline?.kind === 'saved' && <p className="hint small" data-testid="changes-baseline">No captured original is available, so this compares with the request as saved.</p>}
          {!baseline && <p className="hint small" data-testid="changes-baseline">No original to compare with.</p>}
          {baseline && (changes.length === 0
            ? <p data-testid="changes-none">Same as the {baseline.kind === 'saved' ? 'saved' : 'original'} request.</p>
            : <ul className="ws-change-list" data-testid="changes-list">{changes.map((c, i) => <li key={i} data-area={c.area} data-action={c.action} className="mono wrap">{c.text}</li>)}</ul>)}
        </section>
        <p className="hint small">Sends one request from the extension without page cookies. Nothing is sent until you click.</p>
        {origin && <p className="mono wrap" data-testid="origin-line">Origin: {origin.origin} · {origin.granted ? 'authorized' : 'not authorized'}</p>}
        {originError && <p className="error small" role="alert" data-testid="origin-error">{originError}</p>}
        {missing.length > 0 && (
          <div className="ws-fill" data-testid="unfilled-note">
            <strong>Fill in before sending:</strong>{' '}
            {missing.map((m, i) => <span key={m.name}>{i > 0 && ', '}
              <button type="button" className="link" data-testid={`fill-${m.name}`} aria-label={`Go to the value field for ${m.label}`} onClick={() => fillTarget(m.name)}>{m.label}</button></span>)}
          </div>)}
        {showAuthorize && <button type="button" className="primary" data-testid="authorize" onClick={authorize}>Authorize {origin.origin} for sending</button>}
        {!showAuthorize && !confirming && (
          <button type="button" className="primary" data-testid="send-button" disabled={sending || !origin} onClick={() => needsConfirm ? setConfirming(true) : void doSend(false)}>
            {sending ? 'Sending…' : sendLabel}</button>)}
        {!showAuthorize && confirming && (
          <div className="confirm" role="group" aria-label="Confirm send" data-testid="confirm-send">
            <p><strong>This may change data on {host}.</strong> {method} requests are not read-only. Send it once?</p>
            <button type="button" className="danger" data-testid="confirm-send-button" disabled={sending} onClick={() => void doSend(true)}>Confirm and send</button>
            <button type="button" onClick={() => setConfirming(false)}>Cancel</button>
          </div>)}
        {sending && <p role="status" data-testid="sending">Sending…</p>}
        <div className="ws-outcome" ref={resultBox} tabIndex={-1} data-testid="outcome">
          <ResultView result={result} sendError={sendError}
            between={<Compare comparison={comparison} hasOriginal={!!detail} original={detail?.response ?? null} replay={replayed} />} />
          {result?.kind !== 'success' && <Compare comparison={comparison} hasOriginal={!!detail} original={detail?.response ?? null} replay={replayed} />}
        </div>
        <section className="ws-perf" aria-label="Test performance" data-testid="test-perf">
          <h4>Test performance</h4>
          {lastSent ? <>
            <p className="mono wrap small" data-testid="perf-sent-line">As sent: {lastSent.draft.method.toUpperCase()} {lastSent.draft.url.replace(/\{\{redacted:[^}]+\}\}/g, '…')}{lastSent.draft.query.some(q => q.name) ? '?' + lastSent.draft.query.filter(q => q.name).map(q => `${q.name}=${q.value.replace(/\{\{redacted:[^}]+\}\}/g, '…')}`).join('&') : ''} · HTTP {lastSent.result.kind === 'success' ? lastSent.result.response.status : ''}</p>
            {!sameAsSent && <p className="notice" role="note" data-testid="perf-edited-note">You changed the draft after this send. Test performance uses the request <strong>as it was sent</strong>; later edits are not included. Send again to use them.</p>}
            {sameAsSent && <p className="hint small" data-testid="perf-same-note">Uses this request exactly as sent. Later edits are not included. Nothing is sent again.</p>}
          </> : <p className="hint small" data-testid="perf-nosend">Not sent yet. Send the request once first so you can see its response, then continue to Performance Lab.</p>}
          {perfAsk === null
            ? (lastSent
              ? <button type="button" className="primary" data-testid="test-perf-button" disabled={perfBusy} onClick={() => void testPerformance()}>{perfBusy ? 'Opening…' : 'Test performance'}</button>
              : <button type="button" className="primary" data-testid="test-perf-send-first" disabled={sending || confirming} onClick={startCheckSend}>Send once, then test performance</button>)
            : <div className="confirm" role="group" aria-label="Scenario already has steps" data-testid="perf-append-ask">
              <p>Your scenario already has <strong>{perfAsk} step{perfAsk === 1 ? '' : 's'}</strong>. Nothing is overwritten.</p>
              <button type="button" className="primary" data-testid="perf-append" disabled={perfBusy} onClick={() => void addToLab('append')}>Add to current scenario ({perfAsk} step{perfAsk === 1 ? '' : 's'})</button>
              <button type="button" data-testid="perf-append-cancel" onClick={() => setPerfAsk(null)}>Cancel</button>
            </div>}
          {sendFirst && lastSent && <p className="ok small" role="status" data-testid="perf-sent-ready">Request sent. Check the response above, then click Test performance.</p>}
          {perfError && <p className="error small" role="alert" data-testid="perf-error">{perfError}</p>}
        </section>
        <section className="ws-perf" aria-label="Add to suite" data-testid="suite-entry">
          <h4>Regression suite</h4>
          {lastSent && !sameAsSent && <p className="hint small" data-testid="suite-edited-note">Add to suite uses the request <strong>as it was sent</strong>; later edits to the draft are not included.</p>}
          <AddToSuite sample={sentSample} testid="ws-add-to-suite" />
        </section>
      </section>

      <section className="ws-card" aria-label="Save and export" data-testid="save-export">
        <h3>Save and export</h3>
        <label>Name<input data-testid="save-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. List orders" /></label>
        <div className="actions">
          {saved && <button type="button" data-testid="save-update" onClick={() => void save(false)}>Update saved request</button>}
          <button type="button" data-testid="save-new" onClick={() => void save(true)}>{saved ? 'Save as new' : 'Save request'}</button>
        </div>
        {note && <p className={noteBad ? 'error small' : 'hint'} role="status" data-testid="save-note">{note}</p>}
        <p className="hint small">Saved and exported data keep masked placeholders. Values typed above are never included.</p>
        <div className="actions">
          <button type="button" data-testid="export-curl" onClick={() => doExport('curl')}>Export cURL</button>
          <button type="button" data-testid="export-postman" onClick={() => doExport('postman')}>Export Postman</button>
        </div>
        {exported && (
          <div data-testid="export-box"><p><strong>{exported.label}</strong></p>
            <textarea readOnly className="mono" rows={7} aria-label={`${exported.label} export`} value={exported.text} data-testid="export-text" />
            <div className="actions">
              <button type="button" data-testid="export-copy" onClick={() => navigator.clipboard.writeText(exported.text).then(() => setNote('Copied to clipboard.'), e => setNote(`Export failed: copy was blocked (${msg(e)}).`))}>Copy</button>
              <button type="button" data-testid="export-download" onClick={() => download(exported.file, exported.text, exported.type)}>Download</button>
            </div></div>)}
      </section>
    </div>
  );
}

/* ---------- Saved list (home) ---------- */

function SavedList({ onOpen }: { onOpen: (id: string) => void }) {
  const [items, setItems] = useState<SavedRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = useCallback(() => ws<'workspace.listSaved'>({ type: 'workspace.listSaved' }).then(r => setItems(r.requests), e => setError(msg(e))), []);
  useEffect(() => { void load(); }, [load]);
  return (
    <section className="ws-card" aria-label="Saved requests" data-testid="saved-list">
      <h3>Saved requests</h3>
      {error && <p className="error" role="alert">{error}</p>}
      {items && items.length === 0 && <p className="hint" data-testid="saved-empty">Nothing saved yet. Open a request from the Timeline, edit it, then save it here.</p>}
      <ul className="saved">{items?.map(item => (
        <li key={item.id} data-testid="saved-item">
          <div><strong className="wrap">{item.name}</strong><br />
            <span className="mono wrap">{item.draft.method} {item.draft.url}</span></div>
          {confirm === item.id
            ? <div className="confirm" role="group" aria-label={`Confirm delete ${item.name}`}>
              <p>Delete “{item.name}”? This cannot be undone.</p>
              <button type="button" className="danger" data-testid="saved-delete-confirm" onClick={async () => { try { await ws<'workspace.deleteSaved'>({ type: 'workspace.deleteSaved', id: item.id }); setConfirm(null); await load(); } catch (e) { setError(msg(e)); } }}>Delete</button>
              <button type="button" onClick={() => setConfirm(null)}>Cancel</button></div>
            : <div className="actions"><button type="button" data-testid="saved-open" onClick={() => onOpen(item.id)}>Open / edit</button>
              <button type="button" data-testid="saved-delete" onClick={() => setConfirm(item.id)}>Delete</button></div>}
        </li>))}</ul>
    </section>
  );
}

export function WorkspaceView({ target, setTarget, sessionId }: { target: WorkspaceTarget; setTarget: (target: WorkspaceTarget) => void; sessionId?: string }) {
  return (
    <section className="workspace" aria-label="API Workspace" data-testid="workspace">
      <div className="view-head"><h2>API Workspace</h2><HelpButton section="api-workspace" label="How to use API Workspace" /></div>
      {target.kind === 'home'
        ? <><p className="hint">Open a Fetch/XHR request from the Timeline to inspect, edit and replay it. Nothing is sent without your click.</p>
          <SavedList onOpen={id => setTarget({ kind: 'saved', id })} /></>
        : <WorkspaceEditor target={target} sessionId={sessionId} onHome={() => setTarget({ kind: 'home' })} />}
    </section>
  );
}
