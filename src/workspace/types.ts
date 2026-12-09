import type { FieldType, Json } from '../shared/events.js';

export type DetailPart<T> =
  | { status: 'captured' | 'redacted'; value: T; truncated: boolean }
  | { status: 'unavailable'; reason: string; truncated: boolean }
  | { status: 'unsupported'; contentType: string; truncated: boolean };

export interface NameValue { name: string; value: string }
export interface CapturedBody {
  format: 'json' | 'text' | 'form';
  contentType: string;
  /** Sanitized display and editor text. */
  text: string;
}

export interface ResponseDetail {
  status: number | null;
  durationMs: number;
  headers: DetailPart<NameValue[]>;
  body: DetailPart<CapturedBody>;
}

export interface RequestDetail {
  eventId: string;
  sessionId: string;
  method: string;
  /** Scheme, host, and redacted pathname. Query parameters are separate. */
  url: DetailPart<string>;
  query: DetailPart<NameValue[]>;
  headers: DetailPart<NameValue[]>;
  body: DetailPart<CapturedBody>;
  response: ResponseDetail;
}

export interface RequestDraft {
  sourceEventId?: string;
  method: string;
  /** Absolute HTTP(S) URL. Structured query rows are appended in order. */
  url: string;
  query: NameValue[];
  headers: NameValue[];
  body: string | null;
}

/** Keys are placeholder names (without braces or the "redacted:" prefix).
 * Keep the template in the draft. Pass these values only to validation and Send.
 * In JSON strings, the replacement is escaped as JSON string content.
 */
export type PlaceholderValues = Readonly<Record<string, string>>;

export interface DraftIssue {
  code: 'missing-method' | 'invalid-method' | 'missing-url' | 'invalid-url' | 'unsupported-url' |
    'invalid-json' | 'unfilled-placeholder' | 'forbidden-header' | 'invalid-header' | 'body-not-allowed';
  field: 'method' | 'url' | 'query' | 'headers' | 'body';
  message: string;
}

export type ValidationResult = { valid: true } | { valid: false; issues: DraftIssue[] };

export interface OriginInfo {
  origin: string;
  /** Pass this pattern to chrome.permissions.request directly in the panel's click handler. */
  permissionPattern: string;
  granted: boolean;
}

export type SendResult =
  | { kind: 'success'; response: ResponseDetail & { status: number }; hint?: string }
  | { kind: 'timeout'; durationMs: number; message: string }
  | { kind: 'network-error'; durationMs: number; message: string }
  | { kind: 'blocked'; reason: 'validation' | 'permission' | 'confirmation'; message: string; issues?: DraftIssue[] };

export interface ComparisonObservation<T> { original: T | null; replay: T | null }
export interface JsonObservation {
  path: string[];
  kind: 'added' | 'removed' | 'changed' | 'type-changed' | 'not-comparable';
  original?: Json;
  replay?: Json;
  originalType?: FieldType;
  replayType?: FieldType;
}

export interface ComparisonResult {
  status: ComparisonObservation<number>;
  durationMs: ComparisonObservation<number>;
  json: JsonObservation[];
}

export interface SavedRequest {
  id: string;
  name: string;
  draft: RequestDraft;
  createdAt: number;
  updatedAt: number;
}

export type WorkspaceCommand =
  | { type: 'workspace.getDetail'; eventId: string }
  | { type: 'workspace.originInfo'; url: string }
  | { type: 'workspace.send'; draft: RequestDraft; replacements?: PlaceholderValues; confirmed?: boolean }
  | { type: 'workspace.listSaved' }
  | { type: 'workspace.getSaved'; id: string }
  | { type: 'workspace.createSaved'; name: string; draft: RequestDraft }
  | { type: 'workspace.updateSaved'; id: string; name: string; draft: RequestDraft }
  | { type: 'workspace.deleteSaved'; id: string };

export interface WorkspacePayloads {
  'workspace.getDetail': { detail: RequestDetail | null };
  'workspace.originInfo': { info: OriginInfo };
  'workspace.send': { result: SendResult };
  'workspace.listSaved': { requests: SavedRequest[] };
  'workspace.getSaved': { request: SavedRequest | null };
  'workspace.createSaved': { request: SavedRequest };
  'workspace.updateSaved': { request: SavedRequest };
  'workspace.deleteSaved': { deleted: boolean };
}

export type WorkspaceReply<T extends WorkspaceCommand['type'] = WorkspaceCommand['type']> =
  | ({ ok: true } & WorkspacePayloads[T])
  | { ok: false; error: string };

export type DraftFromDetail = (detail: RequestDetail) => RequestDraft;
export type ValidateDraft = (draft: RequestDraft, replacements?: PlaceholderValues) => ValidationResult;
export type CompareResponses = (original: ResponseDetail, replay: ResponseDetail) => ComparisonResult;
/** Available from src/workspace/index.ts. cURL is POSIX shell text, Postman is serialized v2.1 JSON. */
export type ToCurl = (draft: RequestDraft) => string;
export type ToPostmanCollection = (drafts: readonly RequestDraft[], name: string) => string;
