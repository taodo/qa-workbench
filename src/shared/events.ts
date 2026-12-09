export const EVENT_VERSION = 2 as const;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface CaptureOptions {
  /** Exact paths through JSON objects. Empty by default. Arrays retain their shape. */
  responseFields?: string[][];
  /** Exact console strings approved for retention. Empty by default. */
  consoleMessages?: string[];
}

interface EventBase {
  version: 1 | typeof EVENT_VERSION;
  sessionId: string;
  /** UTC Unix time in milliseconds. */
  timestamp: number;
}

interface TargetEvent extends EventBase {
  targetId: string;
  targetType: 'page' | 'iframe';
  targetDepth: number;
  frameId: string | null;
  frameType: 'main' | 'iframe' | 'unknown';
}

export type FieldType = 'array' | 'object' | 'string' | 'number' | 'boolean' | 'null';
export interface FieldShape { path: string[]; type: FieldType }

export type ResponseBody =
  | { status: 'read'; fields: Json; json?: { shape: FieldShape[]; selectedPaths: string[][] } }
  | { status: 'unreadable'; reason: 'unsupported-mime' | 'loading-failed' |
      'unavailable' | 'invalid-json' | 'redirect' | 'missing-response' };

export interface NetworkEvent extends TargetEvent {
  kind: 'network';
  id: string;
  requestId: string;
  method: string;
  host: string;
  route: string;
  status: number | null;
  durationMs: number;
  mimeType: string | null;
  body: ResponseBody;
}

export interface ConsoleEvent extends TargetEvent {
  kind: 'console';
  source: 'consoleAPICalled' | 'exceptionThrown';
  level: string;
  messages: string[];
}

export type CaptureStatusEvent = EventBase & { kind: 'capture-status'; tabId: number } & (
  | { status: 'started' | 'stopped' }
  | { status: 'interrupted'; reason: string }
);

export type CaptureEvent = NetworkEvent | ConsoleEvent | CaptureStatusEvent;

export type CaptureCommand =
  | { type: 'capture.start'; tabId: number; options?: CaptureOptions }
  | { type: 'capture.stop' }
  | { type: 'capture.snapshot' };

export type CaptureReply =
  | { ok: true; events: CaptureEvent[] }
  | { ok: false; error: string };

export interface CaptureNotification {
  type: 'capture.event';
  event: CaptureEvent;
}
