// Makes the browser extension from extension/, and the zip people download from
// the Quick actions screen. Runs before dev and build. The unzipped copy is in
// extension/dist, for "Load unpacked" while working on it.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { build } from 'vite';

const out = 'extension/dist';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ['background', 'content', 'popup']) {
  await build({ configFile: false, publicDir: false, logLevel: 'error', build: { target: 'chrome116', outDir: out, emptyOutDir: false, minify: false, lib: { entry: `extension/${name}.ts`, formats: ['iife'], name: 'biscuitQuick', fileName: () => `${name}.js` } } });
}
for (const f of ['manifest.json', 'popup.html']) copyFileSync(`extension/${f}`, `${out}/${f}`);
copyFileSync('app/apple-icon.png', `${out}/icon.png`);

// A zip with its files stored as they are, dated 1 January 1980 so the same code makes the same zip.
const n = (x, size) => { const b = Buffer.alloc(size); b.writeUIntLE(x, 0, size); return b; };
const files = [], index = [];
let at = 0;
for (const f of readdirSync(out).sort()) {
  const name = Buffer.from(`biscuit-quick-actions/${f}`), data = readFileSync(`${out}/${f}`);
  const about = Buffer.concat([n(20, 2), n(0x0800, 2), n(0, 2), n(0, 2), n(0x21, 2), n(crc32(data), 4), n(data.length, 4), n(data.length, 4), n(name.length, 2), n(0, 2)]);
  const file = Buffer.concat([n(0x04034b50, 4), about, name, data]);
  files.push(file);
  index.push(Buffer.concat([n(0x02014b50, 4), n(20, 2), about, n(0, 2), n(0, 2), n(0, 2), n(0, 4), n(at, 4), name]));
  at += file.length;
}
const list = Buffer.concat(index);
writeFileSync('public/biscuit-quick-actions.zip', Buffer.concat([...files, list, n(0x06054b50, 4), n(0, 2), n(0, 2), n(index.length, 2), n(index.length, 2), n(list.length, 4), n(at, 4), n(0, 2)]));
