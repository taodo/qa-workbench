import type { CaptureEvent, NetworkEvent } from '../shared/events.js';

/**
 * Timeline filters are a VIEW over stored events: they never delete or change evidence and are never
 * given to the rule engine. Each active filter is one named predicate, so more can be added later
 * (resource type, JSON only, hide tracking, hide static) by pushing another entry in `predicates`.
 */
export interface Filters { search: string; host: string; method: string; statusClass: string }
export const noFilters: Filters = { search: '', host: '', method: '', statusClass: '' };

export const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'no response'] as const;
export const statusClassOf = (event: NetworkEvent) =>
  event.status === null ? 'no response' : `${Math.floor(event.status / 100)}xx`;

export interface Predicate { id: keyof Filters | string; label: string; test: (event: NetworkEvent) => boolean }

export function predicates(filters: Filters): Predicate[] {
  const list: Predicate[] = [];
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
  return list;
}

export const isFiltering = (filters: Filters) => predicates(filters).length > 0;

/** While any filter is on, only network requests are shown (console rows and markers are not requests). */
export function applyFilters<T extends { event: CaptureEvent }>(rows: T[], filters: Filters): T[] {
  const active = predicates(filters);
  if (!active.length) return rows;
  return rows.filter(({ event }) => event.kind === 'network' && active.every(predicate => predicate.test(event)));
}
