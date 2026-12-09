import { useState } from 'react';

/** Request ids are long JSON arrays; show a short form and keep the complete value one click away. */
export function shortId(id: string): string {
  try {
    const parts = JSON.parse(id) as unknown;
    if (Array.isArray(parts) && parts.length) {
      const [first, ...rest] = parts.map(String);
      return `${first.slice(0, 8)}…${rest.length ? rest[rest.length - 1] : ''}`;
    }
  } catch { /* not a JSON array: fall through */ }
  return id.length > 18 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id;
}

export function RequestId({ id }: { id: string }) {
  const [full, setFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(id); setCopied(true); } catch { setFull(true); }
  };
  return (
    <span className="request-id" data-testid="request-id" data-full-id={id}>
      <span className="mono wrap" title={id}>{full ? id : shortId(id)}</span>{' '}
      <button type="button" className="link" aria-expanded={full} onClick={() => setFull(open => !open)}>
        {full ? 'Show short' : 'Show full id'}</button>{' '}
      <button type="button" className="link" onClick={copy}>{copied ? 'Copied id' : 'Copy id'}</button>
    </span>
  );
}
