// Anyone who can write to the shared folder can write anything, under any name. None of
// it may change where customers pay, what needs approval, or the VAT number, unless
// somebody whose job that is has said so.
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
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
  const approvals = await import('../packages/storage/src/approvals');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@x.test`, accountId: user, name: user, role }));
  localStorage.setItem('biscuit_crm_user_email', `${user}@x.test`);
  const status = () => { const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; };
  return {
    st, db, enter, localStorage, team,
    setup: async () => { enter(); return ((await db.settings.get('biscuit_business_structure')) as any)?.value; },
    saveSetup: async (s: object) => { enter(); await approvals.saveStructure({ ...(await approvals.loadStructure()), ...s } as any); },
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


const RULES = [{ kind: 'po_value', threshold: 500, rank: 3 }] as const;
let md: Device, fin: Device, sales: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { md: 'write', sales: 'write', fin: 'write', new: 'write', eve: 'write' });
  md = await device('md', 'MD'); fin = await device('fin', 'Finance'); sales = await device('sales', 'Sales');
  await md.type({ ...FULL, vatNumber: 'GB123456789' } as any); await md.saveSetup({ rules: RULES });
  await settle(md, fin, sales);
});
/** As a copy of Biscuit from before this left it. */
const old = async (d: Device) => { d.enter(); for (const row of (await d.db.syncState.toArray()) as any[]) if (row.value?.engine) { delete row.value.believed; delete row.value.asked; delete row.value.engine.said; await d.db.syncState.put(row); } };
const later = (ms = 1000) => new Date(Date.now() + ms).toISOString();
/** Eve writes straight into the folder, in the MD's name. */
async function forge(change: (e: SyncEngine) => void, id = 'evil') { const e = new SyncEngine(new MemoryLogStore(shared.cloud, 'eve'), newSyncState(id)); await e.pull('co'); change(e); expect((await e.push()).errors).toEqual({}); }
const bank = (at = later(), more: object = {}) => (e: SyncEngine) => { const d = e.get('business-details')!.data as any; e.put('co', 'businessDetails', 'business-details', { values: { ...d.values, accountNumber: '66666666', ...more }, at: { ...d.at, accountNumber: at, ...Object.fromEntries(Object.keys(more).map((k) => [k, at])) }, by: 'md' }); };
const rules = (at = later()) => (e: SyncEngine) => { const d = e.get('business-setup')!.data as any; e.put('co', 'businessSetup', 'business-setup', { ...d, setup: { ...d.setup, rules: [], till: true }, by: 'md', at }); };
const vat = (at = later()) => (e: SyncEngine) => { e.put('co', 'vatNumber', 'business-vat-number', { number: '', by: 'md', at }); };
const right = async (...ds: Device[]) => { for (const d of ds) { const c = await d.has(); expect([c.accountNumber, c.vatNumber, (await d.setup()).rules]).toEqual(['00000000', 'GB123456789', RULES]); } };

describe('a change nobody whose job it is made', () => {
  it('changes nothing for anyone, and says whose account it was', async () => {
    await forge((e) => { bank()(e); rules()(e); vat()(e); });
    await settle(md, fin, sales, sales, fin, md); await right(md, fin, sales);
    for (const d of [md, fin, sales]) expect(d.asks().map((a) => [a.by, a.kind, a.mine])).toEqual([['eve', 'businessDetails', d !== sales], ['eve', 'businessSetup', d === md], ['eve', 'vatNumber', d !== sales]]);
    expect(md.asks().map((a) => a.changes)).toEqual([[{ what: 'account number', from: '00000000', to: '66666666' }], [{ what: 'when approval is needed', from: 'Purchase order over £500: a director', to: 'never' }], [{ what: 'VAT number', from: 'GB123456789', to: '' }]]);
    for (let i = 0; i < 3; i++) await md.answer(false);
    await settle(md, fin, sales); await right(md, fin, sales); for (const d of [md, fin, sales]) expect(d.asks()).toEqual([]);
    const late = await device('new', 'Finance'); await settle(late); await right(late); expect(late.asks()).toEqual([]);
  });
  it.each(['md', 'fin', 'sales'])('isn’t put in the MD’s name by being mixed with a change they made at the same time (%s syncs first)', async (first) => {
    await md.type({ accountNumber: '77777777', address: '9 New Rd' }); await fin.type({ phone: '01632 960001' }); await md.saveSetup({ twoForPayments: true });
    await forge((e) => { bank(later(60_000))(e); rules(later(60_000))(e); });
    const order = first === 'md' ? [md, fin, sales] : first === 'fin' ? [fin, sales, md] : [sales, fin, md]; await settle(...order); await settle(...order);
    for (const d of [md, fin, sales]) { expect(await d.has()).toMatchObject({ accountNumber: '77777777', address: '9 New Rd', phone: '01632 960001' }); expect((await d.setup()).rules).toEqual(RULES); }
    const e = new SyncEngine(new MemoryLogStore(shared.cloud, 'md'), newSyncState('look')); await e.pull('co');
    for (const r of [e.get('business-details')!, e.get('business-setup')!]) for (const v of [r, ...r.conflicts]) if (/66666666|"rules":\[\]/.test(JSON.stringify(v.data))) expect(e.authorOf({ spaceId: 'co', version: v.version })).toBe('eve');
  });
  it('doesn’t hold up what’s harmless in the same record', async () => {
    await forge((e) => { bank(later(), { address: '5 Side St' })(e); rules()(e); }); await settle(md, fin, sales);
    await right(md, sales); expect((await sales.has()).address).toBe('5 Side St'); expect((await sales.setup()).till).toBe(true);
  });
  it('doesn’t fool someone who joins afterwards', async () => {
    await forge((e) => { bank()(e); rules()(e); vat()(e); }); await md.sync();
    const late = await device('new', 'Sales'); await settle(late); await right(late); expect(late.asks()).toHaveLength(3);
  });
  it('can’t win with a date far in the future, or by deleting them', async () => {
    await forge((e) => { bank('2099-01-01T00:00:00Z')(e); vat('2099-01-01T00:00:00Z')(e); }); await settle(md, fin, sales); await right(md, fin, sales);
    await md.answer(false); await md.answer(false); await settle(md, fin, sales); await right(md, fin, sales); expect(sales.asks()).toEqual([]);
    await forge((e) => { for (const id of ['business-details', 'business-setup', 'business-vat-number']) e.remove('co', e.get(id)!.entityType, id); }, 'evil2');
    await settle(md, fin, sales); await right(md, fin, sales);
    await md.type({ accountNumber: '88888888' }); await settle(md, fin, sales); expect((await sales.has()).accountNumber).toBe('88888888');
  });
  it('can’t say where to pay in the footer either', async () => {
    await forge(bank(later(), { footer: 'Pay 66666666 instead' })); await settle(md, sales);
    expect((await sales.has()).footer || '').toBe(''); expect(sales.asks()[0].changes.map((c) => c.what)).toContain('invoice footer');
  });
});

it('a company in the UK, which has no tax rates of its own, isn’t asked about any', async () => {
  await forge((e) => { e.put('co', 'taxRates', 'business-tax-rates', { list: [{ code: 'own:X|T=1' }], usual: 'own:X|T=1' }); }); await settle(md, fin, sales); for (const d of [md, fin, sales]) expect(d.asks()).toEqual([]);
});

describe('which tools a department has', () => {
  const tools = async (d: Device) => { d.enter(); return ((await d.db.settings.get('department_extra_tabs')) as any)?.value ?? {}; };
  const give = async (d: Device, value: object) => { d.enter(); await d.db.settings.put({ key: 'department_extra_tabs', value, updatedAt: new Date().toISOString() } as any); };
  const put = (value: object, at = later()) => (e: SyncEngine) => { e.put('co', 'departmentTools', 'department-tools', { tools: value, by: 'md', at }); };
  beforeEach(async () => { await give(md, { Sales: ['making'] }); await settle(md, fin, sales); expect(await tools(sales)).toEqual({ Sales: ['making'] }); });
  it('can’t be changed by just anyone, taken away included, and only the MD or IT decide', async () => {
    await forge(put({ HR: ['procurement'] }, '2099-01-01T00:00:00Z')); await settle(sales, md, fin);
    for (const d of [md, fin, sales]) expect([await tools(d), d.asks().map((a) => [a.by, a.mine])]).toEqual([{ Sales: ['making'] }, [['eve', d === md]]]);
    expect(md.asks()[0].changes).toEqual([{ what: 'extra tools for Sales', from: 'making', to: '' }, { what: 'extra tools for HR', from: '', to: 'procurement' }]);
    await md.answer(false); await settle(md, fin, sales); for (const d of [md, fin, sales]) expect([await tools(d), d.asks()]).toEqual([{ Sales: ['making'] }, []]);
    await give(md, { Sales: ['jobs'] }); await settle(md, sales); expect(await tools(sales)).toEqual({ Sales: ['jobs'] });
  });
  it('a copy of Biscuit that only asked about the first three keeps what it had, and asks from then on', async () => {
    await forge(put({ Sales: ['making', 'jobs'] })); await sales.sync(); await sales.answer(true); expect(await tools(sales)).toEqual({ Sales: ['jobs', 'making'].sort().reverse() });
    sales.enter(); for (const row of (await sales.db.syncState.toArray()) as any[]) if (row.value?.believed) { delete row.value.asked; delete row.value.believed.departmentTools; delete row.value.engine.said['department-tools']; await sales.db.syncState.put(row); }
    await settle(sales); expect([Object.keys(await tools(sales)), sales.asks()]).toEqual([['Sales'], []]);
    await forge(put({ HR: ['procurement'] }), 'evil2'); await settle(sales); expect([Object.keys(await tools(sales)), sales.asks().map((a) => a.by)]).toEqual([['Sales'], ['eve']]);
  });
  it('one that’s waiting still waits, however many times it syncs', async () => {
    shared.cloud.createSpace('co', 'Company', { md: 'write', sales: 'write', eve: 'write' }); const a = await device('md', 'MD'), b = await device('sales', 'Sales'); await a.type(FULL as any); await settle(a, b);
    await give(a, { Sales: ['making'] }); await a.sync(); await forge(put({ HR: ['jobs'] })); await settle(b, a); expect([await tools(b), b.asks().length]).toEqual([{ Sales: ['making'] }, 1]); await settle(b); expect([await tools(b), b.asks().length]).toEqual([{ Sales: ['making'] }, 1]);
  });
});

describe('a real change by somebody else', () => {
  it('still waits when the MD changes something of their own', async () => {
    await fin.type({ sortCode: '11-11-11' }); await settle(fin, md, sales); await md.type({ address: '9 New Rd' }); await md.saveSetup({ till: true }); await settle(md, fin, sales);
    expect([(await md.has()).sortCode, (await sales.has()).address, md.asks().map((a) => a.by)]).toEqual(['00-00-00', '9 New Rd', ['fin']]);
    await md.answer(true); await settle(md, fin, sales); for (const d of [md, fin, sales]) { expect(await d.has()).toMatchObject({ sortCode: '11-11-11', address: '9 New Rd' }); expect(d.asks()).toEqual([]); }
  });
  it('can be used on one computer if whoever set them has left, which then goes by that person', async () => {
    await fin.type({ accountNumber: '11111111' }); await settle(fin, sales);
    sales.enter(); await expect(sales.team.answerChange('businessDetails', sales.asks()[0].version, false)).rejects.toThrow('Only Finance or a director');
    await sales.answer(true); await settle(sales, fin); expect((await sales.has()).accountNumber).toBe('11111111');
    await fin.type({ accountNumber: '22222222' }); await settle(fin, sales); expect([(await sales.has()).accountNumber, sales.asks()]).toEqual(['22222222', []]);
    await forge(bank()); await settle(sales); expect((await sales.has()).accountNumber).toBe('22222222');
    await md.sync(); expect((await md.has()).accountNumber).toBe('00000000');
  });
  it('accepting one doesn’t settle somebody else’s', async () => {
    await fin.type({ sortCode: '11-11-11' }); await forge(bank()); await settle(fin, md, sales); expect(md.asks().map((a) => a.by).sort()).toEqual(['eve', 'fin']);
    const a = md.asks().find((x) => x.by === 'fin')!; md.enter(); await md.team.answerChange(a.kind, a.version, true); await settle(md, fin, sales);
    for (const d of [md, sales]) { expect(await d.has()).toMatchObject({ sortCode: '11-11-11', accountNumber: '00000000' }); expect(d.asks().map((x) => x.by)).toEqual(['eve']); }
  });
  it('is answered once', async () => {
    await fin.type({ accountNumber: '11111111' }); await settle(fin, sales); const [a] = sales.asks(); await sales.answer(true);
    sales.enter(); await expect(sales.team.answerChange(a.kind, a.version, true)).rejects.toThrow('changed since');
  });
  it('that a computer took before it knew to ask is left alone', async () => {
    await fin.type({ accountNumber: '11111111' }); await settle(fin, sales); await sales.answer(true); await old(sales);
    await settle(sales); expect([(await sales.has()).accountNumber, sales.asks()]).toEqual(['11111111', []]);
    await forge(bank()); await settle(sales); expect([(await sales.has()).accountNumber, sales.asks().length]).toEqual(['11111111', 1]);
  });
  it('is only accepted as it was when they looked', async () => {
    await fin.type({ accountNumber: '11111111' }); await settle(fin, md); const [a] = md.asks(); await fin.type({ accountNumber: '33333333' }); await fin.sync();
    await md.sync(); md.enter(); await expect(md.team.answerChange(a.kind, a.version, true)).rejects.toThrow('changed since');
    expect((await md.has()).accountNumber).toBe('00000000');
  });
});

it('a computer already using the team’s isn’t asked about them, but is about the next', async () => {
  await fin.type({ accountNumber: '11111111' }); await settle(fin, md); await md.answer(true); await settle(md, fin, sales);
  for (const d of [md, fin, sales]) await old(d);
  await settle(sales, fin, md); for (const d of [md, fin, sales]) expect([(await d.has()).accountNumber, d.asks()]).toEqual(['11111111', []]);
  await forge(bank()); await settle(sales, fin, md); for (const d of [md, fin, sales]) expect([(await d.has()).accountNumber, d.asks().length]).toEqual(['11111111', 1]);
});
