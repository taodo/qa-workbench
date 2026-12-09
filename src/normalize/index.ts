import type { Json, ResponseBody } from '../shared/events.js';

const sensitiveKey = /token|pass(?:word|wd)|secret|session|auth|cookie|api[\s_-]*key|credential/i;
const privateValue = /(?:\b(?:bearer|basic)\s+\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+\b)/i;

export function project(value: Json, paths: string[][]): Json {
  if (Array.isArray(value)) return value.map(item => project(item, paths));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
      const selected = paths.filter(path => path[0] === key);
      if (!selected.length) return [];
      return [[key, sensitiveKey.test(key) ? '[REDACTED]' :
        project(item, selected.map(path => path.slice(1)))]];
    }));
  }
  if (!paths.some(path => path.length === 0)) return null;
  return typeof value === 'string' && privateValue.test(value) ? '[REDACTED]' : value;
}

const sensitiveSegment = /^(?:access[-_]?token|refresh[-_]?token|token|secret|password|passwd|session(?:[-_]?id)?|auth(?:orization)?|(?:api[-_]?)?key|credential|reset|bearer|basic)$/i;
const jwtSegment = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const opaqueSegment = /^(?!\d+$)[A-Za-z0-9+_=-]{20,}$/;

function redactPath(pathname: string): string {
  let afterSensitiveName = false;
  return pathname.split('/').map(segment => {
    if (!segment) return segment;

    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      afterSensitiveName = false;
      return ':redacted';
    }

    // Mask credential-shaped segments and values after sensitive names, preserving ordinary slugs and numeric IDs.
    const redact = afterSensitiveName || privateValue.test(decoded) || jwtSegment.test(decoded) ||
      opaqueSegment.test(decoded) || /[/\\]/.test(decoded);
    afterSensitiveName = sensitiveSegment.test(decoded);
    return redact ? ':redacted' : segment;
  }).join('/');
}

export function requestRoute(rawUrl: string) {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  return { host: url.host, route: redactPath(url.pathname) };
}

export function isReadable(mime: string | null): boolean {
  return mime !== null && (/^(application\/json|[^/]+\/[^;]+\+json)$/i.test(mime) ||
    mime.startsWith('text/'));
}

export function normalizeBody(raw: string, mime: string, fields: string[][]): ResponseBody {
  try {
    return { status: 'read', fields: project(JSON.parse(raw) as Json, fields) };
  } catch {
    return mime.includes('json')
      ? { status: 'unreadable', reason: 'invalid-json' }
      : { status: 'read', fields: null };
  }
}
