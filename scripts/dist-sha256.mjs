// Usage: node scripts/dist-sha256.mjs   (all files under dist/, sorted by relative path with "/", contents concatenated, SHA-256: the method used in evidence/M5/ui/uat-feedback-ux.md)
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
const files = [];
const walk = dir => { for (const name of readdirSync(dir)) { const full = path.join(dir, name); if (statSync(full).isDirectory()) walk(full); else files.push(full); } };
walk('dist');
const rel = files.map(f => path.relative('dist', f).split(path.sep).join('/')).sort();
const hash = createHash('sha256');
for (const f of rel) hash.update(readFileSync(path.join('dist', f)));
console.log(`${hash.digest('hex')}  (${rel.length} files)`);
