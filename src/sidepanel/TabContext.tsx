import { useCallback, useEffect, useState } from 'react';
import type { SessionMeta } from '../store/index.js';
import { hostOf } from './format.js';

/** What the panel knows about the recorded tab and the tab the QA is looking at right now. */
export interface TabInfo { id: number; title: string; host: string | null }
export interface TabContextState {
  /** undefined while loading; null when the recorded tab no longer exists. */
  recorded: (TabInfo & { windowId: number }) | null | undefined;
  /** Active tab of the recorded tab's window (null when unknown). */
  viewing: TabInfo | null;
}

const MAX_TITLE = 40;
const CONTROLS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** Page titles are untrusted text: strip control and bidi characters, collapse whitespace, truncate. */
export function safeTitle(title: string | undefined, fallback: string): string {
  const clean = (title ?? '').replace(CONTROLS, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > MAX_TITLE ? `${clean.slice(0, MAX_TITLE - 1)}…` : clean;
}

const info = (tab: chrome.tabs.Tab): TabInfo => {
  const host = hostOf(tab.url ?? tab.pendingUrl);
  return { id: tab.id ?? -1, title: safeTitle(tab.title, host ?? 'untitled tab'), host };
};

/** Read-only view of the tabs via the panel's own `tabs` permission; never changes the capture target. */
export function useTabContext(sessionTabId: number | undefined): TabContextState {
  const [state, setState] = useState<TabContextState>({ recorded: undefined, viewing: null });
  const refresh = useCallback(async () => {
    if (sessionTabId === undefined) { setState({ recorded: undefined, viewing: null }); return; }
    try {
      const tab = await chrome.tabs.get(sessionTabId);
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      setState({
        recorded: { ...info(tab), id: sessionTabId, windowId: tab.windowId },
        viewing: active?.id === undefined ? null : info(active),
      });
    } catch { setState({ recorded: null, viewing: null }); }
  }, [sessionTabId]);
  useEffect(() => {
    void refresh();
    const t = chrome.tabs, w = chrome.windows;
    const listeners = [t.onActivated, t.onUpdated, t.onRemoved, t.onAttached, t.onDetached, t.onReplaced, w.onFocusChanged];
    for (const event of listeners) (event as chrome.events.Event<() => void>).addListener(refresh);
    return () => { for (const event of listeners) (event as chrome.events.Event<() => void>).removeListener(refresh); };
  }, [refresh]);
  return state;
}

export async function returnToRecordedTab(tab: { id: number; windowId: number }): Promise<void> {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

/** Compact recording-context block for the sticky strip. */
export function TabContext({ session }: { session: SessionMeta }) {
  const { recorded, viewing } = useTabContext(session.tabId);
  const [error, setError] = useState<string | null>(null);
  if (recorded === undefined) return null;
  const state = session.state;

  if (recorded === null || state !== 'recording') {
    const gone = recorded === null;
    const ending = state === 'interrupted' ? 'capture interrupted' : state === 'stopped' ? 'recording ended' : '';
    const text = gone
      ? `Recorded tab is closed${ending ? `; ${ending}` : ''}.`
      : `Recorded: ${recorded.title} · Host: ${recorded.host ?? 'n/a'} · ${state === 'interrupted' ? 'interrupted (tab detached or unavailable)' : ending}`;
    return (
      <div className="tab-context" data-testid="tab-context" data-mode={gone ? 'closed' : state}>
        <p className="tab-line" data-testid="tab-context-note"
          title={`${text} Capture never switches tabs by itself; a new Start records the selected tab.`}>{text}</p>
      </div>
    );
  }

  const same = viewing?.id === recorded.id;
  return (
    <div className="tab-context" data-testid="tab-context" data-mode={same ? 'same' : 'other'}>
      <p className="tab-line" data-testid="tab-recording" title={`${recorded.title} · ${recorded.host ?? ''}`}>
        Recording: {recorded.title} · Host: {recorded.host ?? 'n/a'}</p>
      {same
        ? <p className="tab-note ok" data-testid="tab-context-note">You are viewing the recorded tab.</p>
        : <div className="tab-other">
          <p className="tab-note warn" data-testid="tab-context-note">
            <span data-testid="tab-viewing">Currently viewing: {viewing
              ? (viewing.title === recorded.title && viewing.host === recorded.host ? `another tab with the same title (${viewing.host ?? 'n/a'})` : viewing.title)
              : 'another window'}.</span>{' '}
            Recording remains attached to the original tab.
          </p>
          <button type="button" data-testid="return-to-recorded" onClick={() => {
            setError(null);
            returnToRecordedTab(recorded).catch(e => setError(e instanceof Error ? e.message : String(e)));
          }}>Return to recorded tab</button>
          {error && <p className="error" role="alert">⚠ {error}</p>}
        </div>}
    </div>
  );
}
