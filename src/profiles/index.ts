import type { FieldType } from '../shared/events.js';
import { requestRoute } from '../normalize/index.js';

export interface Matcher { host: string; method: string; route: string }
export type Path = string[];
export type Relation = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
export type Rule = { id: string } & (
  | { kind: 'status'; values: number[] }
  | { kind: 'duration'; maxMs: number }
  | { kind: 'required'; path: Path }
  | { kind: 'type'; path: Path; type: FieldType }
  | { kind: 'compare'; counterpart: Matcher; link: Path; counterpartLink: Path;
      value: Path; counterpartValue: Path; relation: Relation }
);
export interface Profile { id: string; name: string; matcher: Matcher; fields: Path[]; rules: Rule[] }

const parameter = /^:[A-Za-z_][A-Za-z0-9_-]*$/;

export function makeMatcher(host: string, method: string, route: string): Matcher {
  if (!host || /[/?#@\s]/.test(host) || !/^[A-Za-z]+$/.test(method) ||
      !route.startsWith('/') || /[?#\s]/.test(route)) {
    throw new Error('Enter a host, HTTP method, and path beginning with /.');
  }
  const normalized = requestRoute('https://' + host + route);
  if (!normalized) throw new Error('Invalid host or route.');
  // Match the normalized route. A named parameter can consume any nonempty segment, including redacted values.
  const segments = route.split('/');
  return { host: normalized.host, method: method.toUpperCase(), route: normalized.route.split('/')
    .map((segment, index) => parameter.test(segments[index]) ? segments[index] : segment).join('/') };
}

export function matches(matcher: Matcher, request: Matcher): boolean {
  if (matcher.host !== request.host || matcher.method !== request.method) return false;
  const expected = matcher.route.split('/');
  const actual = request.route.split('/');
  return expected.length === actual.length && expected.every((segment, i) =>
    segment === actual[i] || (segment !== ':redacted' && parameter.test(segment) && actual[i] !== ''));
}

export function captureFields(profile: Profile): Path[] {
  const paths = [...profile.fields];
  for (const rule of profile.rules) {
    if (rule.kind === 'required' || rule.kind === 'type') paths.push(rule.path);
    if (rule.kind === 'compare') paths.push(rule.link, rule.counterpartLink, rule.value, rule.counterpartValue);
  }
  return [...new Map(paths.map(path => [JSON.stringify(path), path])).values()];
}
