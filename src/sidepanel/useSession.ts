import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL, getCurrentSession, listEvents } from '../store/index.js';
import type { SessionMeta, StoreMessage, StoredEvent } from '../store/index.js';

export interface SessionView {
  loaded: boolean;
  session: SessionMeta | null;
  rows: StoredEvent[];
}

/**
 * Mirrors the persisted current session. The panel never owns a recorder: it reads the
 * IndexedDB store and reloads when the writer (service worker) announces a change.
 */
export function useSession(): SessionView {
  const [view, setView] = useState<SessionView>({ loaded: false, session: null, rows: [] });
  const lastSeq = useRef(0);
  const sessionId = useRef<string | null>(null);
  const running = useRef(false);
  const again = useRef(false);

  const refresh = useCallback(async () => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    try {
      do {
        again.current = false;
        const session = await getCurrentSession();
        if (session?.sessionId !== sessionId.current) {
          sessionId.current = session?.sessionId ?? null;
          lastSeq.current = 0;
          setView({ loaded: true, session, rows: [] });
        }
        const fresh = session ? await listEvents(session.sessionId, lastSeq.current) : [];
        if (fresh.length) lastSeq.current = fresh[fresh.length - 1].seq;
        setView(prev => ({
          loaded: true, session,
          rows: fresh.length ? [...prev.rows, ...fresh] : prev.rows,
        }));
      } while (again.current);
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (_: MessageEvent<StoreMessage>) => { void refresh(); };
    void refresh();
    // Waking the worker lets it close a session orphaned by a worker restart.
    void chrome.runtime.sendMessage({ type: 'capture.snapshot' }).then(refresh, () => {});
    return () => channel.close();
  }, [refresh]);

  return view;
}
