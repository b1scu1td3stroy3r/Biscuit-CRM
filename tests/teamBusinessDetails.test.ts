// The business's name, address and bank details follow the team, so everyone's
// invoices, purchase orders and emails carry them.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';

const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
type Details = Partial<import('../packages/storage/src/invoicing').CompanyDetails>;
const KEY = 'biscuit_invoice_settings';

async function device(user: string, role: string) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync');
  const st = await import('../packages/storage/src/invoiceSettings');
  const { db } = await import('../packages/storage/src/db');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@x.test`, accountId: user, name: user, role }));
  localStorage.setItem('biscuit_crm_user_email', `${user}@x.test`);
  const status = () => { const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; };
  return {
    st, db, enter, localStorage,
    sync: async () => { enter(); await team.runTeamSyncNow(); return status(); },
    asks: () => { enter(); return team.teamSyncStatus().asks ?? []; },
    answer: async (yes: boolean) => { enter(); const [a] = team.teamSyncStatus().asks!; await team.answerChange(a.kind, a.version, yes); return status(); },
    choose: async (c: 'team' | 'mine') => { enter(); await team.chooseDetails(c); return status(); },
    /** What the settings form does. */
    type: async (d: Details) => { enter(); const was = await st.loadInvoiceSettings(); await st.saveSettingsForm({ ...was, company: { ...was.company, ...d } }, was); },
    has: async () => { enter(); return (await st.loadInvoiceSettings()).company; },
    row: async () => { enter(); return (await db.settings.get(KEY)) as any; },
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const settle = async (...ds: Device[]) => { for (let i = 0; i < 3; i++) for (const d of ds) await d.sync(); };
const tick = () => new Promise((r) => setTimeout(r, 5));
const FULL = { name: 'Oak Ltd', address: '1 High St', sortCode: '00-00-00', accountNumber: '00000000', iban: 'GB00TEST' };

vi.setConfig({ testTimeout: 20_000 }); // three devices, each with its own database

let md: Device, fin: Device, sales: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { md: 'write', sales: 'write', fin: 'write', eve: 'read' });
  md = await device('md', 'MD'); fin = await device('fin', 'Finance'); sales = await device('sales', 'Sales');
});

describe('the team’s business details', () => {
  it('reach everyone, with the VAT number', async () => {
    await md.type({ ...FULL, vatNumber: 'GB123456789' });
    await settle(md, fin, sales);
    const eve = await device('eve', 'Marketing'); await eve.sync();
    for (const d of [fin, sales, eve]) {
      expect(await d.has()).toMatchObject({ ...FULL, email: 'md@x.test', vatNumber: 'GB123456789' });
      expect(d.localStorage.getItem('biscuit_crm_company_name')).toBe('Oak Ltd');
    }
    expect((await fin.sync()).details).toEqual({ by: 'md', differs: [] });
  });
  it('a change by Finance reaches everyone, and one by anyone else doesn’t', async () => {
    await md.type(FULL); await settle(md, fin, sales);
    await sales.type({ accountNumber: '99999999' }); await settle(sales, md, fin);
    for (const d of [md, fin, sales]) expect((await d.has()).accountNumber).toBe('00000000');
    await fin.type({ accountNumber: '11111111' }); await settle(fin, md, sales);
    expect([(await md.has()).accountNumber, (await fin.has()).accountNumber, (await sales.has()).accountNumber]).toEqual(['00000000', '11111111', '00000000']); // until the MD, who set them, says so
    expect(md.asks()).toMatchObject([{ by: 'fin', mine: true, changes: [{ what: 'account number', from: '00000000', to: '11111111' }] }]); expect(sales.asks()).toMatchObject([{ mine: false }]);
    await md.answer(true); await settle(fin, md, sales);
    for (const d of [md, fin, sales]) { expect((await d.has()).accountNumber).toBe('11111111'); expect(d.asks()).toEqual([]); }
    expect((await md.sync()).details).toEqual({ by: 'md', differs: [] });
  });
  it('a detail taken out goes from everyone', async () => {
    await md.type(FULL); await settle(md, fin, sales);
    await fin.type({ iban: '' }); await settle(fin, md, sales); await md.answer(true); await settle(fin, md, sales);
    for (const d of [md, fin, sales]) expect((await d.has()).iban || '').toBe('');
    await fin.type({ name: '' }); await settle(fin, md, sales);
    for (const d of [md, fin, sales]) expect((await d.has()).name).toBe('');
  });
  it('two people changing different details at once both count', async () => {
    await md.type(FULL); await settle(md, fin, sales);
    await md.type({ address: '2 Low St' }); await tick(); await fin.type({ sortCode: '11-11-11' });
    await settle(md, fin, sales); expect((await sales.has()).address).toBe('2 Low St'); await md.answer(true); await settle(md, fin, sales);
    for (const d of [md, fin, sales]) expect(await d.has()).toMatchObject({ address: '2 Low St', sortCode: '11-11-11' });
  });
  it('two people changing the same detail at once end up the same', async () => {
    await md.type(FULL); await settle(md, fin, sales);
    await md.type({ address: 'A' }); await tick(); await fin.type({ address: 'B' });
    await settle(fin, md, sales);
    const all = []; for (const d of [md, fin, sales]) all.push((await d.has()).address);
    expect(new Set(all).size).toBe(1);
  });
  it('restoring a backup with old bank details doesn’t bring them back', async () => {
    await md.type({ ...FULL, accountNumber: '22222222' }); await settle(md, fin);
    const old = await md.row();
    await tick(); await md.type({ accountNumber: '33333333' }); await settle(md, fin);
    md.enter(); await md.db.settings.put(old);
    await settle(md, fin);
    for (const d of [md, fin]) expect((await d.has()).accountNumber).toBe('33333333');
  });
  it('someone in Finance who already had some keeps the gaps filled and their email private', async () => {
    await fin.type({ iban: 'GB99FIN' });
    await md.type({ name: 'Oak Ltd', address: '1 High St' }); await md.sync();
    await settle(fin, md, sales); expect((await sales.has()).iban || '').toBe(''); await md.answer(true); await settle(fin, md, sales);
    for (const d of [md, fin, sales]) expect(await d.has()).toMatchObject({ name: 'Oak Ltd', address: '1 High St', iban: 'GB99FIN', email: 'md@x.test' });
  });
  it('Finance syncing first doesn’t make their own email the business’s', async () => {
    await fin.type({ name: 'Oak Ltd' }); await fin.sync(); await sales.sync();
    expect((await sales.row()).value.company.email || '').toBe('');
    await md.type({ name: 'Oak Ltd' }); await settle(md, fin, sales);
    for (const d of [md, fin, sales]) expect((await d.has()).email).toBe('md@x.test');
  });
  it('changing only the terms afterwards doesn’t share their email either', async () => {
    await md.type({ name: 'Oak Ltd', email: '' }); await settle(md, fin);
    fin.enter(); const was = await fin.st.loadInvoiceSettings();
    await fin.st.saveSettingsForm({ ...was, termsDays: 14 }, was); await settle(fin, md, sales);
    expect((await sales.row()).value.company.email || '').toBe('');
    fin.enter(); expect((await fin.st.loadInvoiceSettings()).termsDays).toBe(14);
  });
  for (const choice of ['team', 'mine'] as const) it(`different bank details in Finance are kept until they choose “${choice}”`, async () => {
    await md.type(FULL); await md.sync();
    await fin.type({ name: 'Oak Ltd', accountNumber: '44444444' });
    await fin.sync();
    expect((await fin.sync()).details).toEqual({ by: 'md', differs: ['account number'] });
    expect([(await fin.has()).accountNumber, (await md.has()).accountNumber]).toEqual(['44444444', '00000000']);
    expect((await fin.choose(choice)).details!.differs).toEqual([]);
    await settle(fin, md, sales);
    if (choice === 'mine') { await md.answer(true); await settle(fin, md, sales); }
    for (const d of [md, fin, sales]) expect((await d.has()).accountNumber).toBe(choice === 'team' ? '00000000' : '44444444');
  });
  it('someone in Sales who already had different ones gets the team’s', async () => {
    await sales.type({ name: 'Old name', accountNumber: '55555555' });
    await md.type(FULL); await settle(md, sales);
    expect(await sales.has()).toMatchObject(FULL);
    expect((await md.has()).accountNumber).toBe('00000000');
  });
  it('a settings form open while they arrive keeps them when saved', async () => {
    fin.enter(); const opened = await fin.st.loadInvoiceSettings();
    await md.type(FULL); await settle(md, fin);
    fin.enter(); await fin.st.saveSettingsForm({ ...opened, company: { ...opened.company, phone: '01632 960001' } }, opened);
    await settle(fin, md, sales);
    for (const d of [md, fin, sales]) expect(await d.has()).toMatchObject({ ...FULL, phone: '01632 960001' });
  });
  it('syncing with nothing changed saves and sends nothing', async () => {
    await md.type(FULL); await settle(md, fin, sales);
    const before = [(await md.row()).updatedAt, (await sales.row()).updatedAt];
    const s = await sales.sync(), m = await md.sync();
    expect([s.lastResult!.pushed, m.lastResult!.pushed]).toEqual([0, 0]);
    expect([(await md.row()).updatedAt, (await sales.row()).updatedAt]).toEqual(before);
  });
});
