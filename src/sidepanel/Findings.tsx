import { RequestId } from './RequestId.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { CaptureEvent, ConsoleEvent, NetworkEvent } from '../shared/events.js';
import type { TechnicalFinding } from '../technical/index.js';
import {
  CHANNEL, deleteAnnotation, deleteAttachment, listAnnotations, listAttachments, saveAnnotation, saveAttachment,
} from '../store/index.js';
import type { Annotation, Attachment, ScreenshotReply } from '../store/index.js';
import { buildReport, buildTechnicalReport, describeRule, eventKey, redactText, reportName, subjectKey } from '../report/index.js';
import type { Finding, FindingSet } from '../report/index.js';
import { clock } from './format.js';

// ---- QA extras (annotations and attached screenshots) ---------------------------------------
interface Extras {
  sessionId: string;
  annotations: Map<string, Annotation>;
  attachments: Map<string, Attachment>;
}
export const ExtrasContext = createContext<Extras | null>(null);
export const ExtrasProvider = ExtrasContext.Provider;

export function useExtras(sessionId: string | undefined): Extras | null {
  const [state, setState] = useState<Extras | null>(null);
  const refresh = useCallback(async () => {
    if (!sessionId) return;
    const [annotations, attachments] = await Promise.all([listAnnotations(sessionId), listAttachments(sessionId)]);
    setState({
      sessionId,
      annotations: new Map(annotations.map(item => [item.subject, item])),
      attachments: new Map(attachments.map(item => [item.subject, item])),
    });
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId) { setState(null); return; }
    void refresh();
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => { void refresh(); };
    return () => channel.close();
  }, [sessionId, refresh]);
  return state?.sessionId === sessionId ? state : null;
}

// ---- Subject helpers ------------------------------------------------------------------------
export interface Subject {
  subject: string;
  event: NetworkEvent | ConsoleEvent;
  finding?: Pick<Finding, 'verdict' | 'rule' | 'counterparts'>;
  /** Set for a technical finding: the report uses the technical template. */
  technical?: TechnicalFinding;
}

function useSubject({ subject, event, finding, technical }: Subject) {
  const extras = useContext(ExtrasContext);
  const annotation = extras?.annotations.get(subject);
  const attachment = extras?.attachments.get(subject);
  const report = () => technical
    ? buildTechnicalReport({
      sessionId: event.sessionId, finding: technical, event, note: annotation?.text ?? null,
      screenshotName: attachment?.name ?? null,
    })
    : buildReport({
      sessionId: event.sessionId, event: event as NetworkEvent, finding, note: annotation?.text ?? null,
      screenshotName: attachment?.name ?? null,
    });
  return { extras, annotation, attachment, report };
}

// ---- Copy report ----------------------------------------------------------------------------
export function CopyReport(props: Subject) {
  const { report } = useSubject(props);
  const [result, setResult] = useState<{ ok: true } | { ok: false; error: string; text: string } | null>(null);
  async function copy() {
    const text = report();
    try {
      await navigator.clipboard.writeText(text);
      setResult({ ok: true });
    } catch (error) {
      setResult({ ok: false, error: (error instanceof Error ? error.message : String(error)).replace(/\.$/, ''), text });
    }
  }
  return (
    <div className="copy">
      <button type="button" className="primary" onClick={copy}>Copy report</button>
      {result?.ok && <p className="ok" role="status" data-testid="copy-result">✓ Report copied to the clipboard.</p>}
      {result && !result.ok && (
        <div role="alert" data-testid="copy-error" className="error">
          <p>✗ Could not copy: {result.error}. Select the text below and copy it manually.</p>
          <textarea readOnly className="mono" rows={6} aria-label="Report text" value={result.text}
            onFocus={event => event.currentTarget.select()} />
        </div>
      )}
    </div>
  );
}

// ---- Mark bug and screenshot ----------------------------------------------------------------
async function requestScreenshot(sessionId: string): Promise<Blob> {
  const reply = await chrome.runtime.sendMessage({ type: 'screenshot.capture', sessionId }) as ScreenshotReply | undefined;
  if (!reply?.ok) throw new Error(reply?.error ?? 'No reply from the capture worker');
  const bytes = Uint8Array.from(atob(reply.png), char => char.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

function useObjectUrl(blob: Blob | null): string | null {
  const url = useMemo(() => blob ? URL.createObjectURL(blob) : null, [blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

export function BugControls(props: Subject) {
  const { extras, annotation, attachment } = useSubject(props);
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const stored = useMemo(() => attachment ? new Blob([attachment.bytes], { type: attachment.mime }) : null, [attachment]);
  const previewUrl = useObjectUrl(preview);
  const storedUrl = useObjectUrl(stored);
  if (!extras) return null;
  const sessionId = extras.sessionId;
  const editing = draft !== null;

  async function run(label: string, work: () => Promise<void>) {
    setBusy(true); setMessage(null);
    try { await work(); } catch (error) {
      setMessage({ kind: 'error', text: `${label}: ${error instanceof Error ? error.message : String(error)}` });
    } finally { setBusy(false); }
  }
  const saveNote = () => run('Could not save the note', async () => {
    const now = Date.now();
    // Masked before storage: a token typed into the note never reaches IndexedDB.
    await saveAnnotation({
      subject: props.subject, sessionId, text: redactText(draft ?? '').trim().slice(0, 500),
      createdAt: annotation?.createdAt ?? now, updatedAt: now,
    });
    setDraft(null);
  });
  const attach = () => run('Could not attach the screenshot', async () => {
    if (!preview) return;
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    await saveAttachment({
      subject: props.subject, sessionId, mime: 'image/png', bytes: await preview.arrayBuffer(),
      name: reportName(props.event.sessionId, props.event, stamp), createdAt: Date.now(),
    });
    setPreview(null);
  });
  const copyImage = () => run('Could not copy the image', async () => {
    if (!stored) return;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': stored })]);
    setMessage({ kind: 'ok', text: 'Image copied to the clipboard.' });
  });
  const saveFile = () => {
    if (!storedUrl || !attachment) return;
    const link = document.createElement('a');
    link.href = storedUrl; link.download = attachment.name;
    document.body.append(link); link.click(); link.remove();
  };

  return (
    <div className="bug" data-testid="bug-controls">
      <h3>QA bug mark</h3>
      {annotation && !editing && (
        <div data-testid="bug-note">
          <p className="bad"><span aria-hidden="true">⚑</span> Bug marked</p>
          <p className="note wrap">{annotation.text || '(no note)'}</p>
          <div className="actions">
            <button type="button" onClick={() => setDraft(annotation.text)}>Edit note</button>
            <button type="button" onClick={() => run('Could not remove the mark', () => deleteAnnotation(sessionId, props.subject))}>
              Remove bug mark</button>
          </div>
        </div>
      )}
      {(!annotation || editing) && (
        <div className="note-form">
          <label>What did you do? (short note)
            <textarea rows={3} maxLength={500} value={draft ?? ''} onChange={event => setDraft(event.target.value)} /></label>
          <div className="actions">
            <button type="button" disabled={busy || !(draft ?? '').trim()} onClick={saveNote}>Mark as bug</button>
            {editing && <button type="button" onClick={() => setDraft(null)}>Cancel</button>}
          </div>
        </div>
      )}
      <h3>Screenshot of the recorded tab</h3>
      {!preview && !attachment && (
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => run('Could not capture the screenshot', async () => {
            setPreview(await requestScreenshot(sessionId));
          })}>Take screenshot</button>
        </div>
      )}
      {preview && previewUrl && (
        <figure data-testid="shot-preview">
          <figcaption>Preview. Nothing is stored until you attach it. The image may show data from the page.</figcaption>
          <img src={previewUrl} alt="Screenshot preview" className="shot" />
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={attach}>Attach screenshot</button>
            <button type="button" onClick={() => setPreview(null)}>Discard</button>
          </div>
        </figure>
      )}
      {attachment && storedUrl && !preview && (
        <figure data-testid="shot-attached">
          <figcaption>Attached: <span className="mono wrap">{attachment.name}</span></figcaption>
          <img src={storedUrl} alt="Attached screenshot" className="shot" />
          <p className="hint">The report names this file. Use Save file or Copy image to send the picture with the report.</p>
          <div className="actions">
            <button type="button" onClick={saveFile}>Save file</button>
            <button type="button" disabled={busy} onClick={copyImage}>Copy image</button>
            <button type="button" onClick={() => run('Could not remove the screenshot', () => deleteAttachment(sessionId, props.subject))}>
              Remove screenshot</button>
          </div>
        </figure>
      )}
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'error' : 'ok'}>
        {message.kind === 'error' ? '✗ ' : '✓ '}{message.text}</p>}
    </div>
  );
}

// ---- Findings list --------------------------------------------------------------------------
const ICON = { FAIL: '✗', INCONCLUSIVE: '?', PASS: '✓' } as const;
type Filter = 'all' | 'FAIL' | 'INCONCLUSIVE';
const show = (value: unknown) => JSON.stringify(value);

export function FindingsView({ set, hasProfile }: { set: FindingSet; hasProfile: boolean }) {
  const [filter, setFilter] = useState<Filter>('all');
  const extras = useContext(ExtrasContext);
  if (!hasProfile) {
    return <p className="empty notice" data-testid="no-assertions">No assertions ran: monitoring only, no profile was selected before Start.
      This is not a pass. Create or choose a profile, then start a new session.</p>;
  }
  if (set.checked === 0) {
    return <p className="empty notice" data-testid="no-assertions">No assertions ran: no captured request matched the profile, so there are no findings. This is not a pass.</p>;
  }
  const { counts } = set;
  const visible = set.findings.filter(item => filter === 'all' || item.verdict.verdict === filter);
  return (
    <section className="findings" aria-label="Findings">
      <p className="counts" data-testid="finding-counts">
        <span className="mono">{set.checked}</span> checked ·{' '}
        <span data-testid="count-pass">PASS {counts.PASS}</span> ·{' '}
        <span data-testid="count-fail">FAIL {counts.FAIL}</span> ·{' '}
        <span data-testid="count-inconclusive">INCONCLUSIVE {counts.INCONCLUSIVE}</span> ·{' '}
        <span>skipped {set.skipped}</span>
      </p>
      <div className="filters" role="group" aria-label="Filter findings">
        {(['all', 'FAIL', 'INCONCLUSIVE'] as const).map(name => (
          <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>
            {name === 'all' ? `All issues (${counts.FAIL + counts.INCONCLUSIVE})` : `${name} (${counts[name]})`}
          </button>
        ))}
      </div>
      <div className="finding-list">
        {!visible.length && <p className="empty">No {filter === 'all' ? 'FAIL or INCONCLUSIVE findings' : filter + ' findings'} yet.</p>}
        <ol>
          {visible.map(item => <FindingCard key={item.key} item={item} marked={extras?.annotations.has(item.key) ?? false} />)}
        </ol>
      </div>
    </section>
  );
}

function FindingCard({ item, marked }: { item: Finding; marked: boolean }) {
  const { event, verdict, rule, counterparts } = item;
  const subject: Subject = { subject: item.key, event, finding: { verdict, rule, counterparts } };
  return (
    <li className="finding" data-verdict={verdict.verdict} data-request={event.id} data-rule={verdict.ruleId}>
      <details>
        <summary>
          <span className={`verdict v-${verdict.verdict}`}>
            <span aria-hidden="true">{ICON[verdict.verdict]}</span> {verdict.verdict}
          </span>
          {marked && <span className="bad"> <span aria-hidden="true">⚑</span> Bug marked</span>}
          <span className="mono route">{event.method} {event.route}</span>
          <span className="rule">Rule: {rule ? describeRule(rule) : verdict.ruleId}</span>
          <span className="expact">Expected <code className="mono">{show(verdict.expected)}</code> · Actual <code className="mono">{show(verdict.actual)}</code></span>
          {verdict.verdict === 'INCONCLUSIVE' && <span className="reason">Reason: {verdict.reason}</span>}
        </summary>
        <dl className="facts evidence">
          <dt>Reason</dt><dd>{verdict.reason}</dd>
          <dt>Request id</dt><dd><RequestId id={event.id} /></dd>
          <dt>Request</dt><dd className="mono wrap">{event.method} {event.host}{event.route}</dd>
          <dt>Status</dt><dd className="mono">{event.status ?? 'no response'}</dd>
          <dt>Duration</dt><dd className="mono">{Math.round(event.durationMs)} ms</dd>
          <dt>Time</dt><dd className="mono">{clock(event.timestamp, true)}</dd>
          {counterparts.map(other => <CounterpartFacts key={other.id} other={other} />)}
        </dl>
        <EvidenceJson event={event} label="Request fields" />
        {counterparts.map(other => <EvidenceJson key={other.id} event={other} label="Counterpart fields" />)}
        <BugControls {...subject} />
      </details>
      <div className="card-actions"><CopyReport {...subject} /></div>
    </li>
  );
}

function CounterpartFacts({ other }: { other: NetworkEvent }) {
  return <>
    <dt>Counterpart</dt>
    <dd className="mono wrap">{other.method} {other.host}{other.route} · {other.status ?? 'no response'}<br />id {other.id}</dd>
  </>;
}

export function EvidenceJson({ event, label }: { event: NetworkEvent; label: string }) {
  if (event.body.status !== 'read' || event.body.fields === null) {
    return <p className="hint">{label}: {event.body.status === 'unreadable' ? `unreadable (${event.body.reason})` : 'none retained'}</p>;
  }
  return (
    <details className="json">
      <summary>{label} (JSON)</summary>
      <pre className="mono">{JSON.stringify(event.body.fields, null, 2)}</pre>
    </details>
  );
}

export { subjectKey };

// ---- Technical findings (no profile needed) -------------------------------------------------
const KIND_LABEL: Record<TechnicalFinding['kind'], string> = {
  'http-4xx': '⚠ HTTP 4xx', 'http-5xx': '✗ HTTP 5xx', 'network-failure': '✗ Network failure',
  'console-error': '⚠ Console error', 'uncaught-exception': '✗ Uncaught exception',
};

export const technicalKey = (finding: TechnicalFinding) => subjectKey(finding.eventId, `technical:${finding.kind}`);

export function TechnicalFindings({ findings, events }: { findings: TechnicalFinding[]; events: CaptureEvent[] }) {
  const extras = useContext(ExtrasContext);
  const index = useMemo(() => {
    const map = new Map<string, NetworkEvent | ConsoleEvent>();
    for (const event of events) if (event.kind !== 'capture-status') map.set(eventKey(event), event);
    return map;
  }, [events]);
  return (
    <section className="technical" aria-label="Technical findings" data-testid="technical-findings">
      <h2><span className="source source-technical">Technical</span> Technical findings <span className="mono" data-testid="technical-count">{findings.length}</span></h2>
      <p className="hint">Found automatically from HTTP status, network failures and console output. No profile or assertion is needed. These are separate from assertion findings below.</p>
      {!findings.length && <p className="empty" data-testid="no-technical">No technical findings: no HTTP 4xx/5xx, network failure, console error or uncaught exception was captured.</p>}
      <ol>
        {findings.map(finding => {
          const event = index.get(finding.evidenceRefs[0]);
          const key = technicalKey(finding);
          const marked = extras?.annotations.has(key) ?? false;
          return (
            <li className="tech-finding" key={finding.id} data-kind={finding.kind} data-event={finding.eventId} data-source="technical">
              <details>
                <summary>
                  <span className="verdict kind">{KIND_LABEL[finding.kind]}</span>
                  <span className="source source-technical">Technical</span>
                  {marked && <span className="bad"> <span aria-hidden="true">⚑</span> Bug marked</span>}
                  <span className="rule wrap">{finding.title}</span>
                  <span className="reason wrap mono">{finding.detail}</span>
                </summary>
                <dl className="facts evidence">
                  <dt>Source</dt><dd>Technical finding (automatic)</dd>
                  <dt>Kind</dt><dd className="mono">{finding.kind}</dd>
                  <dt>Time</dt><dd className="mono">{clock(finding.timestamp, true)}</dd>
                  {event?.kind === 'network' && <>
                    <dt>Request</dt><dd className="mono wrap">{event.method} {event.host}{event.route}</dd>
                    <dt>Request id</dt><dd><RequestId id={event.id} /></dd>
                    {event.failure
                      ? <><dt>Failure</dt><dd className="mono wrap">{[event.failure.errorText, event.failure.blockedReason].filter(Boolean).join(' · ')}</dd></>
                      : <><dt>HTTP status</dt><dd className="mono">{event.status ?? 'no response'}</dd></>}
                  </>}
                  {event?.kind === 'console' && <>
                    <dt>Console</dt><dd className="mono wrap">{event.source} · {event.level}</dd>
                    <dt>Text</dt><dd className="mono wrap">{event.messages.join(' ') || '(no text)'}</dd>
                    <dt>Event id</dt><dd><RequestId id={finding.eventId} /></dd>
                  </>}
                  {!event && <><dt>Evidence</dt><dd>event no longer available</dd></>}
                </dl>
                {event && <BugControls subject={key} event={event} technical={finding} />}
              </details>
              {event && <div className="card-actions"><CopyReport subject={key} event={event} technical={finding} /></div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
