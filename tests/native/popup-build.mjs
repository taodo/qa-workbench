// Builds the Lite popup into dist/popup without touching build.mjs (idempotent; used by the popup tests and the native report story).
import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

export async function buildPopup(dist = 'dist') {
  await mkdir(`${dist}/popup`, { recursive: true });
  await build({ entryPoints: ['src/popup/main.tsx'], outfile: `${dist}/popup/popup.js`, bundle: true, format: 'esm', target: 'chrome125', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
  await copyFile('src/popup/index.html', `${dist}/popup/index.html`);
  await copyFile('src/popup/popup.css', `${dist}/popup/popup.css`);
}
