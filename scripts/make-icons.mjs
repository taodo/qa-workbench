import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { transform } from 'esbuild';

const source = await readFile(new URL('../src/background/toolbar-icon.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm' });
const { toolbarIconPixels } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, bytes, checksum]);
}

function png(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6; // RGBA

  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function onBackground(icon, background) {
  const pixels = new Uint8ClampedArray(icon.length);
  for (let i = 0; i < icon.length; i += 4) {
    const alpha = icon[i + 3] / 255;
    for (let channel = 0; channel < 3; channel++) {
      pixels[i + channel] = icon[i + channel] * alpha + background[channel] * (1 - alpha);
    }
    pixels[i + 3] = 255;
  }
  return pixels;
}

const icons = new URL('../icons/', import.meta.url);
const evidence = new URL('../evidence/report/icons/', import.meta.url);
await mkdir(icons, { recursive: true });
await mkdir(evidence, { recursive: true });

const backgrounds = { light: [241, 243, 244], dark: [32, 33, 36] };
const preview = [];
for (const size of [16, 32, 48, 128]) {
  const idle = toolbarIconPixels(size);
  await writeFile(new URL(`icon-${size}.png`, icons), png(size, size, idle));
  if (size > 32) continue;

  const recording = toolbarIconPixels(size, 1);
  const row = [];
  for (const [state, icon] of Object.entries({ idle, recording })) {
    for (const [theme, background] of Object.entries(backgrounds)) {
      const pixels = onBackground(icon, background);
      const suffix = size === 16 ? '' : '-32';
      await writeFile(new URL(`icon-${state}-${theme}${suffix}.png`, evidence), png(size, size, pixels));
      row.push(pixels);
    }
  }
  preview.push({ size, row });
}

// Columns are idle-light, idle-dark, recording-light, recording-dark.
// The first row shows 16 px icons and the second row shows 32 px icons.
const zoom = 8;
const gap = 2;
const width = (4 * 32 + 5 * gap) * zoom;
const height = (16 + 32 + 3 * gap) * zoom;
const sheet = new Uint8ClampedArray(width * height * 4);
for (let i = 0; i < sheet.length; i += 4) sheet.set([128, 128, 128, 255], i);
let top = gap;
for (const { size, row } of preview) {
  for (const [column, pixels] of row.entries()) {
    const left = gap + column * (32 + gap) + (32 - size) / 2;
    for (let y = 0; y < size * zoom; y++) {
      for (let x = 0; x < size * zoom; x++) {
        const pixel = 4 * (Math.floor(y / zoom) * size + Math.floor(x / zoom));
        sheet.set(pixels.subarray(pixel, pixel + 4), 4 * ((top * zoom + y) * width + left * zoom + x));
      }
    }
  }
  top += size + gap;
}
await writeFile(new URL('icon-preview-8x.png', evidence), png(width, height, sheet));
