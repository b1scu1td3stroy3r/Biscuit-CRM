// Lists what Biscuit CRM needs to open with no connection (public/sw.js), with a
// fingerprint of each file, so a copy that's been changed is spotted. Runs after the build.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const from = '.next/static';
const files = Object.fromEntries(readdirSync(from, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && !f.name.endsWith('.map'))
  .map((f) => { const p = join(f.parentPath, f.name); return [`/_next/static${p.slice(join(from).length).split(sep).join('/')}`, createHash('sha256').update(readFileSync(p)).digest('hex')]; })
  .sort(([a], [b]) => (a < b ? -1 : 1)));
if (!Object.keys(files).length) throw new Error('Nothing in .next/static. Run this after the build.');
writeFileSync('public/offline-files.json', JSON.stringify({ id: createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 20), files }));
console.log(`${Object.keys(files).length} files can be kept for opening with no connection.`);
