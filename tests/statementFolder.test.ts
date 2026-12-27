import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../packages/storage/src/db';
import { buildSnapshot, restoreSnapshot } from '../packages/storage/src/driveBackup';
import { newDraft } from '../packages/storage/src/invoicing';
import { acceptStatement, layoutOf, lookInFolder, mayRead, readFiles, skipStatement, STATEMENT_FILES, STATEMENT_FOLDER } from '../packages/storage/src/statementFolder';
import type { DirHandle } from '../packages/storage/src/sync/folderStore';

const NOW = 1_800_000_000_000;
let disk: Record<string, { text: string; at: number; size?: number }>;
const reads: string[] = [];
const dir = { kind: 'directory', name: 'Bank statements', async *values() { for (const [name, f] of Object.entries(disk)) yield { kind: 'file', name, getFile: async () => { if (f.text === 'LOCKED') throw new Error('locked'); return { lastModified: f.at, size: f.size ?? f.text.length, text: async () => { reads.push(name); return f.text; } }; } }; yield { kind: 'directory', name: 'old.csv' }; } } as unknown as DirHandle;
const put = (name: string, text: string, at = NOW - 60_000, size?: number) => { disk[name] = { text, at, size }; };
const look = () => lookInFolder(dir, NOW);
const lines = () => db.bankLines.count();
const HEAD = 'Date,Description,Paid out,Paid in\n';
const dec = `${HEAD}03/12/2026,ACME WIDGETS INV-0042,,120.00\n05/12/2026,TESCO STORES,15.20,\n07/12/2026,SHELL,40.00,\n`;
const ofx = '<OFX><STMTTRN><TRNAMT>120.00<DTPOSTED>20261203<FITID>1<NAME>ACME</STMTTRN><STMTTRN><TRNAMT>-15.20<DTPOSTED>20261205<FITID>2<NAME>Tesco 4411</STMTTRN><STMTTRN><TRNAMT>-40.00<DTPOSTED>20261207<FITID>3<NAME>Shell UK</STMTTRN></OFX>';

beforeEach(async () => {
  disk = {}; reads.length = 0;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  await Promise.all([db.bankLines.clear(), db.invoices.clear(), db.journalEntries.clear(), db.settings.clear(), db.table('financialTransactions').clear()]);
  await db.invoices.put({ ...newDraft({ customerName: 'Acme Widgets Ltd', customerEmail: 'a@b.co', lines: [{ description: 'x', quantity: 1, unitPrice: 100, vatCode: 'standard' }] }), id: 'i1', number: 'INV-0042', status: 'sent', issueDate: '2026-11-01', dueDate: '2026-12-01' } as any);
});

describe('the first file of a layout', () => {
  it('waits to be checked, then brings in and matches, and trusts the next', async () => {
    put('dec.csv', dec);
    const l = await look();
    expect(l.picked).toEqual([]);
    expect(l.waiting).toMatchObject([{ name: 'dec.csv', why: 'layout' }]);
    expect(await lines()).toBe(0);
    expect(await acceptStatement(l.waiting[0])).toMatchObject({ added: 3, matched: 1 });
    expect((await db.invoices.get('i1'))!.status).toBe('paid');
    put('jan.csv', `${HEAD}02/01/2027,GREGGS,3.10,\n`);
    expect(await look()).toMatchObject({ picked: [{ name: 'jan.csv', added: 1 }], waiting: [] });
    expect(await lines()).toBe(4);
  });
  it('a spreadsheet that isn’t a statement stays out once refused', async () => {
    put('sales.csv', 'Invoice Date,Customer,Amount\n03/12/2026,Acme,500\n');
    const l = await look();
    expect(l.waiting[0].why).toBe('layout');
    await skipStatement(l.waiting[0]);
    expect((await look()).waiting).toEqual([]);
    expect(await lines()).toBe(0);
    put('sales.csv', 'Invoice Date,Customer,Amount\n03/12/2026,Acme,500\n04/12/2026,Bell,20\n', NOW - 50_000);
    expect((await look()).waiting).toHaveLength(1);
  });
  it('OFX is only ever a statement, so it isn’t asked about', async () => {
    put('dec.ofx', ofx);
    expect((await look()).picked).toMatchObject([{ added: 3 }]);
  });
  it('tells layouts apart by their headings', () => {
    expect(layoutOf('a.csv', dec)).toBe(layoutOf('b.csv', `${HEAD}01/01/2027,Other,1.00,\n`));
    expect(layoutOf('a.csv', dec)).not.toBe(layoutOf('a.csv', 'Invoice Date,Customer,Amount\n03/12/2026,Acme,500\n'));
    expect(layoutOf('a.csv', '03/12/2026,SHOP,-4.00\n04/12/2026,PUB,-9.00\n')).toBe('none:3');
    expect(layoutOf('a.qfx', '')).toBe('ofx');
  });
});

describe('looking again', () => {
  it('never brings in the same file twice, and only the new lines of a longer one', async () => {
    put('dec.csv', dec); await acceptStatement((await look()).waiting[0]);
    expect((await look()).picked).toEqual([]);
    put('dec (1).csv', `${dec}09/12/2026,BOOTS,6.00,\n`);
    expect((await look()).picked).toMatchObject([{ added: 1, skipped: 3 }]);
    expect(await lines()).toBe(4);
  });
  it('asks when the same month turns up in another format', async () => {
    put('dec.csv', dec); await acceptStatement((await look()).waiting[0]);
    put('dec.ofx', ofx);
    const l = await look();
    expect(l.picked).toEqual([]);
    expect(l.waiting).toMatchObject([{ name: 'dec.ofx', why: 'again' }]);
    await skipStatement(l.waiting[0]);
    expect(await look()).toEqual({ picked: [], waiting: [], unread: [] });
    expect(await lines()).toBe(3);
  });
  it('one amount in common isn’t enough to ask', async () => {
    put('dec.csv', dec); await acceptStatement((await look()).waiting[0]);
    put('other.ofx', ofx.replace('-40.00', '-41.00').replace('120.00', '121.00'));
    expect((await look()).picked).toMatchObject([{ added: 3 }]);
  });
  it('leaves a file that’s still being saved, a locked one, a huge one and anything else', async () => {
    put('now.ofx', ofx, NOW - 500); put('locked.csv', 'LOCKED'); put('huge.csv', dec, NOW - 60_000, 9_000_000); put('notes.txt', dec); put('.hidden.csv', dec); put('empty.csv', 'hello');
    expect(await look()).toEqual({ picked: [], waiting: [], unread: ['huge.csv', 'empty.csv'] });
    const n = reads.length; await look();
    expect(reads.length).toBe(n);
  });
  it('forgets files that have gone', async () => {
    put('dec.ofx', ofx); await look();
    disk = {}; await look();
    expect(readFiles((await db.settings.get(STATEMENT_FILES))?.value)).toMatchObject({ seen: {}, picked: [{ name: 'dec.ofx' }] });
    put('dec.ofx', ofx);
    expect((await look()).picked).toMatchObject([{ added: 0, skipped: 3 }]);
  });
});

describe('the folder', () => {
  it('is only asked for reading, and only from a click', async () => {
    const asked: string[] = [];
    const d = { queryPermission: async (m: any) => { asked.push(`q:${m.mode}`); return 'prompt'; }, requestPermission: async (m: any) => { asked.push(`r:${m.mode}`); return 'granted'; } } as unknown as DirHandle;
    expect(await mayRead(d, false)).toBe(false);
    expect(await mayRead(d, true)).toBe(true);
    expect(asked).toEqual(['q:read', 'q:read', 'r:read']);
  });
  it('stays on this device: out of backups, and kept through a restore', async () => {
    await db.settings.put({ key: STATEMENT_FOLDER, value: { name: 'x' } } as any); await db.settings.put({ key: STATEMENT_FILES, value: { seen: { a: '1' } } } as any);
    const snap = await buildSnapshot();
    expect(JSON.stringify(snap.tables.settings)).not.toContain('biscuit_statement');
    await restoreSnapshot(snap);
    expect(await db.settings.get(STATEMENT_FOLDER)).toBeTruthy();
  });
  it('copes with damaged settings', () => expect(readFiles({ seen: 4, layouts: [1, 'a'], picked: null })).toEqual({ seen: {}, layouts: ['a'], picked: [] }));
});
