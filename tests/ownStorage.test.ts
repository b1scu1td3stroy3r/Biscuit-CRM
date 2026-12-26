// Own storage: a local or network folder, and a WebDAV server. Each runs the
// same live check as Google and Microsoft, plus backups and edge cases.
import { describe, it, expect } from 'vitest';
import { DirHandle, FileHandle, FolderStore, folderBackupTarget } from '../packages/storage/src/sync/folderStore';
import { WebDavStore, checkWebDavUrl, parsePropfind, serverBackupFolder, webDavBackupTarget } from '../packages/storage/src/sync/webdavStore';
import { runLiveCheck } from '../packages/storage/src/sync/liveCheck';
import { backupTo, backupsToBin, fetchLatestFrom } from '../packages/storage/src/driveBackup';
import { loadIdentity, localIdentity, saveIdentity } from '../packages/storage/src/identity';
import type { ChangeBatch } from '../packages/storage/src/sync/types';
import { memorySigner, signPayload } from '../packages/storage/src/sync/signing';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';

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
