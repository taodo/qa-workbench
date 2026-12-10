// Pure helpers for the API Workspace send flow (M5-UX2). No DOM, no chrome.*, no I/O.
// Generic for any web API: nothing here knows a particular host, route or field name.
import type { NameValue, RequestDraft } from '../workspace/types.js';

export interface DraftChange {
  area: 'method' | 'url' | 'query' | 'header' | 'body';
  /** Parameter or header name, when the change is about one. */
  name?: string;
  action: 'changed' | 'added' | 'removed';
  /** One plain-language line, e.g. "limit: 1 → 2". Never contains a typed replacement value. */
  text: string;
}

const PLACEHOLDER = /\{\{redacted:([^}]+)\}\}/g;
const hasPlaceholder = (text: string) => { PLACEHOLDER.lastIndex = 0; return PLACEHOLDER.test(text); };
/** Names that usually carry credentials. Their values are never printed, only "changed". */
const SENSITIVE = /(?:token|secret|passw|pwd|auth|api[-_]?key|apikey|credential|session|cookie|signature|\bsig\b|bearer|jwt|otp)/i;
const SHOWN_MAX = 40;

const clip = (text: string) => text.length > SHOWN_MAX ? text.slice(0, SHOWN_MAX - 1) + '…' : text;
const quoteEmpty = (text: string) => text === '' ? '(empty)' : clip(text);

/** A value may be printed when it is a placeholder template (no secret inside) or the name is not credential-like. */
const printable = (name: string, value: string) => hasPlaceholder(value) || !SENSITIVE.test(name);

const usable = (rows: NameValue[]) => rows.filter(row => row.name.trim() !== '');
const key = (area: 'query' | 'header', name: string) => area === 'header' ? name.trim().toLowerCase() : name.trim();

function group(rows: NameValue[], area: 'query' | 'header') {
  const map = new Map<string, { name: string; values: string[] }>();
  for (const row of usable(rows)) {
    const k = key(area, row.name);
    const entry = map.get(k) ?? { name: row.name.trim(), values: [] };
    entry.values.push(row.value);
    map.set(k, entry);
  }
  return map;
}

function compareRows(base: NameValue[], now: NameValue[], area: 'query' | 'header'): DraftChange[] {
  const before = group(base, area);
  const after = group(now, area);
  const out: DraftChange[] = [];
  const label = area === 'header' ? 'Header' : 'Query';
  for (const [k, b] of before) {
    const a = after.get(k);
    if (!a) { out.push({ area, name: b.name, action: 'removed', text: `${label} ${b.name}: removed` }); continue; }
    if (a.values.length === b.values.length && a.values.every((v, i) => v === b.values[i])) continue;
    const single = a.values.length === 1 && b.values.length === 1;
    const show = area === 'query' && single && printable(a.name, a.values[0]) && printable(b.name, b.values[0]);
    out.push({ area, name: a.name, action: 'changed',
      text: show ? `${label} ${a.name}: ${quoteEmpty(b.values[0])} → ${quoteEmpty(a.values[0])}` : `${label} ${a.name}: changed` });
  }
  for (const [k, a] of after) {
    if (before.has(k)) continue;
    const show = area === 'query' && a.values.length === 1 && printable(a.name, a.values[0]);
    out.push({ area, name: a.name, action: 'added',
      text: show ? `${label} ${a.name}: added (${quoteEmpty(a.values[0])})` : `${label} ${a.name}: added` });
  }
  return out;
}

/** Host and path only; the draft keeps query rows separate, so anything after "?" is shown as a generic note. */
const urlParts = (url: string) => {
  const text = url.trim();
  const cut = text.search(/[?#]/);
  return { base: cut < 0 ? text : text.slice(0, cut), tail: cut < 0 ? '' : text.slice(cut) };
};
const shortUrl = (base: string) => {
  const m = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(base);
  return m ? (m[2] || '/') : base;
};
const hostOf = (base: string) => /^https?:\/\/([^/]+)/i.exec(base)?.[1] ?? '';

/**
 * What differs between the baseline (original request, or the saved draft when there is no captured original) and the draft.
 * Only drafts are inspected. Replacement values typed for masked placeholders are never passed in, so they cannot appear.
 */
export function describeDraftChanges(base: RequestDraft, now: RequestDraft): DraftChange[] {
  const out: DraftChange[] = [];
  if (base.method.trim().toUpperCase() !== now.method.trim().toUpperCase()) {
    out.push({ area: 'method', action: 'changed', text: `Method: ${base.method.trim().toUpperCase()} → ${now.method.trim().toUpperCase()}` });
  }
  if (base.url.trim() !== now.url.trim()) {
    const b = urlParts(base.url), n = urlParts(now.url);
    if (hostOf(b.base) !== hostOf(n.base)) out.push({ area: 'url', action: 'changed', text: `Server: ${hostOf(b.base) || '(none)'} → ${hostOf(n.base) || '(none)'}` });
    if (shortUrl(b.base) !== shortUrl(n.base) && hostOf(b.base) === hostOf(n.base)) {
      out.push({ area: 'url', action: 'changed', text: `Path: ${clip(shortUrl(b.base))} → ${clip(shortUrl(n.base))}` });
    }
    if (b.tail !== n.tail) out.push({ area: 'url', action: 'changed', text: 'URL: text after “?” changed' });
  }
  out.push(...compareRows(base.query, now.query, 'query'), ...compareRows(base.headers, now.headers, 'header'));
  const bb = base.body ?? '', nb = now.body ?? '';
  if (bb !== nb) {
    out.push({ area: 'body', action: bb === '' ? 'added' : nb === '' ? 'removed' : 'changed',
      text: `Body: ${bb === '' ? 'added' : nb === '' ? 'removed' : 'changed'}` });
  }
  return out;
}

export interface MissingValue {
  /** Placeholder name, used to find the input. */
  name: string;
  /** Where the value is needed, e.g. "Authorization header", "token query". */
  label: string;
}

/** Plain-language location of each placeholder in a draft, in first-seen order. */
export function describePlaceholders(draft: RequestDraft): MissingValue[] {
  const where = new Map<string, string[]>();
  const add = (name: string, label: string) => { const list = where.get(name) ?? []; if (!list.includes(label)) list.push(label); where.set(name, list); };
  const scan = (text: string, label: string) => { for (const m of text.matchAll(PLACEHOLDER)) add(m[1], label); };
  scan(draft.url, 'URL path');
  for (const row of draft.query) { scan(row.name, `${row.name.replace(PLACEHOLDER, '…')} query`); scan(row.value, `${row.name.replace(PLACEHOLDER, '…') || 'unnamed'} query`); }
  for (const row of draft.headers) { scan(row.name, 'header name'); scan(row.value, `${row.name.replace(PLACEHOLDER, '…') || 'unnamed'} header`); }
  if (draft.body) scan(draft.body, 'request body');
  return [...where].map(([name, labels]) => ({
    name, label: labels.length > 1 ? `${labels[0]} (+${labels.length - 1} more place${labels.length > 2 ? 's' : ''})` : labels[0],
  }));
}
