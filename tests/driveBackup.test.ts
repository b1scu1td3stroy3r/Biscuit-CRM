import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import {
  BackupError,
  backupToDrive,
  buildSnapshot,
  fetchLatestBackup,
  forgetLastVerified,
  getLastVerifiedBackup,
  newestVerifiedBackup,
  backupLight,
  backupTo,
  backupOffers,
  backupsToBin,
  findCloudBackup,
  googleDriveTarget,
  markRestored,
  maybeAutoBackupTo,
  fetchLatestFrom,
  LAST_VERIFIED_KEY,
  oneDriveTarget,
  parseSnapshot,
  restoreSnapshot,
} from '../packages/storage/src/driveBackup';

// A minimal in-memory Google Drive covering the calls driveBackup makes.
function fakeDrive(opts: { corruptReads?: boolean } = {}) {
  const files = new Map<string, { name: string; body: string; createdTime: string; appProperties: any; trashed: boolean }>();
  let n = 0;
  const fetchImpl = vi.fn(async (url: string, init: any = {}) => {
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url.includes('/upload/drive/v3/files') && init.method === 'POST') {
      const boundary = /boundary=(.+)$/.exec(init.headers['Content-Type'])![1];
      const parts = (init.body as string).split(`--${boundary}`);
      const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
      const body = parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const id = `f${++n}`;
      files.set(id, { name: meta.name, body, createdTime: new Date(2026, 0, 1, 0, n).toISOString(), appProperties: meta.appProperties, trashed: false });
      return json({ id });
    }
    const media = /\/files\/([^?]+)\?alt=media/.exec(url);
    if (media) {
      const f = files.get(decodeURIComponent(media[1]));
      if (!f) return json({}, 404);
      return new Response(opts.corruptReads ? f.body.replace('Acme', 'Evil') : f.body);
    }
    const patch = /\/files\/([^?]+)$/.exec(url);
    if (patch && init.method === 'PATCH') {
      files.get(decodeURIComponent(patch[1]))!.trashed = true;
      return json({});
    }
    if (url.includes('/drive/v3/files?q=')) {
      const list = [...files.entries()]
        .filter(([, f]) => !f.trashed && f.appProperties?.biscuitBackup === '1')
        .sort((a, b) => b[1].createdTime.localeCompare(a[1].createdTime))
        .map(([id, f]) => ({ id, name: f.name, createdTime: f.createdTime, appProperties: f.appProperties }));
      return json({ files: list });
    }
    return json({ error: { message: `unhandled ${url}` } }, 500);
  });
  return { files, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const store = new Map<string, string>();

beforeEach(async () => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  await Promise.all(db.tables.map((t) => t.clear()));
});

async function seed() {
  const empId = await db.employees.add({ name: 'Priya', department: 'Sales', status: 'Active' } as any);
  const contactId = await db.contacts.add({ name: 'Acme Ltd', email: 'a@acme.test', stage: 'Lead', ownerId: empId } as any);
  await db.callLogs.add({ contactId, phoneNumber: '+44', callerName: 'Priya', timestamp: 't', direction: 'Outbound', outcome: 'Busy / No Answer' } as any);
  await db.journalEntries.add({ entryDate: '2026-01-01', reference: 'R1', memo: 'm', debitAccount: '1200', creditAccount: '4000', amount: 120, reconciled: false, createdAt: 't' });
  await db.settings.put({ key: 'company_profile', name: 'Acme' } as any);
  await db.settings.put({ key: 'openBankingCredentials', clientId: 'x', clientSecret: 'hush' } as any);
  await (db as any).cloudBackupConfig.put({ id: 'c', provider: 's3', secretAccessKey: 'hush' });
  await db.localDocs.put({ key: 'biscuit_crm_procurement_pos', value: '[{"id":"PO-1"}]', updatedAt: 't' });
  store.set('biscuit_crm_mailchimp_key', 'secret-mailchimp');
  store.set('biscuit_crm_google_token', 'secret-token');
  return { empId, contactId };
}

describe('buildSnapshot', () => {
  it('includes business data from IndexedDB and localStorage but never secrets', async () => {
    await seed();
    const snap = await buildSnapshot();
    const text = JSON.stringify(snap);
    expect(snap.tables.contacts).toHaveLength(1);
    expect(snap.tables.localDocs).toEqual([{ key: 'biscuit_crm_procurement_pos', value: '[{"id":"PO-1"}]', updatedAt: 't' }]);
    expect(snap.tables.cloudBackupConfig).toBeUndefined();
    expect(snap.tables.settings.map((s: any) => s.key)).toEqual(['company_profile']);
    expect(text).not.toContain('hush');
    expect(text).not.toContain('secret-mailchimp');
    expect(text).not.toContain('secret-token');
  });
});

describe('backupToDrive', () => {
  it('records a backup only after reading it back and matching the hash', async () => {
    await seed();
    const drive = fakeDrive();
    const v = await backupToDrive('tok', 'folder', { fetchImpl: drive.fetchImpl });
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(getLastVerifiedBackup()?.fileId).toBe(v.fileId);
    expect(drive.files.get(v.fileId)!.appProperties.sha256).toBe(v.sha256);
  });

  it('does not count a backup whose read-back differs', async () => {
    await seed();
    const drive = fakeDrive({ corruptReads: true });
    await expect(backupToDrive('tok', 'folder', { fetchImpl: drive.fetchImpl })).rejects.toMatchObject({ kind: 'verification_failed' });
    expect(store.has(LAST_VERIFIED_KEY)).toBe(false);
  });

  it('keeps the newest backups and bins older ones instead of deleting them', async () => {
    await seed();
    const drive = fakeDrive();
    for (let i = 0; i < 4; i++) await backupToDrive('tok', 'folder', { fetchImpl: drive.fetchImpl, keep: 2 });
    const live = [...drive.files.values()].filter((f) => !f.trashed);
    expect(live).toHaveLength(2);
    expect(drive.files.size).toBe(4);
  });
});

describe('restore', () => {
  it('round-trips through Drive and keeps record IDs, so links between records survive', async () => {
    const { empId, contactId } = await seed();
    const drive = fakeDrive();
    await backupToDrive('tok', 'folder', { fetchImpl: drive.fetchImpl });

    // Simulate a wiped browser.
    await Promise.all(db.tables.map((t) => t.clear()));
    store.clear();

    const { snapshot } = await fetchLatestBackup('tok', 'folder', drive.fetchImpl);
    const res = await restoreSnapshot(snapshot);
    expect(res.rows).toBeGreaterThan(0);
    const contact = await db.contacts.get(contactId);
    expect(contact?.ownerId).toBe(empId);
    expect((await db.callLogs.toArray())[0].contactId).toBe(contactId);
    expect(await db.journalEntries.count()).toBe(1);
    // The old JSON block is moved into its own table on restore.
    expect((await db.table('purchaseOrders').get('PO-1'))?.id).toBe('PO-1');
    expect(await db.localDocs.get('biscuit_crm_procurement_pos')).toBeUndefined();
  });

  it('refuses a backup that does not match its recorded checksum', async () => {
    await seed();
    const drive = fakeDrive();
    const v = await backupToDrive('tok', 'folder', { fetchImpl: drive.fetchImpl });
    drive.files.get(v.fileId)!.body = drive.files.get(v.fileId)!.body.replace('Acme', 'Evil');
    await expect(fetchLatestBackup('tok', 'folder', drive.fetchImpl)).rejects.toMatchObject({ kind: 'verification_failed' });
  });
});

describe('parseSnapshot rejects untrusted shapes', () => {
  const base = { format: 'biscuit-backup', formatVersion: 1, createdAt: 't', tables: { contacts: [] }, local: {} };
  const bad = (o: unknown) => () => parseSnapshot(JSON.stringify(o));

  it('accepts a valid backup', () => {
    expect(parseSnapshot(JSON.stringify(base)).tables.contacts).toEqual([]);
  });
  it.each([
    ['a non-Biscuit file', { ...base, format: 'other' }],
    ['a newer format', { ...base, formatVersion: 99 }],
    ['an unknown table', { ...base, tables: { evil: [] } }],
    ['the secrets table', { ...base, tables: { cloudBackupConfig: [] } }],
    ['non-object rows', { ...base, tables: { contacts: [1] } }],
    ['an unlisted localStorage key', { ...base, local: { biscuit_crm_google_token: 'x' } }],
  ])('rejects %s', (_label, o) => {
    expect(bad(o)).toThrow(BackupError);
  });
  it('rejects prototype keys anywhere in the data', () => {
    const text = JSON.stringify(base).replace('"contacts":[]', '"contacts":[{"name":"x","nested":{"__proto__":{"admin":true}}}]');
    expect(() => parseSnapshot(text)).toThrow(/forbidden key/);
  });
});

// A minimal OneDrive app folder covering the Graph calls oneDriveTarget makes.
function fakeOneDrive() {
  const items = new Map<string, { name: string; body: string; createdDateTime: string; deleted: boolean }>();
  let n = 0;
  const fetchImpl = vi.fn(async (url: string, init: any = {}) => {
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    const put = /\/me\/drive\/special\/approot:\/(.+):\/content/.exec(url);
    if (put && init.method === 'PUT') {
      const name = decodeURIComponent(put[1]);
      if ([...items.values()].some((i) => i.name === name && !i.deleted)) return json({ error: { message: 'nameAlreadyExists' } }, 409);
      const id = `od${++n}`;
      items.set(id, { name, body: init.body, createdDateTime: new Date(2026, 0, 1, 0, n).toISOString(), deleted: false });
      return json({ id, name });
    }
    const content = /\/me\/drive\/items\/([^/]+)\/content$/.exec(url);
    if (content) {
      const i = items.get(decodeURIComponent(content[1]));
      return i && !i.deleted ? new Response(i.body) : json({}, 404);
    }
    if (url.includes('/me/drive/special/approot/children')) {
      const value = [...items.entries()].filter(([, i]) => !i.deleted).map(([id, i]) => ({ id, name: i.name, createdDateTime: i.createdDateTime, file: {} }));
      value.push({ id: 'other', name: 'notes.txt', createdDateTime: '2026-01-01T00:00:00Z', file: {} });
      return json({ value });
    }
    const del = /\/me\/drive\/items\/([^/?]+)$/.exec(url);
    if (del && init.method === 'DELETE') {
      items.get(decodeURIComponent(del[1]))!.deleted = true;
      return new Response(null, { status: 204 });
    }
    return json({ error: { message: `unhandled ${url}` } }, 500);
  });
  return { items, fetchImpl: fetchImpl as unknown as typeof fetch };
}

describe('OneDrive backups', () => {
  it('backs up to the app folder with the checksum in the name, and restores into a wiped browser', async () => {
    const { contactId, empId } = await seed();
    const od = fakeOneDrive();
    const target = oneDriveTarget('ms-token', od.fetchImpl);
    const v = await backupTo(target);
    expect(v.provider).toBe('microsoft');
    expect(od.items.get(v.fileId)!.name).toMatch(new RegExp(`_${v.sha256}\\.json$`));
    expect(getLastVerifiedBackup('microsoft')?.fileId).toBe(v.fileId);
    expect(getLastVerifiedBackup('google')).toBeNull();

    await Promise.all(db.tables.map((t) => t.clear()));
    const { snapshot } = await fetchLatestFrom(target);
    await restoreSnapshot(snapshot);
    expect((await db.contacts.get(contactId))?.ownerId).toBe(empId);
  });

  it('ignores files in the folder that are not Biscuit backups, and bins old ones', async () => {
    await seed();
    const od = fakeOneDrive();
    const target = oneDriveTarget('ms-token', od.fetchImpl);
    for (let i = 0; i < 3; i++) await backupTo(target, { keep: 2 });
    const live = (await target.list()).map((f) => f.name);
    expect(live).toHaveLength(2);
    expect(live.some((n) => n === 'notes.txt')).toBe(false);
    expect([...od.items.values()].filter((i) => i.deleted)).toHaveLength(1);
  });

  it('refuses a OneDrive backup that was changed after it was written', async () => {
    await seed();
    const od = fakeOneDrive();
    const target = oneDriveTarget('ms-token', od.fetchImpl);
    const v = await backupTo(target);
    od.items.get(v.fileId)!.body = od.items.get(v.fileId)!.body.replace('Acme', 'Evil');
    await expect(fetchLatestFrom(target)).rejects.toMatchObject({ kind: 'verification_failed' });
  });
});

describe('escapeDriveQuery', () => {
  it('escapes backslashes before quotes, so a value cannot break out of the query', async () => {
    const { escapeDriveQuery } = await import('../packages/storage/src/driveBackup');
    expect(escapeDriveQuery("a'b")).toBe("a\\'b");
    expect(escapeDriveQuery('a\\b')).toBe('a\\\\b');
    expect(escapeDriveQuery("x\\' or name contains '")).toBe("x\\\\\\' or name contains \\'");
  });
});

describe('older backups', () => {
  it('restores the old localStorage section into IndexedDB', async () => {
    const snapshot = parseSnapshot(JSON.stringify({
      format: 'biscuit-backup', formatVersion: 1, createdAt: '2026-12-01T00:00:00.000Z',
      tables: { contacts: [] }, local: { biscuit_crm_credit_notes: '[{"id":"CN-1"}]' },
    }));
    await restoreSnapshot(snapshot);
    expect((await db.table('creditNotes').get('CN-1'))?.id).toBe('CN-1');
    expect(await db.localDocs.get('biscuit_crm_credit_notes')).toBeUndefined();
    expect(store.has('biscuit_crm_credit_notes')).toBe(false);
  });
});

describe('a new or cleared browser', () => {
  const store = new Map<string, string>();
  beforeEach(async () => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    await Promise.all(db.tables.map((t) => t.clear()));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  // Backups are stamped with the real time, so this has to start from it. A fixed date fails once it has passed.
  let clock = Date.now();
  /** Automatic backups run at most every ten minutes, so move time on. */
  const auto = (t: ReturnType<typeof googleDriveTarget>) => { clock += 3_600_000; vi.spyOn(Date, 'now').mockReturnValue(clock); return maybeAutoBackupTo(t); };
  const customer = (n: number) => ({ accountNumber: `ACC-${n}`, name: `C${n}`, company: 'Acme', email: '', stage: 'Won', updatedAt: '' }) as any;
  const setUp = async () => {
    const target = googleDriveTarget('tok', 'folder', fakeDrive().fetchImpl as any);
    await db.contacts.bulkAdd(Array.from({ length: 12 }, (_, i) => customer(i)));
    const good = await backupTo(target);
    await db.contacts.clear();
    return { target, good };
  };

  it('never puts an empty backup on top of a good one, and offers the good one', async () => {
    const { target, good } = await setUp();
    store.clear();
    await db.employees.add({ name: 'Me' } as any); // the entry signing in makes
    expect(await auto(target)).toBeNull();
    expect((await target.list()).map((f) => f.id)).toEqual([good.fileId]);
    expect(backupOffers()[0].file.id).toBe(good.fileId);
    const { file, snapshot } = await fetchLatestFrom(target);
    await restoreSnapshot(snapshot);
    markRestored('google', file, snapshot);
    expect(await db.contacts.count()).toBe(12);
    expect(backupOffers()).toEqual([]);
    expect(await auto(target)).not.toBeNull(); // automatic backups carry on
  });
  it('waits when someone starts typing into a new browser without restoring', async () => {
    const { target, good } = await setUp();
    store.clear();
    await db.contacts.add(customer(99));
    expect(await auto(target)).toBeNull();
    expect((await target.list())[0].id).toBe(good.fileId);
    await backupTo(target); // they chose to back up what's here
    expect(await auto(target)).not.toBeNull();
  });
  it('waits when only the database was cleared, or most of it has gone', async () => {
    const { target } = await setUp();
    expect(await auto(target)).toBeNull();
    await db.contacts.bulkAdd([customer(1), customer(2)]);
    expect(await auto(target)).toBeNull();
    await db.contacts.bulkAdd(Array.from({ length: 6 }, (_, i) => customer(i + 10)));
    expect(await auto(target)).not.toBeNull();
  });
  it('does not back up when there is nothing anywhere, and starts once there is', async () => {
    const target = googleDriveTarget('tok', 'folder', fakeDrive().fetchImpl as any);
    expect(await auto(target)).toBeNull();
    expect(await target.list()).toEqual([]);
    await db.contacts.add(customer(1));
    expect(await findCloudBackup(target)).toBeNull();
    expect(await auto(target)).not.toBeNull();
  });
  it('keeps the last backup of each of the past 14 days as well as the newest few', () => {
    const files = Array.from({ length: 20 }, (_, d) => [9, 17].map((h) => ({ id: `${d}-${h}`, name: '', createdTime: new Date(Date.UTC(2027, 0, 1 + d, h)).toISOString() }))).flat();
    const gone = new Set(backupsToBin(files, 4).map((f) => f.id));
    const kept = files.filter((f) => !gone.has(f.id)).map((f) => f.id);
    expect(kept).toHaveLength(16); // 14 evenings, and the two newest mornings
    expect(kept).toContain('6-17');
    expect(kept).not.toContain('5-17');
  });
});

describe('last verified backup, per place', () => {
  const v = (provider: string, verifiedAt: string) => JSON.stringify({ provider, fileId: provider, fileName: 'f', sha256: 's', bytes: 1, verifiedAt });

  it('a folder backup is not shown as a OneDrive one, and does not hold OneDrive back', async () => {
    await seed();
    const od = fakeOneDrive();
    const target = oneDriveTarget('ms-token', od.fetchImpl);
    await backupTo({ ...target, provider: 'folder' });
    expect(getLastVerifiedBackup('folder')).not.toBeNull();
    expect(getLastVerifiedBackup('microsoft')).toBeNull();
    await backupTo(target);
    await backupTo({ ...target, provider: 'webdav' });
    expect(['folder', 'microsoft', 'webdav'].map((p) => getLastVerifiedBackup(p as any)?.provider)).toEqual(['folder', 'microsoft', 'webdav']);
  });

  it('reads the old shared record for the place it belongs to', () => {
    store.set(`${LAST_VERIFIED_KEY}_microsoft`, v('folder', '2026-12-24T10:00:00.000Z'));
    expect(getLastVerifiedBackup('microsoft')).toBeNull();
    expect(getLastVerifiedBackup('webdav')).toBeNull();
    expect(getLastVerifiedBackup('folder')?.fileId).toBe('folder');
    expect(newestVerifiedBackup()?.fileId).toBe('folder');
    forgetLastVerified('folder');
    expect(newestVerifiedBackup()).toBeNull();
  });

  it('the Backups button is only green once a backup has been checked', async () => {
    await seed();
    expect(backupLight()).toBe('none');
    await backupTo(oneDriveTarget('ms-token', fakeOneDrive().fetchImpl));
    expect(backupLight()).toBe('ok');
    forgetLastVerified('microsoft');
    expect(backupLight()).toBe('none');
  });

  it('a backup more than a week old is out of date, unless a newer one is somewhere else', () => {
    const now = Date.parse('2027-01-10T10:00:00.000Z');
    store.set(`${LAST_VERIFIED_KEY}_microsoft`, v('microsoft', '2027-01-03T10:00:00.000Z'));
    expect(backupLight(now)).toBe('ok');
    expect(backupLight(now + 1)).toBe('old');
    store.set(`${LAST_VERIFIED_KEY}_folder`, v('folder', '2027-01-09T10:00:00.000Z'));
    expect(backupLight(now + 1)).toBe('ok');
    store.set(`${LAST_VERIFIED_KEY}_folder`, v('folder', 'not a date'));
    store.delete(`${LAST_VERIFIED_KEY}_microsoft`);
    expect(backupLight(now)).toBe('old');
  });

  it('forgets only the place that changed', () => {
    store.set(`${LAST_VERIFIED_KEY}_microsoft`, v('microsoft', '2026-12-24T10:00:00.000Z'));
    store.set(`${LAST_VERIFIED_KEY}_folder`, v('folder', '2026-12-24T11:00:00.000Z'));
    forgetLastVerified('folder');
    expect(getLastVerifiedBackup('folder')).toBeNull();
    expect(getLastVerifiedBackup('microsoft')).not.toBeNull();
  });
});
