import type { Json } from './events.js';

export const sensitiveKey = /token|pass(?:word|wd)|secret|session|auth|cookie|api[\s_-]*key|credential/i;
export const privateValue = /(?:\b(?:bearer|basic)\s+\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+\b)/i;
const privateValueAll = new RegExp(privateValue.source, 'gi');
const jwt = /\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g;
const assignment = /\b(token|secret|passw(?:or)?d|passwd|session(?:[\s_-]?id)?|auth(?:orization)?|api[\s_-]*key|cookie|credential)s?(\s*(?:[:=]|\bis\b)\s*)(["']?)([^\s"',;)]+)/gi;
const opaque = /\b(?=[A-Za-z0-9+_=-]{16,}\b)(?=[A-Za-z_=+-]*\d)[A-Za-z0-9+_=-]{16,}\b/g;
export const REDACTED = '[REDACTED]';

/**
 * Masks credential-shaped text. `free` is for text typed by the QA: it also masks `name = value`
 * pairs and long digit-bearing tokens. `report` is the final defensive pass over the whole
 * Markdown: only JWTs, bearer/basic credentials and emails, because the report's own labels
 * ("Session:") and request ids would otherwise be hit.
 */
export function redactText(text: string, mode: 'free' | 'report' = 'free'): string {
  let result = text.replace(jwt, REDACTED).replace(privateValueAll, REDACTED);
  if (mode === 'report') return result;
  result = result.replace(assignment, (_all, name: string, sep: string, quote: string) => `${name}${sep}${quote}${REDACTED}`);
  return result.replace(opaque, REDACTED);
}

/** Masks sensitive keys and credential-shaped strings inside an already filtered JSON value. */
export function maskJson(value: Json): Json {
  return maskJsonValues(value, text => redactText(text, 'report'), name => name,
    name => sensitiveKey.test(name), () => REDACTED);
}

/** Choose the marker and key policy for a particular evidence format. */
export function maskJsonValues(value: Json, maskString: (text: string, name: string) => string,
  maskKey: (name: string) => string, sensitive: (name: string) => boolean, marker: (name: string) => string,
  name = 'body', maskScalar: (item: null | boolean | number, name: string) => Json = item => item): Json {
  if (Array.isArray(value)) return value.map((item, index) =>
    maskJsonValues(item, maskString, maskKey, sensitive, marker, name + '-' + index, maskScalar));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      const safeKey = maskKey(key);
      return [safeKey, sensitive(key) ? marker(safeKey) :
        maskJsonValues(item, maskString, maskKey, sensitive, marker, safeKey, maskScalar)];
    }));
  }
  return typeof value === 'string' ? maskString(value, name) : maskScalar(value, name);
}
