import { lookup } from 'node:dns/promises';

export function parseHttpUrl(raw) {
  const authority = /^https?:\/\/([^/?#\\]+)/i.exec(raw)?.[1];
  if (!authority || authority.includes('@') || /[\\\s]/u.test(raw) || authority.includes('${') ||
      authority.includes('{{')) throw new Error('Use an explicit HTTP(S) hostname without credentials.');
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.port === '0') throw new Error('Use HTTP(S) with a valid port.');
  return url;
}

export function normalizeOrigin(raw) {
  if (!/^https?:\/\/[^/?#\\]+\/?$/i.test(raw)) throw new Error('Enter an HTTP(S) origin without a path, query or fragment.');
  return parseHttpUrl(raw).origin;
}

const literalLoopback = host => host === '[::1]' || host === '::1' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host);
const localhost = host => /^localhost\.?$/i.test(host);

export async function targetAllowed(url, allowedTargets, resolve = lookup) {
  if (allowedTargets.includes(url.origin)) return true;
  if (!allowedTargets.includes('loopback')) return false;
  if (literalLoopback(url.hostname)) return true;
  if (!localhost(url.hostname)) return false;
  try {
    const answers = await resolve(url.hostname, { all: true });
    return !!answers.length && answers.every(({ address }) => literalLoopback(address));
  } catch {
    return false;
  }
}
