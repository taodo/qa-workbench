// Builds the UX2 clip from the PNG frames written by tests/native-ux.mjs (QAW_FRAMES dir).
// No ffmpeg/Pillow on this machine: uses two tiny pure-JS packages installed in a scratch dir, never in the project:
//   mkdir scratch && cd scratch && npm init -y && npm i gifenc@1.0.3 pngjs@7.0.0
//   cp <repo>/evidence/M5/ui/make-gif.mjs . && node make-gif.mjs <frames-dir> <out.gif> <frame-file> [<frame-file> ...]
// The script must sit in the scratch dir so the two packages resolve. Each frame is shown for 1.8 s, the last one for 3 s.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import gifenc from 'gifenc';
import pngjs from 'pngjs';
const { GIFEncoder, applyPalette, quantize } = gifenc;
const { PNG } = pngjs;

const [dir, out, ...files] = process.argv.slice(2);
const gif = GIFEncoder();
files.forEach((file, i) => {
  const { width, height, data } = PNG.sync.read(readFileSync(path.join(dir, file)));
  const palette = quantize(data, 128, { format: 'rgb565' });
  gif.writeFrame(applyPalette(data, palette, 'rgb565'), width, height, { palette, delay: i === files.length - 1 ? 3000 : 1800 });
});
gif.finish();
writeFileSync(out, gif.bytes());
console.log(`wrote ${out}: ${files.length} frames, ${gif.bytes().length} bytes`);
