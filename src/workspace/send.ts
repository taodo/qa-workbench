import { httpUrl, requiresConfirmation, resolveDraft } from './index.js';
import { bodyFormat, BODY_LIMIT_BYTES, inspectBody, maskHeaders, scrubEchoes, unavailable, unsupportedBody } from './privacy.js';
import type { CapturedBody, DetailPart, OriginInfo, SendResult, WorkspaceCommand } from './types.js';

type SendCommand = Extract<WorkspaceCommand, { type: 'workspace.send' }>;
type HasPermission = (permission: chrome.permissions.Permissions) => Promise<boolean>;
const defaultContains: HasPermission = permission => chrome.permissions.contains(permission);
const networkMessage = 'No HTTP response was received. Check DNS, the connection, TLS, CORS or preflight, and browser blocking.';

export async function getOriginInfo(rawUrl: string, contains: HasPermission = defaultContains): Promise<OriginInfo> {
  const url = httpUrl(rawUrl.trim());
  // Chrome match patterns grant a scheme and hostname across ports.
  const permissionPattern = url.protocol + '//' + url.hostname + '/*';
  return { origin: url.origin, permissionPattern, granted: await contains({ origins: [permissionPattern] }) };
}

interface SendOptions {
  fetch?: typeof fetch;
  contains?: HasPermission;
  timeoutMs?: number;
  redirect?: RequestRedirect;
  getOnly?: boolean;
  additionalMaskedValues?: readonly string[];
}

async function responseBody(response: Response, contentType: string, scrub: (text: string) => string):
  Promise<DetailPart<CapturedBody>> {
  if (!response.body) return unavailable('The response has no body.');
  if (!bodyFormat(contentType)) {
    void response.body.cancel().catch(() => {});
    return unsupportedBody(scrub(contentType));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > BODY_LIMIT_BYTES) {
        void reader.cancel().catch(() => {});
        return unavailable('Body exceeded the 64 KiB inspection limit.', true);
      }
      text += decoder.decode(value, { stream: true });
    }
    return inspectBody(text + decoder.decode(), contentType, false, scrub);
  } finally {
    reader.releaseLock();
  }
}

export async function sendRequest(command: SendCommand, options: SendOptions = {}): Promise<SendResult> {
  const resolved = resolveDraft(command.draft, command.replacements);
  if ('issues' in resolved) {
    return { kind: 'blocked', reason: 'validation', message: 'Fix the request before sending.', issues: resolved.issues };
  }
  const { request, usedValues } = resolved;
  if (options.getOnly && (request.method.toUpperCase() !== 'GET' ||
      request.headers.some(({ name }) => /^(?:x-http-method(?:-override)?|x-method-override)$/i.test(name)))) {
    return { kind: 'blocked', reason: 'validation', message: 'Use GET without a method override header in suites.' };
  }
  if (requiresConfirmation(request.method) && command.confirmed !== true) {
    return { kind: 'blocked', reason: 'confirmation', message: 'Confirm sending this method before continuing.' };
  }
  const info = await getOriginInfo(request.url.href, options.contains).catch(() => null);
  if (!info?.granted) {
    return { kind: 'blocked', reason: 'permission', message: 'Allow access to the request origin before sending.' };
  }

  const controller = new AbortController();
  const start = performance.now();
  const duration = () => Math.max(0, performance.now() - start);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SendResult>(resolve => {
    timer = setTimeout(() => {
      resolve({ kind: 'timeout', durationMs: duration(), message: 'The request exceeded its time limit.' });
      controller.abort();
    }, options.timeoutMs ?? 30_000);
  });
  const run = async (): Promise<SendResult> => {
    let response: Response;
    try {
      const fetchRequest = options.fetch ?? fetch;
      response = await fetchRequest(request.url.href, {
        method: request.method, headers: request.headers.map(({ name, value }): [string, string] => [name, value]),
        body: request.body, credentials: 'omit', redirect: options.redirect ?? 'follow', signal: controller.signal,
      });
      if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) throw new Error('Missing HTTP status');
    } catch {
      return { kind: 'network-error', durationMs: duration(), message: networkMessage };
    }

    const scrub = scrubEchoes([...usedValues, ...(options.additionalMaskedValues ?? [])]);
    const headers = maskHeaders([...response.headers].map(([name, value]) => ({ name, value })), scrub);
    const contentType = response.headers.get('content-type') ?? '';
    const body = await responseBody(response, contentType, scrub).catch(() =>
      unavailable<CapturedBody>('The HTTP response arrived, but the body could not be read.'));
    return {
      kind: 'success', response: { status: response.status, headers, body, durationMs: duration() },
      ...([401, 403].includes(response.status) ? { hint:
        'Check the supplied authentication and API permissions. Send omits the cookies from the page.' } : {}),
    };
  };
  try {
    return await Promise.race([timeout, run()]);
  } finally {
    clearTimeout(timer);
  }
}
