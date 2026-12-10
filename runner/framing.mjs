import { closeSync, openSync, readSync } from 'node:fs';

const MAX_INPUT = 1024 * 1024;
// Even a chunk of all ASCII control characters expands at most sixfold in JSON.
const CHUNK_BYTES = 128 * 1024;
const validUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export async function readRequest(input) {
  let received = Buffer.alloc(0);
  for await (const chunk of input.iterator({ destroyOnReturn: false })) {
    received = Buffer.concat([received, chunk]);
    if (received.length < 4) continue;
    const length = received.readUInt32LE();
    if (!length || length > MAX_INPUT) throw new Error('Invalid frame size');
    if (received.length > length + 4) throw new Error('Expected one frame');
    if (received.length === length + 4) {
      input.pause();
      return JSON.parse(validUtf8.decode(received.subarray(4)));
    }
  }
  throw new Error('Truncated frame');
}

export function frame(message) {
  const body = Buffer.from(JSON.stringify(message));
  if (body.length >= 1024 * 1024) throw new Error('Native reply exceeded Chrome limit');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

export function chunkFile(path, offset, length) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > length) throw new Error('Invalid result offset');
  if (offset === length) return { chunk: '', nextOffset: null };
  const bytes = Buffer.alloc(Math.min(length - offset, CHUNK_BYTES + 1));
  const fd = openSync(path, 'r');
  try {
    const read = readSync(fd, bytes, 0, bytes.length, offset);
    if (read !== bytes.length) throw new Error('Result changed');
    let size = Math.min(read, CHUNK_BYTES);
    while (size < read && (bytes[size] & 0xc0) === 0x80) size--;
    return { chunk: validUtf8.decode(bytes.subarray(0, size)),
      nextOffset: offset + size === length ? null : offset + size };
  } finally {
    closeSync(fd);
  }
}
