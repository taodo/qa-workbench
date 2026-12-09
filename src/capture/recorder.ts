import { EVENT_VERSION } from '../shared/events.js';
import type { CaptureEvent, CaptureOptions, CaptureStatusEvent, ResponseBody } from '../shared/events.js';
import { isReadable, normalizeBody, requestRoute } from '../normalize/index.js';

interface Target {
  id: string;
  type: 'page' | 'iframe';
  depth: number;
  frameId: string | null;
  contexts: Map<number, string>;
}

interface Request {
  method: string;
  host: string;
  route: string;
  frameId: string | null;
  timestamp: number;
  started: number;
  status: number | null;
  mime: string | null;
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
    private readonly notify: (event: CaptureEvent) => void,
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

  private emit(event: CaptureEvent) {
    this.events.push(event);
    this.notify(event);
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
        case 'Target.detachedFromTarget':
          this.targets.delete(params.sessionId);
          return;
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
        const messages: unknown[] = exception
          ? [details.text]
          : params.args.map((arg: { value?: unknown }) => arg.value);
        this.emit({
          ...this.base(params.timestamp),
          ...this.frame(target, target.contexts.get(contextId) ?? target.frameId),
          kind: 'console', source: exception ? 'exceptionThrown' : 'consoleAPICalled',
          level: exception ? 'error' : params.type,
          messages: messages.filter((message): message is string =>
            typeof message === 'string' && (this.options.consoleMessages?.includes(message) ?? false)),
        });
        return;
      }
      if (!method.startsWith('Network.') || typeof params.requestId !== 'string') return;
      const id = JSON.stringify([this.sessionId, target.id, params.requestId]);
      if (this.completed.has(id)) return;
      if (method === 'Network.requestWillBeSent') {
        if (this.requests.has(id) && !params.redirectResponse) return;
        const route = requestRoute(params.request.url);
        if (!route) return;
        this.requests.set(id, {
          ...route, method: params.request.method, frameId: params.frameId ?? null,
          timestamp: params.wallTime * 1000, started: params.timestamp, status: null, mime: null,
        });
        return;
      }
      const request = this.requests.get(id);
      if (!request) return;
      if (method === 'Network.responseReceived') {
        request.status = params.response.status;
        request.mime = params.response.mimeType;
      } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
        this.completed.add(id);
        this.requests.delete(id);
        void this.finish(source, target, id, params.requestId, request, params.timestamp,
          method === 'Network.loadingFailed');
      }
    };

  private async finish(source: chrome.debugger.DebuggerSession, target: Target, id: string,
    requestId: string, request: Request, ended: number, failed: boolean) {
    let body: ResponseBody;
    if (failed) body = { status: 'unreadable', reason: 'loading-failed' };
    else if (!request.mime) body = { status: 'unreadable', reason: 'missing-response' };
    else if (!isReadable(request.mime)) body = { status: 'unreadable', reason: 'unsupported-mime' };
    else {
      try {
        const response = await chrome.debugger.sendCommand(source, 'Network.getResponseBody', { requestId }) as { body: string; base64Encoded: boolean };
        const raw = response.base64Encoded
          ? new TextDecoder().decode(Uint8Array.from(atob(response.body), char => char.charCodeAt(0)))
          : response.body;
        body = normalizeBody(raw, request.mime, this.options.responseFields ?? []);
      } catch {
        body = { status: 'unreadable', reason: 'unavailable' };
      }
    }
    if (this.phase !== 'active') return;
    this.emit({
      ...this.base(request.timestamp), ...this.frame(target, request.frameId),
      kind: 'network', id, requestId, method: request.method, host: request.host,
      route: request.route, status: request.status, durationMs: Math.max(0, (ended - request.started) * 1000),
      mimeType: request.mime, body,
    });
  }
}
