// Single seam between the panel and the pure functions that Sol 6.2 ships in src/workspace/index.ts.
// TEMPORARY: minimal local stand-ins so the UI builds before that branch lands. At integration,
// replace the body of this file with:
//   export { draftFromDetail, validateDraft, compareResponses, toCurl, toPostmanCollection } from '../workspace/index.js';
import type {
  ComparisonResult, DraftFromDetail, DraftIssue, CompareResponses, JsonObservation, PlaceholderValues,
  RequestDraft, ToCurl, ToPostmanCollection, ValidateDraft,
} from '../workspace/types.js';
import type { Json } from '../shared/events.js';

const PLACEHOLDER = /\{\{redacted:([^}]+)\}\}/g;
const partValue = <T,>(part: { status: string; value?: T }): T | null =>
  part.status === 'captured' || part.status === 'redacted' ? (part.value as T) : null;

export const draftFromDetail: DraftFromDetail = detail => ({
  sourceEventId: detail.eventId, method: detail.method, url: partValue<string>(detail.url) ?? '',
  query: partValue<{ name: string; value: string }[]>(detail.query) ?? [],
  headers: partValue<{ name: string; value: string }[]>(detail.headers) ?? [],
  body: partValue<{ text: string }>(detail.body)?.text ?? null,
});

export const placeholderNames = (draft: RequestDraft): string[] => {
  const texts = [draft.url, draft.body ?? '', ...draft.query.flatMap(r => [r.name, r.value]), ...draft.headers.flatMap(r => [r.name, r.value])];
  return [...new Set(texts.flatMap(text => [...text.matchAll(PLACEHOLDER)].map(m => m[1])))];
};

export const validateDraft: ValidateDraft = (draft, replacements: PlaceholderValues = {}) => {
  const issues: DraftIssue[] = [];
  if (!draft.method.trim()) issues.push({ code: 'missing-method', field: 'method', message: 'Method is required.' });
  if (!draft.url.trim()) issues.push({ code: 'missing-url', field: 'url', message: 'URL is required.' });
  else { try { if (!/^https?:$/.test(new URL(draft.url.replace(PLACEHOLDER, 'x')).protocol)) throw 0; }
    catch { issues.push({ code: 'invalid-url', field: 'url', message: 'Enter an absolute http(s) URL.' }); } }
  for (const name of placeholderNames(draft)) if (!replacements[name]) {
    issues.push({ code: 'unfilled-placeholder', field: 'headers', message: `Fill in a value for ${name}.` });
  }
  return issues.length ? { valid: false, issues } : { valid: true };
};

const kindOf = (v: Json) => Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v as 'object' | 'string' | 'number' | 'boolean';
export const compareResponses: CompareResponses = (original, replay): ComparisonResult => {
  const parse = (r: typeof original): Json | undefined => {
    if ((r.body.status !== 'captured' && r.body.status !== 'redacted') || r.body.value.format !== 'json') return undefined;
    try { return JSON.parse(r.body.value.text) as Json; } catch { return undefined; }
  };
  const a = parse(original), b = parse(replay);
  const json: JsonObservation[] = [];
  const walk = (x: Json | undefined, y: Json | undefined, path: string[]) => {
    if (x === undefined) { json.push({ path, kind: 'added', replay: y }); return; }
    if (y === undefined) { json.push({ path, kind: 'removed', original: x }); return; }
    if ([x, y].some(v => typeof v === 'string' && v.startsWith('{{redacted:'))) { json.push({ path, kind: 'not-comparable' }); return; }
    if (kindOf(x) !== kindOf(y)) { json.push({ path, kind: 'type-changed', originalType: kindOf(x), replayType: kindOf(y) }); return; }
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) walk((x as Record<string, Json>)[key], (y as Record<string, Json>)[key], [...path, key]);
    } else if (x !== y) json.push({ path, kind: 'changed', original: x, replay: y });
  };
  if (a !== undefined && b !== undefined) walk(a, b, []);
  else json.push({ path: [], kind: 'not-comparable' });
  return { status: { original: original.status, replay: replay.status }, durationMs: { original: original.durationMs, replay: replay.durationMs }, json };
};

const q = (s: string) => `'${s.replace(/'/g, `'\''`)}'`;
const withQuery = (d: RequestDraft) => d.query.length
  ? d.url + (d.url.includes('?') ? '&' : '?') + d.query.map(r => `${encodeURIComponent(r.name)}=${encodeURIComponent(r.value)}`).join('&') : d.url;
export const toCurl: ToCurl = d => ['curl', '-X', d.method, q(withQuery(d)), ...d.headers.flatMap(h => ['-H', q(`${h.name}: ${h.value}`)]),
  ...(d.body ? ['--data-raw', q(d.body)] : [])].join(' ');
export const toPostmanCollection: ToPostmanCollection = (drafts, name) => JSON.stringify({
  info: { name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: drafts.map(d => ({ name: `${d.method} ${d.url}`, request: { method: d.method, url: { raw: withQuery(d) },
    header: d.headers.map(h => ({ key: h.name, value: h.value })), body: d.body ? { mode: 'raw', raw: d.body } : undefined } })),
}, null, 2);
