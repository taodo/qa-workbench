import { useCallback, useState } from 'react';
import type { CaptureEvent, NetworkEvent } from '../shared/events.js';
import { classifyRequest } from '../technical/index.js';

/**
 * Timeline filters are a VIEW over stored events: they never delete or change evidence and are never
 * given to the rule engine. Each active filter is one named predicate, so more can be added by pushing
 * another entry in `predicates`. Resource type, JSON, tracking, static and third-party filters read
 * classifyRequest() from src/technical; nothing here names a host, route or field.
 */
export interface Filters {
  search: string; host: string; method: string; statusClass: string;
  resourceType: string; jsonOnly: boolean; hideTracking: boolean; hideStatic: boolean; party: '' | 'third' | 'first';
}
export const noFilters: Filters = {
  search: '', host: '', method: '', statusClass: '',
  resourceType: '', jsonOnly: false, hideTracking: false, hideStatic: false, party: '',
};
/** One-click preset: API calls only. */
export const apiTraffic: Partial<Filters> = { resourceType: 'Fetch/XHR', hideTracking: true, hideStatic: true };

export const FETCH_XHR = 'Fetch/XHR';
export const RESOURCE_TYPES = [FETCH_XHR, 'Document', 'Script', 'Stylesheet', 'Image', 'Font', 'Media', 'Ping', 'Other'] as const;
export const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'no response'] as const;
export const statusClassOf = (event: NetworkEvent) =>
  event.status === null ? 'no response' : `${Math.floor(event.status / 100)}xx`;

export interface FilterContext { tabHost: string; ignoredHosts: readonly string[] }
export interface Predicate { id: keyof Filters; label: string; test: (event: NetworkEvent) => boolean }

export function predicates(filters: Filters, ctx: FilterContext): Predicate[] {
  const list: Predicate[] = [];
  const classify = (event: NetworkEvent) => classifyRequest(event, ctx);
  const search = filters.search.trim().toLowerCase();
  if (search) {
    list.push({ id: 'search', label: `Search "${filters.search.trim()}"`,
      test: event => `${event.method} ${event.host}${event.route}`.toLowerCase().includes(search) });
  }
  if (filters.host) list.push({ id: 'host', label: `Host ${filters.host}`, test: event => event.host === filters.host });
  if (filters.method) list.push({ id: 'method', label: `Method ${filters.method}`, test: event => event.method === filters.method });
  if (filters.statusClass) {
    list.push({ id: 'statusClass', label: `HTTP ${filters.statusClass}`, test: event => statusClassOf(event) === filters.statusClass });
  }
  if (filters.resourceType) {
    list.push({ id: 'resourceType', label: `Type ${filters.resourceType}`, test: event => {
      const c = classify(event);
      return filters.resourceType === FETCH_XHR ? c.isFetchXhr : c.resourceType === filters.resourceType;
    } });
  }
  if (filters.jsonOnly) list.push({ id: 'jsonOnly', label: 'JSON only', test: event => classify(event).isJson });
  if (filters.hideTracking) list.push({ id: 'hideTracking', label: 'Hide likely tracking', test: event => !classify(event).isLikelyTracking });
  if (filters.hideStatic) list.push({ id: 'hideStatic', label: 'Hide static', test: event => !classify(event).isStatic });
  if (filters.party) {
    list.push({ id: 'party', label: filters.party === 'third' ? 'Third-party only' : 'Same host as tab only',
      test: event => classify(event).isThirdParty === (filters.party === 'third') });
  }
  return list;
}

export const isFiltering = (filters: Filters, ctx: FilterContext) => predicates(filters, ctx).length > 0;

/** While any filter is on, only network requests are listed (console rows and markers are not requests). */
export function applyFilters<T extends { event: CaptureEvent }>(rows: T[], filters: Filters, ctx: FilterContext): T[] {
  const active = predicates(filters, ctx);
  if (!active.length) return rows;
  return rows.filter(({ event }) => event.kind === 'network' && active.every(predicate => predicate.test(event)));
}

/** Why requests were hidden by "Hide likely tracking" or "Hide static" (so nothing disappears unexplained). */
export function hiddenReasons(events: NetworkEvent[], filters: Filters, ctx: FilterContext) {
  const out: { event: NetworkEvent; reason: string }[] = [];
  if (!filters.hideTracking && !filters.hideStatic) return out;
  for (const event of events) {
    const c = classifyRequest(event, ctx);
    if (filters.hideTracking && c.isLikelyTracking) out.push({ event, reason: `Likely tracking: ${c.trackingReason}` });
    else if (filters.hideStatic && c.isStatic) out.push({ event, reason: `Static resource (${c.resourceType ?? event.mimeType ?? 'unknown type'})` });
  }
  return out;
}

// ---- QA-editable ignored hosts: persisted in this browser, empty by default, no built-in domains ----
const KEY = 'qaw-ignored-hosts';
function load(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
export function useIgnoredHosts(): [string[], (host: string) => void, (host: string) => void] {
  const [hosts, setHosts] = useState<string[]>(load);
  const save = (next: string[]) => { setHosts(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ } };
  const add = useCallback((host: string) => {
    const clean = host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (clean) setHosts(current => {
      if (current.includes(clean)) return current;
      const next = [...current, clean];
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }, []);
  const remove = (host: string) => save(hosts.filter(item => item !== host));
  return [hosts, add, remove];
}
