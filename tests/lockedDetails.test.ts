// Details only a group can see, with whole computers syncing through one shared
// space: Jo and Sam in the group, Rae outside it, and Eve trying to break it.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import type { OwnField } from '../packages/storage/src/ownFields';

const shared = vi.hoisted(() => ({ cloud: null as any, user: '' }));
vi.mock('../packages/storage/src/sync/googleDriveStore', () => ({ GoogleDriveStore: class { constructor() { return new MemoryLogStore(shared.cloud, shared.user) as any; } } }));
vi.setConfig({ testTimeout: 60_000 });

class Store {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
const TEAM = ['Jo', 'Sam', 'Rae', 'Eve'], mail = (n: string) => `${n.toLowerCase()}@firm.test`;
const F = (n: number, on: OwnField['on'], type: OwnField['type'], label: string, p: Partial<OwnField> = {}): OwnField => ({ id: `o${String(n).padStart(14, '0')}`, on, type, label, ...p });
const RATE = F(1, 'customer', 'text', 'Special rate'), GATE = F(2, 'customer', 'text', 'Gate code'), PAID = F(3, 'job', 'money', 'Subbie cost'), DEAL = F(4, 'stock', 'text', 'Buying deal'), TERMS = F(5, 'supplier', 'notes', 'Their terms');
const D = (f: OwnField) => `own:${f.id}`;

async function device(name: string, account = mail(name)) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = account; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync'), store = await import('../packages/storage/src/lockStore'), own = await import('../packages/storage/src/ownFieldStore'), locks = await import('../packages/storage/src/locks');
  const { db } = await import('../packages/storage/src/db'), backup = await import('../packages/storage/src/driveBackup'), approvals = await import('../packages/storage/src/approvals');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, own, locks, backup, approvals, team,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; },
    on: async <T>(f: () => Promise<T>) => { enter(); return f(); },
    pat: async () => { enter(); return (await db.contacts.toArray()).find((c) => c.name === 'Pat Jones') as any; },
    sees: async (detail: string) => { const p = await d.pat(); return (await store.lockedOn('customer', p.id)).find((x) => x.lock.detail === detail); },
    save: async (detail: string, v: any) => { const p = await d.pat(); await store.saveLocked('customer', p.id, detail, v); },
    group: async (name: string, ...people: string[]) => { enter(); const all = await db.employees.toArray(); return store.makeGroup(name, all.filter((p) => people.includes(p.name))); },
    everything: async () => { enter(); return JSON.stringify(await Promise.all(db.tables.filter((t) => t.name !== 'syncState').map((t) => t.toArray()))); },
  };
  return d;
}
type Device = Awaited<ReturnType<typeof device>>;
const settle = async (...ds: Device[]) => { for (let i = 0; i < 4; i++) for (const d of ds) await d.sync(); };
/** Everything in the shared folder, as anyone in the team could read it. */
const folder = () => JSON.stringify([...shared.cloud.spaces.get('co').files.values()]);
const records = () => [...shared.cloud.spaces.get('co').files.values()].flatMap((f: any) => (typeof f.body === 'string' ? JSON.parse(f.body) : f.body ?? f.batch ?? f).changes ?? []);
/** Someone writing straight to the folder, without Biscuit. */
async function attacker(as = mail('Eve')) {
  const e = new SyncEngine(new MemoryLogStore(shared.cloud, as), newSyncState(`eve-${Math.random().toString(36).slice(2)}`, as));
  await e.sync('co');
  return e;
}

let jo: Device, sam: Device, rae: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', Object.fromEntries([...TEAM, 'New'].map((n) => [mail(n), 'write' as const])));
  jo = await device('Jo'); sam = await device('Sam'); rae = await device('Rae');
  await jo.on(async () => {
    for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: 'Sales', tier: 'Associate', status: 'Active' } as any);
    await jo.approvals.saveStructure({ ...(await jo.approvals.loadStructure()), ownFields: [RATE, GATE, PAID, DEAL, TERMS] });
    await jo.db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', updatedAt: '2026-12-01T09:00:00.000Z' } as any);
  });
  await settle(jo, sam, rae);
});
const lockNote = async () => { const g = await jo.group('Directors', 'Sam'); await jo.store.lockDetail('note', g); await settle(jo, sam, rae); return g; };

describe('a private note', () => {
  it('reaches the group, and nobody else, not even the folder', async () => {
    await lockNote();
    await jo.save('note', 'MARKERPHRASE owes his brother money');
    await settle(jo, sam, rae);
    expect(await sam.sees('note')).toMatchObject({ sight: 'in', value: { v: 'MARKERPHRASE owes his brother money' }, who: ['Jo', 'Sam'] });
    const seen = await rae.sees('note');
    expect(seen).toMatchObject({ sight: 'out', value: null, ask: 'Jo', who: [] });
    expect(await rae.everything()).not.toContain('MARKERPHRASE');
    expect(folder()).not.toContain('MARKERPHRASE');
    expect(folder()).not.toContain('Directors'); // not even what the group's called
    await expect(rae.save('note', 'mine')).rejects.toThrow('can’t change');
  });

  it('isn’t on the customer, so nothing that reads customers can come across it', async () => {
    await lockNote();
    await jo.save('note', 'MARKERPHRASE');
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) await d.on(async () => {
      for (const t of d.db.tables) if (t.name !== 'lockedValues' && t.name !== 'syncState') expect(JSON.stringify(await t.toArray()), t.name).not.toContain('MARKERPHRASE');
      expect(JSON.stringify(await d.db.table('syncState').toArray())).not.toContain('MARKERPHRASE');
    });
  });

  it.each(['Jo', 'Sam'])('both sides of a change made at the same time are kept, until someone chooses (%s second)', async (second) => {
    await lockNote();
    await jo.save('note', 'first'); await settle(jo, sam);
    const [a1, a2] = second === 'Sam' ? [jo, sam] : [sam, jo];
    await a1.save('note', `from ${a1.name}`); await new Promise((r) => setTimeout(r, 5)); await a2.save('note', `from ${a2.name}`);
    await settle(jo, sam);
    const a = await jo.sees('note'), b = await sam.sees('note');
    expect({ ...a!.value, sent: '' }).toEqual({ ...b!.value, sent: '' }); // each knows what it has sent
    expect([a!.value!.v, a!.other!.v].sort()).toEqual(['from Jo', 'from Sam']);
    expect(b!.other!.by).toBe(a!.other!.by);
    await sam.save('note', 'both'); await settle(sam, jo);
    for (const d of [jo, sam]) { const s = await d.sees('note'); expect([s!.value!.v, s!.other]).toEqual(['both', undefined]); }
  });

  it('settles down: nothing is sent when nothing has changed', async () => {
    await lockNote(); await jo.save('note', 'x'); await settle(jo, sam, rae);
    const was = records().length;
    await settle(jo, sam, rae);
    expect(records().length).toBe(was);
  });

  it('sizes don’t give away how long it is', async () => {
    await lockNote();
    const size = async (text: string) => { await jo.save('note', text); await settle(jo); return records().filter((c) => c.entityType === 'lockedValue').pop().data.box.length; };
    expect(await size('x')).toBe(await size('x'.repeat(150)));
    expect(await size('x'.repeat(400))).toBe(await size('x'.repeat(1900)));
  });

  it('goes when the customer is deleted', async () => {
    await lockNote(); await jo.save('note', 'MARKERPHRASE'); await settle(jo, sam, rae);
    const p = await jo.pat(); await jo.db.contacts.delete(p.id);
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) expect(await d.on(() => d.db.lockedValues.count())).toBe(0);
  });
});

const enterJo = () => jo.enter();
describe('locking one of your own fields', () => {
  const fill = async () => { const p = await jo.pat(), q = await rae.pat(); await rae.db.outbox.add({ type: 'UPDATE', table: 'contacts', payload: { id: q.id, customFields: { [RATE.id]: 'OLDRATE 12%' } }, timestamp: 1 } as any); enterJo();  await jo.own.saveOwn('customer', p.id, { [RATE.id]: 'OLDRATE 12%', [GATE.id]: '4455' }); await settle(jo, sam, rae); };
  it('takes it off everyone else’s computer, and keeps the rest', async () => {
    await fill();
    expect((await rae.pat()).customFields[RATE.id]).toBe('OLDRATE 12%');
    const g = await jo.group('Costs', 'Sam');
    await jo.store.lockDetail(D(RATE), g);
    await settle(jo, sam, rae);
    expect((await rae.pat()).customFields).toEqual({ [GATE.id]: '4455' });
    expect(await rae.everything()).not.toContain('OLDRATE');
    expect((await sam.sees(D(RATE)))!.value!.v).toBe('OLDRATE 12%');
    // The newest shared copy hasn't got it. Old ones stay, as the screen says.
    expect(JSON.stringify(records().filter((c) => c.entityType === 'contact').pop().data)).not.toContain('OLDRATE');
    await sam.save(D(RATE), 'NEWRATE 9%'); await settle(sam, jo, rae);
    expect((await jo.sees(D(RATE)))!.value!.v).toBe('NEWRATE 9%');
    expect(folder()).not.toContain('NEWRATE');
    // Nobody's screens, groups, imports or automations are offered it.
    for (const d of [jo, sam, rae]) expect((await d.on(() => d.own.ownFields('customer'))).map((f) => f.id)).toEqual([GATE.id]);
    await expect(jo.own.saveOwn('customer', (await jo.pat()).id, { [RATE.id]: 'plain' })).rejects.toThrow();
  });

  it('works on jobs, stock and suppliers', async () => {
    await jo.on(async () => {
      await jo.db.jobs.add({ id: 'j1', number: 'J1', title: 'Boiler', customFields: { [PAID.id]: 777123 }, createdAt: '2026-12-01', updatedAt: '2026-12-01' } as any);
      await jo.db.inventory.add({ sku: 'S1', name: 'Pipe', onHand: 1, reserved: 0, customFields: { [DEAL.id]: 'STOCKMARK' } } as any);
      await jo.db.table('procurementVendors').add({ id: 'v1', name: 'Oak', customFields: { [TERMS.id]: 'VENDORMARK' } });
    });
    await settle(jo, sam, rae);
    const g = await jo.group('Costs', 'Sam');
    for (const f of [PAID, DEAL, TERMS]) await jo.store.lockDetail(D(f), g);
    await settle(jo, sam, rae);
    const all = await rae.everything();
    for (const m of ['777123', 'STOCKMARK', 'VENDORMARK']) expect(all).not.toContain(m);
    await sam.on(async () => {
      expect((await sam.store.lockedOn('job', 'j1'))[0].value!.v).toBe(777123);
      expect((await sam.store.lockedOn('stock', (await sam.db.inventory.toArray())[0].id!))[0].value!.v).toBe('STOCKMARK');
      expect((await sam.store.lockedOn('supplier', 'v1'))[0].value!.v).toBe('VENDORMARK');
    });
    await rae.on(async () => expect((await rae.store.lockedOn('job', 'j1'))[0].sight).toBe('out'));
  });

  it('someone outside the group editing the customer over and over loses nothing', async () => {
    await fill(); const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam, rae);
    for (let i = 0; i < 40; i++) {
      const p = await rae.pat();
      await rae.db.contacts.update(p.id, { phone: `0${i}`, customFields: i % 2 ? {} : { [GATE.id]: String(i) }, updatedAt: new Date().toISOString() });
      await rae.sync(); if (i % 5 === 0) await jo.sync();
    }
    await settle(rae, jo, sam);
    for (const d of [jo, sam]) { expect((await d.sees(D(RATE)))!.value!.v).toBe('OLDRATE 12%'); expect((await d.pat()).phone).toBe('039'); }
  });

  it('an edit made offline, before hearing of the lock, doesn’t share it again', async () => {
    await fill();
    const p = await rae.pat();
    const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam);
    await rae.db.contacts.update(p.id, { phone: '0123', updatedAt: new Date().toISOString() });
    await settle(rae, jo, sam);
    for (const d of [jo, sam, rae]) { expect((await d.pat()).phone).toBe('0123'); expect(JSON.stringify(await d.pat())).not.toContain('OLDRATE'); }
    expect(JSON.stringify(records().filter((c) => c.entityType === 'contact').pop().data)).not.toContain('OLDRATE');
    const fresh = await attacker(mail('New'));
    expect(JSON.stringify(fresh.list('contact'))).not.toContain('OLDRATE');
  });

  it('a member’s own unsent change isn’t lost', async () => {
    await fill();
    const p = await sam.pat();
    const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo);
    await sam.own.saveOwn('customer', p.id, { [RATE.id]: 'SAMS 8%' });
    await settle(sam, jo);
    const s = await jo.sees(D(RATE));
    expect([s!.value!.v, s!.other?.v]).toContain('SAMS 8%');
    expect([s!.value!.v, s!.other?.v]).toContain('OLDRATE 12%');
  });

  it('isn’t allowed while something else uses the field, or it’s needed to finish a job', async () => {
    const g = await jo.group('Costs', 'Sam');
    await jo.db.customerGroups.add({ id: 'g1', name: 'Cheap', rules: [{ kind: 'own', field: RATE.id, op: 'filled', is: true }] } as any);
    await expect(jo.store.lockDetail(D(RATE), g)).rejects.toThrow('the customer group “Cheap”');
    await jo.approvals.saveStructure({ ...(await jo.approvals.loadStructure()), ownFields: [RATE, GATE, { ...PAID, must: true }] });
    await expect(jo.store.lockDetail(D(PAID), g)).rejects.toThrow('finish a job');
  });

  it('unlocking puts it back for everyone, and only its owner can', async () => {
    await fill(); const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam, rae);
    await sam.save(D(RATE), 'NEWER 7%'); await settle(sam, jo);
    await sam.on(() => expect(sam.store.unlockDetail(D(RATE))).rejects.toThrow('Only whoever locked it'));
    await jo.on(() => jo.store.unlockDetail(D(RATE)));
    await settle(jo, sam, rae);
    for (const d of [jo, sam, rae]) { expect((await d.pat()).customFields[RATE.id]).toBe('NEWER 7%'); expect(await d.on(() => d.db.lockedValues.count())).toBe(0); }
    await jo.on(() => expect(jo.store.unlockDetail('note')).rejects.toThrow());
  });

  it('moves to another group, and people who aren’t in that one lose it', async () => {
    await fill(); const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam, rae);
    const h = await jo.group('Sales', 'Rae'); await jo.store.lockDetail(D(RATE), h); await settle(jo, sam, rae);
    expect((await rae.sees(D(RATE)))!.value!.v).toBe('OLDRATE 12%');
    expect(await sam.sees(D(RATE))).toMatchObject({ sight: 'out', value: null });
    await jo.save(D(RATE), 'AFTERWARDS'); await settle(jo, sam, rae);
    expect(await sam.everything()).not.toContain('AFTERWARDS');
  });
});

describe('who’s in', () => {
  it('someone taken out has it removed, gets nothing new, and can be put back', async () => {
    const g = await lockNote();
    await sam.save('note', 'by Sam'); await settle(jo, sam);
    const p = (await jo.on(() => jo.store.loadLockView())).groups[0].members.find((m) => m.name === 'Sam')!;
    await jo.on(() => jo.store.takeOutOfGroup(g, p));
    await settle(jo, sam);
    expect(await sam.sees('note')).toMatchObject({ sight: 'out', value: null });
    expect((await jo.sees('note'))!.value!.v).toBe('by Sam'); // what they wrote is kept
    await jo.save('note', 'LATERNOTE'); await settle(jo, sam);
    expect(await sam.everything()).not.toContain('LATERNOTE');
    const s = (await jo.on(() => jo.db.employees.toArray())).find((e) => e.name === 'Sam')!;
    await jo.on(() => jo.store.addToGroup(g, s)); await settle(jo, sam);
    expect((await sam.sees('note'))!.value!.v).toBe('LATERNOTE');
  });

  it('only whoever made the group can change who’s in it, and nobody’s role lets them in', async () => {
    const g = await lockNote();
    await sam.on(async () => { const r = (await sam.db.employees.toArray()).find((e) => e.name === 'Rae')!; await expect(sam.store.addToGroup(g, r)).rejects.toThrow('Only whoever made'); });
    await rae.on(async () => { rae.localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail('Rae'), name: 'Rae', role: 'MD' })); const r = (await rae.db.employees.toArray()).find((e) => e.name === 'Rae')!; await rae.db.employees.update(r.id!, { tier: 'Director', department: 'MD' } as any); });
    await jo.save('note', 'SECRET'); await settle(rae, jo, sam);
    expect((await rae.sees('note'))!.sight).toBe('out');
  });

  it('a new computer on the same account gets in', async () => {
    await lockNote(); await sam.save('note', 'hello'); await settle(jo, sam);
    const phone = await device('Sam'); await settle(phone, jo, phone);
    expect((await phone.sees('note'))!.value!.v).toBe('hello');
  });
});

describe('someone trying to break it', () => {
  it('writing over, or deleting, every locked copy is put right', async () => {
    await lockNote(); await jo.save('note', 'keep me'); await sam.sync(); await settle(jo, sam, rae);
    for (const how of ['over', 'delete'] as const) {
      const eve = await attacker();
      for (const t of ['lockedValue', 'lockRule', 'lockGrant']) for (const r of eve.list(t)) if (how === 'over') eve.put('co', t, r.id, { ...r.data, box: 'x.y', e: 99, details: [], removed: true }); else eve.remove('co', t, r.id);
      await eve.push();
      await settle(jo, sam, rae);
      for (const d of [jo, sam]) expect((await d.sees('note'))!.value!.v).toBe('keep me');
      expect((await rae.sees('note'))!.sight).toBe('out');
      const phone = await device('Sam'); await settle(phone, jo, phone);
      expect((await phone.sees('note'))!.value!.v).toBe('keep me');
    }
  });

  it('saying a detail isn’t locked any more doesn’t unlock it', async () => {
    const p = await jo.pat(); await jo.own.saveOwn('customer', p.id, { [RATE.id]: 'RATEMARK' }); await settle(jo, sam, rae);
    const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam, rae);
    const eve = await attacker(), r = eve.list('lockRule')[0];
    eve.put('co', 'lockRule', r.id, { ...r.data, e: 50, details: [] }); await eve.push();
    await sam.sync(); await sam.save(D(RATE), 'FRESHMARK'); await settle(sam, jo, rae);
    expect(folder()).not.toContain('FRESHMARK');
    expect((await jo.on(() => jo.store.loadLockView())).locks).toHaveLength(1);
  });

  it('claiming a detail for another group changes nothing until a person says yes', async () => {
    const g = await lockNote(); await jo.save('note', 'keep me'); await settle(jo, sam, rae);
    const h = await rae.group('Directors', 'Jo', 'Sam'); // the same name proves nothing
    await expect(rae.store.lockDetail('note', h)).rejects.toThrow('Ask Jo');
    const eve = await attacker(); eve.put('co', 'lockRule', 'lockrule-evil', { cid: 'evil', e: 1, details: ['note'], name: 'Jo' }); await eve.push();
    await settle(jo, sam, rae);
    await jo.save('note', 'STILLOURS'); await settle(jo, sam, rae);
    expect(await sam.sees('note')).toMatchObject({ sight: 'in', value: { v: 'STILLOURS' }, claims: [{ owner: mail('Eve') }] });
    await sam.on(async () => sam.store.ignoreClaim((await sam.sees('note'))!.claims[0]));
    expect((await sam.sees('note'))!.claims).toEqual([]);
    expect(g).toContain(mail('Jo'));
  });

  it('putting a plain value back on the record reaches nobody', async () => {
    const p = await jo.pat(); await jo.own.saveOwn('customer', p.id, { [RATE.id]: 'real' }); await settle(jo, sam, rae);
    const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo, sam, rae);
    const eve = await attacker(), c = eve.list('contact')[0];
    eve.put('co', 'contact', c.id, { ...c.data, customFields: { [RATE.id]: 'EVILRATE' } }); await eve.push();
    await rae.sync(); // before the owner's computer has had a chance to clean it up
    expect(await rae.everything()).not.toContain('EVILRATE');
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) { const s = await d.sees(D(RATE)); expect([s!.value!.v, s!.other]).toEqual(['real', undefined]); }
    expect(JSON.stringify((await attacker()).list('contact'))).not.toContain('EVILRATE');
  });

  it('nothing can be locked while a computer used lately isn’t up to date', async () => {
    const old = await attacker(mail('Rae')); old.put('co', 'vendor', 'v9', { id: 'v9', name: 'Old' }); await old.push();
    await settle(jo);
    const g = await jo.group('Costs', 'Sam');
    await expect(jo.store.lockDetail('note', g)).rejects.toThrow('isn’t up to date');
    expect((await jo.on(() => jo.store.loadLockView())).behind!.list).toMatchObject([{ who: mail('Rae') }]);
  });

  it('a computer that hasn’t been used for a month doesn’t hold it up', async () => {
    const e = new SyncEngine(new MemoryLogStore(shared.cloud, mail('Rae')), newSyncState('ancient', mail('Rae')), () => Date.now() - 40 * 864e5);
    e.put('co', 'vendor', 'v9', { id: 'v9', name: 'Old' }); await e.push(); await settle(jo);
    await jo.store.lockDetail('note', await jo.group('Costs', 'Sam'));
  });
});

describe('someone trying harder', () => {
  const box = (e: SyncEngine, by: string) => e.list('lockedValue').find((r) => e.authorOf(r) === mail(by))!;
  it('putting an old locked copy back over a newer one fools nobody', async () => {
    await lockNote(); await jo.save('note', 'first'); await settle(jo, sam);
    const old = box(await attacker(), 'Jo');
    await jo.save('note', 'second'); await settle(jo, sam);
    const eve = await attacker(); eve.put('co', 'lockedValue', old.id, old.data); await eve.push();
    // What a computer with the key, but no copy of its own yet, makes of the folder as it is now.
    const { readCopies } = await import('../packages/storage/src/sync/lockedDetails');
    const v = await sam.on(() => sam.store.loadLockView()), fresh = await attacker(mail('Sam'));
    expect(await readCopies(fresh, 'co', new Map(v.locks.map((l) => [l.detail, l])), new Map(v.groups.map((g) => [g.id, g])), v.team!.computers)).toEqual([]);
    await settle(jo, sam);
    for (const d of [jo, sam]) expect((await d.sees('note'))!.value!.v).toBe('second');
  });
  it('someone taken out can’t write as if they were still in, with the key they had', async () => {
    const g = await lockNote(); await jo.save('note', 'ours'); await settle(jo, sam);
    const { sealFor } = await import('../packages/storage/src/sync/privateChannels');
    const had = (await sam.on(() => sam.store.loadLockView())).groups[0], fp = ((await sam.on(() => sam.db.settings.get('biscuit_chat_key'))) as any).value.fp;
    await jo.on(async () => jo.store.takeOutOfGroup(g, (await jo.store.loadLockView()).groups[0].members.find((m) => m.name === 'Sam')!));
    await settle(jo, sam);
    const rec = (await jo.pat()).syncId, e = await attacker(mail('Sam')), at = { id: `note|${rec}|${fp}`, channelId: had.channelId };
    e.put('co', 'lockedValue', `locked-${had.channelId}-note-${rec}-${fp}`, { cid: had.channelId, detail: 'note', rec, by: fp, ...(await sealFor(had, 'locked', at, { v: 'SNEAKED', n: `009999999999999-${fp}`, b: '' })) });
    await e.push(); await settle(jo);
    expect((await jo.sees('note'))!.value!.v).toBe('ours');
  });
  it('copying the owner’s rule word for word doesn’t make it theirs on a new computer', async () => {
    await lockNote(); await jo.save('note', 'ours'); await settle(jo, sam);
    const eve = await attacker(), r = eve.list('lockRule')[0]; eve.put('co', 'lockRule', r.id, r.data); await eve.push();
    await jo.sync();
    const phone = await device('Sam'); await settle(phone, jo, phone);
    expect(await phone.sees('note')).toMatchObject({ sight: 'in', value: { v: 'ours' }, lock: { owner: mail('Jo') } });
  });
  it('a claim standing when the owner unlocks doesn’t take over', async () => {
    const p = await jo.pat(); await jo.own.saveOwn('customer', p.id, { [RATE.id]: '10%' }); await settle(jo, sam, rae);
    await jo.store.lockDetail(D(RATE), await jo.group('Costs', 'Sam')); await settle(jo, sam, rae);
    const eve = await attacker(); eve.put('co', 'lockRule', 'lockrule-evil', { cid: 'evil', e: 1, details: [D(RATE)], name: 'Jo' }); await eve.push(); await settle(jo, sam, rae);
    await jo.on(() => jo.store.unlockDetail(D(RATE))); await settle(jo, sam, rae);
    for (const d of [jo, sam, rae]) { expect((await d.pat()).customFields[RATE.id]).toBe('10%'); expect(await d.on(() => d.store.lockedOn('customer', p.id))).toEqual([]); }
  });
  it('once it’s unlocked it’s nobody’s, so the next person to lock it is followed', () => {
    const rule = (owner: string, cid: string, e: number, details: string[], v: string) => ({ owner, cid, e, details, name: '', v });
    const { followRules, cleanBook, locksOf } = jo.locks;
    let b = followRules(cleanBook(null), [rule('jo', 'a', 1, ['note'], '1'), rule('eve', 'x', 1, ['note'], '2')]);
    expect(locksOf(b).get('note')!.owner).toBe('jo');
    b = followRules(b, [rule('jo', 'a', 2, [], '3'), rule('eve', 'x', 1, ['note'], '2')]);
    expect(locksOf(b).size).toBe(0);
    b = followRules(b, [rule('sam', 'c', 1, ['note'], '4')]);
    expect(locksOf(b).get('note')!.owner).toBe('sam');
  });
  it('a clash made on purpose is never put in front of a person, or hides the real one', async () => {
    await lockNote(); await jo.save('note', 'one'); await settle(jo, sam); await jo.save('note', 'two'); await settle(jo, sam);
    const eve = await attacker(), r = box(eve, 'Jo'); eve.put('co', 'lockedValue', r.id, { ...r.data, box: 'junk' }, { basedOn: 'nothing' }); await eve.push();
    await sam.sync(); // expects no clashes
    const phone = await device('Sam'); await jo.sync(); await settle(phone, jo, phone);
    expect((await phone.sees('note'))!.value!.v).toBe('two');
  });
  it('a colleague’s copy that’s been spoilt is put back by anyone in the group who has it', async () => {
    await lockNote(); await jo.save('note', 'from Jo'); await settle(jo, sam); await sam.save('note', 'from Sam'); await settle(sam, jo);
    const eve = await attacker(); eve.remove('co', 'lockedValue', box(eve, 'Sam').id); await eve.push();
    await settle(jo); // Sam's is switched off
    const phone = await device('Sam'); await settle(phone, jo, phone);
    expect((await phone.sees('note'))!.value!.v).toBe('from Sam');
  });
  it('settling a clash with a version from before the lock doesn’t share it again', async () => {
    await jo.on(() => jo.db.jobs.add({ id: 'j1', number: 'J1', title: 'Boiler', customFields: { [PAID.id]: 777123 }, createdAt: '2026-12-01', updatedAt: '2026-12-01' } as any));
    await settle(jo, sam, rae);
    await jo.store.lockDetail(D(PAID), await jo.group('Costs', 'Sam')); await jo.on(() => jo.db.jobs.update('j1', { title: 'Boiler A' } as any)); await jo.sync(); await jo.sync();
    await rae.on(() => rae.db.jobs.update('j1', { title: 'Boiler B' } as any)); await rae.on(() => rae.team.runTeamSyncNow());
    const c = rae.team.teamSyncStatus().conflicts[0]; expect(c.entityType).toBe('job');
    const theirs = [c, ...c.conflicts].find((v) => (v.data as any).title === 'Boiler B')!; expect(JSON.stringify(theirs.data)).toContain('777123');
    const shown = () => records().filter((x) => JSON.stringify(x.data ?? {}).includes('777123')).length, was = shown();
    await rae.on(() => rae.team.resolveConflict(c.id, theirs.version)); await settle(rae, jo, sam);
    expect(shown()).toBe(was); // not even once
    expect(JSON.stringify((await attacker()).list('job'))).not.toContain('777123');
    for (const d of [jo, sam, rae]) expect((await d.on(() => d.db.jobs.get('j1')))!.title).toBe('Boiler B');
    expect((await sam.on(() => sam.store.lockedOn('job', 'j1')))[0].value!.v).toBe(777123);
  });
});

describe('if the owner goes', () => {
  it('someone in the group can move it to theirs, and each colleague is asked', async () => {
    await lockNote(); await jo.save('note', 'keep me'); await settle(jo, sam, rae);
    const h = await sam.group('New group', 'Rae'); await sam.store.lockDetail('note', h);
    await settle(sam, rae);
    expect(await rae.sees('note')).toMatchObject({ sight: 'out', claims: [{ owner: mail('Sam'), name: 'Sam' }] });
    await rae.on(async () => rae.store.acceptClaim((await rae.sees('note'))!.claims[0]));
    await settle(rae, sam);
    expect(await rae.sees('note')).toMatchObject({ sight: 'in', value: { v: 'keep me' }, ask: 'Sam' });
    await settle(jo); expect((await jo.sees('note'))!.value!.v).toBe('keep me'); // Jo's still follows Jo
  });

  it('a backup from someone in the group has the details, but never the keys', async () => {
    await lockNote(); await jo.save('note', 'BACKEDUP'); await settle(jo, sam, rae);
    const snap = await jo.on(() => jo.backup.buildSnapshot()), text = JSON.stringify(snap);
    expect(text).toContain('BACKEDUP');
    for (const g of (await jo.on(() => jo.store.loadLockView())).groups) for (const k of Object.values(g.keys)) expect(text).not.toContain(k);
    expect(JSON.stringify(await rae.on(() => rae.backup.buildSnapshot()))).not.toContain('BACKEDUP');
  });

  it('the only computer lost: a backup on a new one keeps the details, and they can be moved to a new group', async () => {
    const g = await jo.group('Me', ); await jo.store.lockDetail('note', g); await jo.save('note', 'ONLYCOPY'); await settle(jo, sam, rae);
    const snap = JSON.parse(JSON.stringify(await jo.on(() => jo.backup.buildSnapshot())));
    const fresh = await device('Jo');
    await fresh.on(() => fresh.backup.restoreSnapshot(snap));
    await settle(fresh);
    expect(await fresh.sees('note')).toMatchObject({ sight: 'copy', value: { v: 'ONLYCOPY' } });
    await fresh.store.lockDetail('note', await fresh.group('Me and Sam', 'Sam')); await settle(fresh, sam, rae);
    expect((await sam.sees('note'))!.value!.v).toBe('ONLYCOPY');
    expect((await rae.sees('note'))!.sight).toBe('out');
  });
});

it('a browser that can’t keep a key sees nothing locked, and still never shares it', async () => {
  const p = await jo.pat(); await jo.own.saveOwn('customer', p.id, { [RATE.id]: 'RATEMARK' }); await settle(jo, sam, rae);
  const generate = vi.spyOn(crypto.subtle, 'generateKey').mockRejectedValue(new Error('no'));
  const odd = await device('Sam'); await odd.sync();
  expect(await odd.everything()).toContain('RATEMARK');
  const g = await jo.group('Costs', 'Sam'); await jo.store.lockDetail(D(RATE), g); await settle(jo);
  const q = await odd.pat(); await odd.db.contacts.update(q.id, { phone: '0999', updatedAt: new Date().toISOString() });
  await settle(odd, jo);
  generate.mockRestore();
  expect(await odd.everything()).not.toContain('RATEMARK');
  expect((await jo.pat()).phone).toBe('0999');
  expect(JSON.stringify(records().filter((c) => c.entityType === 'contact').pop().data)).not.toContain('RATEMARK');
});

it('on a folder, where there are no accounts, someone gets in once their code’s been checked', async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', { 'key:jo': 'write', 'key:sam': 'write', 'key:rae': 'write' });
  jo = await device('Jo', 'key:jo'); sam = await device('Sam', 'key:sam'); rae = await device('Rae', 'key:rae');
  await jo.on(async () => {
    for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: 'Sales', tier: 'Associate', status: 'Active' } as any);
    await jo.db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', updatedAt: '2026-12-01T09:00:00.000Z' } as any);
  });
  await settle(jo, sam, rae);
  await lockNote(); await jo.save('note', 'hello'); await settle(jo, sam, rae);
  expect(await sam.sees('note')).toMatchObject({ sight: 'out', ask: 'Jo' });
  const v = await jo.on(() => jo.store.loadLockView()), waiting = jo.store.groupStanding(v, v.groups[0]).find((x) => x.member.name === 'Sam')!.waiting;
  expect(waiting).toHaveLength(1);
  await jo.db.settings.put({ key: 'biscuit_chat_checked', value: [waiting[0].fp] } as any); // what the “same code” button does
  await settle(jo, sam, rae);
  expect((await sam.sees('note'))!.value!.v).toBe('hello');
  await sam.save('note', 'and back'); await settle(sam, jo, rae);
  expect((await jo.sees('note'))!.value!.v).toBe('and back');
  expect((await rae.sees('note'))!.sight).toBe('out');
});

it('files damaged in the shared folder itself are put back, so a new computer sees what the group can (TEST 85, step 6)', async () => {
  const real = Date.now, clock = { on: 0 }, spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + clock.on);
  try {
    await lockNote(); await jo.save('note', 'keep me'); await settle(jo, sam, rae); await jo.save('note', 'the latest'); await settle(jo, sam, rae);
    const all = shared.cloud.spaces.get('co').files as Map<string, any>, locked = [...all].filter(([, f]) => /"entityType":"lock/.test(f.body)); expect(locked.length).toBeGreaterThan(2);
    // As the test did: some written over by Rae, some deleted, and one copied under another's name.
    locked.forEach(([k, f], n) => { if (n % 2) all.delete(k); else all.set(k, { author: mail('Rae'), body: n % 4 ? f.body : '{"spoilt":1}' }); });
    for (let i = 0; i < 3; i++) { await settle(jo, sam, rae); clock.on += 3 * 60_000; }
    await settle(jo, sam, rae);
    expect(jo.team.teamSyncStatus().lastMended!.count).toBeGreaterThan(0);
    for (const d of [jo, sam]) expect((await d.sees('note'))!.value!.v).toBe('the latest');
    expect((await rae.sees('note'))!.sight).toBe('out'); expect(folder()).not.toContain('the latest');
    // On its own, with the others switched off once they've put things back.
    const phone = await device('Sam'); await phone.sync(); await jo.sync(); await sam.sync(); await settle(phone, jo, phone);
    expect((await phone.sees('note'))!.value!.v).toBe('the latest');
    expect((await phone.on(() => phone.db.contacts.count()))).toBe(await jo.on(() => jo.db.contacts.count()));
    const was = all.size; await settle(jo, sam, rae, phone); clock.on += 3 * 60_000; await settle(jo, sam, rae, phone); expect(all.size).toBe(was); // and it settles down
  } finally { spy.mockRestore(); }
});
