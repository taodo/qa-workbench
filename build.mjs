import { copyFile, cp, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';

await copyFile('manifest.json', 'dist/manifest.json');
await cp('icons', 'dist/icons', { recursive: true });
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

// The popup is developed in a separate worktree and bundled once its entry is present.
if (existsSync('src/popup/index.html') && existsSync('src/popup/main.tsx')) {
  await mkdir('dist/popup', { recursive: true });
  await build({
    entryPoints: ['src/popup/main.tsx'],
    outfile: 'dist/popup/popup.js',
    bundle: true,
    format: 'esm',
    target: 'chrome125',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
  await copyFile('src/popup/index.html', 'dist/popup/index.html');
  if (existsSync('src/popup/popup.css')) await copyFile('src/popup/popup.css', 'dist/popup/popup.css');
}
// M5-H: the in-app guide is a static extension page. Offline: only local files, no remote fonts or scripts.
await mkdir('dist/help', { recursive: true });
await copyFile('src/help/index.html', 'dist/help/index.html');
await copyFile('src/help/help.css', 'dist/help/help.css');
await cp('src/help/img', 'dist/help/img', { recursive: true, force: true });
