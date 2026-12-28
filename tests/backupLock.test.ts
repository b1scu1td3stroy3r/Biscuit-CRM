import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { checkSecret, isSealed, LOCK_SETTING, newLock, NewLock, openSealed, passphraseProblem, readableSheetAllowed, savedBackupLock, sealBackup, turnOffLock, turnOnLock } from '../packages/storage/src/backupLock';
import { BackupTarget, backupFile, backupTo, binReadableBackups, buildSnapshot, DriveBackupFile, fetchBackup, fetchLatestFrom, getLastVerifiedBackup, isEncryptedFile, maybeAutoBackupTo, oneDriveTarget, openBackup, restoreSnapshot, sha256Hex } from '../packages/storage/src/driveBackup';
import { logAuditEvent } from '../packages/storage/src/auditLogger';
import { syncOutboxToGoogleSheets } from '../packages/storage/src/sheetsSync';
import { folderBackupTarget } from '../packages/storage/src/sync/folderStore';

// Turning a passphrase into a key is slow on purpose, and some of these do it many times.
vi.setConfig({ testTimeout: 30_000 });

const PASS = 'kettle orbit velvet lantern';
const store = new Map<string, string>();

/** Somewhere to keep backups that a hostile person can also write to. */
function cloud() {
  const files: (DriveBackupFile & { body: string })[] = [];
  const target: BackupTarget = {
    provider: 'google', label: 'the test cloud',
    upload: async (name, body, sha256) => { files.push({ id: `f${files.length}`, name, body, sha256, createdTime: new Date(Date.UTC(2026, 11, 27, 10, files.length)).toISOString() }); return { id: `f${files.length - 1}` }; },
    download: async (id) => files.find((f) => f.id === id)!.body,
    list: async () => files.map(({ body: _, ...f }) => f).sort((a, b) => b.createdTime.localeCompare(a.createdTime)),
    companyFiles: async () => [],
    bin: async (id) => void files.splice(files.findIndex((f) => f.id === id), 1),
  };
  return { files, target };
}

let made: NewLock;
const turnOn = async () => { made = await newLock(PASS); await turnOnLock(made, { passphrase: PASS, recovery: made.recovery }, JSON.stringify(await buildSnapshot())); return made; };
/** The same person in a browser with nothing in it. */
const freshBrowser = async () => { store.clear(); for (const t of db.tables) await t.clear(); };

beforeEach(async () => {
  await freshBrowser();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0 });
  await db.contacts.bulkAdd([{ name: 'Priya Shah', company: 'Acme Secret Ltd', email: 'priya@example.com', stage: 'Sales', accountNumber: 'A1' }, { name: 'Zoë 🍪', email: 'z@example.com', stage: 'Lead', accountNumber: 'A2' }] as any);
});

describe('turning it on', () => {
  it('needs a passphrase worth having', () => {
    for (const p of ['short', 'aaaaaaaaaaaaaaaaaaaa', '123456789012345678', 'passwordpassword123', 'qwertyuiopasdfgh', 'correct horse battery staple', 'biscuitbiscuitbiscuit', '              a']) expect(passphraseProblem(p), p).toBeTruthy();
    for (const p of [PASS, 'Mein Hund frisst gern Käse', '紅茶 と ビスケット が とても 好き です']) expect(passphraseProblem(p), p).toBeNull();
  });
  it('changes nothing until both ways back in have been shown to work', async () => {
    const m = await newLock(PASS), other = await newLock(PASS), plain = '{"a":1}';
    const swapped = `${m.recovery.slice(0, -1)}${m.recovery.endsWith('7') ? '8' : '7'}`;
    for (const typed of [{ passphrase: 'wrong wrong wrong wrong', recovery: m.recovery }, { passphrase: PASS, recovery: other.recovery }, { passphrase: PASS, recovery: PASS }, { passphrase: PASS, recovery: '' }, { passphrase: PASS, recovery: swapped }, { passphrase: m.recovery, recovery: PASS }]) {
      await expect(turnOnLock(m, typed, plain)).rejects.toThrow();
      expect(await savedBackupLock()).toBeNull();
    }
    await turnOnLock(m, { passphrase: `  ${PASS} `, recovery: m.recovery.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l') }, plain);
    expect((await savedBackupLock())?.keyId).toBe(m.lock.keyId);
  });
  it('recovery keys are long, different and catch slips', async () => {
    const keys = await Promise.all([newLock(PASS), newLock(PASS)]);
    expect(keys[0].recovery).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){8}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(keys[0].recovery).not.toBe(keys[1].recovery);
    await turnOnLock(keys[0], { passphrase: PASS, recovery: keys[0].recovery }, 'x');
    const sealed = await sealBackup('x', (await savedBackupLock())!);
    const c = keys[0].recovery;
    for (const at of [0, 7, 20, 43]) await expect(openSealed(sealed, c.slice(0, at) + (c[at] === 'A' ? 'B' : 'A') + c.slice(at + 1))).rejects.toThrow(/mistake in it/);
  });
  it('this browser’s key can only encrypt, and can’t be taken out', async () => {
    await turnOn();
    const { key } = (await savedBackupLock())!;
    expect([key.extractable, key.usages]).toEqual([false, ['encrypt']]);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    await expect(crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, new Uint8Array(32))).rejects.toThrow();
  });
});

describe('backing up', () => {
  it('puts nothing readable in the cloud, and either secret opens it', async () => {
    const m = await turnOn();
    const c = cloud();
    const v = await backupTo(c.target);
    expect([v.encrypted, c.files[0].name.endsWith('Z-encrypted.json')]).toEqual([true, true]);
    for (const word of ['Priya', 'Acme', 'example.com', 'contacts', PASS, m.recovery]) expect(c.files[0].body).not.toContain(word);
    for (const secret of [PASS, m.recovery]) {
      const got = await fetchLatestFrom(c.target, secret);
      expect(got.snapshot.tables.contacts.map((x: any) => x.name)).toEqual(['Priya Shah', 'Zoë 🍪']);
      // The key itself isn't in there either, in either form.
      expect(JSON.stringify(got.snapshot)).not.toContain(LOCK_SETTING);
    }
    await expect(fetchLatestFrom(c.target)).rejects.toMatchObject({ kind: 'locked' });
    await expect(fetchLatestFrom(c.target, 'not the right words at all')).rejects.toThrow(new RegExp(m.lock.keyId));
  });
  it('never repeats itself, even for the same records', async () => {
    await turnOn();
    const lock = (await savedBackupLock())!;
    const [a, b] = [await sealBackup('same', lock), await sealBackup('same', lock)].map((s) => JSON.parse(s));
    expect(a.data).not.toBe(b.data);
    expect(JSON.parse(a.header).iv).not.toBe(JSON.parse(b.header).iv);
  });
  it('fails rather than write a readable one when the key is no good', async () => {
    await turnOn();
    for (const value of [undefined, {}, { ...(await savedBackupLock())!, key: {} }, 'on', null]) {
      await db.settings.put({ key: LOCK_SETTING, value, updatedAt: 't' } as any);
      const c = cloud();
      await expect(backupTo(c.target)).rejects.toMatchObject({ kind: 'locked' });
      await expect(backupFile()).rejects.toMatchObject({ kind: 'locked' });
      await expect(readableSheetAllowed()).rejects.toMatchObject({ kind: 'locked' });
      expect(await maybeAutoBackupTo(c.target)).toBeNull();
      expect(c.files).toEqual([]);
    }
  });
  it('the names still sort, list and carry a checksum in OneDrive and a folder', async () => {
    await turnOn();
    const sha = 'a'.repeat(64);
    let put = '';
    const f = vi.fn(async (url: string, init: any = {}) => {
      if (init.method === 'PUT') { put = decodeURIComponent(/approot:\/([^:]+):/.exec(url)![1]); return new Response('{"id":"1"}'); }
      return new Response(JSON.stringify({ value: [{ id: '1', name: put, createdDateTime: 't', file: {} }] }));
    }) as any;
    const one = oneDriveTarget('t', f);
    await one.upload('biscuit_backup_2026-12-27T10-00-00-000Z-encrypted.json', 'x', sha);
    const [listed] = await one.list();
    expect([listed.sha256, isEncryptedFile(listed)]).toEqual([sha, true]);
    expect(isEncryptedFile({ name: `biscuit_backup_2026-12-27T10-00-00-000Z_${sha}.json` })).toBe(false);

    const files = new Map<string, string>();
    const dir: any = { kind: 'directory', name: 'D', getDirectoryHandle: async () => dir, removeEntry: async (n: string) => void files.delete(n),
      getFileHandle: async (n: string) => ({ kind: 'file', name: n, getFile: async () => ({ text: async () => files.get(n)!, lastModified: 0 }), createWritable: async () => ({ write: async (d: string) => void files.set(n, d), close: async () => {} }) }),
      async *values() { for (const n of files.keys()) yield { kind: 'file', name: n }; } };
    const folder = folderBackupTarget(dir);
    await backupTo(folder);
    expect((await fetchLatestFrom(folder, PASS)).encrypted).toBe(true);
  });
});

describe('someone who can write to the backup folder', () => {
  const setup = async () => { await turnOn(); const c = cloud(); await backupTo(c.target); return c; };
  const swap = async (f: { body: string; sha256?: string }, body: string) => { f.body = body; f.sha256 = await sha256Hex(body); };

  it('can’t change any part of one, even with a new checksum', async () => {
    const c = await setup();
    const was = c.files[0].body, file = JSON.parse(was), head = JSON.parse(file.header);
    const flip = (s: string, at = 5) => s.slice(0, at) + (s[at] === 'A' ? 'B' : 'A') + s.slice(at + 1);
    const pack = (h: any, extra = {}) => JSON.stringify({ ...file, header: JSON.stringify(h), ...extra });
    const tampered = [
      JSON.stringify({ ...file, data: flip(file.data) }), JSON.stringify({ ...file, data: flip(file.data, file.data.length - 8) }), JSON.stringify({ ...file, data: file.data.slice(0, -8) }), JSON.stringify({ ...file, data: '' }),
      pack({ ...head, iv: flip(head.iv) }), pack({ ...head, extra: 1 }), pack({ ...head, keyId: 'AAAA-AAAA' }), pack({ ...head, passphrase: { ...head.passphrase, key: flip(head.passphrase.key) } }),
      pack({ ...head, passphrase: { ...head.passphrase, rounds: 100_000 } }), pack({ ...head, recovery: { ...head.recovery, salt: flip(head.recovery.salt) } }), pack({ ...head, passphrase: head.recovery }),
      `{"format":"biscuit-backup-encrypted"`, '{"format":"biscuit-backup-encrypted","header":"null"}', JSON.stringify({ ...file, header: 7 }), pack({ ...head, iv: '!!' }), pack({ ...head, keyId: { toString: 'x' } }),
    ];
    for (const body of tampered) {
      await swap(c.files[0], body);
      await expect(fetchLatestFrom(c.target, PASS), body.slice(0, 200)).rejects.toMatchObject({ name: 'BackupError' });
    }
    await swap(c.files[0], was);
    expect((await fetchLatestFrom(c.target, PASS)).encrypted).toBe(true);
  });
  it('can’t tie the browser up with a huge amount of work', async () => {
    const c = await setup();
    const file = JSON.parse(c.files[0].body), head = JSON.parse(file.header);
    for (const rounds of [5_000_001, 2 ** 31, -1, 0, 1, 1e999, '600000', null, 600_000.5]) {
      await swap(c.files[0], JSON.stringify({ ...file, header: JSON.stringify({ ...head, passphrase: { ...head.passphrase, rounds } }) }));
      const began = performance.now();
      await expect(fetchLatestFrom(c.target, PASS)).rejects.toMatchObject({ kind: 'invalid_backup' });
      expect(performance.now() - began).toBeLessThan(500);
    }
  });
  it('can’t pass off a readable file as an encrypted one', async () => {
    const c = await setup();
    await swap(c.files[0], JSON.stringify(await buildSnapshot()));
    await expect(fetchLatestFrom(c.target, PASS)).rejects.toThrow(/may have swapped/);
  });
  it('can’t swap the insides of two backups', async () => {
    const c = await setup();
    await backupTo(c.target);
    const [a, b] = c.files.map((f) => JSON.parse(f.body));
    await swap(c.files[1], JSON.stringify({ ...a, header: b.header }));
    await expect(fetchLatestFrom(c.target, PASS)).rejects.toThrow(/been changed/);
  });
});

describe('getting it back', () => {
  it('in a new browser, and carries on encrypting there', async () => {
    const m = await turnOn();
    const c = cloud();
    await backupTo(c.target);
    await freshBrowser();
    const got = await fetchLatestFrom(c.target, m.recovery);
    await restoreSnapshot(got.snapshot);
    expect(await db.contacts.count()).toBe(2);
    expect(await savedBackupLock()).toBeNull();
    await got.adopt();
    expect((await savedBackupLock())?.keyId).toBe(m.lock.keyId);
    const v = await backupTo(c.target);
    expect(v.encrypted).toBe(true);
    expect((await fetchLatestFrom(c.target, PASS)).snapshot.tables.contacts).toHaveLength(2);
    expect((await savedBackupLock())!.key.usages).toEqual(['encrypt']);
  });
  it('a restore keeps this browser’s own key, and a new passphrase leaves old backups on the old one', async () => {
    const first = await turnOn();
    const c = cloud();
    await backupTo(c.target);
    const second = await newLock('window pebble tractor marmalade');
    await turnOnLock(second, { passphrase: 'window pebble tractor marmalade', recovery: second.recovery }, 'x');
    const old = await fetchLatestFrom(c.target, PASS);
    await restoreSnapshot(old.snapshot);
    await old.adopt();
    expect((await savedBackupLock())?.keyId).toBe(second.lock.keyId);
    await backupTo(c.target);
    await expect(fetchLatestFrom(c.target, PASS)).rejects.toMatchObject({ kind: 'locked' });
    await expect(fetchLatestFrom(c.target, first.recovery)).rejects.toMatchObject({ kind: 'locked' });
    expect((await fetchLatestFrom(c.target, 'window pebble tractor marmalade')).encrypted).toBe(true);
  });
  it('a new browser can’t start leaving readable backups beside encrypted ones', async () => {
    await turnOn();
    const c = cloud();
    await backupTo(c.target);
    await freshBrowser();
    await db.contacts.add({ name: 'New', email: '', stage: 'Lead', accountNumber: 'A9' } as any);
    await expect(backupTo(c.target)).rejects.toThrow(/aren’t encrypted|are encrypted, but this browser/);
    expect(await maybeAutoBackupTo(c.target)).toBeNull();
    expect(c.files).toHaveLength(1);
  });
  it('readable backups still work, before and beside', async () => {
    const c = cloud();
    expect((await backupTo(c.target)).encrypted).toBe(false);
    expect(await fetchLatestFrom(c.target)).toMatchObject({ encrypted: false });
    await turnOn();
    expect((await fetchBackup(c.target, (await c.target.list())[0])).snapshot.tables.contacts).toHaveLength(2);
  });
  it('without Biscuit, using only what docs/encrypted-backups.md says', async () => {
    await turnOn();
    const file = JSON.parse((await backupFile()).body), head = JSON.parse(file.header);
    const b = (s: string) => Buffer.from(s, 'base64');
    const open = (key: Buffer, iv: string, data: Buffer, aad: string) => { const d = createDecipheriv('aes-256-gcm', key, b(iv)); d.setAAD(Buffer.from(aad)); d.setAuthTag(data.subarray(-16)); return Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); };
    const w = head.passphrase;
    const key = open(pbkdf2Sync(PASS, b(w.salt), w.rounds, 32, 'sha256'), w.iv, b(w.key), `biscuit-backup-key/1/${head.keyId}/passphrase`);
    const plain = open(key, head.iv, b(file.data), `biscuit-backup-encrypted/1/${file.header}`);
    expect([w.rounds, JSON.parse(plain.toString()).tables.contacts[1].name]).toEqual([600_000, 'Zoë 🍪']);
  });
  it('from a downloaded file, including ones from before', async () => {
    await turnOn();
    const f = await backupFile();
    expect([isSealed(f.body), f.name.endsWith('-encrypted.json')]).toEqual([true, true]);
    expect((await openBackup('renamed.json', f.body, PASS)).snapshot.tables.contacts).toHaveLength(2);
    const old = JSON.stringify({ meta: { app: 'Biscuit CRM', exportedAt: '2026-12-01' }, data: { contacts: [{ id: 1, name: 'Old' }], syncState: [{ key: 'x' }], settings: [{ key: 'api_key', value: 's' }, { key: 'ok', value: 1 }] } }, null, 2);
    const got = await openBackup('biscuit_secure_snapshot_2026-12-01.json', old);
    expect(got.snapshot.tables).toEqual({ contacts: [{ id: 1, name: 'Old' }], settings: [{ key: 'ok', value: 1 }] });
    await expect(openBackup('x.json', '{"meta":{"app":"Other"}}')).rejects.toMatchObject({ kind: 'invalid_backup' });
  });
});

describe('clearing up and turning off', () => {
  it('only bins readable backups once an encrypted one is there', async () => {
    const c = cloud();
    await backupTo(c.target); await backupTo(c.target);
    await expect(binReadableBackups(c.target)).rejects.toThrow(/encrypted backup/);
    await turnOn();
    await expect(binReadableBackups(c.target)).rejects.toThrow(/encrypted backup/);
    await backupTo(c.target);
    const kept = c.files.find(isEncryptedFile)!;
    c.files.splice(c.files.indexOf(kept), 1);
    await expect(binReadableBackups(c.target)).rejects.toThrow(/encrypted backup/);
    expect(c.files).toHaveLength(2);
    c.files.push(kept);
    expect(await binReadableBackups(c.target)).toEqual({ moved: 2, left: 0 });
    expect(c.files.map((f) => f.id)).toEqual([kept.id]);
    // A provider that quietly refuses is reported, not hidden.
    c.files.push({ ...kept, id: 'r', name: 'biscuit_backup_2026-12-27T10-00-00-000Z.json' });
    expect(await binReadableBackups({ ...c.target, bin: async () => {} })).toEqual({ moved: 0, left: 1 });
  });
  it('stops the readable spreadsheet unless asked not to', async () => {
    expect(await readableSheetAllowed()).toBe(true);
    const m = await turnOn();
    expect(await readableSheetAllowed()).toBe(false);
    const net = vi.fn(async () => new Response('{"spreadsheetId":"s"}'));
    vi.stubGlobal('fetch', net);
    expect(await syncOutboxToGoogleSheets('t', 'folder')).toEqual({ syncedCount: 0, sheetId: null });
    await logAuditEvent('t', 'folder', { timestamp: '', actor: 'a', action: 'CREATE_CONTACT', entityId: '1', details: 'Priya' });
    expect(net).not.toHaveBeenCalled();
    await turnOnLock(m, { passphrase: PASS, recovery: m.recovery }, 'x', true);
    expect(await readableSheetAllowed()).toBe(true);
    await syncOutboxToGoogleSheets('t', 'folder');
    expect(net).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('needs the passphrase to turn off', async () => {
    const m = await turnOn();
    expect([await checkSecret(PASS), await checkSecret(m.recovery), await checkSecret('nope'), await checkSecret('')]).toEqual([true, true, false, false]);
    await expect(turnOffLock('a guess that is wrong')).rejects.toThrow(/still encrypted/);
    expect(await savedBackupLock()).not.toBeNull();
    await turnOffLock(PASS);
    expect(await savedBackupLock()).toBeNull();
    expect((await backupTo(cloud().target)).encrypted).toBe(false);
    expect(getLastVerifiedBackup('google')?.encrypted).toBe(false);
  });
});
