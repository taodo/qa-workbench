import { copyFile } from 'node:fs/promises';

await copyFile('manifest.json', 'dist/manifest.json');
