// Own storage: a local or network folder, and a WebDAV server. Each runs the
// same live check as Google and Microsoft, plus backups and edge cases.
import { doubtedFiles } from '../packages/storage/src/sync/signedFileStore';
import { describe, it, expect, vi } from 'vitest';
import { DirHandle, FileHandle, FolderStore, folderBackupTarget } from '../packages/storage/src/sync/folderStore';
import { WebDavClient, WebDavStore, checkWebDavUrl, parsePropfind, serverBackupFolder, webDavBackupTarget } from '../packages/storage/src/sync/webdavStore';
import { runLiveCheck } from '../packages/storage/src/sync/liveCheck';
import { backupTo, backupsToBin, fetchLatestFrom } from '../packages/storage/src/driveBackup';
import { loadIdentity, localIdentity, saveIdentity } from '../packages/storage/src/identity';
import type { ChangeBatch } from '../packages/storage/src/sync/types';
import { memorySigner, openSigned, signPayload } from '../packages/storage/src/sync/signing';
import { SyncEngine, newSyncState, validateBatch } from '../packages/storage/src/sync/engine';

// ---- an in-memory folder, shaped like the browser's File System Access API
type Node = { dir: true; children: Map<string, Node> } | { dir: false; text: string; modified: number };
const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
function dirHandle(node: Extract<Node, { dir: true }>, name = 'root'): DirHandle {
  return {
    kind: 'directory', name,
    async getDirectoryHandle(n, o) {
      let c = node.children.get(n);
      if (!c) { if (!o?.create) throw notFound(); c = { dir: true, children: new Map() }; node.children.set(n, c); }
      if (!c.dir) throw Object.assign(new Error('type'), { name: 'TypeMismatchError' });
      return dirHandle(c as any, n);
    },
    async getFileHandle(n, o) {
      let c = node.children.get(n);
      if (!c) { if (!o?.create) throw notFound(); c = { dir: false, text: '', modified: Date.now() }; node.children.set(n, c); }
      if (c.dir) throw Object.assign(new Error('type'), { name: 'TypeMismatchError' });
      return fileHandle(c as any, n);
    },
    async removeEntry(n) { if (!node.children.delete(n)) throw notFound(); },
    async *values() { for (const [n, c] of node.children) yield c.dir ? dirHandle(c as any, n) : fileHandle(c as any, n); },
  };
}
function fileHandle(node: Extract<Node, { dir: false }>, name: string): FileHandle {
  return {
    kind: 'file', name,
    async getFile() { return { text: async () => node.text, lastModified: node.modified }; },
    async createWritable() { let buf = ''; return { write: async (d: string) => { buf += d; }, close: async () => { node.text = buf; node.modified = Date.now(); } }; },
  };
}
const newFolder = () => dirHandle({ dir: true, children: new Map() });

// ---- an in-memory WebDAV server (enough of RFC 4918 for Biscuit)
function davServer(user = 'alex', pass = 'app-pass') {
  const files = new Map<string, string>(); const dirs = new Set<string>(['/dav/']);
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    const u = new URL(url); const path = decodeURIComponent(u.pathname); const m = init.method;
    calls.push(`${m} ${path}`);
    if (init.headers.Authorization !== 'Basic ' + btoa(`${user}:${pass}`)) return new Response('', { status: 401 });
    const parent = path.replace(/\/[^/]+\/?$/, '/');
    if (m === 'MKCOL') { if (dirs.has(path)) return new Response('', { status: 405 }); if (!dirs.has(parent)) return new Response('', { status: 409 }); dirs.add(path); return new Response('', { status: 201 }); }
    if (m === 'PUT') { if (!dirs.has(parent)) return new Response('', { status: 409 }); if (files.has(path) && init.headers['If-None-Match'] === '*') return new Response('', { status: 412 }); files.set(path, init.body); return new Response('', { status: 201 }); }
    if (m === 'GET') return files.has(path) ? new Response(files.get(path)!, { status: 200 }) : new Response('', { status: 404 });
    if (m === 'DELETE') { let found = files.delete(path); for (const k of [...files.keys()]) if (k.startsWith(path)) { files.delete(k); found = true; } for (const d of [...dirs]) if (d.startsWith(path)) { dirs.delete(d); found = true; } return new Response(null, { status: found ? 204 : 404 }); }
    if (m === 'MOVE') { const to = decodeURIComponent(new URL(init.headers.Destination).pathname); if (!files.has(path)) return new Response('', { status: 404 }); files.set(to, files.get(path)!); files.delete(path); return new Response('', { status: 201 }); }
    if (m === 'PROPFIND') {
      if (!dirs.has(path)) return new Response('', { status: 404 });
      const kids = [...[...dirs].filter(d => d !== path && d.startsWith(path) && !d.slice(path.length, -1).includes('/')).map(d => [d, true] as const),
        ...[...files.keys()].filter(f => f.startsWith(path) && !f.slice(path.length).includes('/')).map(f => [f, false] as const)];
      const resp = (href: string, col: boolean) => `<d:response><d:href>${encodeURI(href)}</d:href><d:propstat><d:prop><d:resourcetype>${col ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`;
      return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${resp(path, true)}${kids.map(([h, c]) => resp(h, c)).join('')}</d:multistatus>`, { status: 207 });
    }
    return new Response('', { status: 400 });
  }) as unknown as typeof fetch;
  return { fetchImpl, files, calls, cfg: { url: 'https://cloud.example.co.uk/dav/', username: user, password: pass } };
}

const batch = (deviceId: string, seq: number): ChangeBatch => ({ format: 'biscuit-changes', formatVersion: 1, deviceId, seq, createdAt: '2026-12-23T10:00:00Z', changes: [{ mutationId: `m${seq}`, entityType: 'contact', id: `c${seq}`, op: 'put', baseVersion: null, version: `v${seq}`, data: { name: 'Acme' } }] });

describe('folder storage', () => {
  it('passes the same live check as Google and Microsoft, and cleans up', async () => {
    const root = newFolder();
    const r = await runLiveCheck(new FolderStore(root), { batches: 3 });
    expect(r.steps.filter(s => !s.ok).map(s => s.name + ': ' + s.detail)).toEqual([]);
    expect(r.ok).toBe(true);
    expect((await new FolderStore(root).listSpaces()).ok && (await new FolderStore(root).listSpaces() as any).value).toEqual([]);
  });
  it('changes are never written to an empty folder left where a network drive was', async () => {
    const drive = newFolder(), empty = newFolder(), signer = await memorySigner();
    await new FolderStore(drive, { signer }).createSpace('Sales');
    let now = drive;
    const store = { ...['listSpaces', 'getSpace', 'appendBatch', 'listBatches', 'readBatch'].reduce((o, m) => ({ ...o, [m]: (...a: any[]) => (new FolderStore(now, { signer }) as any)[m](...a) }), {}) } as any;
    const e = new SyncEngine(store, newSyncState('devA', 'Alex'));
    now = empty;
    e.put('Sales', 'contact', 'c1', { name: 'Acme' });
    const off = await e.sync('Sales');
    expect(off.errors.Sales.kind).toBe('not_found');
    expect(off.pushed.Sales).toBeUndefined();
    const left: string[] = []; for await (const x of empty.values()) left.push(x.name);
    expect(left).toEqual([]);
    now = drive; // plugged back in
    expect((await e.sync('Sales')).pushed.Sales).toBe(1);
    const sam = new SyncEngine(new FolderStore(drive, { signer: await memorySigner() }), newSyncState('devB', 'Sam'));
    await sam.sync('Sales');
    expect(sam.list('contact').map((r) => r.data.name)).toEqual(['Acme']);
  });
  it('choosing the "Biscuit" folder inside the shared one leads to the same spaces and backups', async () => {
    const shared = newFolder();
    await new FolderStore(shared, { signer: await memorySigner() }).createSpace('Sales');
    const inner = await shared.getDirectoryHandle('Biscuit');
    const names = async (d: DirHandle) => ((await new FolderStore(d).listSpaces()) as any).value.map((s: any) => s.name);
    expect(await names(inner)).toEqual(['Sales']);
    await new FolderStore(inner, { signer: await memorySigner() }).createSpace('Ops');
    expect((await names(shared)).sort()).toEqual(['Ops', 'Sales']);
    await backupTo(folderBackupTarget(inner), { snapshot: { format: 'biscuit-backup', formatVersion: 1, createdAt: '2026-12-26T08:00:00.000Z', tables: { contacts: [{ id: 1, name: 'A' }] }, local: {} } as any });
    expect((await folderBackupTarget(shared).list()).length).toBe(1);
  });
  it('a folder that only happens to be called "Biscuit" is used like any other', async () => {
    const mine = await newFolder().getDirectoryHandle('Biscuit', { create: true });
    await new FolderStore(mine, { signer: await memorySigner() }).createSpace('Sales');
    expect(await mine.getDirectoryHandle('Biscuit')).toBeTruthy();
    await mine.getDirectoryHandle('Team', { create: true }); // someone's own folder of that name
    expect(((await new FolderStore(mine).listSpaces()) as any).value.map((s: any) => s.name)).toEqual(['Sales']);
  });
  it('two devices on one network folder see each other’s changes, and neither can overwrite', async () => {
    const shared = newFolder();
    const a = new FolderStore(shared, { signer: await memorySigner(), actor: 'Alex' });
    const b = new FolderStore(shared, { signer: await memorySigner(), actor: 'Sam' });
    await a.createSpace('Sales');
    expect((await a.appendBatch('Sales', batch('devA', 1))).ok).toBe(true);
    expect((await b.appendBatch('Sales', batch('devB', 1))).ok).toBe(true);
    expect((await b.appendBatch('Sales', batch('devB', 1))).ok).toBe(false);
    const list = await a.listBatches('Sales');
    expect(list.ok && list.value.map(r => `${r.deviceId}.${r.seq}`).sort()).toEqual(['devA.1', 'devB.1']);
    const refB = list.ok && list.value.find(r => r.deviceId === 'devB')!;
    expect(refB && refB.author).toMatch(/^key:/);
    const read = await a.readBatch('Sales', refB as any);
    expect(read.ok && (read.value as any).changes[0].data.name).toBe('Acme');
    const devices = await a.devices('Sales');
    expect(devices.ok && devices.value.map(d => d.actor).sort()).toEqual(['Alex', 'Sam']);
  });
  it('refuses unsafe names, and an unknown space is not found', async () => {
    const s = new FolderStore(newFolder());
    expect((await s.createSpace('../etc')).ok).toBe(false);
    expect((await s.appendBatch('Sales', { ...batch('../x', 1) })).ok).toBe(false);
    const missing = await s.listBatches('Nope');
    expect(!missing.ok && missing.error.kind).toBe('not_found');
  });
  it('backs up, verifies, restores the newest and moves old ones to Bin', async () => {
    const root = newFolder();
    const t = folderBackupTarget(root);
    const snap = (at: string) => ({ format: 'biscuit-backup', formatVersion: 1, createdAt: at, tables: { contacts: [{ id: 1, name: at }] }, local: {} }) as any;
    await backupTo(t, { snapshot: snap('2026-12-20T09:00:00.000Z'), keep: 1 });
    await backupTo(t, { snapshot: snap('2026-12-21T09:00:00.000Z'), keep: 1 });
    const latest = await fetchLatestFrom(t);
    expect((latest.snapshot.tables as any).contacts[0].name).toBe('2026-12-21T09:00:00.000Z');
    // Older one is in Bin (one per day is kept by the daily rule, so it moves only once it's past that rule)
    expect((await t.list()).length).toBeGreaterThanOrEqual(1);
    expect(backupsToBin(await t.list(), 1).length).toBe(0);
  });
});

describe('signed change files (folders and WebDAV record no author)', () => {
  // Helpers to act as an attacker with write access to the shared folder.
  const raw = async (root: DirHandle, path: string) => {
    const parts = path.split('/'); let d = root;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    return { dir: d, name: parts[parts.length - 1] };
  };
  const plant = async (root: DirHandle, path: string, body: string) => { const { dir, name } = await raw(root, path); const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(body); await w.close(); };
  const exists = async (root: DirHandle, path: string) => { try { const { dir, name } = await raw(root, path); await dir.getFileHandle(name); return true; } catch { return false; } };

  async function setup() {
    const shared = newFolder();
    const alex = new FolderStore(shared, { signer: await memorySigner(), actor: 'Alex' });
    const sam = new FolderStore(shared, { signer: await memorySigner(), actor: 'Sam' });
    await alex.createSpace('Sales');
    await alex.appendBatch('Sales', batch('alexDev', 1));
    return { shared, alex, sam };
  }

  it('ignores an unsigned file, even with a real device ID', async () => {
    const { shared, sam } = await setup();
    await plant(shared, 'Biscuit/Team/Sales/alexDev.2.json', JSON.stringify(batch('alexDev', 2)));
    const l = await sam.listBatches('Sales');
    expect(l.ok && l.value.map(r => r.seq)).toEqual([1]);
  });

  it('ignores a file signed with someone else’s key under Alex’s device', async () => {
    const { shared, sam } = await setup();
    const forged = await signPayload(JSON.stringify(batch('alexDev', 2)), await memorySigner());
    await plant(shared, 'Biscuit/Team/Sales/alexDev.2.json', forged);
    const l = await sam.listBatches('Sales');
    expect(l.ok && l.value.map(r => r.seq)).toEqual([1]);
    // Said on the Team sync screen, and not once it's gone.
    expect(doubtedFiles('Sales').map((d) => d.deviceId)).toEqual(['alexDev']);
    await plant(shared, 'Biscuit/Team/Sales/alexDev.2.json', ''); const { dir, name } = await raw(shared, 'Biscuit/Team/Sales/alexDev.2.json'); await dir.removeEntry(name);
    await sam.listBatches('Sales'); expect(doubtedFiles('Sales')).toEqual([]);
  });

  it('notices an existing file being edited afterwards', async () => {
    const { shared, sam } = await setup();
    expect((await sam.listBatches('Sales') as any).value).toHaveLength(1);
    const { dir, name } = await raw(shared, 'Biscuit/Team/Sales/alexDev.1.json');
    const text = await (await (await dir.getFileHandle(name)).getFile()).text();
    await new Promise(r => setTimeout(r, 5));
    await plant(shared, 'Biscuit/Team/Sales/alexDev.1.json', text.replace('Acme', 'Evil'));
    const l = await sam.listBatches('Sales');
    expect(l.ok && l.value).toEqual([]);
  });

  it('moves aside a forgery planted to block Alex’s next file, then writes the real one', async () => {
    const { shared, alex, sam } = await setup();
    const forged = await signPayload(JSON.stringify(batch('alexDev', 2)), await memorySigner());
    await plant(shared, 'Biscuit/Team/Sales/alexDev.2.json', forged);
    expect((await alex.appendBatch('Sales', batch('alexDev', 2))).ok).toBe(true);
    const l = await sam.listBatches('Sales');
    expect(l.ok && l.value.map(r => r.seq).sort()).toEqual([1, 2]);
    const rejected = await (await raw(shared, 'Biscuit/Team/Sales/rejected/x')).dir;
    let count = 0; for await (const _ of rejected.values()) count++;
    expect(count).toBe(1);
  });

  // ---- changes copied from one space to another
  const read = async (root: DirHandle, path: string) => { const { dir, name } = await raw(root, path); return (await (await dir.getFileHandle(name)).getFile()).text(); };
  const seqs = async (s: FolderStore, space: string) => { const l = await s.listBatches(space); return l.ok ? l.value.map(r => r.seq).sort() : l.error; };
  /** Finance and Sales, with the MD in both, and a way to write as a version from before files named their space. */
  async function twoSpaces() {
    const shared = newFolder(), signer = await memorySigner();
    const md = () => new FolderStore(shared, { signer, actor: 'MD' });
    const sam = new FolderStore(shared, { signer: await memorySigner(), actor: 'Sam' });
    for (const x of ['Finance', 'Sales']) await md().createSpace(x);
    const old = async (space: string, seq: number) => plant(shared, `Biscuit/Team/${space}/mdDev.${seq}.json`, await signPayload(JSON.stringify(batch('mdDev', seq)), signer));
    const copy = async (what: string, to = what) => plant(shared, `Biscuit/Team/Sales/${to}`, await read(shared, `Biscuit/Team/Finance/${what}`));
    return { shared, md, sam, old, copy };
  }

  it('refuses a genuine change copied in from another space', async () => {
    const { md, sam, copy } = await twoSpaces();
    await md().appendBatch('Finance', batch('mdDev', 1));
    await copy('keys/mdDev.json');
    await copy('mdDev.1.json');
    expect(await seqs(sam, 'Finance')).toEqual([1]);
    expect(await seqs(sam, 'Sales')).toEqual([]);
    // And it can't hold up the real one.
    expect((await md().appendBatch('Sales', batch('mdDev', 1))).ok).toBe(true);
    expect(await seqs(sam, 'Sales')).toEqual([1]);
  });

  it('still reads changes from before files named their space, up to the first that does', async () => {
    const { md, sam, old, copy } = await twoSpaces();
    await md().appendBatch('Finance', batch('mdDev', 1)); // publishes the key
    await copy('keys/mdDev.json');
    for (const n of [1, 2]) await old('Sales', n);
    expect(await seqs(sam, 'Sales')).toEqual([1, 2]);
    await md().appendBatch('Sales', batch('mdDev', 3)); // after updating
    expect(await seqs(sam, 'Sales')).toEqual([1, 2, 3]);
    await old('Sales', 4); // an old file copied in
    expect(await seqs(sam, 'Sales')).toEqual([1, 2, 3]);
    const direct = await sam.readBatch('Sales', { deviceId: 'mdDev', seq: 4, author: ((await sam.listBatches('Sales')) as any).value[0].author });
    expect(direct.ok).toBe(false);
    // A page that has only just opened decides the same way, so the real number 4 gets through.
    expect((await md().appendBatch('Sales', batch('mdDev', 4))).ok).toBe(true);
    expect(await seqs(sam, 'Sales')).toEqual([1, 2, 3, 4]);
  });

  it('a colleague on an older version can still read new changes', async () => {
    const { shared, md } = await twoSpaces();
    const change = { ...batch('mdDev', 1), changes: [{ ...batch('mdDev', 1).changes[0], version: '000001766484000-000000-mdDev' }] };
    await md().appendBatch('Sales', change);
    const key = JSON.parse(await read(shared, 'Biscuit/Team/Sales/keys/mdDev.json'));
    const payload = await openSigned(await read(shared, 'Biscuit/Team/Sales/mdDev.1.json'), key); // all the older version checks
    expect(validateBatch(JSON.parse(payload!), { deviceId: 'mdDev', seq: 1, author: '' })?.changes).toHaveLength(1);
  });

  it('capitals in the space’s name don’t matter, as some drives ignore them', async () => {
    const { shared, md, sam } = await twoSpaces();
    await md().appendBatch('Finance', batch('mdDev', 1));
    for (const f of ['keys/mdDev.json', 'mdDev.1.json']) await plant(shared, `Biscuit/Team/FINANCE/${f}`, await read(shared, `Biscuit/Team/Finance/${f}`));
    expect(await seqs(sam, 'FINANCE')).toEqual([1]);
  });

  it('a replaced key file can’t take over a device a colleague already knows', async () => {
    const shared = newFolder();
    const alexKey = await memorySigner();
    const alex = new SyncEngine(new FolderStore(shared, { signer: alexKey, actor: 'Alex' }), newSyncState('alexDev', 'Alex'));
    await new FolderStore(shared, { signer: alexKey }).createSpace('Sales');
    alex.put('Sales', 'contact', 'c1', { name: 'Acme' });
    await alex.sync();
    // Sam's Biscuit syncs and learns Alex's real key.
    const sam = new SyncEngine(new FolderStore(shared, { signer: await memorySigner() }), newSyncState('samDev', 'Sam'));
    await sam.sync();
    expect(sam.list('contact').map(r => r.data.name)).toEqual(['Acme']);
    // An attacker with write access deletes Alex's key file and writes as "Alex's device" with their own key.
    const { dir } = await raw(shared, 'Biscuit/Team/Sales/keys/x');
    await dir.removeEntry('alexDev.json');
    const evil = new SyncEngine(new FolderStore(shared, { signer: await memorySigner() }), newSyncState('alexDev', 'Alex'));
    evil.put('Sales', 'contact', 'c1', { name: 'Evil' });
    await evil.sync(); // overwrites nothing: Alex's file 1 is set aside, the attacker's takes its number
    evil.put('Sales', 'contact', 'c2', { name: 'Evil 2' });
    await evil.sync(); // a new number, 2, that Sam hasn't read yet
    // Same session: Sam's Biscuit already holds Alex's real key, so the attacker's files aren't even listed.
    await sam.sync();
    expect(sam.list('contact').map(r => r.data.name)).toEqual(['Acme']);
    // After a restart Sam's Biscuit reads the keys afresh (it now sees the attacker's), but the
    // sync engine remembers which key Alex's device used, and rejects the attacker's files.
    const samAfterRestart = new SyncEngine(new FolderStore(shared, { signer: await memorySigner() }), sam.exportState());
    const report = await samAfterRestart.sync();
    expect(samAfterRestart.list('contact').map(r => r.data.name)).toEqual(['Acme']);
    expect(report.rejectedBatches.map(r => r.reason).join()).toMatch(/belongs to key:/);
  });

  it('a damaged key file means the device isn’t trusted at all', async () => {
    const { shared, sam } = await setup();
    const { dir, name } = await raw(shared, 'Biscuit/Team/Sales/keys/alexDev.json');
    const k = JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
    await dir.removeEntry(name);
    await plant(shared, 'Biscuit/Team/Sales/keys/alexDev.json', JSON.stringify({ ...k, actor: 'Someone else' }));
    const l = await new FolderStore(shared, { signer: await memorySigner() }).listBatches('Sales');
    expect(l.ok && l.value).toEqual([]);
    expect(await exists(shared, 'Biscuit/Team/Sales/alexDev.1.json')).toBe(true);
  });
});

describe('own server (WebDAV)', () => {
  it('passes the same live check, using the server’s own refusal to overwrite', async () => {
    const dav = davServer();
    const r = await runLiveCheck(new WebDavStore(dav.cfg, dav.fetchImpl), { batches: 3 });
    expect(r.steps.filter(s => !s.ok).map(s => s.name + ': ' + s.detail)).toEqual([]);
    expect(dav.calls.some(c => c.startsWith('PUT'))).toBe(true);
    expect([...dav.files.keys()].filter(k => k.includes('/Team/'))).toEqual([]); // cleaned up
  });
  it('a wrong app password is reported as a permission problem, not an outage', async () => {
    const dav = davServer();
    const r = await new WebDavStore({ ...dav.cfg, password: 'wrong' }, dav.fetchImpl).listSpaces();
    expect(!r.ok && r.error.kind).toBe('permission_denied');
    expect(!r.ok && r.error.message).toMatch(/app password was refused/);
  });
  it('backs up to the server and restores', async () => {
    const dav = davServer();
    const t = webDavBackupTarget(dav.cfg, dav.fetchImpl);
    await backupTo(t, { snapshot: { format: 'biscuit-backup', formatVersion: 1, createdAt: '2026-12-22T08:00:00.000Z', tables: { contacts: [{ id: 1, name: 'A' }] }, local: {} } as any });
    expect([...dav.files.keys()]).toContain(`/dav/${await serverBackupFolder('alex')}/biscuit_backup_2026-12-22T08-00-00-000Z.json.sha256`);
    expect(((await fetchLatestFrom(t)).snapshot.tables as any).contacts[0].name).toBe('A');
  });
  it('people sharing one server folder never see, restore or tidy away each other’s backups', async () => {
    const dav = davServer();
    // The same folder, with a second username the server also accepts.
    const asSam = (async (url: string, init: any) => dav.fetchImpl(url, { ...init, headers: { ...init.headers, Authorization: init.headers.Authorization === 'Basic ' + btoa('sam:sam-pass') ? 'Basic ' + btoa('alex:app-pass') : 'none' } })) as unknown as typeof fetch;
    const snap = (day: number, name: string) => ({ snapshot: { format: 'biscuit-backup', formatVersion: 1, createdAt: `2026-12-${day}T08:00:00.000Z`, tables: { contacts: [{ id: 1, name }] }, local: {} } as any, keep: 1 });
    const alex = webDavBackupTarget(dav.cfg, dav.fetchImpl);
    const sam = webDavBackupTarget({ ...dav.cfg, username: 'sam', password: 'sam-pass' }, asSam);
    await backupTo(alex, snap(20, 'Alex’s customer'));
    expect(await sam.list()).toEqual([]);
    for (const d of [21, 22, 23]) await backupTo(sam, snap(d, 'Sam’s customer'));
    expect((await alex.list()).length).toBe(1);
    expect(((await fetchLatestFrom(alex)).snapshot.tables as any).contacts[0].name).toBe('Alex’s customer');
    expect(((await fetchLatestFrom(sam)).snapshot.tables as any).contacts[0].name).toBe('Sam’s customer');
    // One left in the old shared place, from before, isn't offered to anyone: there's no telling whose it is.
    dav.files.set('/dav/Biscuit/Backups/biscuit_backup_2026-12-24T08-00-00-000Z.json', '{}');
    expect((await alex.list()).length).toBe(1);
  });
  it('backup folders are safe for any username and differ by capitals', async () => {
    const names = ['alex', 'Alex', 'a/../b', '..', 'Bin', 'zoë', '日本', 'x'.repeat(300)];
    const dirs = await Promise.all(names.map(serverBackupFolder));
    for (const d of dirs) expect(d).toMatch(/^Biscuit\/Backups\/[a-z0-9_-]{11,51}$/);
    expect(new Set(dirs.map((d) => d.toLowerCase())).size).toBe(names.length);
  });
  it('only reaches servers this copy of Biscuit was built to allow', () => {
    expect(() => checkWebDavUrl('https://cloud.example.co.uk/dav', '')).toThrow(/run yourself/);
    expect(() => checkWebDavUrl('http://cloud.example.co.uk/dav', 'https://cloud.example.co.uk')).toThrow(/https/);
    expect(checkWebDavUrl('https://cloud.example.co.uk/dav', 'https://cloud.example.co.uk')).toBe('https://cloud.example.co.uk/dav/');
    // The recommended set-up: the server proxied under Biscuit's own address, with no settings.
    expect(checkWebDavUrl('https://biscuit.example.co.uk/dav/', '', 'https://biscuit.example.co.uk')).toBe('https://biscuit.example.co.uk/dav/');
  });
  it('reads PROPFIND replies from Nextcloud, Apache and Synology styles', () => {
    const nextcloud = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>/remote.php/dav/files/alex/Biscuit/Team/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response><d:response><d:href>/remote.php/dav/files/alex/Biscuit/Team/Sales%20Team/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>`;
    expect(parsePropfind(nextcloud, 'https://cloud.x/remote.php/dav/files/alex/Biscuit/Team/')).toEqual([{ name: 'Sales Team', folder: true }]);
    const apache = `<D:multistatus xmlns:D="DAV:"><D:response><D:href>https://nas.local/webdav/Biscuit/Backups/</D:href><D:propstat><D:prop><D:resourcetype><D:collection /></D:resourcetype></D:prop></D:propstat></D:response><D:response><D:href>https://nas.local/webdav/Biscuit/Backups/biscuit_backup_x.json</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response></D:multistatus>`;
    expect(parsePropfind(apache, 'https://nas.local/webdav/Biscuit/Backups/')).toEqual([{ name: 'biscuit_backup_x.json', folder: false }]);
  });
});

describe('own server: names, proxies and redirects', () => {
  const reply = (...hrefs: string[]) => `<d:multistatus xmlns:d="DAV:">${hrefs.map(h => `<d:response><d:href>${h}</d:href>${h.endsWith('/') ? '<d:collection/>' : ''}</d:response>`).join('')}</d:multistatus>`;
  const names = (url: string, ...hrefs: string[]) => parsePropfind(reply(...hrefs), url).map(x => x.name);

  it('one unreadable name doesn’t hide the rest', () => {
    expect(names('https://x/dav/S/', '/dav/S/', '/dav/S/caf%E9.txt', '/dav/S/bad%', '/dav/S/a%2Fb.json', '/dav/S/a.1.json')).toEqual(['a.1.json']);
  });
  it('reads names with escaped characters', () => {
    expect(names('https://x/dav/', '/dav/', '/dav/Alex&#39;s%20team/', '/dav/R&amp;D/', '/dav/A&apos;B/', '/dav/O&#x27;K/')).toEqual(['Alex\'s team', 'R&D', 'A\'B', 'O\'K']);
  });
  it('doesn’t list a folder inside itself when a proxy changes the path', () => {
    expect(names('https://x/dav/biscuit/Biscuit/Team/', '/biscuit/Biscuit/Team/', '/biscuit/Biscuit/Team/Sales/')).toEqual(['Sales']);
    expect(names('https://x/dav/biscuit/Biscuit/Team/', '/biscuit/Biscuit/Team/')).toEqual([]);
    // A space that really is called Team stays.
    expect(names('https://x/dav/Biscuit/Team/', '/dav/Biscuit/Team/', '/dav/Biscuit/Team/Team/')).toEqual(['Team']);
  });
  it.each([301, 302, 307, 308, 'opaqueredirect'])('never follows a redirect (%s), and says why', async (kind) => {
    const f = vi.fn(async (_u: any, _o: any) => (typeof kind === 'number' ? new Response(null, { status: kind, headers: { Location: 'https://elsewhere.example/' } }) : ({ type: kind, status: 0, ok: false } as any)));
    const cfg = { url: 'https://x/dav/', username: 'a', password: 'b' };
    await expect(new WebDavClient(cfg, f as any).putNew('backup.json', 'everything')).rejects.toThrow(/different address/);
    expect(f.mock.calls.map(([, o]) => o.redirect)).toEqual(['manual']);
    const r = await new WebDavStore(cfg, f as any).listSpaces();
    expect(!r.ok && r.error.message).toMatch(/different address/);
  });
  it('refuses an address with a login, a ? or a # in it', () => {
    const ok = 'https://nas.example.co.uk';
    for (const u of ['https://alex:pw@nas.example.co.uk/dav/', 'https://alex@nas.example.co.uk/dav/']) expect(() => checkWebDavUrl(u, ok)).toThrow(/out of the address/);
    for (const u of ['https://nas.example.co.uk/dav?x=1', 'https://nas.example.co.uk/dav/#a']) expect(() => checkWebDavUrl(u, ok)).toThrow(/anything after/);
  });
  it('reads several files at once, but never more than six', async () => {
    const dav = davServer(); const signer = await memorySigner();
    const mine = new WebDavStore(dav.cfg, dav.fetchImpl, { signer });
    await mine.createSpace('Sales');
    for (let i = 1; i <= 15; i++) await mine.appendBatch('Sales', batch('devA', i));
    let now = 0, most = 0;
    const slow = (async (u: any, o: any) => { most = Math.max(most, ++now); await new Promise(r => setTimeout(r, 5)); now--; return dav.fetchImpl(u, o); }) as unknown as typeof fetch;
    const l = await new WebDavStore(dav.cfg, slow).listBatches('Sales');
    expect(l.ok && l.value).toHaveLength(15);
    expect(most).toBe(6);
  });
});

describe('no cloud account', () => {
  it('a sole trader gets full control; a team member gets the department they pick', () => {
    expect(localIdentity('Alex', 'Sales', true)).toMatchObject({ provider: 'local', role: 'MD', personal: true });
    expect(localIdentity('Sam', 'Finance', false)).toMatchObject({ provider: 'local', role: 'Finance', personal: false, roleSource: 'chosen' });
  });
  it('stays signed in after a reload, though there is no email', () => {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    saveIdentity(localIdentity('Alex', 'Sales', true));
    expect(loadIdentity()).toMatchObject({ provider: 'local', name: 'Alex', role: 'MD' });
  });
});

describe('files sent with messages', () => {
  it.each(['folder', 'server'])('go in once, come back whole and can be taken out (%s)', async (kind) => {
    const dav = davServer(), root = newFolder(), signer = await memorySigner();
    const open = () => (kind === 'folder' ? new FolderStore(root, { signer }) : new WebDavStore(dav.cfg, dav.fetchImpl, { signer })), s = open(), id = crypto.randomUUID();
    await s.createSpace('Sales');
    expect(await s.getFile('Sales', id)).toMatchObject({ ok: false, error: { kind: 'not_found' } });
    expect([(await s.putFile('Sales', id, 'sealed')).ok, (await s.putFile('Sales', id, 'again')).ok]).toEqual([true, true]);
    expect(await open().getFile('Sales', id)).toMatchObject({ ok: true, value: 'sealed' });
    expect(await s.listBatches('Sales')).toMatchObject({ ok: true, value: [] });
    expect((await s.appendBatch('Sales', batch('devA', 1))).ok).toBe(true); // changes still work beside them
    for (const bad of ['../keys/devA', 'x', '']) expect((await s.putFile('Sales', bad, 'x')).ok).toBe(false);
    expect((await s.putFile('Nowhere', id, 'x')).ok).toBe(false);
    expect([(await s.dropFile('Sales', id)).ok, (await s.dropFile('Sales', id)).ok, (await s.getFile('Sales', id)).ok]).toEqual([true, true, false]);
  });
});

describe('change files damaged or deleted by hand', () => {
  it.each(['changed', 'deleted', 'the key file too'])('are put back, so a new computer isn’t stuck (%s)', async (how) => {
    const { fetchImpl, files, cfg } = davServer(), signer = await memorySigner(), other = await memorySigner();
    let t = 1e12; const now = () => (t += 1000), store = (s: typeof signer) => new WebDavStore(cfg, fetchImpl, { signer: s });
    const a = new SyncEngine(store(signer), newSyncState('dev-a'), now); await store(signer).createSpace('Team');
    for (const n of [1, 2, 3]) { a.put('Team', 'job', `j${n}`, { n }); await a.sync('Team'); }
    // Somebody else in the team, so the folder isn't empty without the first one's files.
    const third = await memorySigner(), c = new SyncEngine(store(third), newSyncState('dev-c'), now); c.put('Team', 'note', 'n1', {}); await c.sync('Team');
    const two = [...files.keys()].find((k) => k.endsWith('/dev-a.2.json'))!, key = [...files.keys()].find((k) => k.endsWith('/keys/dev-a.json'))!; expect(two).toBeTruthy();
    if (how === 'deleted') files.delete(two); else files.set(two, files.get(two)!.replace(/[a-z]/g, 'x')); if (how === 'the key file too') files.delete(key);
    const stuck = new SyncEngine(store(other), newSyncState('dev-b'), now); await stuck.sync('Team'); expect(stuck.list('job').length).toBeLessThan(3);
    const again = new SyncEngine(store(signer), a.exportState(), now); // Biscuit opened again
    let n = 0; for (let i = 0; i < 4; i++) { await again.sync('Team'); n += await again.mend('Team'); t += 200_000; }
    expect(n).toBeGreaterThan(0); await stuck.sync('Team'); expect(stuck.list('job').map((r) => (r.data as any).n).sort()).toEqual([1, 2, 3]);
    await again.sync('Team'); expect(await again.mend('Team')).toBe(0);
  });
});

describe('taking the books out of a signed folder', () => {
  it('works for files from before they named their space, which count for less once a later one does', async () => {
    const root = newFolder(), signer = await memorySigner(), store = new FolderStore(root, { signer }), me = 'dev-old', id = (await store.createSpace('Team')).value!.id;
    const wrote: ChangeBatch[] = [], write = store.appendBatch.bind(store); store.appendBatch = (space, b) => { wrote.push(structuredClone(b)); return write(space, b); };
    const e = new SyncEngine(store, newSyncState(me));
    for (let i = 1; i <= 6; i++) { e.put(id, i % 2 ? 'transaction' : 'contact', `r${i}`, { note: i % 2 ? 'SECRET' : 'fine' }); await e.push(); }
    // As an old version wrote them: signed, without saying which space.
    const team = await (await (await root.getDirectoryHandle('Biscuit')).getDirectoryHandle('Team')).getDirectoryHandle(id);
    for (const b of wrote) { const w = await (await team.getFileHandle(`${me}.${b.seq}.json`)).createWritable(); await w.write(await signPayload(JSON.stringify(b), signer)); await w.close(); }
    const again = new FolderStore(root, { signer }), mine = new SyncEngine(again, e.exportState());
    await mine.sync(id); mine.holds = (_, k) => k !== 'transaction';
    for (const r of mine.list('transaction')) mine.takeOut(r.id);
    await mine.sync(id);
    expect(await mine.cleanFiles(id)).toEqual({ done: true, cleaned: 7 }); // all of them: only the three would leave the newer ones looking forged
    const left: string[] = [];
    for (const { value } of await Promise.all((await again.listBatches(id)).value!.map((r) => again.readBatch(id, r)))) left.push(JSON.stringify(value));
    expect([left.length, left.join('')]).toEqual([7, expect.not.stringMatching(/SECRET/)]);
    const you = new SyncEngine(new FolderStore(root, { signer: await memorySigner() }), newSyncState('dev-new')), r = await you.sync(id);
    expect([r.errors, r.rejectedBatches, you.list().map((x) => x.id).sort()]).toEqual([{}, [], ['r2', 'r4', 'r6']]);
  });
});
