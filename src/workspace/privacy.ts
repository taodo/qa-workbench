import { isJsonMime, mediaType, redactPath } from '../normalize/index.js';
import type { Json } from '../shared/events.js';
import { maskJsonValues, REDACTED, redactText, sensitiveKey } from '../shared/masking.js';
import type { CapturedBody, DetailPart, NameValue, RequestDraft } from './types.js';

export const BODY_LIMIT_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const sensitiveHeader = /token|secret|session|auth|key|csrf|xsrf|pass(?:word|wd)|signature|cookie|credential/i;
const sensitiveField = /(?:^|[-_])key(?:$|[-_])|csrf|xsrf|signature/i;
export const placeholderPattern = /\{\{redacted:([A-Za-z0-9_.~-]+)\}\}/g;

export function placeholder(name: string): string {
  const label = name.toLowerCase().replace(/[^a-z0-9_.~-]+/g, '-').slice(0, 80);
  return '{{redacted:' + (label || 'value') + '}}';
}

export function unavailable<T>(reason: string, truncated = false): DetailPart<T> {
  return { status: 'unavailable', reason, truncated };
}

function present<T>(value: T, redacted: boolean): DetailPart<T> {
  return { status: redacted ? 'redacted' : 'captured', value, truncated: false };
}

const isSensitiveField = (name: string) => sensitiveKey.test(name) || sensitiveField.test(name);
const wholePlaceholder = /^\{\{redacted:[A-Za-z0-9_.~-]+\}\}$/;
const encodedPlaceholder = /(?:%7B|\{){2}redacted(?::|%3A)([A-Za-z0-9_.~-]+)(?:%7D|\}){2}/gi;

export const templatePieces = (text: string) => text.split(/(\{\{redacted:[A-Za-z0-9_.~-]+\}\})/g);
export const encodeQueryPiece = (value: string) => templatePieces(value).map((piece, i) =>
  i % 2 ? piece : encodeURIComponent(piece)).join('');

function maskText(text: string, name: string): string {
  // Keep existing template variables intact, including when resaving an edited draft.
  return templatePieces(text).map(part => {
    if (wholePlaceholder.test(part)) return part;
    return redactText(part).replaceAll(REDACTED, placeholder(name));
  }).join('');
}

function maskValue(text: string, name: string): string {
  return maskText(text, name) === text ? text : placeholder(name);
}

export function scrubEchoes(values: Iterable<string>): (text: string) => string {
  const variants = [...new Set([...values].filter(value => value.trim()).flatMap(value =>
    [value, encodeURIComponent(value), new URLSearchParams({ value }).toString().slice(6),
      JSON.stringify(value).slice(1, -1)]))];
  if (!variants.length) return text => text;
  const pattern = new RegExp(variants.sort((a, b) => b.length - a.length)
    .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  return text => text.replace(pattern, REDACTED);
}

function maskPairs(rows: readonly NameValue[], sensitive: (name: string) => boolean,
  scrub = (text: string) => text): DetailPart<NameValue[]> {
  let redacted = false;
  const value = rows.map(({ name, value }, index) => {
    const safeName = maskValue(scrub(name), 'name-' + (index + 1));
    const safeValue = sensitive(name) && !wholePlaceholder.test(value)
      ? placeholder(safeName) : maskValue(scrub(value), safeName);
    redacted ||= safeValue !== value || safeName !== name;
    return { name: safeName, value: safeValue };
  });
  return present(value, redacted);
}

export function headerRows(headers?: Record<string, unknown>): NameValue[] {
  return Object.entries(headers ?? {}).map(([name, value]) => ({ name, value: String(value) }));
}

export const maskHeaders = (headers: readonly NameValue[], scrub?: (text: string) => string) =>
  maskPairs(headers, name => sensitiveHeader.test(name), scrub);
const maskQuery = (rows: readonly NameValue[]) => maskPairs(rows, isSensitiveField);
export const getContentType = (headers: readonly NameValue[]) =>
  headers.find(({ name }) => name.toLowerCase() === 'content-type')?.value ?? '';

const urlQuery = (url: URL): NameValue[] =>
  [...url.searchParams].map(([name, value]) => ({ name, value }));

export function captureUrl(raw: string): { url: DetailPart<string>; query: DetailPart<NameValue[]> } {
  const parsed = new URL(raw);
  const path = redactPath(parsed.pathname);
  return {
    url: present(parsed.origin + path, path !== parsed.pathname || Boolean(parsed.username || parsed.password)),
    query: maskQuery(urlQuery(parsed)),
  };
}

export function unsupportedBody(contentType: string): DetailPart<CapturedBody> {
  return { status: 'unsupported', contentType: redactText(contentType), truncated: false };
}

export function bodyFormat(contentType: string, request = false): CapturedBody['format'] | null {
  const type = mediaType(contentType);
  if (isJsonMime(type)) return 'json';
  if (request && type === 'application/x-www-form-urlencoded') return 'form';
  if (type.startsWith('text/') || (request && !type)) return 'text';
  return null;
}

export function inspectBody(raw: string, contentType: string, request = false,
  scrub = (text: string) => text): DetailPart<CapturedBody> {
  const format = bodyFormat(contentType, request);
  if (!format) return unsupportedBody(scrub(contentType));
  if (raw.length > BODY_LIMIT_BYTES || encoder.encode(raw).byteLength > BODY_LIMIT_BYTES) {
    // Partial structured values and split credentials cannot be masked reliably.
    return unavailable('Body exceeded the 64 KiB inspection limit.', true);
  }
  let text: string;
  let redacted: boolean;
  let detectedFormat = format;
  if (format === 'json' || (format === 'text' && /^\s*(?:\[|\{)/.test(raw))) {
    try {
      const value = JSON.parse(raw) as Json;
      let keyIndex = 0;
      const masked = maskJsonValues(value, (item, name) => maskValue(scrub(item), name),
        name => maskValue(scrub(name), 'body-key-' + ++keyIndex), isSensitiveField, placeholder, 'body',
        (item, name) => scrub(String(item)) === String(item) ? item : placeholder(name));
      // Reserialize even unchanged parsed objects so duplicate input keys cannot leak discarded values.
      text = JSON.stringify(masked);
      redacted = JSON.stringify(value) !== text;
      detectedFormat = 'json';
    } catch {
      if (format === 'json') return unavailable('Body could not be inspected as JSON.');
      text = maskText(scrub(raw), request ? 'body' : 'response-body');
      redacted = text !== raw;
    }
  } else if (format === 'form') {
    const rows = [...new URLSearchParams(raw)].map(([name, value]) => ({ name, value }));
    const masked = maskPairs(rows, isSensitiveField, scrub);
    redacted = masked.status === 'redacted';
    text = redacted && 'value' in masked ? masked.value.map(({ name, value }) =>
      encodeQueryPiece(name) + '=' + encodeQueryPiece(value)).join('&') : raw;
  } else {
    text = maskText(scrub(raw), request ? 'body' : 'response-body');
    redacted = text !== raw;
  }
  if (encoder.encode(text).byteLength > BODY_LIMIT_BYTES) {
    return unavailable('Masked body exceeded the 64 KiB inspection limit.', true);
  }
  return present({ format: detectedFormat, contentType: redactText(scrub(contentType)), text }, redacted);
}

export function sanitizeDraft(draft: RequestDraft): RequestDraft {
  const headers = maskHeaders(draft.headers);
  let url = draft.url;
  let extraQuery: NameValue[] = [];
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported URL');
    const redactedPath = redactPath(parsed.pathname).split('/');
    const path = parsed.pathname.split('/').map((segment, index) => {
      const withMarkers = segment.replace(encodedPlaceholder, (_match, name: string) => '{{redacted:' + name + '}}');
      if (withMarkers.replace(placeholderPattern, '') !== withMarkers) return withMarkers;
      return redactedPath[index] === ':redacted'
        ? placeholder('path-' + index) : segment;
    }).join('/');
    url = parsed.origin + path;
    extraQuery = urlQuery(parsed);
  } catch {
    // Invalid draft URLs can contain unparseable credentials or URL schemes with opaque data.
    url = '';
  }
  const query = maskQuery([...extraQuery, ...draft.query]);
  const method = draft.method.trim();
  const contentType = getContentType(draft.headers);
  const body = draft.body !== null ? inspectBody(draft.body, contentType, true) : null;
  return {
    ...(draft.sourceEventId ? { sourceEventId: draft.sourceEventId } : {}),
    method: /^[A-Za-z!#$%&'*+.^_\x60|~0-9-]+$/.test(method) ? method : '',
    url, query: 'value' in query ? query.value : [],
    headers: 'value' in headers ? headers.value : [],
    body: body === null ? null : 'value' in body ? body.value.text :
      isJsonMime(contentType) ? JSON.stringify(placeholder('body')) : placeholder('body'),
  };
}
