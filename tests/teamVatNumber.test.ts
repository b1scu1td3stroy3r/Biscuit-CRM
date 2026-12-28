// The VAT number follows the team, so a colleague without it can't leave VAT off.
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

async function device(user: string, role: string) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = user; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync');
  const st = await import('../packages/storage/src/invoiceSettings');
  const inv = await import('../packages/storage/src/invoicing');
  const docs = (await import('../packages/storage/src/localDocs')).localDocs;
  await (await import('../packages/storage/src/db')).db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@x.test`, accountId: user, name: user, role }));
  return {
    st, docs, enter,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; },
    /** What the settings form does. */
    type: async (vatNumber: string) => { enter(); const was = await st.loadInvoiceSettings(); await st.saveSettingsForm({ ...was, company: { ...was.company, vatNumber } }, was); },
    answer: async (yes: boolean) => { enter(); const [a] = team.teamSyncStatus().asks!; await team.answerChange(a.kind, a.version, yes); },
    number: async () => { enter(); return (await st.loadInvoiceSettings()).company.vatNumber || ''; },
    vat: async () => { enter(); return inv.startingVat((await st.loadInvoiceSettings()).company); },
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const settle = async (...ds: Device[]) => { for (let i = 0; i < 3; i++) for (const d of ds) await d.sync(); };

let md: Device, sales: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { md: 'write', sales: 'write', fin: 'write', eve: 'read' });
  md = await device('md', 'MD');
  sales = await device('sales', 'Sales');
});

describe('the team’s VAT number', () => {
  it('a colleague without it gets it, and their invoices start with VAT', async () => {
    expect(await sales.vat()).toBe('outside_scope');
    await md.type('GB123456789');
    await settle(md, sales);
    expect(await sales.number()).toBe('GB123456789');
    expect(await sales.vat()).toBe('standard');
  });
  it('reaches someone who can only view', async () => {
    await md.type('GB123456789'); await md.sync();
    const eve = await device('eve', 'MD');
    await eve.sync();
    expect(await eve.number()).toBe('GB123456789');
  });
  it('a change by Finance or the MD reaches everyone, and one by anyone else doesn’t', async () => {
    await md.type('GB123456789'); await settle(md, sales);
    await sales.type('GB999999999'); await settle(sales, md);
    expect([await md.number(), await sales.number()]).toEqual(['GB123456789', 'GB123456789']);
    const fin = await device('fin', 'Finance'); await fin.sync();
    await fin.type('GB555555555'); await settle(fin, md, sales); expect(await sales.number()).toBe('GB123456789'); await md.answer(true); await settle(fin, md, sales);
    expect([await md.number(), await sales.number()]).toEqual(['GB555555555', 'GB555555555']);
  });
  it('taking it out on purpose stops VAT for everyone, even where HMRC’s copy is still saved', async () => {
    sales.enter(); sales.docs.setItem('biscuit_crm_hmrc_settings', JSON.stringify({ vrn: '123456789' }));
    await md.type('GB123456789'); await settle(md, sales);
    await md.type(''); await settle(md, sales);
    expect([await md.number(), await sales.number()]).toEqual(['', '']);
    expect(await sales.vat()).toBe('outside_scope');
    await md.type('GB123456789'); await settle(md, sales);
    expect(await sales.number()).toBe('GB123456789');
  });
  it('restoring settings from before the number doesn’t take it from the team', async () => {
    await md.type('GB123456789'); await settle(md, sales);
    md.enter(); const s = await md.st.loadInvoiceSettings();
    await md.st.saveInvoiceSettings({ ...s, company: { ...s.company, vatNumber: '' } });
    await settle(md, sales);
    expect([await md.number(), await sales.number()]).toEqual(['GB123456789', 'GB123456789']);
  });
  it('a settings form opened before the number arrived keeps it when saved', async () => {
    const fin = await device('fin', 'Finance');
    const opened = await fin.st.loadInvoiceSettings();
    await md.type('GB123456789'); await settle(md, fin);
    fin.enter(); await fin.st.saveSettingsForm({ ...opened, termsDays: 14 }, opened);
    await settle(fin, md);
    expect([await fin.number(), await md.number()]).toEqual(['GB123456789', 'GB123456789']);
    fin.enter(); expect((await fin.st.loadInvoiceSettings()).termsDays).toBe(14);
  });
  it('a device with a different number keeps it and is told', async () => {
    const fin = await device('fin', 'Finance');
    await fin.type('GB555555555');
    await md.type('GB123456789'); await md.sync();
    expect((await fin.sync()).vat).toMatchObject({ number: 'GB123456789', by: 'md', differs: 'GB555555555' });
    expect([await fin.number(), await md.number()]).toEqual(['GB555555555', 'GB123456789']);
    await fin.type('123 4567 89');
    expect((await fin.sync()).vat!.differs).toBeUndefined();
  });
  it('two people changing it while apart end up with the later one', async () => {
    const fin = await device('fin', 'Finance');
    await md.type('GB111111111'); await settle(md, fin, sales);
    await md.type('GB222222222'); await fin.type('GB333333333');
    await md.sync(); await new Promise((r) => setTimeout(r, 5));
    await settle(fin, md, sales); await md.answer(true); await settle(fin, md, sales);
    const all = [await md.number(), await fin.number(), await sales.number()];
    expect(new Set(all).size).toBe(1);
  });
});
