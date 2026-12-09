import { EVENT_VERSION } from '../shared/events.js';
import type { CaptureEvent, CaptureOptions, CaptureStatusEvent, NetworkEvent, ResponseBody } from '../shared/events.js';
import { isReadable, isStaticResource, mediaType, normalizeBody, requestRoute } from '../normalize/index.js';
import { redactText } from '../shared/masking.js';
import { bodyFormat, captureUrl, getContentType, headerRows, inspectBody, maskHeaders,
  unavailable, unsupportedBody } from '../workspace/privacy.js';
import type { RequestDetail } from '../workspace/types.js';

interface Target {
  id: string;
  type: 'page' | 'iframe';
  depth: number;
  frameId: string | null;
  contexts: Map<number, string>;
}

interface Request {
  target: Target;
  requestId: string;
  method: string;
  host: string;
  route: string;
  frameId: string | null;
  timestamp: number;
  started: number;
  status: number | null;
  mime: string | null;
  resourceType?: string;
  redirectCount: number;
  fromCache: boolean;
  zeroLength: boolean;
  ended?: number;
  detail?: CapturedRequest;
}

type CapturedRequest = Pick<RequestDetail, 'url' | 'query' | 'headers' | 'body'> & {
  responseHeaders: RequestDetail['response']['headers'];
  pendingBody?: Promise<void>;
};

function captureRequest(source: chrome.debugger.DebuggerSession, requestId: string, request: {
  url: string; headers?: Record<string, unknown>; hasPostData?: boolean; postData?: string;
}): CapturedRequest {
  const headers = headerRows(request.headers);
  const contentType = getContentType(headers);
  const capture: CapturedRequest = {
    ...captureUrl(request.url), headers: maskHeaders(headers),
    body: unavailable(request.hasPostData ? 'Request body is unavailable.' : 'The request has no body.'),
    responseHeaders: unavailable('The response headers were not observed.'),
  };
  if (typeof request.postData === 'string') {
    capture.body = inspectBody(request.postData, contentType, true);
  } else if (request.hasPostData) {
    if (!bodyFormat(contentType, true)) {
      capture.body = unsupportedBody(contentType);
    } else {
      capture.pendingBody = chrome.debugger.sendCommand(source, 'Network.getRequestPostData', { requestId })
        .then(response => {
          const { postData } = response as { postData?: string };
          if (typeof postData === 'string') capture.body = inspectBody(postData, contentType, true);
        }).catch(() => {});
    }
  }
  return capture;
}

function protocolError(error: unknown): string {
  const message = typeof error === 'object' && error !== null && 'message' in error
    ? String(error.message) : String(error);
  if (message.startsWith('{')) {
    try {
      const parsed = JSON.parse(message);
      if (typeof parsed?.message === 'string') return parsed.message;
    } catch {
      // Some debugger errors are plain text.
    }
  }
  return message;
}

function readError(error: unknown, fromCache: boolean): ResponseBody {
  const message = protocolError(error);
  if (fromCache) return { status: 'unreadable', reason: 'cache-without-body' };
  if (/evicted/i.test(message)) return { status: 'unreadable', reason: 'body-evicted' };
  if (/no (?:resource|data) (?:with|found)/i.test(message)) return { status: 'unreadable', reason: 'no-resource' };
  return { status: 'unreadable', reason: 'retrieval-failed', detail: redactText(message).slice(0, 500) };
}

function onePixelGif(response: { body: string; base64Encoded: boolean }): boolean {
  const header = response.base64Encoded ? atob(response.body.slice(0, 16)) : response.body.slice(0, 10);
  return /^GIF8[79]a\x01\x00\x01\x00/.test(header);
}

function consoleErrors(messages: unknown[]): string[] {
  const retained: string[] = [];
  let remaining = 500;
  for (const message of messages) {
    if (typeof message !== 'string' || remaining <= 0) continue;
    const masked = redactText(message).slice(0, remaining);
    if (masked) {
      retained.push(masked);
      remaining -= masked.length + 1;
    }
  }
  return retained;
}

export class Recorder {
  readonly events: CaptureEvent[] = [];
  private readonly sessionId = crypto.randomUUID();
  private readonly root: chrome.debugger.Debuggee;
  private readonly targets = new Map<string | undefined, Target>();
  private readonly requests = new Map<string, Request>();
  private readonly completed = new Set<string>();
  private phase: 'setup' | 'active' | 'closed' = 'setup';
  private startedAt = 0;
  private attached = false;
  private disconnected = false;

  constructor(
    private readonly tabId: number,
    private readonly options: CaptureOptions,
    private readonly notify: (event: CaptureEvent, detail?: RequestDetail) => void,
  ) {
    this.root = { tabId };
  }

  async start() {
    chrome.debugger.onEvent.addListener(this.onEvent);
    chrome.debugger.onDetach.addListener(this.onDetach);
    try {
      await chrome.debugger.attach(this.root, '1.3');
      this.attached = true;
      const { targetInfo } = await chrome.debugger.sendCommand(this.root, 'Target.getTargetInfo') as { targetInfo: { targetId: string } };
      const target: Target = {
        id: targetInfo.targetId, type: 'page', depth: 0, frameId: null, contexts: new Map(),
      };
      this.targets.set(undefined, target);
      await this.enable(this.root, target);
      if (this.phase !== 'setup') throw new Error('Capture interrupted during setup');
      this.startedAt = Date.now();
      this.phase = 'active';
      this.status({ status: 'started' }, this.startedAt);
    } catch (error) {
      this.close();
      if (this.attached && !this.disconnected) await chrome.debugger.detach(this.root).catch(() => {});
      throw error;
    }
  }

  async stop() {
    if (this.phase !== 'active') return;
    this.close();
    try {
      await chrome.debugger.detach(this.root);
      this.status({ status: 'stopped' });
    } catch {
      this.status({ status: 'interrupted', reason: 'detach_failed' });
    }
  }

  private close() {
    if (this.phase === 'active') this.flushRequests();
    this.phase = 'closed';
    chrome.debugger.onEvent.removeListener(this.onEvent);
    chrome.debugger.onDetach.removeListener(this.onDetach);
    this.requests.clear();
    this.completed.clear();
    this.targets.clear();
  }

  private readonly onDetach: Parameters<typeof chrome.debugger.onDetach.addListener>[0] =
    (source, reason) => {
      if (source.tabId !== this.tabId) return;
      this.disconnected = true;
      this.close();
      this.status({ status: 'interrupted', reason });
    };

  private status(state: { status: 'started' | 'stopped' } |
    { status: 'interrupted'; reason: string }, timestamp = Date.now()) {
    const event: CaptureStatusEvent = {
      ...this.base(timestamp), kind: 'capture-status', tabId: this.tabId, ...state,
    };
    this.emit(event);
  }

  private base(timestamp: number) {
    return { version: EVENT_VERSION, sessionId: this.sessionId, timestamp };
  }

  private frame(target: Target, frameId: string | null) {
    return {
      targetId: target.id, targetType: target.type, targetDepth: target.depth, frameId,
      frameType: target.type === 'iframe' ? 'iframe' as const :
        frameId === null || target.frameId === null ? 'unknown' as const :
        frameId === target.frameId ? 'main' as const : 'iframe' as const,
    };
  }

  private emit(event: CaptureEvent, detail?: RequestDetail) {
    this.events.push(event);
    this.notify(event, detail);
  }

  private async enable(source: chrome.debugger.DebuggerSession, target: Target) {
    const command = (name: string, params?: Record<string, unknown>) =>
      chrome.debugger.sendCommand(source, name, params);
    await Promise.all([command('Network.enable'), command('Page.enable')]);
    const tree = await command('Page.getFrameTree') as { frameTree?: { frame: { id: string } } };
    target.frameId = tree.frameTree?.frame.id ?? target.frameId;
    await command('Runtime.enable');
    await command('Target.setAutoAttach', {
      autoAttach: true, flatten: true, waitForDebuggerOnStart: true,
      filter: [{ type: 'iframe', exclude: false }, { exclude: true }],
    });
  }

  private async attachChild(source: chrome.debugger.DebuggerSession, parent: Target,
    params: { sessionId: string; targetInfo: { targetId: string }; waitingForDebugger: boolean }) {
    const child = { ...source, sessionId: params.sessionId };
    const target: Target = {
      id: params.targetInfo.targetId, type: 'iframe', depth: parent.depth + 1,
      frameId: params.targetInfo.targetId, contexts: new Map(),
    };
    this.targets.set(params.sessionId, target);
    try {
      await this.enable(child, target);
    } catch {
      // The iframe can disappear or swap processes before setup finishes.
    } finally {
      if (params.waitingForDebugger) {
        await chrome.debugger.sendCommand(child, 'Runtime.runIfWaitingForDebugger').catch(() => {});
      }
    }
  }

  private readonly onEvent: Parameters<typeof chrome.debugger.onEvent.addListener>[0] =
    (source, method, raw) => {
      if (source.tabId !== this.tabId || this.phase === 'closed') return;
      const target = this.targets.get(source.sessionId);
      if (!target) return;
      // Chrome's debugger API leaves the domain-specific payload untyped.
      const params = raw as Record<string, any>;
      switch (method) {
        case 'Target.attachedToTarget':
          void this.attachChild(source, target, params as Parameters<Recorder['attachChild']>[2]);
          return;
        case 'Target.detachedFromTarget': {
          const detached = this.targets.get(params.sessionId);
          if (this.phase === 'active' && detached) this.flushRequests(detached);
          this.targets.delete(params.sessionId);
          return;
        }
        case 'Page.frameNavigated':
          if (!params.frame.parentId || target.frameId === params.frame.id) {
            target.frameId = params.frame.id;
          }
          return;
        case 'Runtime.executionContextsCleared':
          target.contexts.clear();
          return;
        case 'Runtime.executionContextDestroyed':
          target.contexts.delete(params.executionContextId);
          return;
        case 'Runtime.executionContextCreated':
          if (params.context.auxData?.frameId) {
            target.contexts.set(params.context.id, params.context.auxData.frameId);
          }
          return;
      }
      if (this.phase !== 'active') return;
      if (method === 'Runtime.consoleAPICalled' || method === 'Runtime.exceptionThrown') {
        // Runtime.enable can replay earlier entries when a child target attaches.
        if (!Number.isFinite(params.timestamp) || params.timestamp < this.startedAt) return;
        const exception = method === 'Runtime.exceptionThrown';
        const details = params.exceptionDetails;
        const contextId = exception ? details.executionContextId : params.executionContextId;
        const level = exception ? 'error' : params.type;
        const messages: unknown[] = exception
          ? [details.text]
          : params.args.map((arg: { value?: unknown; subtype?: string; description?: string }) =>
            level === 'error' && arg.subtype === 'error' ? arg.description?.split('\n', 1)[0] : arg.value);
        this.emit({
          ...this.base(params.timestamp),
          ...this.frame(target, target.contexts.get(contextId) ?? target.frameId),
          kind: 'console', id: crypto.randomUUID(),
          source: exception ? 'exceptionThrown' : 'consoleAPICalled', level,
          messages: level === 'error' ? consoleErrors(messages) : messages.filter((message): message is string =>
            typeof message === 'string' && (this.options.consoleMessages?.includes(message) ?? false)),
        });
        return;
      }
      if (!method.startsWith('Network.') || typeof params.requestId !== 'string') return;
      const id = JSON.stringify([this.sessionId, target.id, params.requestId]);
      if (this.completed.has(id)) return;
      if (method === 'Network.requestWillBeSent') {
        const previous = this.requests.get(id);
        if (previous && !params.redirectResponse) return;
        if (previous) {
          this.requests.delete(id);
          previous.status = params.redirectResponse.status;
          previous.mime = params.redirectResponse.mimeType || null;
          if (previous.detail) previous.detail.responseHeaders = maskHeaders(headerRows(params.redirectResponse.headers));
          this.network(id + ':redirect:' + previous.redirectCount, previous,
            { status: 'unreadable', reason: 'redirect' }, params.timestamp);
        }
        const route = requestRoute(params.request.url);
        if (!route) return;
        this.requests.set(id, {
          ...route, target, requestId: params.requestId,
          method: params.request.method, frameId: params.frameId ?? null,
          timestamp: params.wallTime * 1000, started: params.timestamp, status: null, mime: null,
          resourceType: params.type, redirectCount: previous ? previous.redirectCount + 1 : 0,
          fromCache: false, zeroLength: false,
          detail: /^(?:Fetch|XHR)$/.test(params.type ?? '') ? captureRequest(source, params.requestId, params.request) : undefined,
        });
        return;
      }
      const request = this.requests.get(id);
      if (!request) return;
      if (method === 'Network.requestServedFromCache') {
        request.fromCache = true;
      } else if (method === 'Network.responseReceived') {
        const response = params.response;
        request.status = response.status;
        request.mime = response.mimeType || null;
        if (request.detail) request.detail.responseHeaders = maskHeaders(headerRows(response.headers));
        request.fromCache ||= !!(response.fromDiskCache || response.fromPrefetchCache ||
          response.serviceWorkerResponseSource === 'cache-storage' || response.serviceWorkerResponseSource === 'http-cache');
        request.zeroLength = Object.entries(response.headers ?? {}).some(([name, value]) =>
          name.toLowerCase() === 'content-length' && String(value).trim() === '0');
      } else if (method === 'Network.loadingFailed') {
        this.completed.add(id);
        this.requests.delete(id);
        const failure = {
          errorText: redactText(params.errorText ?? '').slice(0, 500),
          canceled: params.canceled === true,
          ...(typeof params.blockedReason === 'string' ? { blockedReason: params.blockedReason } : {}),
        };
        this.network(id, request, { status: 'unreadable', reason: 'loading-failed' }, params.timestamp, { failure });
      } else if (method === 'Network.loadingFinished') {
        this.completed.add(id);
        request.ended = params.timestamp;
        void this.finish(source, id, request);
      }
    };

  private async finish(source: chrome.debugger.DebuggerSession, id: string, request: Request) {
    let body: ResponseBody;
    let gif: boolean | undefined;
    let detailBody: RequestDetail['response']['body'] | undefined;
    if (request.status === 204 || request.status === 304 || request.method === 'HEAD' || request.zeroLength) {
      body = { status: 'unreadable', reason: 'empty' };
    } else if (request.status === null) {
      body = { status: 'unreadable', reason: 'missing-response' };
    } else {
      const mime = request.mime ?? '';
      const gifMime = mediaType(mime) === 'image/gif';
      const supported = isReadable(mime) && !isStaticResource(request.resourceType, mime);
      body = { status: 'unreadable', reason: 'unsupported-mime' };
      const inspect = !!request.detail && bodyFormat(mime) !== null;
      if (request.detail && !inspect) detailBody = unsupportedBody(mime);
      if (supported || gifMime || inspect) {
        try {
          const response = await chrome.debugger.sendCommand(source, 'Network.getResponseBody',
            { requestId: request.requestId }) as { body: string; base64Encoded: boolean };
          if (gifMime) {
            gif = onePixelGif(response);
          } else {
            const raw = response.base64Encoded
              ? new TextDecoder().decode(Uint8Array.from(atob(response.body), char => char.charCodeAt(0)))
              : response.body;
            if (supported) {
              body = !raw && request.fromCache
                ? { status: 'unreadable', reason: 'cache-without-body' }
                : normalizeBody(raw, mime, this.options.responseFields ?? []);
            }
            if (inspect && (raw || !request.fromCache)) detailBody = inspectBody(raw, mime);
          }
        } catch (error) {
          const failure = readError(error, request.fromCache);
          if (supported) body = failure;
          if (inspect && failure.status === 'unreadable') detailBody = unavailable(failure.reason);
        }
      }
    }
    if (request.detail?.pendingBody) await request.detail.pendingBody;
    if (this.requests.get(id) !== request) return;
    this.requests.delete(id);
    this.network(id, request, body, request.ended, gif === undefined ? {} : { isOnePixelGif: gif }, detailBody);
  }

  private flushRequests(target?: Target) {
    for (const [id, request] of this.requests) {
      if (target && request.target !== target) continue;
      this.requests.delete(id);
      this.completed.add(id);
      const ended = request.ended ?? request.started + Math.max(0, Date.now() - request.timestamp) / 1000;
      this.network(id, request, { status: 'unreadable', reason: 'session-interrupted' }, ended);
    }
  }

  private network(id: string, request: Request, body: ResponseBody, ended = request.started,
    extra: Pick<NetworkEvent, 'failure' | 'isOnePixelGif'> = {},
    detailBody?: RequestDetail['response']['body']) {
    const durationMs = Math.max(0, (ended - request.started) * 1000);
    const captured = request.detail;
    const detail: RequestDetail | undefined = captured && {
      eventId: id, sessionId: this.sessionId, method: request.method,
      url: captured.url, query: captured.query, headers: captured.headers, body: captured.body,
      response: { status: request.status, durationMs, headers: captured.responseHeaders,
        body: detailBody ?? unavailable(body.status === 'unreadable' ? body.reason : 'The response body is unavailable.') },
    };
    this.emit({
      ...this.base(request.timestamp), ...this.frame(request.target, request.frameId),
      kind: 'network', id, requestId: request.requestId, method: request.method, host: request.host,
      route: request.route, status: request.status, durationMs,
      mimeType: request.mime, body, resourceType: request.resourceType, ...extra,
    }, detail);
  }
}
