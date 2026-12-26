// The business set-up follows the team, so everyone works to the same approval rules.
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
  const ap = await import('../packages/storage/src/approvals');
  const { preset } = await import('../packages/storage/src/businessStructure');
  const { db } = await import('../packages/storage/src/db');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: user }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: `${user}@x.test`, accountId: user, name: user, role }));
  return {
    db, enter, preset,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); },
    save: async (shape: any, patch: object = {}) => { enter(); await ap.saveStructure({ ...preset(shape), ...patch }); },
    get: async () => { enter(); return ap.loadStructure(); },
    raw: async () => { enter(); return (await db.settings.get(ap.STRUCTURE_KEY)) as any; },
    putRaw: async (row: any) => { enter(); await db.settings.put(row); },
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

describe('the business set-up', () => {
  it('reaches everyone, including someone who can only view', async () => {
    await md.save('flat', { leave: { managers: true, hr: false } });
    const eve = await device('eve', 'HR');
    await settle(md, sales, eve);
    for (const d of [sales, eve]) expect(await d.get()).toMatchObject({ shape: 'flat', leave: { managers: true, hr: false }, rules: [{ kind: 'quote_discount', threshold: 15 }, { kind: 'po_value', threshold: 2500 }] });
    await md.save('hierarchical'); await settle(md, sales);
    expect((await sales.get()).leave).toEqual({ managers: true, hr: true });
  });
  it('only a director or the MD can change it', async () => {
    await md.save('flat'); await settle(md, sales);
    await sales.save('sole_trader'); await settle(sales, md);
    expect([(await md.get()).shape, (await sales.get()).shape]).toEqual(['flat', 'flat']);
    const fin = await device('fin', 'Finance');
    await fin.db.employees.add({ name: 'fin', email: 'fin@x.test', department: 'Finance', tier: 'Director', role: 'Finance Director', clearanceLevel: 5 } as any);
    await fin.sync(); await fin.save('matrix'); await settle(fin, md, sales);
    expect([(await md.get()).shape, (await sales.get()).shape]).toEqual(['matrix', 'matrix']);
  });
  it('an old backup can’t bring old rules back', async () => {
    await md.save('flat'); const old = await md.raw();
    await md.save('hierarchical'); await settle(md, sales);
    await md.putRaw(old); await settle(md, sales);
    expect([(await md.get()).shape, (await sales.get()).shape]).toEqual(['hierarchical', 'hierarchical']);
  });
  it('one saved before set-ups had a date is shared if the team has none', async () => {
    const { updatedAt: _u, ...undated } = (await md.save('flat'), await md.raw());
    await md.putRaw(undated); await settle(md, sales);
    expect((await sales.get()).shape).toBe('flat');
  });
  it('two directors saving while apart end up with the later one, unasked', async () => {
    const two = await device('fin', 'MD');
    await md.save('hierarchical'); await settle(md, two, sales);
    await md.save('flat'); await new Promise((r) => setTimeout(r, 5)); await two.save('matrix');
    await two.sync(); await settle(md, two, sales);
    expect([(await md.get()).shape, (await two.get()).shape, (await sales.get()).shape]).toEqual(['matrix', 'matrix', 'matrix']);
  });
  it('nonsense in the shared folder can’t break anyone’s rules', async () => {
    await md.save('flat', { rules: [{ kind: 'made_up', threshold: -1, rank: 9 }], leave: 'everyone' }); await settle(md, sales);
    expect(await sales.get()).toMatchObject({ rules: [], leave: { managers: false, hr: true } });
  });
});

describe('leave decided by two people at once', () => {
  const ask = { employeeName: 'sales', department: 'Sales', startDate: '2027-02-01', endDate: '2027-02-02', days: 2, status: 'Pending', createdAt: '2026-12-26T09:00:00Z' };
  const both = async (a: string, b: string) => {
    const hr = await device('fin', 'HR');
    sales.enter(); await sales.db.leaveRequests.add(ask as any);
    await settle(sales, md, hr);
    const decide = async (d: Device, status: string, by: string, at: string) => { d.enter(); await d.db.leaveRequests.toCollection().modify({ status, reviewedBy: by, reviewedAt: at } as any); };
    await decide(md, a, 'md', '2026-12-26T10:05:00Z'); await decide(hr, b, 'hr', '2026-12-26T10:00:00Z');
    return hr;
  };
  it('the same answer: the first counts and nobody is asked', async () => {
    const hr = await both('Approved', 'Approved');
    await settle(md, hr, sales);
    for (const d of [md, hr, sales]) { d.enter(); expect(await d.db.leaveRequests.toArray()).toEqual([expect.objectContaining({ status: 'Approved', reviewedBy: 'hr' })]); }
  });
  it('different answers: a person has to settle it', async () => {
    const hr = await both('Approved', 'Declined');
    await md.sync();
    await expect(hr.sync()).rejects.toThrow();
  });
});
