import { copyFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await copyFile('manifest.json', 'dist/manifest.json');
await mkdir('dist/sidepanel', { recursive: true });
await build({
  entryPoints: ['src/sidepanel/main.tsx'],
  outfile: 'dist/sidepanel/panel.js',
  bundle: true,
  format: 'esm',
  target: 'chrome125',
  jsx: 'automatic',
  minify: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});
await copyFile('src/sidepanel/index.html', 'dist/sidepanel/index.html');
await copyFile('src/sidepanel/panel.css', 'dist/sidepanel/panel.css');
// M5-H: the in-app guide is a static extension page. Offline: only local files, no remote fonts or scripts.
import { cp } from 'node:fs/promises';
await mkdir('dist/help', { recursive: true });
await copyFile('src/help/index.html', 'dist/help/index.html');
await copyFile('src/help/help.css', 'dist/help/help.css');
await cp('src/help/img', 'dist/help/img', { recursive: true, force: true });
