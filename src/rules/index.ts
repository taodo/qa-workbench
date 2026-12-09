import type { CaptureEvent, Json, NetworkEvent } from '../shared/events.js';
import type { Path, Profile, Relation, Rule } from '../profiles/index.js';
import { matches } from '../profiles/index.js';
import { fieldType } from '../normalize/index.js';

export interface Verdict {
  ruleId: string;
  verdict: 'PASS' | 'FAIL' | 'INCONCLUSIVE';
  expected: Json;
  actual: Json;
  reason: string;
  evidenceRefs: string[];
}

type Reading = { state: 'value'; value: Json } |
  { state: 'absent'; reason: string } | { state: 'unavailable'; reason: string };
const samePath = (left: Path, right: Path) => JSON.stringify(left) === JSON.stringify(right);

function read(event: NetworkEvent, path: Path): Reading {
  const body = event.body;
  if (body.status === 'unreadable') return { state: 'unavailable', reason: body.reason };
  if (!body.json) return { state: 'unavailable', reason: 'JSON field metadata unavailable' };
  if (!body.json.selectedPaths.some(selected => samePath(selected, path))) {
    return { state: 'unavailable', reason: 'Field was not captured' };
  }
  let value = body.fields;
  for (const key of path) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) ||
        !Object.hasOwn(value, key)) return { state: 'absent', reason: 'Field absent from readable JSON' };
    value = value[key];
  }
  if (value === '[REDACTED]') return { state: 'unavailable', reason: 'Field value was redacted' };
  return { state: 'value', value };
}

function scalar(value: Json): value is boolean | number | string {
  return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string';
}

function compare(relation: Relation, left: Json, right: Json): boolean | null {
  if (relation === 'eq') return left === right;
  if (relation === 'ne') return left !== right;
  if (typeof left !== 'number' || typeof right !== 'number') return null;
  switch (relation) {
    case 'lt': return left < right;
    case 'lte': return left <= right;
    case 'gt': return left > right;
    case 'gte': return left >= right;
  }
}

function evaluate(event: NetworkEvent, rule: Rule, related: CaptureEvent[]): Verdict {
  const result = (verdict: Verdict['verdict'], expected: Json, actual: Json,
    reason: string, counterparts: string[] = []): Verdict => ({
      ruleId: rule.id, verdict, expected, actual, reason, evidenceRefs: [event.id, ...counterparts],
    });
  if (rule.kind === 'status') {
    if (event.status === null) return result('INCONCLUSIVE', rule.values, null, 'No HTTP status observed');
    const pass = rule.values.includes(event.status);
    return result(pass ? 'PASS' : 'FAIL', rule.values, event.status, pass ? 'Status matched' : 'Unexpected status');
  }
  if (rule.kind === 'duration') {
    const pass = event.durationMs <= rule.maxMs;
    return result(pass ? 'PASS' : 'FAIL', rule.maxMs, event.durationMs,
      pass ? 'Duration within limit' : 'Duration exceeded limit');
  }
  if (rule.kind === 'required' || rule.kind === 'type') {
    const reading = read(event, rule.path);
    const expected = rule.kind === 'required' ? 'present' : rule.type;
    if (reading.state === 'unavailable') return result('INCONCLUSIVE', expected, null, reading.reason);
    if (reading.state === 'absent') return result('FAIL', expected, 'absent', reading.reason);
    const actual = fieldType(reading.value);
    const pass = rule.kind === 'required' || actual === rule.type;
    return result(pass ? 'PASS' : 'FAIL', expected, actual, pass ? 'Field matched' : 'Unexpected field type');
  }

  const link = read(event, rule.link);
  if (link.state !== 'value' || !scalar(link.value)) {
    return result('INCONCLUSIVE', rule.relation, null, 'Link field unavailable or not a scalar');
  }
  const candidates = new Map<string, NetworkEvent>();
  for (const relatedEvent of related) {
    if (relatedEvent.kind !== 'network' || relatedEvent.id === event.id ||
        relatedEvent.sessionId !== event.sessionId || !matches(rule.counterpart, relatedEvent)) continue;
    const otherLink = read(relatedEvent, rule.counterpartLink);
    if (otherLink.state === 'value' && otherLink.value === link.value) candidates.set(relatedEvent.id, relatedEvent);
  }
  const refs = [...candidates.keys()];
  if (refs.length !== 1) return result('INCONCLUSIVE', rule.relation, refs.length,
    refs.length === 0 ? 'No matching counterpart' : 'Multiple matching counterparts', refs);
  const counterpart = candidates.get(refs[0])!;
  const earliest = Math.min(event.timestamp, counterpart.timestamp);
  const latest = Math.max(event.timestamp, counterpart.timestamp);
  if (related.some(other => other.kind === 'capture-status' && other.status === 'interrupted' &&
      other.sessionId === event.sessionId && other.timestamp >= earliest && other.timestamp <= latest)) {
    return result('INCONCLUSIVE', rule.relation, null, 'Capture interrupted between requests', refs);
  }
  const left = read(event, rule.value);
  const right = read(counterpart, rule.counterpartValue);
  if (left.state === 'unavailable' || right.state === 'unavailable') {
    return result('INCONCLUSIVE', rule.relation, null, 'Comparison value was not captured', refs);
  }
  if (left.state === 'absent' || right.state === 'absent') {
    return result('FAIL', 'both comparison fields present',
      { request: left.state, counterpart: right.state }, 'Comparison field absent from readable JSON', refs);
  }
  if ((!scalar(left.value) && left.value !== null) || (!scalar(right.value) && right.value !== null)) {
    return result('FAIL', 'scalar comparison values',
      { request: fieldType(left.value), counterpart: fieldType(right.value) },
      'Comparison requires scalar values', refs);
  }
  const pass = compare(rule.relation, left.value, right.value);
  const expected = { relation: rule.relation, value: right.value };
  if (pass === null) return result('FAIL', expected, left.value, 'Numeric comparison requires two numbers', refs);
  return result(pass ? 'PASS' : 'FAIL', expected, left.value,
    pass ? 'Values matched the relation' : 'Values violated the relation', refs);
}

export function evaluateRequest(event: NetworkEvent, profile: Profile, related: CaptureEvent[]): Verdict[] | null {
  if (!matches(profile.matcher, event)) return null;
  return profile.rules.map(rule => evaluate(event, rule, related));
}

export function evaluateSession(events: CaptureEvent[], profile: Profile) {
  const seen = new Map<string, NetworkEvent>();
  let skipped = 0;
  for (const event of events) {
    if (event.kind === 'network') {
      const key = JSON.stringify([event.sessionId, event.id]);
      if (!seen.has(key)) seen.set(key, event);
    }
  }
  const checked: { event: NetworkEvent; verdicts: Verdict[] }[] = [];
  for (const event of seen.values()) {
    const verdicts = evaluateRequest(event, profile, events);
    if (verdicts === null) skipped++;
    else checked.push({ event, verdicts });
  }
  return { checked, skipped };
}
