// Pure plain-language summary of "original vs re-sent" response (M5-UX2). Built only from data the panel already has:
// the compareResponses() result plus the two response bodies. Observations, not a verdict. Generic for any JSON API.
import type { Json } from '../shared/events.js';
import type { ComparisonResult, ResponseDetail } from '../workspace/types.js';

export interface SummaryLine { label: string; text: string }
/** `lines[0]` is always the HTTP status; the rest are body lines, at most SUMMARY_LINE_CAP of them. */
export interface ResponseSummary { lines: SummaryLine[]; hidden: number }

export const SUMMARY_LINE_CAP = 6;
const VALUE_MAX = 40;
const KEYS_SHOWN = 4;

const show = (value: Json | undefined): string => {
  if (value === undefined) return '—';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > VALUE_MAX ? text.slice(0, VALUE_MAX - 1) + '…' : text;
};
const isObject = (value: unknown): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);
const typeName = (value: Json | undefined) => value === undefined ? 'missing' : value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const quote = (key: string) => `“${key.length > 24 ? key.slice(0, 23) + '…' : key}”`;
const label = (path: string[]) => path.length ? path.join('.') : 'Response body';

/** Body as a parsed JSON value, or undefined when it is missing, masked as a whole, or not JSON. */
export function parsedBody(response: ResponseDetail): Json | undefined {
  const part = response.body;
  if (part.status !== 'captured' && part.status !== 'redacted') return undefined;
  try { return JSON.parse(part.value.text) as Json; } catch { return undefined; }
}

const at = (root: Json | undefined, path: string[]): Json | undefined => {
  let node: Json | undefined = root;
  for (const step of path) {
    if (Array.isArray(node)) node = node[Number(step)];
    else if (isObject(node)) node = node[step];
    else return undefined;
  }
  return node;
};

type Entry =
  | { kind: 'line'; path: string[]; text: string }
  | { kind: 'array'; path: string[]; indexes: Set<string> }
  | { kind: 'keys'; path: string[]; which: 'added' | 'removed'; keys: string[] };

export function summarizeResponses(comparison: ComparisonResult, original: ResponseDetail, replay: ResponseDetail): ResponseSummary {
  const a = parsedBody(original), b = parsedBody(replay);
  const entries: Entry[] = [];
  const find = <T extends Entry>(kind: T['kind'], path: string[], which?: string) =>
    entries.find((e): e is T => e.kind === kind && e.path.join('\u0000') === path.join('\u0000') && (!which || (e as { which?: string }).which === which));

  for (const o of comparison.json) {
    // An observation inside an array collapses into one line for the outermost array (shortest array ancestor wins).
    let arrayDepth = -1;
    for (let i = 0; i < o.path.length && arrayDepth < 0; i++) {
      const prefix = o.path.slice(0, i);
      if (Array.isArray(at(a, prefix)) || Array.isArray(at(b, prefix))) arrayDepth = i;
    }
    if (arrayDepth >= 0) {
      const path = o.path.slice(0, arrayDepth);
      const entry = find<Extract<Entry, { kind: 'array' }>>('array', path) ?? (() => { const e: Entry = { kind: 'array', path, indexes: new Set() }; entries.push(e); return e; })();
      entry.indexes.add(o.path[arrayDepth]);
      continue;
    }
    switch (o.kind) {
      case 'changed': entries.push({ kind: 'line', path: o.path, text: `${show(o.original)} → ${show(o.replay)}` }); break;
      case 'type-changed': entries.push({ kind: 'line', path: o.path, text: `type ${o.originalType ?? typeName(o.original)} → ${o.replayType ?? typeName(o.replay)}` }); break;
      case 'not-comparable': entries.push({ kind: 'line', path: o.path, text: 'masked or unavailable on one side, not compared' }); break;
      case 'added': case 'removed': {
        if (!o.path.length) { entries.push({ kind: 'line', path: [], text: o.kind === 'added' ? 'only in the re-sent response' : 'only in the original response' }); break; }
        const parent = o.path.slice(0, -1);
        const group = find<Extract<Entry, { kind: 'keys' }>>('keys', parent, o.kind) ?? (() => { const e: Entry = { kind: 'keys', path: parent, which: o.kind, keys: [] }; entries.push(e); return e; })();
        group.keys.push(o.path[o.path.length - 1]);
      }
    }
  }

  const body: SummaryLine[] = entries.map(e => {
    if (e.kind === 'line') return { label: label(e.path), text: e.text };
    if (e.kind === 'keys') {
      const parent = at(e.which === 'added' ? b : a, e.path);
      const noun = isObject(parent) ? (e.keys.length === 1 ? 'key' : 'keys') : (e.keys.length === 1 ? 'entry' : 'entries');
      const shown = e.keys.slice(0, KEYS_SHOWN).map(quote).join(', ') + (e.keys.length > KEYS_SHOWN ? ` +${e.keys.length - KEYS_SHOWN} more` : '');
      return { label: label(e.path), text: `${e.which} ${noun}: ${shown}` };
    }
    const x = at(a, e.path), y = at(b, e.path);
    if (!Array.isArray(x) || !Array.isArray(y)) return { label: label(e.path), text: `${typeName(x)} → ${typeName(y)}` };
    return { label: label(e.path), text: x.length !== y.length ? `${x.length} → ${y.length} elements`
      : `${plural(x.length, 'element')}, same count; ${e.indexes.size} of them differ` };
  });
  if (!body.length) {
    body.push({ label: 'Response body', text: a === undefined || b === undefined ? 'no readable JSON on one side, nothing to compare' : 'no differences observed' });
  }

  const so = comparison.status.original, sr = comparison.status.replay;
  const code = (n: number | null) => n === null ? 'no response' : String(n);
  const status: SummaryLine = { label: 'HTTP status', text: `${code(so)} → ${code(sr)} (${so === sr ? 'same' : 'changed'})` };
  return { lines: [status, ...body.slice(0, SUMMARY_LINE_CAP)], hidden: Math.max(0, body.length - SUMMARY_LINE_CAP) };
}
