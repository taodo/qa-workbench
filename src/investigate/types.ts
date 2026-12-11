// Session report + Investigate failure + Lite mode: lead contract (Architecture.md, "Lite + Session report + Investigate").
// Workers may ADD fields/types here; do not rename or remove. Everything is generic: no app-specific names.
import type { IssueGroup, IssueSummary } from '../summary/types.js';
import type { PlaceholderValues, RequestDraft } from '../workspace/types.js';
import type { CheckResult } from '../suite/types.js';

/* ---------------- UI mode (Full / Lite) ---------------- */

/** Stored in chrome.storage.local under 'uiMode'. Missing = 'full' (existing users keep Full). */
export type UiMode = 'full' | 'lite';

/** What the panel should show when it opens. Stored in chrome.storage.session under 'panelIntent', consumed once. */
export interface PanelIntent { view: 'report'; sessionId: string; at: number }

/** Recording state the popup and toolbar need. */
export interface RecordingStatus {
  recording: boolean;
  /** Session being recorded (or last stopped one when not recording, if any). */
  sessionId?: string;
  tabId?: number;
  /** Title/host of the recorded tab, already redacted. */
  tabTitle?: string;
  host?: string;
  startedAt?: number;
  /** True while Stop is flushing events; the report shows a short "Finishing…" state. */
  finishing?: boolean;
}

export type UiCommand =
  | { type: 'ui.getMode' }
  | { type: 'ui.setMode'; mode: UiMode }
  | { type: 'ui.status' }
  /** Lite Start: records the given tab (the active tab when the popup opened). */
  | { type: 'ui.start'; tabId: number }
  /** Stop ends exactly this session, whatever tab is active now. Fails if sessionId is not the one recording. */
  | { type: 'ui.stop'; sessionId: string }
  /** Clear uses the same logic as the panel's session.clear. */
  | { type: 'ui.clear'; sessionId: string }
  | { type: 'ui.takeIntent' };

/* ---------------- Session report ---------------- */

/** One thing Workbench checked in this session, shown so a clean report is meaningful. */
export interface CheckedItem { id: string; label: string; ran: boolean; detail?: string }

export interface SessionReport {
  sessionId: string;
  tab: { title?: string; host?: string; url?: string };
  startedAt: number;
  endedAt?: number;
  /** Reused issue summary of the web session (groups + occurrences). */
  summary: IssueSummary;
  groupCount: number;
  occurrenceCount: number;
  /** Message for a session with no findings. */
  headline?: string;
  /** e.g. technical checks, profile assertions ("Custom assertions did not run" when no profile). */
  checked: CheckedItem[];
  /** Per group: whether Investigate failure can replay it, and why not. */
  investigable: Record<string /* group.key */, InvestigatePlan>;
}

/* ---------------- Investigate failure ---------------- */

export type NoReplayReason =
  | 'not-get'            // POST/PUT/... never replayed
  | 'console'            // console error / uncaught exception: no request
  | 'no-request-data'    // request detail missing or not retained
  | 'not-http'           // network failure without usable request, performance group, etc.
  | 'unsafe';            // anything else the plan refuses

export interface InvestigatePlan {
  sessionId: string;
  groupKey: string;
  replayable: boolean;
  reason?: NoReplayReason;
  /** Readable why-not sentence when not replayable. */
  explanation?: string;
  /** Representative original event (the one replayed, or the evidence opened). */
  eventId?: string;
  /** Exactly what one click sends (masked placeholders kept). */
  draft?: RequestDraft;
  /** Origin permission needed before sending, if not yet granted. */
  needsOrigin?: string;
  /** Placeholder values the QA must type (masked secrets); never stored. */
  needsValues?: string[];
  /** Checks to evaluate on the replay response (status vs original, and related assertion/type checks). */
  checks: { id: string; label: string }[];
}

export type InvestigateVerdict =
  | 'reproduced'          // same failure again (e.g. 500 → 500, assertion still fails)
  | 'not-reproduced'      // 500 → 2xx and related checks pass
  | 'inconclusive'        // replay blocked by auth (401/403), timeout, network error, check could not read data
  | 'not-replayed';       // plan refused: 0 requests sent

export interface InvestigateResult {
  id: string;
  sessionId: string;
  groupKey: string;
  /** Original finding this result belongs to (kept separate from original evidence). */
  originalEventId?: string;
  requestId: string;        // de-dup: one click = one send
  at: number;
  verdict: InvestigateVerdict;
  /** Headline, e.g. "Reproduced", "Not reproduced on this attempt", "Inconclusive". */
  headline: string;
  /** One readable sentence, e.g. "Replay was blocked by authentication (HTTP 401); the original failure was HTTP 500." */
  explanation: string;
  requestsSent: 0 | 1;
  /** Requirements that prevented this attempt from sending. */
  needsOrigin?: string;
  needsValues?: string[];
  original: { status?: number; summary: string };
  replay?: {
    status?: number;
    durationMs?: number;
    error?: string;
    responseRef?: string;
    /** Masked response body preview, at most 300 characters. */
    excerpt?: string;
  };
  checks: CheckResult[];
}

export type InvestigateCommand =
  | { type: 'report.get'; sessionId: string }
  | { type: 'investigate.plan'; sessionId: string; groupKey: string }
  | { type: 'investigate.run'; sessionId: string; groupKey: string; requestId: string; replacements?: PlaceholderValues; confirmed?: boolean }
  | { type: 'investigate.list'; sessionId: string };

export type { IssueGroup };
