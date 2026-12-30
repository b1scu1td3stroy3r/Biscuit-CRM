// Forms, approvals and time in private apps, with whole computers syncing through one shared space: Jo and
// Sam in the group, Rae outside it, and Eve trying to break it.
import Dexie from 'dexie';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';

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

async function device(name: string, account = mail(name)) {
  const localStorage = new Store(), idb = new IDBFactory();
  const enter = () => { vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('indexedDB', idb); shared.user = account; };
  enter();
  Dexie.dependencies.indexedDB = idb as any;
  vi.resetModules();
  const team = await import('../packages/storage/src/sync/teamSync'), store = await import('../packages/storage/src/lockStore'), { db } = await import('../packages/storage/src/db');
  const wb = await import('../packages/storage/src/workBoardStore'), apps = await import('../packages/storage/src/ownAppStore'), pa = await import('../packages/storage/src/privateAppStore'), rules = await import('../packages/storage/src/privateApps');
  const br = await import('../packages/storage/src/boardRules'), forms = await import('../packages/storage/src/teamFormStore'), time = await import('../packages/storage/src/timeTracking'), talk = await import('../packages/storage/src/workComments');
  const pics = await import('../packages/storage/src/boardPicStore'), backup = await import('../packages/storage/src/driveBackup'), panels = await import('../packages/storage/src/boardApps');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, team, wb, apps, pa, rules, br, forms, time, talk, pics, backup, panels,
    sync: async () => { enter(); await team.runTeamSyncNow(); const s = team.teamSyncStatus(); if (s.error) throw new Error(s.error); expect(s.conflicts).toEqual([]); return s; },
    on: async <T>(f: (me: any) => Promise<T>) => { enter(); return f((await db.employees.toArray()).find((p) => p.name === name)); },
    group: async (n: string, ...people: string[]) => { enter(); const all = await db.employees.toArray(); return store.makeGroup(n, all.filter((p) => people.includes(p.name))); },
    boards: () => d.on((me) => wb.loadWorkBoards(me)), list: () => d.on((me) => apps.loadApps(me)),
    items: async (board: string) => (await d.boards()).find((b) => b.board.name === board)?.items ?? null,
    item: async (n: string) => (await d.boards()).flatMap((b) => b.items).find((i) => i.name === n)!,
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

const SCOPE = (g: string) => `locked:${g}`;

let jo: Device, sam: Device, rae: Device;
beforeEach(async () => {
  shared.cloud = new MemoryCloud();
  shared.cloud.createSpace('co', 'Company', Object.fromEntries([...TEAM, 'New'].map((n) => [mail(n), 'write' as const])));
  jo = await device('Jo'); sam = await device('Sam'); rae = await device('Rae');
  await jo.on(async () => {
    // Rae is a director, so anything that lets directors see everything would show here.
    for (const n of TEAM) await jo.db.employees.add({ name: n, email: mail(n), department: n === 'Rae' ? 'MD' : 'Sales', tier: n === 'Sam' ? 'Associate' : n === 'Eve' ? 'Associate' : 'Director', status: 'Active' } as any);
    await jo.db.contacts.add({ accountNumber: 'A1', name: 'Pat Jones', email: 'pat@example.com', stage: 'Lead', updatedAt: '2026-12-01T09:00:00.000Z' } as any);
  });
  await settle(jo, sam, rae);
});
// Long on purpose: what's encrypted looks random, and a four-letter word turns up in it by chance.
const nothing = async (d: Device) => { expect(await d.everything()).not.toContain('PRIVATEMARK'); };
const person = async (d: Device, n: string) => (await d.db.employees.toArray()).find((p) => p.name === n)!;
type StepFor = { kind: 'rank'; rank: 1 | 2 | 3 } | { kind: 'manager' } | { person: string };
/** Jo's private app, with a form Sam can send and somebody has to agree. */
async function make(...steps: StepFor[]) {
  const g = await jo.group('Heads', 'Sam');
  await settle(jo, sam, rae);
  const at = await jo.on(async (me) => {
    await jo.rules.knowGroups();
    const a = await jo.apps.saveApp(me, { name: 'PRIVATEMARKAPP', icon: 'key', scope: SCOPE(g), boards: [{ name: 'PRIVATEMARKCASES', template: 'blank' }] }), b = a.boards[0], st = (await jo.wb.loadWorkBoards(me))[0].board.fields[0];
    await jo.wb.saveWorkBoard(me, { name: 'PRIVATEMARKCASES', scope: SCOPE(g), fields: [st, { id: 'txt', name: 'PRIVATEMARKASK', type: 'text' }, { id: 'hrs', name: 'Hours', type: 'hours' }] }, b);
    await jo.forms.saveTeamForm(me, { id: 'form-one-1', boardId: b, name: 'PRIVATEMARKFORM', scope: SCOPE(g), questions: [{ field: 'txt', must: true }], steps: await Promise.all(steps.map(async (s, n) => ({ id: `s${n}`, who: 'person' in s ? { kind: 'person' as const, person: await jo.wb.refTo('person', (await person(jo, s.person)).id!) } : s }))), outcome: steps.length ? { field: st.id, yes: st.options![1].id, no: st.options![0].id } : undefined, updatedAt: '', updatedBy: '' } as any);
    return { app: a, b, st };
  });
  await settle(jo, sam, rae);
  return { g, ...at };
}
const send = (d: Device, id = 'sent-item-1', txt = 'PRIVATEMARKANSWER') => d.on((me) => d.forms.sendForm(me, { id, formId: 'form-one-1', answers: { txt } }));
const waiting = async (d: Device) => (await d.on((me) => d.forms.loadForms(me))).waiting;
const stands = async (d: Device, id = 'sent-item-1') => d.on(async () => d.forms.standing((await d.db.workItems.get(id))!, await d.db.approvals.toArray(), await d.db.employees.toArray()).text);
const decide = async (d: Device, yes: boolean, why?: string) => { const [r] = await waiting(d); return d.on((me) => d.forms.decideForm(r.id, me, yes, why)); };

describe('forms', () => {
  it('the group can fill one in and agree it, and nobody else has a word', async () => {
    const { st } = await make({ person: 'Jo' });
    expect((await sam.on((me) => sam.forms.loadForms(me))).forms.map((f) => [f.form.name, f.problem])).toEqual([['PRIVATEMARKFORM', null]]);
    await send(sam); await settle(sam, jo, rae);
    const [r] = await waiting(jo);
    expect([r.title.startsWith('PRIVATEMARKFORM, Sam'), r.said, r.requestedBy]).toEqual([true, [{ q: 'PRIVATEMARKASK', a: 'PRIVATEMARKANSWER' }], 'Sam']);
    // Each computer has its own numbers for people.
    expect([r.requestedById, r.approverIds]).toEqual([(await jo.on(() => person(jo, 'Sam'))).id, [(await jo.on(() => person(jo, 'Jo'))).id]]);
    await decide(jo, true, 'PRIVATEMARKFINE'); await settle(jo, sam, rae);
    expect(await stands(sam)).toBe('Agreed by Jo');
    expect((await sam.on(() => sam.db.workItems.get('sent-item-1')))!.values[st.id]).toBe(st.options![1].id);
    expect((await sam.on(() => sam.db.workComments.toArray())).map((c) => [c.text, !!c.locked])).toEqual([['Agreed this. PRIVATEMARKFINE', true]]);
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK');
    expect((await rae.on((me) => rae.forms.loadForms(me))).forms).toEqual([]);
    expect(records().filter((c: any) => ['teamForm', 'approval', 'timeEntry', 'workItem', 'workComment'].includes(c.entityType))).toEqual([]);
  });
  it('people’s numbers differ between computers, and the right person’s still asked', async () => {
    await sam.on(async () => { const all = await sam.db.employees.toArray(); await sam.db.employees.clear(); await sam.db.employees.bulkAdd(all.map((p) => ({ ...p, id: p.id! + 50 }))); });
    await settle(jo, sam);
    await make({ person: 'Jo' }); await send(sam); await settle(sam, jo);
    const r = (await waiting(jo))[0];
    expect([r.requestedById, r.approverIds]).toEqual([(await jo.on(() => person(jo, 'Sam'))).id, [(await jo.on(() => person(jo, 'Jo'))).id]]);
    await decide(jo, true); await settle(jo, sam);
    expect((await sam.on(() => sam.db.approvals.toArray()))[0].decidedById).toBe((await sam.on(() => person(sam, 'Jo'))).id);
  });
  it('only the group can be asked to agree, however senior anybody else is', async () => {
    const { g, b } = await make({ kind: 'rank', rank: 3 });
    await send(sam); // Jo and Rae are both directors
    expect((await sam.on(() => sam.db.approvals.toArray()))[0].approverIds).toEqual([(await sam.on(() => person(sam, 'Jo'))).id]);
    // Jo's the only director in the group, but not in the business, so hers can't pass by itself.
    await expect(send(jo, 'sent-item-2')).rejects.toThrow(/Nobody in the group can agree/);
    await jo.on(async (me) => {
      const f = (await jo.db.teamForms.get('form-one-1'))!, rae2 = await jo.wb.refTo('person', (await person(jo, 'Rae')).id!);
      await expect(jo.forms.saveTeamForm(me, { ...f, steps: [{ id: 'x', who: { kind: 'person', person: rae2 } }] })).rejects.toThrow(/Rae isn’t in the group/);
      await expect(jo.forms.saveTeamForm(me, { ...f, scope: 'company' })).rejects.toThrow(/only its group/);
      const out = await jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [{ id: 'txt', name: 'T', type: 'text' }] });
      await expect(jo.forms.saveTeamForm(me, { ...f, id: 'form-two-1', boardId: out.id, scope: SCOPE(g), steps: [], outcome: undefined })).rejects.toThrow(/private app’s group/);
      expect(b).toBeTruthy();
    });
  });
  it('steps go in turn, and a change made after it’s agreed shows', async () => {
    const { g } = await make({ person: 'Jo' });
    await jo.on(async () => jo.store.addToGroup(g, await person(jo, 'Rae'))); await settle(jo, rae, sam, rae);
    await jo.on(async (me) => { const f = (await jo.db.teamForms.get('form-one-1'))!; await jo.forms.saveTeamForm(me, { ...f, steps: [...f.steps, { id: 's9', who: { kind: 'person', person: await jo.wb.refTo('person', (await person(jo, 'Rae')).id!) } }] }); });
    await settle(jo, sam, rae); await send(sam); await settle(sam, jo, rae);
    expect([(await waiting(jo)).length, (await waiting(rae)).length]).toEqual([1, 1]); // a director can step in, as for any form
    await decide(jo, true); await settle(jo, rae, sam);
    expect(await stands(sam)).toMatch(/Waiting for Rae, step 2 of 2/);
    await decide(rae, true); await settle(rae, sam, jo);
    expect(await stands(sam)).toBe('Agreed by Jo and Rae');
    await sam.on((me) => sam.wb.setItem(me, 'sent-item-1', { field: 'txt', value: 'PRIVATEMARKOTHER' })); await settle(sam, jo);
    expect(await jo.on(async () => jo.forms.standing((await jo.db.workItems.get('sent-item-1'))!, await jo.db.approvals.toArray(), []).changed)).toBe(true);
  });
  it('a no beats a yes said at the same moment, whichever came second', async () => {
    for (const noFirst of [true, false]) {
      const id = `sent-item-${noFirst ? 3 : 4}`;
      if (noFirst) { const { g } = await make({ person: 'Jo' }); await jo.on(async () => jo.store.addToGroup(g, await person(jo, 'Rae'))); await settle(jo, rae, sam, rae); }
      await send(sam, id); await settle(sam, jo, rae);
      const [first, second] = noFirst ? [jo, rae] : [rae, jo];
      const pick = async (d: Device, yes: boolean) => { const r = (await waiting(d)).find((x) => x.ref === id)!; await d.on((me) => d.forms.decideForm(r.id, me, yes, 'PRIVATEMARKWHY')); };
      await pick(first, first === jo ? false : true); await new Promise((r) => setTimeout(r, 15)); await pick(second, second === jo ? false : true);
      await settle(first, second, sam, first, second);
      for (const d of [jo, rae, sam]) expect(await stands(d, id)).toBe('Turned down by Jo: PRIVATEMARKWHY');
    }
    const n = records().length; await settle(jo, sam, rae); expect(records().length).toBe(n);
  });
  it('are there as soon as Biscuit’s opened again, before it syncs', async () => {
    await make({ person: 'Jo' });
    await sam.on(async (me) => {
      Dexie.dependencies.indexedDB = indexedDB; vi.resetModules();
      const forms = await import('../packages/storage/src/teamFormStore');
      expect((await forms.loadForms(me)).forms.map((f) => f.form.name)).toEqual(['PRIVATEMARKFORM']);
    });
  });
  it('can be taken back, changed and deleted', async () => {
    await make({ person: 'Jo' }); await send(sam); await settle(sam, jo);
    await sam.on((me) => sam.forms.takeBack(me, 'sent-item-1')); await settle(sam, jo);
    expect([await stands(jo), (await waiting(jo)).length]).toEqual(['Taken back', 0]);
    await jo.on((me) => jo.forms.deleteTeamForm(me, 'form-one-1')); await settle(jo, sam);
    expect((await sam.on((me) => sam.forms.loadForms(me))).forms).toEqual([]);
  });
  it('one that comes from a file keeps its forms, for the group only', async () => {
    const { g, app } = await make({ person: 'Jo' });
    await jo.on(async (me) => { const f = await jo.apps.saveAppFile(me, app.id); expect(f.text).not.toMatch(/locked:|firm\.test|"Jo"/); await jo.apps.addAppFile(me, f.text, { name: 'PRIVATEMARKFILE', icon: 'key', scope: SCOPE(g) }); });
    await settle(jo, sam, rae);
    expect((await sam.on((me) => sam.forms.loadForms(me))).forms.map((f) => [f.form.scope, f.problem])).toEqual([[SCOPE(g), null], [SCOPE(g), null]]);
    await nothing(rae);
  });
});

describe('time', () => {
  it('is kept with the app, never billed, and only the group has it', async () => {
    const { app } = await make(); await send(sam); await settle(sam, jo);
    const time = (d: Device, p: any = {}) => d.on((me) => d.time.saveTime({ employeeId: me.id, employeeName: d.name, date: '2026-01-02', minutes: 30, note: 'PRIVATEMARKWORK', billable: false, on: { kind: 'item', id: 'sent-item-1' }, ...p }));
    const pat = await sam.on(async () => (await sam.db.contacts.toArray())[0].id);
    await expect(time(sam, { billable: true, rate: 5, contactId: pat })).rejects.toThrow(/can’t be for a customer or billed/); await expect(time(sam, { contactId: pat })).rejects.toThrow(/can’t be for a customer/);
    await time(sam); await settle(sam, jo, rae);
    const [e] = await jo.on(() => jo.db.timeEntries.toArray());
    expect([e.note, e.minutes, e.locked, e.billable, e.employeeId]).toEqual(['PRIVATEMARKWORK', 30, app.scope, false, (await jo.on(() => person(jo, 'Sam'))).id]);
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK');
    // It can't be moved out, or something already seen moved in.
    await sam.on(async (me) => {
      const [mine] = await sam.db.timeEntries.toArray();
      await expect(sam.time.saveTime({ ...mine, on: undefined })).rejects.toThrow(/can’t be moved/);
      await sam.time.saveTime({ employeeId: me.id, employeeName: 'Sam', date: '2026-01-02', minutes: 5, note: 'Ordinary', billable: false });
      const other = (await sam.db.timeEntries.toArray()).find((x) => x.note === 'Ordinary')!;
      await expect(sam.time.saveTime({ ...other, on: { kind: 'item', id: 'sent-item-1' } })).rejects.toThrow(/can’t be moved/);
      await sam.time.deleteTime(mine.id);
    });
    await settle(sam, jo, rae);
    expect((await jo.on(() => jo.db.timeEntries.toArray())).map((x) => x.note)).toEqual(['Ordinary']);
  });
});

describe('leaving, and coming back from a backup', () => {
  it('forms, requests and time go with the rest', async () => {
    const { g } = await make({ person: 'Jo' }); await send(sam);
    await sam.on((me) => sam.time.saveTime({ employeeId: me.id, employeeName: 'Sam', date: '2026-01-02', minutes: 30, note: 'PRIVATEMARKWORK', billable: false, on: { kind: 'item', id: 'sent-item-1' } }));
    await settle(sam, jo);
    await jo.on(async () => jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', (await person(jo, 'Sam')).id!))); await settle(jo, sam);
    expect(await sam.on(async () => [await sam.db.teamForms.count(), await sam.db.approvals.count(), await sam.db.timeEntries.count(), await sam.db.workItems.count()])).toEqual([0, 0, 0, 0]);
    expect(await jo.on(async () => [await jo.db.teamForms.count(), await jo.db.approvals.count(), await jo.db.timeEntries.count()])).toEqual([1, 1, 1]);
  });
  it('locked again for a new group, what was agreed still is', async () => {
    await make({ person: 'Jo' }); await send(sam); await settle(sam, jo); await decide(jo, true); await settle(jo, sam);
    const snap = await jo.on(() => jo.backup.buildSnapshot()), fresh = await device('Jo');
    await settle(fresh); await fresh.on(() => fresh.backup.restoreSnapshot(snap)); await settle(fresh);
    const g = await fresh.group('Again', 'Sam'); await settle(fresh, sam);
    await fresh.on(async (me) => fresh.pa.adopt(me, (await fresh.pa.strays())[0].scope, SCOPE(g))); await settle(fresh, sam);
    const i = await sam.on(async () => (await sam.db.workItems.toArray()).find((x) => x.locked === SCOPE(g))!);
    expect(i.id).not.toBe('sent-item-1');
    expect(await stands(sam, i.id)).toBe('Agreed by Jo');
  });
});

/** Someone with the group's key, writing whatever they like. */
async function insider() {
  const { sealFor } = await import('../packages/storage/src/sync/privateChannels'), g = await sam.on(async () => (await sam.store.groupList())[0]), e = await attacker(mail('Sam')), by = e.list('chatKey').find((r) => (r.data as any).person.name === 'Sam')!.id.replace('chatkey-', '');
  return async (rec: string, t: string, d: any) => { e.put('co', 'sealedRow', `sealed-${g.channelId}-${rec}-${by}`, { cid: g.channelId, rec, by, ...(await sealFor(g, 'row', { id: `${rec}|${by}`, channelId: g.channelId }, { t, d, n: `${String(Date.now()).padStart(15, '0')}-${by}`, b: '' })) }); await e.sync('co'); };
}
describe('someone trying to cheat', () => {
  it('an unlocked request can’t say a private one’s agreed, or get in its way', async () => {
    const { b } = await make({ person: 'Jo' }), e = await attacker(), jo1 = (await jo.on(() => person(jo, 'Jo'))) as any;
    // Someone taken out knows IDs. These are sent before the real one exists.
    const fake = (id: string, more: any = {}) => e.put('co', 'approval', id, { id, kind: 'form', ref: 'sent-item-1', title: 'EVILFORGED', amount: 0, reasons: [], needRank: 1, requestedBy: 'Sam', approverIds: [], status: 'approved', decidedBy: 'Jo', step: 0, chain: [], createdAt: '2026-01-01', ...more });
    fake('form-sent-item-1-0'); fake('other-request-1', { status: 'pending', requestedBy: 'Eve', approverIds: [jo1.syncId] });
    e.put('co', 'teamForm', 'fake-form-1', { id: 'fake-form-1', boardId: b, name: 'EVILFORGED', scope: 'company', questions: [{ field: 'txt' }], steps: [], updatedAt: '', updatedBy: '' });
    await e.sync('co'); await settle(jo, sam);
    await send(sam); await settle(sam, jo, sam);
    for (const d of [jo, sam]) expect(await stands(d)).toBe('Waiting for Jo');
    expect((await sam.on((me) => sam.forms.loadForms(me))).forms.map((f) => f.form.name)).toEqual(['PRIVATEMARKFORM']);
    const odd = await jo.on(async () => (await jo.db.approvals.toArray()).find((r) => r.title === 'EVILFORGED' && r.status === 'pending')!);
    await jo.on(async (me) => { await expect(jo.forms.decideForm(odd.id, me, true)).rejects.toThrow(/isn’t from the group/); });
    const r = (await waiting(jo)).find((x) => x.title.startsWith('PRIVATEMARKFORM'))!; await jo.on((me) => jo.forms.decideForm(r.id, me, true)); await settle(jo, sam);
    expect(await stands(sam)).toBe('Agreed by Jo');
  });
  it('the key can’t be used to make requests, forms or time outside the app', async () => {
    const { g } = await make({ person: 'Jo' }), put = await insider();
    const { claim, item } = await jo.on(async (me) => { const o = await jo.wb.saveWorkBoard(me, { name: 'Outside', scope: 'company', fields: [] }), i = await jo.wb.addItem(me, o.id, 'Safe'); await jo.db.approvals.add({ id: 'real-request-1', kind: 'expense', ref: 'c1', title: 'Safe', amount: 5, reasons: [], needRank: 1, requestedBy: 'Sam', approverIds: [], status: 'pending', createdAt: '2026-01-01' }); return { claim: 'real-request-1', item: i }; });
    const base = { title: 'EVILFORGED', amount: 0, reasons: [], needRank: 1, requestedBy: 'Sam', status: 'approved', createdAt: '2026-01-01' };
    await put(claim, 'approval', { ...base, kind: 'expense', ref: 'c1' }); await put('evil-request-1', 'approval', { ...base, kind: 'quote', ref: 'q1' });
    await put(`form-${item.id}-0`, 'approval', { ...base, kind: 'form', ref: item.id, step: 0 }); await put('evil-request-2', 'approval', { ...base, kind: 'form', ref: 'nothing-1', step: 0 });
    await put('evil-form-1', 'form', { name: 'EVILFORGED', boardId: item.boardId, questions: [], steps: [] });
    await put('evil-time-1', 'time', { note: 'EVILFORGED', minutes: 5, date: '2026-01-01', on: { kind: 'item', id: item.id } }); await put('evil-time-2', 'time', { note: 'EVILFORGED', minutes: 5, date: '2026-01-01' });
    await settle(jo);
    expect(await jo.everything()).not.toContain('EVILFORGED');
    // Time that says it's to be billed isn't.
    await send(sam); await settle(sam, jo);
    await put('sly-time-1', 'time', { note: 'Sly', minutes: 5, date: '2026-01-01', billable: true, rate: 500, contactId: 1, customerName: 'Pat', employeeId: 1, employeeName: 'Jo', on: { kind: 'item', id: 'sent-item-1' } });
    await settle(jo);
    const t = await jo.on(async () => (await jo.db.timeEntries.toArray())[0]);
    expect([t.note, t.billable, t.rate, t.contactId, t.customerName, t.employeeId, t.locked]).toEqual(['Sly', false, undefined, undefined, undefined, undefined, SCOPE(g)]);
  });
  it('an unlocked request already here with the real one’s ID gives way to it, and is never the one taken back or counted', async () => {
    await make({ person: 'Jo' }); await send(sam);
    const base = { kind: 'form' as const, ref: 'sent-item-1', title: 'EVILFORGED', amount: 0, reasons: [], needRank: 1 as const, requestedBy: 'Sam', approverIds: [], step: 0, createdAt: '2026-01-01' };
    await jo.on(async () => { await jo.db.approvals.put({ ...base, id: 'form-sent-item-1-0', status: 'approved' }); });
    await settle(sam, jo);
    expect(await stands(jo)).toBe('Waiting for Jo');
    expect((await waiting(jo)).map((r) => r.title.startsWith('PRIVATEMARKFORM'))).toEqual([true]);
    await sam.on(async (me) => {
      await sam.db.approvals.put({ ...base, id: 'aaa-request-1', status: 'pending' });
      const { askedBefore } = await import('../packages/storage/src/teamForms');
      const real = (await sam.db.approvals.get('form-sent-item-1-0'))!;
      expect(askedBefore({ ...real, step: 1, id: 'form-sent-item-1-1' }, await sam.db.approvals.toArray()).map((r) => r.id)).toEqual(['form-sent-item-1-0']);
      await sam.forms.takeBack(me, 'sent-item-1');
      expect([(await sam.db.approvals.get('form-sent-item-1-0'))!.status, (await sam.db.approvals.get('aaa-request-1'))!.status]).toEqual(['withdrawn', 'pending']);
    });
  });
  it('another kind of request can’t come in under a form’s ID', async () => {
    await make(); const put = await insider(); await send(sam); await settle(sam, jo);
    await put('form-sent-item-1-0', 'approval', { kind: 'expense', ref: 'sent-item-1', step: 0, title: 'EVILFORGED', amount: 5, reasons: [], needRank: 1, requestedBy: 'Sam', status: 'approved', createdAt: '2026-01-01' });
    await settle(jo); expect(await jo.everything()).not.toContain('EVILFORGED');
  });
  it('a no only counts over a yes that hadn’t seen it', async () => {
    const { choose } = await import('../packages/storage/src/sync/sealedRows');
    const v = (at: number, status: string, b = '') => ({ id: 'x', cid: 'c', rec: 'x', t: 'approval', n: `${String(at).padStart(15, '0')}-aa`, b, d: { status } }) as any;
    expect(choose([v(2, 'approved'), v(1, 'declined')]).d!.status).toBe('declined');
    expect(choose([v(2, 'approved', v(1, '').n), v(1, 'declined')]).d!.status).toBe('approved');
  });
  it('someone outside can’t decide one, even with it in front of them', async () => {
    await make({ person: 'Jo' }); await send(sam); await settle(sam, jo);
    await jo.on(async () => { const her = await person(jo, 'Rae'), r = (await jo.db.approvals.toArray())[0]; await expect(jo.forms.decideForm(r.id, her, true)).rejects.toThrow(/can’t decide this one/); expect((await jo.forms.loadForms(her)).forms).toEqual([]); expect((await jo.forms.loadForms(her)).waiting).toEqual([]); });
  });
});
