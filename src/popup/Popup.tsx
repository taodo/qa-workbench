import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL, getCurrentSession } from '../store/index.js';
import type { SessionMeta } from '../store/index.js';
import { ui } from '../sidepanel/reportLib.js';
import type { RecordingStatus } from '../sidepanel/reportLib.js';

const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const hostOf = (url?: string) => { try { const u = new URL(url ?? ''); return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : null; } catch { return null; } };

interface ActiveTab { id: number; windowId: number; title: string; host: string | null }

/** Lite popup: Start / Stop and little else. The recorded tab is named so it is never a guess which tab is being recorded. */
export function Popup() {
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  const [tab, setTab] = useState<ActiveTab | null>(null);
  const [session, setSession] = useState<SessionMeta | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    const [s, current] = await Promise.all([ui.status().catch(e => { setError(msg(e)); return null; }), getCurrentSession().catch(() => null)]);
    setStatus(s); setSession(current); setReady(true);
  }, []);
  useEffect(() => {
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => {
      if (t?.id !== undefined && t.windowId !== undefined) setTab({ id: t.id, windowId: t.windowId, title: t.title || hostOf(t.url) || 'This tab', host: hostOf(t.url) });
    }, () => {});
    void refresh();
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => { void refresh(); };
    return () => channel.close();
  }, [refresh]);

  /** Runs one action once (double-click guard). Errors stay visible; the popup stays open. */
  const act = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(msg(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  const start = () => tab && act(async () => { await ui.start(tab.id); window.close(); });
  const stop = () => {
    if (!tab || !status?.sessionId || busyRef.current) return;
    const sessionId = status.sessionId;
    // The panel must open from THIS click: sidePanel.open is the first call, before any await.
    const opened = chrome.sidePanel.open({ windowId: tab.windowId });
    void act(async () => {
      const [panel, stopped] = await Promise.allSettled([opened, ui.stop(sessionId)]);
      if (stopped.status === 'rejected') throw stopped.reason;
      if (panel.status === 'rejected') throw new Error(`Recording stopped, but the panel could not open: ${msg(panel.reason)}`);
      window.close();
    });
  };
  const useFull = () => {
    if (!tab) return;
    const opened = chrome.sidePanel.open({ windowId: tab.windowId });
    void act(async () => { await ui.setMode('full'); await opened.catch(() => {}); window.close(); });
  };
  const clear = () => session && act(async () => { await ui.clear(session.sessionId); setConfirmClear(false); await refresh(); });

  const recording = !!status?.recording;
  const recordedName = status?.tabTitle || status?.host || 'the recorded tab';
  const canStart = !!tab?.host && !busy && ready;
  const stopped = !recording && !!session;
  const events = session ? session.network + session.console : 0;

  return (
    <main className="popup" data-testid="popup" data-recording={recording}>
      <h1 className="brand"><img className="logo" src="../icons/icon-32.png" width="20" height="20" alt="" />QA Workbench</h1>
      {!ready && <p className="hint" role="status">Loading…</p>}
      {ready && recording && (
        <section aria-label="Recording">
          <p className="rec" role="status" data-testid="popup-state"><span className="dot" aria-hidden="true" /> Recording</p>
          <p className="tab-name wrap" data-testid="popup-recorded-tab"><span className="hint">Recorded tab</span><br /><strong>{recordedName}</strong>{status?.host && status.tabTitle ? <span className="hint"> · {status.host}</span> : null}</p>
          <div className="actions">
            <button type="button" className="primary danger-fill" data-testid="popup-stop" disabled={busy || !tab || !status?.sessionId} onClick={stop}>Stop recording</button>
          </div>
        </section>
      )}
      {ready && !recording && (
        <section aria-label="Start">
          <p className="tab-name wrap" data-testid="popup-next-tab"><span className="hint">Tab to record</span><br /><strong>{tab?.title ?? 'No tab selected'}</strong>{tab?.host && tab.title !== tab.host ? <span className="hint"> · {tab.host}</span> : null}</p>
          {tab && !tab.host && <p className="hint" data-testid="popup-no-http">Open the page you want to test (an http or https page), then click the icon again.</p>}
          <div className="actions">
            <button type="button" className="primary" data-testid="popup-start" disabled={!canStart} onClick={() => void start()}>Start recording</button>
            {stopped && !confirmClear && <button type="button" data-testid="popup-clear" disabled={busy} onClick={() => setConfirmClear(true)}>Clear session</button>}
          </div>
          {stopped && !confirmClear && <p className="hint small" data-testid="popup-last">Last session: {status?.tabTitle || status?.host || 'recorded tab'} · {events} events. Starting again replaces it.</p>}
          {confirmClear && session && (
            <div className="confirm" role="group" aria-label="Confirm clear session" data-testid="popup-confirm-clear">
              <p>Delete this session and its {events} events from this browser?</p>
              <button type="button" className="danger" data-testid="popup-clear-yes" disabled={busy} onClick={() => void clear()}>Delete session</button>
              <button type="button" autoFocus data-testid="popup-clear-no" onClick={() => setConfirmClear(false)}>Cancel</button>
            </div>
          )}
        </section>
      )}
      {error && <p className="error" role="alert" data-testid="popup-error">⚠ {error}</p>}
      <div className="foot">
        <button type="button" role="switch" aria-checked="false" className="switch" data-testid="popup-use-full" disabled={busy || !tab} onClick={useFull}
          title="Click the toolbar icon to open the full panel instead of this popup">
          <span className="track" aria-hidden="true"><span className="knob" /></span> Use Full panel
        </button>
      </div>
    </main>
  );
}
