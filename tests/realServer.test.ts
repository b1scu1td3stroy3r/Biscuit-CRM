// Runs Biscuit's WebDAV storage against a real WebDAV server (not a simulation).
// Opt-in: skipped unless REAL_DAV_URL (plus REAL_DAV_USER / REAL_DAV_PASS) points at a real server, e.g. a NAS.
// REAL_DAV_URL=https://nas.local:5006/biscuit/ REAL_DAV_USER=you REAL_DAV_PASS=app-password npx vitest run tests/realServer.test.ts
import { describe, it, expect } from 'vitest';
import { serverBackupFolder, WebDavStore, webDavBackupTarget, WebDavClient } from '../packages/storage/src/sync/webdavStore';
import { runLiveCheck } from '../packages/storage/src/sync/liveCheck';
import { backupTo, fetchLatestFrom } from '../packages/storage/src/driveBackup';
import { memorySigner, signPayload } from '../packages/storage/src/sync/signing';
import { SyncEngine, newSyncState } from '../packages/storage/src/sync/engine';

const url = process.env.REAL_DAV_URL!;
const cfg = { url, username: process.env.REAL_DAV_USER!, password: process.env.REAL_DAV_PASS! };
const label = process.env.REAL_DAV_LABEL || 'server';
const realFetch = ((i: any, o: any) => fetch(i, o)) as typeof fetch;

describe.skipIf(!url)(`real WebDAV: ${label}`, () => {
  it('live check', async () => {
    const r = await runLiveCheck(new WebDavStore(cfg, realFetch, { signer: await memorySigner() }), { batches: 10 });
    for (const s of r.steps) console.log(`[${label}] ${s.ok ? 'PASS' : 'FAIL'} ${s.name}: ${s.detail} (${s.ms} ms)`);
    expect(r.ok).toBe(true);
  }, 180000);

  it('backup, verify, restore, and bin older copies', async () => {
    const t = webDavBackupTarget(cfg, realFetch);
    const snap = (at: string, n: number) => ({ format: 'biscuit-backup', formatVersion: 1, createdAt: at, tables: { contacts: Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Customer ${i + 1}` })) }, local: {} }) as any;
    const base = Date.now(); // unique names each run: the server refuses to overwrite
    for (const i of [0, 1, 2]) await backupTo(t, { snapshot: snap(new Date(base + i * 86400000).toISOString(), 500 + i), keep: 1 });
    const latest = await fetchLatestFrom(t);
    console.log(`[${label}] restore: ${(latest.snapshot.tables as any).contacts.length} contacts from ${latest.file.name}`);
    expect((latest.snapshot.tables as any).contacts.length).toBe(502);
    // Moving is what a misconfigured proxy breaks, and Biscuit only warns about it.
    const dav = new WebDavClient(cfg, realFetch);
    const id = latest.file.name;
    await t.bin(id);
    expect((await dav.list(`${await serverBackupFolder(cfg.username)}/Bin`))?.some((x) => x.name === id)).toBe(true);
    // Bigger than the 1 MB some proxies allow by default.
    await dav.putNew(`${await serverBackupFolder(cfg.username)}/Bin/size-check-${base}.json`, 'x'.repeat(3_000_000));
    await dav.remove(`${await serverBackupFolder(cfg.username)}/Bin/size-check-${base}.json`);
  }, 180000);

  it('two people sync through it, and a hand-planted forgery is ignored', async () => {
    const tKey = await memorySigner(), sKey = await memorySigner();
    const space = `Signed test ${Date.now()}`;
    await new WebDavStore(cfg, realFetch, { signer: tKey }).createSpace(space);
    const alex = new SyncEngine(new WebDavStore(cfg, realFetch, { signer: tKey, actor: 'Alex' }), newSyncState('alexDev', 'Alex'));
    const sam = new SyncEngine(new WebDavStore(cfg, realFetch, { signer: sKey, actor: 'Sam' }), newSyncState('samDev', 'Sam'));
    alex.put(space, 'contact', 'c1', { name: 'Acme' }); await alex.sync();
    sam.put(space, 'contact', 'c2', { name: 'Brightside' }); await sam.sync(); await alex.sync();
    console.log(`[${label}] Alex sees: ${alex.list('contact').map(r => r.data.name).sort()}; Sam sees: ${sam.list('contact').map(r => r.data.name).sort()}`);
    expect(alex.list('contact').length).toBe(2);
    // An attacker with the password plants a file under Alex's device, signed with another key.
    const dav = new WebDavClient(cfg, realFetch);
    const forged = await signPayload(JSON.stringify({ format: 'biscuit-changes', formatVersion: 1, deviceId: 'alexDev', seq: 2, createdAt: new Date().toISOString(), changes: [] }), await memorySigner());
    await dav.putNew(`Biscuit/Team/${space}/alexDev.2.json`, forged);
    await sam.sync();
    const refs = await new WebDavStore(cfg, realFetch, { signer: sKey }).listBatches(space);
    console.log(`[${label}] files listed after forgery: ${refs.ok && refs.value.map(r => `${r.deviceId}.${r.seq}`).sort()}`);
    expect(refs.ok && refs.value.some(r => r.deviceId === 'alexDev' && r.seq === 2)).toBe(false);
    // Alex's next real change sets the forgery aside and goes through.
    alex.put(space, 'contact', 'c3', { name: 'Clarke' }); await alex.sync(); await sam.sync();
    console.log(`[${label}] after Alex's next change, Sam sees: ${sam.list('contact').map(r => r.data.name).sort()}`);
    expect(sam.list('contact').map(r => r.data.name).sort()).toEqual(['Acme', 'Brightside', 'Clarke']);
    await new WebDavStore(cfg, realFetch, { signer: tKey }).removeSpace(space);
  }, 180000);
});
