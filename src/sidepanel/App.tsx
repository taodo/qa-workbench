import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CaptureCommand, CaptureEvent, CaptureReply } from '../shared/events.js';
import type { SessionMeta, StoredEvent } from '../store/index.js';
import { clock, duration, hostOf, summarize } from './format.js';
import { useSession } from './useSession.js';

const RENDER_LIMIT = 1000;

interface Target { tabId: number; host: string | null }

/** `?tabId=N` pins the target tab (used when the panel page is opened as a tab for testing). */
const pinned = Number(new URLSearchParams(location.search).get('tabId')) || null;

/**
 * Harness hook until profiles (T03) supply field mappings: `?fields=a,b` retains those top-level
 * response keys. Without it nothing from response bodies is retained.
 */
const responseFields = (new URLSearchParams(location.search).get('fields') ?? '')
  .split(',').filter(Boolean).map(name => [name]);

function useTarget(): Target | null {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => {
    let alive = true;
    const resolve = async () => {
      try {
        const tab = pinned !== null
          ? await chrome.tabs.get(pinned)
          : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
        if (alive) setTarget(tab?.id === undefined ? null : { tabId: tab.id, host: hostOf(tab.url) });
      } catch { if (alive) setTarget(null); }
    };
    void resolve();
    chrome.tabs.onActivated.addListener(resolve);
    chrome.tabs.onUpdated.addListener(resolve);
    chrome.windows.onFocusChanged.addListener(resolve);
    return () => {
      alive = false;
      chrome.tabs.onActivated.removeListener(resolve);
      chrome.tabs.onUpdated.removeListener(resolve);
      chrome.windows.onFocusChanged.removeListener(resolve);
    };
  }, []);
  return target;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

async function send(message: CaptureCommand | { type: 'session.clear'; sessionId: string }) {
  const reply = await chrome.runtime.sendMessage(message) as CaptureReply | undefined;
  if (!reply?.ok) throw new Error(reply?.error ?? 'No reply from the capture worker');
}

const STATE = {
  idle: { icon: '○', label: 'Not started' },
  recording: { icon: '●', label: 'Recording' },
  stopped: { icon: '■', label: 'Ended' },
  interrupted: { icon: '⚠', label: 'Capture interrupted' },
} as const;

export function App() {
  const { loaded, session, rows } = useSession();
  const target = useTarget();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const state = session?.state ?? 'idle';
  const now = useNow(state === 'recording');

  const run = useCallback(async (message: Parameters<typeof send>[0]) => {
    setPending(true); setError(null);
    try { await send(message); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  }, []);

  useEffect(() => { if (state === 'recording') setConfirmClear(false); }, [state]);

  const start = () => target && run({ type: 'capture.start', tabId: target.tabId, options: { responseFields } });
  const canStart = !!target?.host && !pending;
  const meta = STATE[state];
  const events = session ? session.network + session.console : 0;
  const elapsed = session ? (state === 'recording' ? now : session.endedAt ?? now) - session.startedAt : 0;

  return (
    <main className="panel">
      <header className="head">
        <h1>QA Workbench</h1>
        <p className={`state state-${state}`} role="status">
          <span aria-hidden="true" className="icon">{meta.icon}</span>
          <span className="state-label">{meta.label}</span>
        </p>
        {loaded && <Detail session={session} target={target} elapsed={elapsed} events={events} />}
        {session && target && target.tabId !== session.tabId && (
          <p className="hint" data-testid="other-tab-note">
            {state === 'recording'
              ? `Recording stays on tab #${session.tabId}. Selected tab #${target.tabId}${target.host ? ` (${target.host})` : ''} is not recorded.`
              : `A new Start would record the selected tab #${target.tabId}${target.host ? ` (${target.host})` : ''}.`}
          </p>
        )}
        <div className="actions">
          {state === 'recording'
            ? <button type="button" className="primary" disabled={pending}
                onClick={() => run({ type: 'capture.stop' })}>Stop recording</button>
            : <button type="button" className="primary" disabled={!canStart} onClick={start}>
                {session ? 'Start new session' : 'Start recording'}</button>}
          {session && state !== 'recording' && !confirmClear &&
            <button type="button" onClick={() => setConfirmClear(true)}>Clear session</button>}
        </div>
        {state !== 'recording' && session && <p className="hint">Starting a new session replaces the stored one.</p>}
        {state !== 'recording' && !target?.host &&
          <p className="hint">Select a tab showing an http(s) page, then Start.</p>}
        {confirmClear && session && (
          <div className="confirm" role="group" aria-label="Confirm clear session">
            <p>Delete this session and its {events} events from this browser?</p>
            <button type="button" className="danger" disabled={pending}
              onClick={async () => { await run({ type: 'session.clear', sessionId: session.sessionId }); setConfirmClear(false); }}>
              Delete session</button>
            <button type="button" autoFocus onClick={() => setConfirmClear(false)}>Cancel</button>
          </div>
        )}
        {error && <p className="error" role="alert">⚠ {error}</p>}
      </header>
      {session && <Summary session={session} rows={rows} />}
      {session
        ? <Timeline rows={rows} />
        : loaded && <p className="empty">No session. Events appear here while recording.</p>}
    </main>
  );
}

function Detail({ session, target, elapsed, events }: {
  session: SessionMeta | null; target: Target | null; elapsed: number; events: number;
}) {
  const [tabHost, setTabHost] = useState<string | null | undefined>(undefined);
  const sessionTab = session?.tabId;
  useEffect(() => {
    if (sessionTab === undefined) return;
    chrome.tabs.get(sessionTab).then(tab => setTabHost(hostOf(tab.url)), () => setTabHost(null));
  }, [sessionTab, session?.state]);

  if (!session) {
    return (
      <dl className="facts">
        <dt>Tab</dt><dd className="mono">{target ? `#${target.tabId}` : 'none selected'}</dd>
        <dt>Host</dt><dd className="mono">{target?.host ?? 'not an http(s) page'}</dd>
      </dl>
    );
  }
  return (
    <dl className="facts">
      <dt>{session.state === 'recording' ? 'Recording tab' : 'Session tab'}</dt>
      <dd className="mono" data-testid="session-tab">#{session.tabId}{tabHost ? ` · ${tabHost}` : tabHost === null ? ' · closed' : ''}</dd>
      <dt>Session</dt><dd className="mono">{session.sessionId.slice(0, 8)}</dd>
      <dt>Elapsed</dt><dd className="mono" data-testid="elapsed">{duration(elapsed)}</dd>
      <dt>Events seen</dt><dd className="mono" data-testid="event-count">{events}</dd>
      {session.state === 'interrupted' && <>
        <dt>Broke at</dt>
        <dd className="mono">{session.endedAt ? clock(session.endedAt) : '?'} · {session.interruptedReason}</dd>
        <dt>Still viewable</dt>
        <dd>{session.network} network and {session.console} console events captured before the break.</dd>
      </>}
    </dl>
  );
}

function Summary({ session, rows }: { session: SessionMeta; rows: StoredEvent[] }) {
  if (session.state === 'recording') return null;
  const s = summarize(session, rows);
  const classes = Object.entries(s.statusClasses).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none';
  return (
    <section className="summary" aria-label="Session summary">
      <h2>{session.state === 'stopped' ? 'Captured' : 'Captured before the break'}</h2>
      <ul>
        <li><span className="mono">{s.network}</span> network requests ({classes}; <span className="mono">{s.unreadable}</span> body unreadable)</li>
        <li><span className="mono">{s.console}</span> console events (<span className="mono">{s.consoleErrors}</span> errors)</li>
        <li>Hosts: <span className="mono">{s.hosts.join(', ') || 'none'}</span></li>
      </ul>
    </section>
  );
}

function Timeline({ rows }: { rows: StoredEvent[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [seen, setSeen] = useState(0);
  const shown = rows.slice(-RENDER_LIMIT);

  // Follow the newest event only while the reader is at the bottom. Never moves focus.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && following) { el.scrollTop = el.scrollHeight; setSeen(rows.length); }
  }, [rows.length, following]);

  const onScroll = () => {
    const el = box.current!;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  const jump = () => {
    const el = box.current!;
    el.scrollTop = el.scrollHeight;
    setFollowing(true);
  };
  const unseen = Math.max(0, rows.length - seen);

  return (
    <section className="timeline-wrap" aria-label="Timeline">
      <h2>Timeline <span className="mono count">{rows.length}</span></h2>
      {rows.length > shown.length &&
        <p className="hint">Showing the latest {shown.length} of {rows.length}. All stay stored.</p>}
      <div className="timeline" ref={box} onScroll={onScroll} data-following={following}>
        <ol>{shown.map(row => <Row key={row.seq} event={row.event} />)}</ol>
      </div>
      {!following &&
        <button type="button" className="jump" onClick={jump}>
          Jump to latest{unseen ? ` (${unseen} new)` : ''}
        </button>}
    </section>
  );
}

function Row({ event }: { event: CaptureEvent }) {
  if (event.kind === 'capture-status') {
    const text = event.status === 'interrupted'
      ? `Capture interrupted: ${event.reason}`
      : `Capture ${event.status}`;
    return (
      <li className={`marker marker-${event.status}`} data-kind="status">
        <span aria-hidden="true" className="icon">{event.status === 'interrupted' ? '⚠' : event.status === 'started' ? '●' : '■'}</span>
        <span>{text}</span> <span className="mono time">{clock(event.timestamp, true)}</span>
      </li>
    );
  }
  if (event.kind === 'network') {
    const frame = event.targetDepth === 0 ? 'main frame' : `iframe, depth ${event.targetDepth}`;
    const ok = event.status !== null && event.status < 400;
    return (
      <li data-kind="network" data-frame={event.targetDepth}>
        <details>
          <summary>
            <span className="mono time">{clock(event.timestamp, true)}</span>
            <span className="mono method">{event.method}</span>
            <span className={`mono status ${ok ? 'ok' : 'bad'}`}>
              <span aria-hidden="true">{ok ? '✓' : '✗'}</span> {event.status ?? 'no response'}
            </span>
            <span className="mono dur">{Math.round(event.durationMs)} ms</span>
            <span className="mono route">{event.route}</span>
          </summary>
          <dl className="facts">
            <dt>Host</dt><dd className="mono">{event.host}</dd>
            <dt>Frame</dt><dd>{frame}</dd>
            <dt>Type</dt><dd className="mono">{event.mimeType ?? 'unknown'}</dd>
            <dt>Request id</dt><dd className="mono wrap">{event.id}</dd>
            <dt>Body</dt>
            <dd>{event.body.status === 'read'
              ? 'read (selected fields only)' : `unreadable: ${event.body.reason}`}</dd>
          </dl>
          {event.body.status === 'read' && event.body.fields !== null && (
            <details className="json">
              <summary>Response fields (JSON)</summary>
              <pre className="mono">{JSON.stringify(event.body.fields, null, 2)}</pre>
            </details>
          )}
        </details>
      </li>
    );
  }
  const error = event.level === 'error';
  return (
    <li data-kind="console" data-frame={event.targetDepth}>
      <details>
        <summary>
          <span className="mono time">{clock(event.timestamp, true)}</span>
          <span className="mono method">console</span>
          <span className={`mono status ${error ? 'bad' : 'ok'}`}>
            <span aria-hidden="true">{error ? '✗' : 'i'}</span> {event.level}
          </span>
          <span className="mono route">
            {event.messages.length ? event.messages.join(' ') : '(message text not retained)'}
          </span>
        </summary>
        <dl className="facts">
          <dt>Source</dt><dd className="mono">{event.source}</dd>
          <dt>Frame</dt><dd>{event.targetDepth === 0 ? 'main frame' : `iframe, depth ${event.targetDepth}`}</dd>
        </dl>
      </details>
    </li>
  );
}
