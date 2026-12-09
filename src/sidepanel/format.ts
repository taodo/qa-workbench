import type { SessionMeta, StoredEvent } from '../store/index.js';

const two = (n: number) => String(n).padStart(2, '0');

export function clock(timestamp: number, millis = false): string {
  const d = new Date(timestamp);
  const base = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  return millis ? `${base}.${String(d.getMilliseconds()).padStart(3, '0')}` : base;
}

export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return `${h ? `${h}:${two(m)}` : m}:${two(total % 60)}`;
}

export function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.host : null;
  } catch { return null; }
}

export interface Summary {
  network: number;
  console: number;
  consoleErrors: number;
  unreadable: number;
  statusClasses: Record<string, number>;
  hosts: string[];
}

/** Counts of what was captured. Deliberately contains no verdicts: rules arrive with profiles. */
export function summarize(session: SessionMeta, rows: StoredEvent[]): Summary {
  const summary: Summary = {
    network: session.network, console: session.console, consoleErrors: 0, unreadable: 0,
    statusClasses: {}, hosts: [],
  };
  const hosts = new Set<string>();
  for (const { event } of rows) {
    if (event.kind === 'network') {
      hosts.add(event.host);
      if (event.body.status === 'unreadable') summary.unreadable++;
      const key = event.status === null ? 'no response' : `${Math.floor(event.status / 100)}xx`;
      summary.statusClasses[key] = (summary.statusClasses[key] ?? 0) + 1;
    } else if (event.kind === 'console' && event.level === 'error') summary.consoleErrors++;
  }
  summary.hosts = [...hosts].sort();
  return summary;
}
