import { fieldType, isJsonMime } from '../normalize/index.js';
import { REDACTED, redactText } from '../shared/masking.js';
import type { Json } from '../shared/events.js';
import { encodeQueryPiece, getContentType, placeholder, placeholderPattern, sanitizeDraft } from './privacy.js';
import type { CompareResponses, DraftFromDetail, DraftIssue, JsonObservation, NameValue,
  PlaceholderValues, RequestDraft, ToCurl, ToPostmanCollection, ValidateDraft } from './types.js';

const httpToken = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/;
const forbiddenMethod = /^(?:CONNECT|TRACE|TRACK)$/i;
const forbiddenHeader = /^(?:accept-charset|accept-encoding|access-control-request-(?:headers|method)|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via|proxy-.*|sec-.*)$/i;
const overrideHeader = /^x-http-method(?:-override)?$|^x-method-override$/i;
export const requiresConfirmation = (method: string) => !/^(?:GET|HEAD|OPTIONS)$/i.test(method);
export const isReplayableGet = ({ method, headers }: Pick<RequestDraft, 'method' | 'headers'>) =>
  method.trim().toUpperCase() === 'GET' && headers.every(({ name }) => !overrideHeader.test(name.trim()));

export function requiredPlaceholderNames(draft: RequestDraft): string[] {
  const fields = [draft.url, ...draft.query.flatMap(row => [row.name, row.value]),
    ...draft.headers.flatMap(row => [row.name, row.value]), draft.body ?? ''];
  return [...new Set(fields.flatMap(field => [...field.matchAll(placeholderPattern)].map(match => match[1])))];
}

export function placeholderValue(replacements: PlaceholderValues, name: string): string | undefined {
  const value = Object.hasOwn(replacements, name) ? replacements[name] : undefined;
  if (typeof value === 'string' && value.trim() && value.replace(placeholderPattern, '') === value) return value;
}

export const draftFromDetail: DraftFromDetail = detail => ({
  sourceEventId: detail.eventId, method: detail.method,
  url: 'value' in detail.url ? detail.url.value.split('/').map((segment, index) =>
    segment === ':redacted' ? placeholder('path-' + (index - 2)) : segment).join('/') : '',
  query: 'value' in detail.query ? detail.query.value.map(row => ({ ...row })) : [],
  headers: 'value' in detail.headers ? detail.headers.value.filter(row => !forbiddenHeader.test(row.name)).map(row => ({ ...row })) : [],
  body: 'value' in detail.body ? detail.body.value.text : null,
});

export function httpUrl(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS URLs are supported.');
  if (!/^https?:\/\/[^/?#\\]+/i.test(value)) throw new TypeError('Missing hostname');
  if (url.username || url.password) throw new Error('Remove credentials embedded in the URL.');
  return url;
}

interface ResolvedDraft { method: string; url: URL; headers: NameValue[]; body: string | null }

export function resolveDraft(draft: RequestDraft, replacements: PlaceholderValues = {}):
  { issues: DraftIssue[] } | { request: ResolvedDraft; usedValues: string[] } {
  const issues: DraftIssue[] = [];
  const usedValues = new Set<string>();
  const missing = new Set<string>();
  const substitute = (input: string, field: DraftIssue['field'], encode = (value: string) => value) =>
    input.replace(placeholderPattern, (marker, name: string) => {
      const value = placeholderValue(replacements, name);
      if (value !== undefined) {
        usedValues.add(value);
        return encode(value);
      }
      const key = field + ':' + name;
      if (!missing.has(key)) {
        issues.push({ code: 'unfilled-placeholder', field, message: 'Fill the redacted value for ' + name + '.' });
        missing.add(key);
      }
      return marker;
    });

  const method = draft.method.trim();
  if (!method) issues.push({ code: 'missing-method', field: 'method', message: 'Enter an HTTP method.' });
  else if (!httpToken.test(method) || forbiddenMethod.test(method)) {
    issues.push({ code: 'invalid-method', field: 'method', message: 'Enter a method permitted by browser Fetch.' });
  }

  let url: URL | undefined;
  if (!draft.url.trim()) {
    issues.push({ code: 'missing-url', field: 'url', message: 'Enter an absolute HTTP(S) URL.' });
  } else {
    try {
      // Replacement values are allowed in the path and query, outside the authority.
      const authority = /^[^:]+:\/\/([^/?#\\]*)/.exec(draft.url.trim())?.[1] ?? '';
      if (authority.replace(placeholderPattern, '') !== authority) {
        throw new Error('Enter an explicit hostname and port.');
      }
      url = httpUrl(substitute(draft.url.trim(), 'url', encodeURIComponent));
      url.hash = '';
    } catch (error) {
      const unsupported = error instanceof Error && error.message.startsWith('Only HTTP');
      const message = error instanceof TypeError ? 'Enter a valid absolute HTTP(S) URL.' : (error as Error).message;
      issues.push({ code: unsupported ? 'unsupported-url' : 'invalid-url', field: 'url', message });
    }
  }
  const query = draft.query.map(row => ({ name: substitute(row.name, 'query'), value: substitute(row.value, 'query') }));
  if (url) for (const { name, value } of query) url.searchParams.append(name, value);

  const headers = draft.headers.map(row => {
    const name = substitute(row.name.trim(), 'headers');
    const value = substitute(row.value, 'headers');
    if (forbiddenHeader.test(name) || (overrideHeader.test(name) &&
      value.split(',').some(part => forbiddenMethod.test(part.trim())))) {
      issues.push({ code: 'forbidden-header', field: 'headers',
        message: 'The browser controls this header. Remove it before sending: ' + row.name.trim() + '.' });
    } else if (/[\x00-\x08\x0a-\x1f\x7f]|[^\x00-\xff]/.test(value) ||
      (!httpToken.test(name) && name.replace(placeholderPattern, '') === name)) {
      issues.push({ code: 'invalid-header', field: 'headers', message: 'Enter a valid HTTP header name and value.' });
    }
    return { name, value };
  });

  let body = draft.body;
  if (body !== null) {
    if (/^(?:GET|HEAD)$/i.test(method)) {
      issues.push({ code: 'body-not-allowed', field: 'body', message: 'Remove the body from this GET or HEAD request.' });
    }
    const contentType = getContentType(headers);
    if (isJsonMime(contentType)) {
      // JSON string content is escaped before interpolation, leaving the template's formatting intact.
      body = substitute(body, 'body', value => JSON.stringify(value).slice(1, -1));
      try { JSON.parse(body); } catch {
        issues.push({ code: 'invalid-json', field: 'body', message: 'Fix the malformed JSON request body.' });
      }
    } else {
      body = substitute(body, 'body', /^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)
        ? encodeURIComponent : undefined);
    }
  }
  if (!url || issues.length) return { issues };
  return { request: { url, method, headers, body }, usedValues: [...usedValues] };
}

export const validateDraft: ValidateDraft = (draft, replacements) => {
  const resolved = resolveDraft(draft, replacements);
  return 'issues' in resolved ? { valid: false, issues: resolved.issues } : { valid: true };
};

function masked(value: Json): boolean {
  return typeof value === 'string' && (value.includes(REDACTED) || value.replace(placeholderPattern, '') !== value);
}

function containsMask(value: Json): boolean {
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([key, item]) => masked(key) || containsMask(item));
  }
  return masked(value);
}

function jsonDiff(original: Json | undefined, replay: Json | undefined, path: string[], out: JsonObservation[]) {
  if ((original !== undefined && masked(original)) || (replay !== undefined && masked(replay)) ||
    path.some(masked)) {
    out.push({ path, kind: 'not-comparable' });
    return;
  }
  if (original === undefined || replay === undefined) {
    const value = original ?? replay;
    if (value !== undefined && containsMask(value)) out.push({ path, kind: 'not-comparable' });
    else out.push({ path, kind: original === undefined ? 'added' : 'removed', original, replay });
    return;
  }
  const originalType = fieldType(original);
  const replayType = fieldType(replay);
  if (originalType !== replayType) {
    if (containsMask(original) || containsMask(replay)) out.push({ path, kind: 'not-comparable' });
    else out.push({ path, kind: 'type-changed', originalType, replayType });
    return;
  }
  if (original !== null && replay !== null && typeof original === 'object' && typeof replay === 'object') {
    const left = Object.fromEntries(Object.entries(original));
    const right = Object.fromEntries(Object.entries(replay));
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      jsonDiff(Object.hasOwn(left, key) ? left[key] : undefined,
        Object.hasOwn(right, key) ? right[key] : undefined, [...path, key], out);
    }
  } else if (original !== replay) out.push({ path, kind: 'changed', original, replay });
}

export const compareResponses: CompareResponses = (original, replay) => {
  const a = original.body;
  const b = replay.body;
  const json: JsonObservation[] = [];
  try {
    if (!('value' in a && 'value' in b) || a.truncated || b.truncated ||
      a.value.format !== 'json' || b.value.format !== 'json') throw new Error('Body unavailable');
    jsonDiff(JSON.parse(a.value.text), JSON.parse(b.value.text), [], json);
  } catch {
    json.splice(0, json.length, { path: [], kind: 'not-comparable' });
  }
  return {
    status: { original: original.status, replay: replay.status },
    durationMs: { original: original.durationMs, replay: replay.durationMs }, json,
  };
};

const shellLiteral = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
const variableName = (name: string) => name.replace(/[^a-z0-9]+/gi, '_');

function shellArgument(value: string): string {
  const pieces: string[] = [];
  let offset = 0;
  for (const match of value.matchAll(placeholderPattern)) {
    if (match.index > offset) pieces.push(shellLiteral(value.slice(offset, match.index)));
    pieces.push('"$QAW_REDACTED_' + variableName(match[1]).toUpperCase() + '"');
    offset = match.index + match[0].length;
  }
  if (offset < value.length || !pieces.length) pieces.push(shellLiteral(value.slice(offset)));
  return pieces.join('');
}

export const toCurl: ToCurl = input => {
  const draft = sanitizeDraft(input);
  const args = ['curl', '--globoff', '--request', shellArgument(draft.method), '--url', shellArgument(draft.url)];
  for (const { name, value } of draft.query) args.push('--url-query', shellArgument(encodeQueryPiece(name) + '=' + value));
  for (const { name, value } of draft.headers) {
    args.push('--header', shellArgument(value ? name + ': ' + value : name + ';'));
  }
  if (draft.body !== null) args.push('--data-raw', shellArgument(draft.body));
  return args.join(' ');
};

export const toPostmanCollection: ToPostmanCollection = (drafts, name) => {
  const variables = new Map<string, string>();
  const replace = (text: string) => text.replace(placeholderPattern, (_marker, key: string) => {
    const used = variables.get(key);
    if (used) return '{{' + used + '}}';
    const base = 'redacted_' + variableName(key);
    let variable = base;
    for (let suffix = 2; [...variables.values()].includes(variable); suffix++) variable = base + '_' + suffix;
    variables.set(key, variable);
    return '{{' + variable + '}}';
  });
  const queryPiece = (value: string) => replace(encodeQueryPiece(value));
  const item = drafts.map((input, index) => {
    const draft = sanitizeDraft(input);
    const query = draft.query.map(({ name, value }) => queryPiece(name) + '=' + queryPiece(value)).join('&');
    const url = replace(draft.url) + (query ? '?' + query : '');
    return { name: 'Request ' + (index + 1), request: {
      method: draft.method, url, header: draft.headers.map(({ name, value }) => ({ key: replace(name), value: replace(value) })),
      ...(draft.body === null ? {} : { body: { mode: 'raw', raw: replace(draft.body) } }),
    } };
  });
  return JSON.stringify({
    info: { name: name ? redactText(name) : 'API Workspace',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item, variable: [...variables.values()].map(key => ({ key, value: '', type: 'string' })),
  }, null, 2);
};
