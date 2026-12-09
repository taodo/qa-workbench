import type { Json, NetworkEvent } from '../shared/events.js';
import type { Path, Profile, Rule } from '../profiles/index.js';
import { evaluateSession } from '../rules/index.js';
import type { Verdict } from '../rules/index.js';
import type { CaptureEvent, ConsoleEvent } from '../shared/events.js';
import { bodyAvailability } from '../technical/index.js';
import type { TechnicalFinding } from '../technical/index.js';

/**
 * Pure helpers for findings, text masking and the Markdown report. Nothing here touches the
 * DOM, the clipboard or storage. The report is assembled from a fixed whitelist of fields.
 */

// ---- Masking -------------------------------------------------------------------------------
// Mirrors the capture-side patterns in src/normalize (kept private there). A unit test checks parity.
export const sensitiveKey = /token|pass(?:word|wd)|secret|session|auth|cookie|api[\s_-]*key|credential/i;
const privateValue = /(?:\b(?:bearer|basic)\s+\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+\b)/i;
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
  if (Array.isArray(value)) return value.map(maskJson);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, sensitiveKey.test(key) ? REDACTED : maskJson(item)]));
  }
  return typeof value === 'string' ? redactText(value, 'report') : value;
}

// ---- Findings ------------------------------------------------------------------------------
export const pathLabel = (path: Path) => path.length ? path.join('.') : '(root)';

export function describeRule(rule: Rule): string {
  switch (rule.kind) {
    case 'required': return `Required ${pathLabel(rule.path)}`;
    case 'type': return `${pathLabel(rule.path)} is ${rule.type}`;
    case 'status': return `Status in ${rule.values.join(', ')}`;
    case 'duration': return `Duration at most ${rule.maxMs} ms`;
    case 'compare': return `${pathLabel(rule.value)} ${rule.relation} ${rule.counterpart.route} ${pathLabel(rule.counterpartValue)}`;
  }
}

/** Stable identity of a finding or a QA-marked request. Includes the session via the event id. */
export const subjectKey = (eventId: string, ruleId: string | null) => JSON.stringify([eventId, ruleId]);

export interface Finding {
  key: string;
  event: NetworkEvent;
  rule: Rule | undefined;
  verdict: Verdict;
  counterparts: NetworkEvent[];
}

export interface FindingSet {
  findings: Finding[];
  counts: { PASS: number; FAIL: number; INCONCLUSIVE: number };
  checked: number;
  skipped: number;
}

export function deriveFindings(events: CaptureEvent[], profile: Profile): FindingSet {
  const { checked, skipped } = evaluateSession(events, profile);
  const byId = new Map<string, NetworkEvent>();
  for (const event of events) if (event.kind === 'network') byId.set(event.id, event);
  const rules = new Map(profile.rules.map(rule => [rule.id, rule]));
  const counts = { PASS: 0, FAIL: 0, INCONCLUSIVE: 0 };
  const findings: Finding[] = [];
  for (const { event, verdicts } of checked) {
    for (const verdict of verdicts) {
      counts[verdict.verdict]++;
      if (verdict.verdict === 'PASS') continue;
      findings.push({
        key: subjectKey(event.id, verdict.ruleId), event, rule: rules.get(verdict.ruleId), verdict,
        counterparts: verdict.evidenceRefs.slice(1).flatMap(id => byId.get(id) ?? []),
      });
    }
  }
  return { findings, counts, checked: checked.length, skipped };
}

// ---- Markdown ------------------------------------------------------------------------------
const NEWLINE = String.fromCharCode(10);
const oneLine =(text: string) => text.replace(/\s+/g, ' ').trim();

/** Inline code span that survives backticks inside the value. */
export function code(value: string): string {
  const text = oneLine(value);
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length));
  const fence = '`'.repeat(longest + 1);
  return /^`|`$/.test(text) ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function fenced(info: string, body: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map(run => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${info}\n${body}\n${fence}`;
}

const json = (value: Json) => JSON.stringify(value);
const when = (timestamp: number) => new Date(timestamp).toISOString();

function fieldsBlock(event: NetworkEvent): string {
  if (event.body.status === 'unreadable') return `Response body unreadable: ${event.body.reason}`;
  if (event.body.fields === null) return 'No response fields retained.';
  // Selected fields only, rendered as text inside a code fence.
  return fenced('json', JSON.stringify(maskJson(event.body.fields), null, 2));
}

export interface ReportInput {
  sessionId: string;
  event: NetworkEvent;
  /** Absent for a QA-marked request that is not tied to a rule. */
  finding?: { verdict: Verdict; rule: Rule | undefined; counterparts: NetworkEvent[] };
  note: string | null;
  screenshotName: string | null;
}

/** Same identity technicalFindings() uses for an event: the network id, the console id, or a composite. */
export function eventKey(event: NetworkEvent | ConsoleEvent): string {
  if (event.kind === 'network') return event.id;
  return event.id ?? JSON.stringify([event.sessionId, event.targetId, event.frameId, event.timestamp, event.source, event.level]);
}

export function reportName(sessionId: string, event: NetworkEvent | ConsoleEvent, ordinal: string): string {
  const slug = (event.kind === 'network' ? event.route : 'console').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'request';
  return `qa-bug-${sessionId.slice(0, 8)}-${slug}-${ordinal}.png`;
}

export function buildReport(input: ReportInput): string {
  const { event, finding, note, screenshotName } = input;
  const lines = ['# QA bug report', ''];
  lines.push(`- **Verdict:** ${finding ? finding.verdict.verdict : 'MARKED BY QA (no rule)'}`);
  lines.push(`- **Time:** ${when(event.timestamp)}`);
  lines.push(`- **Request:** ${code(`${event.method} ${event.host}${event.route}`)}`);
  lines.push(`- **Request id:** ${code(event.id)}`);
  lines.push(`- **Status:** ${event.status ?? 'no response'} · **Duration:** ${Math.round(event.durationMs)} ms`);
  if (finding) {
    const { verdict, rule, counterparts } = finding;
    lines.push(`- **Rule:** ${rule ? oneLine(describeRule(rule)) : 'removed from profile'} (${code(verdict.ruleId)})`);
    lines.push(`- **Expected:** ${code(json(verdict.expected))}`);
    lines.push(`- **Actual:** ${code(json(verdict.actual))}`);
    lines.push(`- **Reason:** ${oneLine(verdict.reason)}`);
    for (const ref of verdict.evidenceRefs.slice(1)) {
      const other = counterparts.find(candidate => candidate.id === ref);
      lines.push(`- **Counterpart:** ${other
        ? `${code(`${other.method} ${other.host}${other.route}`)} · id ${code(other.id)} · status ${other.status ?? 'none'}`
        : `id ${code(ref)} (event not available)`}`);
    }
  }
  lines.push(`- **Session:** ${code(input.sessionId)}`);
  if (screenshotName) {
    lines.push(`- **Screenshot:** ${code(screenshotName)} (saved from QA Workbench; attach the file next to this report)`);
  }
  lines.push('', '## QA note', '');
  lines.push(note?.trim()
    ? note.trim().split(/\r?\n/).map(line => `> ${line.replace(/</g, '&lt;')}`).join('\n')
    : '_No note added._');
  lines.push('', '## Evidence (filtered, selected fields only)', '', '### Request fields', '', fieldsBlock(event));
  for (const other of finding?.counterparts ?? []) {
    lines.push('', `### Counterpart fields (${code(other.route)})`, '', fieldsBlock(other));
  }
  // Final defensive pass. Opaque-id masking is skipped here so request ids stay exact.
  return redactText(lines.join(NEWLINE) + NEWLINE, 'report');
}

// ---- Technical finding report ---------------------------------------------------------------
export interface TechnicalReportInput {
  sessionId: string;
  finding: TechnicalFinding;
  /** The captured event that evidenceRefs[0] resolves to; absent only if it was cleared. */
  event: NetworkEvent | ConsoleEvent | undefined;
  note: string | null;
  screenshotName: string | null;
}

/**
 * Report for a technical finding (HTTP 4xx/5xx, network failure, console error, uncaught exception).
 * Built from a fixed whitelist of fields; console text was already masked at capture and the whole
 * text still goes through the final masking pass.
 */
export function buildTechnicalReport(input: TechnicalReportInput): string {
  const { finding, event, note, screenshotName } = input;
  const lines = ['# QA bug report', ''];
  lines.push('- **Source:** Technical finding (detected automatically, no assertion involved)');
  lines.push(`- **Kind:** ${code(finding.kind)}`);
  lines.push(`- **Title:** ${oneLine(finding.title)}`);
  lines.push(`- **Detail:** ${oneLine(finding.detail)}`);
  lines.push(`- **Time:** ${when(finding.timestamp)}`);
  if (event?.kind === 'network') {
    lines.push(`- **Request:** ${code(`${event.method} ${event.host}${event.route}`)}`);
    lines.push(`- **Request id:** ${code(event.id)}`);
    if (event.failure) {
      lines.push(`- **Failure:** ${oneLine([event.failure.errorText, event.failure.blockedReason].filter(Boolean).join(' · '))}`);
    } else lines.push(`- **Status:** ${event.status ?? 'no response'}`);
    if (event.resourceType) lines.push(`- **Resource type:** ${event.resourceType}`);
    lines.push(`- **Duration:** ${Math.round(event.durationMs)} ms`);
    const body = bodyAvailability(event);
    lines.push(`- **Response body:** ${body.category} (${oneLine(body.reason)})`);
  } else if (event?.kind === 'console') {
    lines.push(`- **Event id:** ${code(finding.eventId)}`);
    lines.push(`- **Console source:** ${event.source} · level ${event.level}`);
    lines.push(`- **Console text:** ${code(event.messages.join(' ') || '(no text)')}`);
  } else {
    lines.push(`- **Event id:** ${code(finding.eventId)} (event not available)`);
  }
  lines.push(`- **Session:** ${code(input.sessionId)}`);
  if (screenshotName) {
    lines.push(`- **Screenshot:** ${code(screenshotName)} (saved from QA Workbench; attach the file next to this report)`);
  }
  lines.push('', '## QA note', '');
  lines.push(note?.trim()
    ? note.trim().split(/\r?\n/).map(line => `> ${line.replace(/</g, '&lt;')}`).join('\n')
    : '_No note added._');
  return redactText(lines.join(NEWLINE) + NEWLINE, 'report');
}
