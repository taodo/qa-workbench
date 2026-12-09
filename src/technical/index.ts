import { isJsonMime, isStaticResource } from '../normalize/index.js';
import type { CaptureEvent, NetworkEvent, UnreadableBodyReason } from '../shared/events.js';

export type BodyCategory = 'json' | 'text' | 'unsupported-type' | 'empty' | 'capture-limit' | 'retrieval-failed';

export interface BodyAvailability {
  category: BodyCategory;
  reason: string;
}

const unreadable: Record<UnreadableBodyReason, BodyAvailability> = {
  'unsupported-mime': { category: 'unsupported-type', reason: 'Response type is not captured.' },
  'empty': { category: 'empty', reason: 'Response has no body.' },
  'redirect': { category: 'capture-limit', reason: 'Redirect hop body is not available.' },
  'body-evicted': { category: 'capture-limit', reason: 'Browser evicted the response body.' },
  'no-resource': { category: 'capture-limit', reason: 'Browser has no retained response body for this request.' },
  'cache-without-body': { category: 'capture-limit', reason: 'Browser served the response from cache without an available body.' },
  'session-interrupted': { category: 'capture-limit', reason: 'Capture ended before the response body could be read.' },
  'missing-response': { category: 'capture-limit', reason: 'Browser did not report a response.' },
  'loading-failed': { category: 'retrieval-failed', reason: 'Request did not finish loading.' },
  'invalid-json': { category: 'retrieval-failed', reason: 'Response could not be parsed as JSON.' },
  'unavailable': { category: 'retrieval-failed', reason: 'Browser did not return a response body.' },
  'retrieval-failed': { category: 'retrieval-failed', reason: 'Browser could not read the response body.' },
};

export function bodyAvailability(event: NetworkEvent): BodyAvailability {
  if (event.body.status === 'read') {
    const legacyJson = event.version === 1 && (event.body.fields !== null || isJsonMime(event.mimeType));
    return event.body.json || legacyJson
      ? { category: 'json', reason: 'JSON response was read.' }
      : { category: 'text', reason: 'Text response was read without retaining the text.' };
  }
  if (event.body.reason === 'loading-failed' && event.failure?.errorText) {
    return { category: 'retrieval-failed', reason: event.failure.errorText };
  }
  if (event.body.reason === 'retrieval-failed' && event.body.detail) {
    return { category: 'retrieval-failed', reason: event.body.detail };
  }
  // Older captures could report these statuses as missing-response or unsupported-mime.
  if (event.version < 3 && (event.status === 204 || event.status === 304)) {
    return { ...unreadable.empty };
  }
  return { ...unreadable[event.body.reason] };
}

export interface RequestClassification {
  resourceType: string | null;
  isFetchXhr: boolean;
  isJson: boolean;
  isStatic: boolean;
  isLikelyTracking: boolean;
  trackingReason: string | null;
  isThirdParty: boolean;
}

const trackingPath = /(?:^|[^a-z0-9])(collect|track(?:ing)?|pixel|beacon|analytics|telemetry)(?=$|[^a-z0-9])/i;

function parsedHost(host: string): URL | null {
  try { return new URL('http://' + host.trim()); } catch { return null; }
}

export function classifyRequest(
  event: NetworkEvent, { tabHost, ignoredHosts = [] }: { tabHost: string; ignoredHosts?: readonly string[] },
): RequestClassification {
  const resourceType = event.resourceType ?? null;
  const host = parsedHost(event.host);
  const tab = parsedHost(tabHost);
  // Compare hostnames for third-party traffic. QA exclusions can optionally name a port.
  const isThirdParty = !!host && !!tab && host.hostname !== tab.hostname;
  const ignored = !!host && ignoredHosts.some(entry => {
    const configured = parsedHost(entry);
    return configured?.hostname === host.hostname && (!configured.port || configured.port === host.port);
  });
  const token = event.route.match(trackingPath)?.[1];
  let trackingReason: string | null = null;
  if (ignored) trackingReason = 'Host is on the QA ignore list.';
  else if (resourceType === 'Ping') trackingReason = 'Browser reported a ping or beacon.';
  else if (event.isOnePixelGif) trackingReason = 'Response is a 1×1 GIF.';
  else if (token && isThirdParty) trackingReason = 'Third-party path contains the tracking term “' + token + '”.';
  return {
    resourceType, isFetchXhr: resourceType === 'Fetch' || resourceType === 'XHR',
    isJson: bodyAvailability(event).category === 'json' || isJsonMime(event.mimeType),
    isStatic: isStaticResource(event.resourceType, event.mimeType),
    isLikelyTracking: trackingReason !== null, trackingReason, isThirdParty,
  };
}

export type TechnicalFindingKind =
  'http-4xx' | 'http-5xx' | 'network-failure' | 'console-error' | 'uncaught-exception';

export interface TechnicalFinding {
  id: string;
  source: 'technical';
  kind: TechnicalFindingKind;
  eventId: string;
  timestamp: number;
  title: string;
  detail: string;
  evidenceRefs: [string];
}

type FindingDescription = Pick<TechnicalFinding, 'kind' | 'title' | 'detail'>;

function describe(event: Exclude<CaptureEvent, { kind: 'capture-status' }>): FindingDescription | null {
  if (event.kind === 'network') {
    const request = event.method + ' ' + event.host + event.route;
    if (event.failure && !event.failure.canceled) {
      const failure = [event.failure.errorText, event.failure.blockedReason].filter(Boolean).join(' · ');
      return { kind: 'network-failure', title: 'Network failure', detail: request + ' · ' + failure };
    }
    if (event.failure?.canceled || event.status === null || event.status < 400 || event.status >= 600) return null;
    return {
      kind: event.status < 500 ? 'http-4xx' : 'http-5xx', title: 'HTTP ' + event.status, detail: request,
    };
  }
  const detail = event.messages.join(' ').trim();
  if (event.source === 'exceptionThrown') {
    return { kind: 'uncaught-exception', title: 'Uncaught exception', detail: detail || 'The page reported an uncaught exception.' };
  }
  if (event.level === 'error') {
    return { kind: 'console-error', title: 'Console error', detail: detail || 'The page logged a console error.' };
  }
  return null;
}

export function technicalFindings(events: readonly CaptureEvent[]): TechnicalFinding[] {
  const seen = new Set<string>();
  const findings: TechnicalFinding[] = [];
  for (const event of events) {
    if (event.kind === 'capture-status') continue;
    const eventId = event.kind === 'network' ? event.id : event.id ?? JSON.stringify([
      event.sessionId, event.targetId, event.frameId, event.timestamp, event.source, event.level,
    ]);
    if (seen.has(eventId)) continue;
    seen.add(eventId);
    const description = describe(event);
    if (description) findings.push({
      ...description, id: description.kind + ':' + eventId, source: 'technical', eventId,
      timestamp: event.timestamp, evidenceRefs: [eventId],
    });
  }
  return findings;
}
