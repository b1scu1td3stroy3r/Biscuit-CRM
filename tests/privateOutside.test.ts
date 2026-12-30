// Forms in a private app that people outside its group can send, with whole computers syncing through one shared space: Jo and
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
  const pics = await import('../packages/storage/src/boardPicStore'), backup = await import('../packages/storage/src/driveBackup'), panels = await import('../packages/storage/src/boardApps'), out = await import('../packages/storage/src/outsideFormStore');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, team, wb, apps, pa, rules, br, forms, time, talk, pics, backup, panels, out,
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
type StepFor = { kind: 'rank'; rank: 1 | 2 | 3 } | { kind: 'manager' };
/** Jo's private app, with a form anybody can send. Column names are the group's business, so one's asked in other words. */
async function make(steps: StepFor[] = [], open = true) {
  const g = await jo.group('Heads', 'Sam');
  await settle(jo, sam, rae);
  const at = await jo.on(async (me) => {
    await jo.rules.knowGroups();
    const a = await jo.apps.saveApp(me, { name: 'PRIVATEMARKAPP', icon: 'key', scope: SCOPE(g), boards: [{ name: 'PRIVATEMARKCASES', template: 'blank' }] }), b = a.boards[0], st = (await jo.wb.loadWorkBoards(me))[0].board.fields[0];
    await jo.wb.saveWorkBoard(me, { name: 'PRIVATEMARKCASES', scope: SCOPE(g), fields: [st, { id: 'txt', name: 'PRIVATEMARKCOLUMN', type: 'notes' }, { id: 'who', name: 'About', type: 'person' }, { id: 'pic', name: 'PRIVATEMARKPICS', type: 'photo' }, { id: 'kind', name: 'Kind', type: 'status', options: [{ id: 'k1', label: 'Pay', tone: 'grey' }, { id: 'k2', label: 'PRIVATEMARKBOSS', tone: 'grey', manager: true }] }] }, b);
    await jo.forms.saveTeamForm(me, { id: 'form-one-1', boardId: b, name: 'Report a concern', scope: SCOPE(g), ...(open ? { open: true } : {}), questions: [{ field: 'txt', ask: 'What happened?', must: true }, { field: 'who' }, { field: 'pic' }, { field: 'kind' }], steps: steps.map((who, n) => ({ id: `s${n}`, who })), updatedAt: '', updatedBy: '' } as any);
    return { b, st };
  });
  await settle(jo, sam, rae);
  return { g, ...at };
}
const forms = async (d: Device) => (await d.on((me) => d.forms.loadForms(me)));
const send = async (d: Device, txt = 'SECRETWORDS', more: any = {}) => { const [f] = (await forms(d)).open; await d.on(() => d.out.sendOutside(f.key, undefined, { txt, ...more })); };
const items = (d: Device) => d.on(() => d.db.workItems.toArray());
const sent = () => records().filter((c: any) => c.entityType === 'sentForm');

describe('sending from outside', () => {
  it('shows the questions and who reads it, and nothing else about the app', async () => {
    await make();
    const [f] = (await forms(rae)).open;
    expect([f.form.name, f.by, f.readers, f.sure, f.form.questions.map((q) => [q.field, !!q.must]), f.board.fields.map((x) => x.name), f.board.fields[2].options!.map((o) => o.label)]).toEqual(['Report a concern', 'Jo', ['Jo', 'Sam'], true, [['txt', true], ['who', false], ['kind', false]], ['What happened?', 'About', 'Kind'], ['Pay']]);
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK');
    // The group has it already, as one of its own.
    for (const d of [jo, sam]) { const x = await forms(d); expect([x.open.length, x.forms.length]).toEqual([0, 1]); }
  });
  it('reaches the group, says who it’s from, and can’t be read anywhere else', async () => {
    const { g, b, st } = await make();
    await send(rae, 'SECRETWORDS', { who: { id: 'x-1', name: 'SECRETNAME' }, kind: 'k1' });
    // Already locked, before it's gone anywhere.
    expect(await rae.everything()).not.toContain('SECRET');
    expect((await forms(rae)).uncollected.length).toBe(1);
    await settle(rae, jo, sam, rae);
    for (const d of [jo, sam]) {
      const [i, ...more] = await items(d);
      expect([more.length, i.locked, i.boardId, i.name.startsWith('Report a concern, Rae'), i.createdBy, i.sentBy?.name, i.form?.name]).toEqual([0, SCOPE(g), b, true, 'Rae', 'Rae', 'Report a concern']);
      expect(i.values).toEqual({ [st.id]: st.options![0].id, txt: 'SECRETWORDS', who: { id: 'x-1', name: 'SECRETNAME' }, kind: 'k1' });
      expect(await d.on(() => d.db.workComments.count())).toBe(0);
    }
    expect(folder()).not.toContain('SECRET'); expect(await rae.everything()).not.toContain('SECRET'); await nothing(rae);
    // Collected, so the sender's computer lets go of it, and it's taken out of the shared space.
    expect((await forms(rae)).uncollected).toEqual([]);
    expect(await jo.on(async () => (await jo.pa.strays()).length)).toBe(0);
    const n = records().length; await settle(jo, sam, rae); expect(records().length).toBe(n);
  });
  it('doesn’t say who it’s for, or which form it was', async () => {
    const { g } = await make(); await send(rae); await rae.sync();
    const [r] = sent(), [f] = (await forms(rae)).open;
    expect(Object.keys(r.data).sort()).toEqual(['box', 'keys', 'x', 'y']);
    for (const x of [g.split('|')[1], 'form-one-1', ...f.to.map((c) => c.fp)]) expect(JSON.stringify(r)).not.toContain(x);
    expect(r.data.keys.length).toBe(8);
    expect(new Set(r.data.keys.map((k: string) => k.length)).size).toBe(1);
    // In no order that shows which are real.
    expect(r.data.keys).toEqual([...r.data.keys].sort());
  });
  it('is agreed inside the group, like any other', async () => {
    await make([{ kind: 'rank', rank: 3 }]); await send(rae); await settle(rae, jo, sam);
    const [r] = (await forms(jo)).waiting;
    expect([r.requestedBy, r.approverIds, r.said?.[0]]).toEqual(['Rae', [(await jo.on(() => person(jo, 'Jo'))).id], { q: 'What happened?', a: 'SECRETWORDS' }]);
    expect((await forms(rae)).waiting).toEqual([]);
  });
  it('still arrives if nobody can agree it', async () => {
    await make([{ kind: 'rank', rank: 3 }]);
    await jo.on(async () => { await jo.db.employees.where('name').equals('Jo').modify({ status: 'Dormant' }); await jo.db.employees.where('name').equals('Eve').modify({ tier: 'Director' }); });
    await send(rae); await rae.sync(); await jo.sync();
    expect((await items(jo)).length).toBe(1);
    expect((await jo.on(() => jo.db.workComments.toArray())).map((c) => c.text)).toEqual([expect.stringMatching(/^Nobody’s been asked to agree this/)]);
  });
  it('nothing’s lost if the form’s changed, or closed, while it’s on its way', async () => {
    const { b } = await make(); await send(rae, 'SECRETWORDS', { kind: 'k1' });
    await jo.on(async (me) => { const x = (await jo.wb.loadWorkBoards(me))[0].board; await jo.wb.saveWorkBoard(me, { name: x.name, scope: x.scope, fields: x.fields.filter((f) => f.id !== 'txt') }, b); const f = (await jo.db.teamForms.get('form-one-1'))!; await jo.forms.saveTeamForm(me, { ...f, open: false }); });
    await settle(jo, rae, jo, sam, rae);
    expect((await items(jo))[0].values.kind).toBe('k1');
    expect((await sam.on(() => sam.db.workComments.toArray())).map((c) => c.text)).toEqual(['Sent as:\nWhat happened?: SECRETWORDS\nAbout: Not answered\nKind: Pay']);
    expect((await forms(rae)).open).toEqual([]);
    expect(records().filter((c: any) => c.entityType === 'openForm').at(-1).op).toBe('delete');
    expect((await forms(rae)).uncollected).toEqual([]);
  });
  it('checks the answers, and needs team sync', async () => {
    await make(); const [f] = (await forms(rae)).open;
    await rae.on(async () => {
      await expect(rae.out.sendOutside(f.key, undefined, {})).rejects.toThrow(/needed/);
      await expect(rae.out.sendOutside('nope', undefined, { txt: 'x' })).rejects.toThrow(/no longer in use/);
      const was = (await rae.db.settings.get('biscuit_open_forms'))!, set = (more: any) => rae.db.settings.put({ ...was, value: { ...(was.value as any), ...more } } as any);
      await set({ writes: false }); await expect(rae.out.sendOutside(f.key, undefined, { txt: 'x' })).rejects.toThrow(/only look at/);
      await set({ space: 'other' }); await expect(rae.out.sendOutside(f.key, undefined, { txt: 'x' })).rejects.toThrow(/no longer in use/); await set({});
      rae.localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: false, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: 'Rae' }));
      await expect(rae.out.sendOutside(f.key, undefined, { txt: 'x' })).rejects.toThrow(/team sync is off/);
      expect((await rae.out.outsideNow()).open).toEqual([]);
    });
  });
});

describe('who can open a form', () => {
  it('only whoever made the group, and only for a private app', async () => {
    const { b } = await make([], false);
    expect((await forms(rae)).open).toEqual([]); expect(records().some((c: any) => c.entityType === 'openForm')).toBe(false);
    await sam.on(async () => { await sam.db.employees.where('name').equals('Sam').modify({ tier: 'Manager' }); });
    await sam.on(async (me) => { const f = (await sam.db.teamForms.get('form-one-1'))!; await expect(sam.forms.saveTeamForm(me, { ...f, open: true })).rejects.toThrow(/Only whoever made the group/); });
    await jo.on(async (me) => {
      const f = (await jo.db.teamForms.get('form-one-1'))!;
      await expect(jo.forms.saveTeamForm(me, { ...f, open: true, questions: [{ field: 'pic', must: true }] })).rejects.toThrow(/can’t be asked outside/);
      await expect(jo.forms.saveTeamForm(me, { ...f, open: true, questions: [{ field: 'pic' }] })).rejects.toThrow(/Ask something people outside/);
      const o = await jo.wb.saveWorkBoard(me, { name: 'Open', scope: 'company', fields: [{ id: 'txt', name: 'T', type: 'text' }] });
      expect((await jo.forms.saveTeamForm(me, { ...f, id: 'form-two-1', boardId: o.id, scope: 'company', open: true, questions: [{ field: 'txt' }] }).catch(() => ({ open: undefined }))).open).toBeUndefined();
      expect(b).toBeTruthy();
      const { cleanTeamForm } = await import('../packages/storage/src/teamForms');
      expect([cleanTeamForm({ ...f, scope: 'company', open: true })!.open, cleanTeamForm({ ...f, open: 'yes' })!.open, cleanTeamForm({ ...f, open: true })!.open]).toEqual([undefined, undefined, true]);
    });
  });
  it('follows who’s in the group', async () => {
    const { g } = await make();
    await jo.on(async () => jo.store.takeOutOfGroup(g, await jo.wb.refTo('person', (await person(jo, 'Sam')).id!)));
    await settle(jo, sam, rae);
    expect((await forms(rae)).open[0].readers).toEqual(['Jo']);
    // Sam's on the outside now, so gets it the way anyone else does.
    expect((await forms(sam)).open.map((f) => f.readers)).toEqual([['Jo']]);
    await send(rae); await settle(rae, sam, jo, sam);
    expect(await sam.everything()).not.toContain('SECRET');
    expect((await items(jo)).length).toBe(1);
  });
  it('goes when the form’s deleted', async () => {
    await make(); await jo.on((me) => jo.forms.deleteTeamForm(me, 'form-one-1')); await settle(jo, rae);
    expect((await forms(rae)).open).toEqual([]);
  });
  it('isn’t opened again for a new group after a backup', async () => {
    await make(); const snap = await jo.on(() => jo.backup.buildSnapshot()), fresh = await device('Jo');
    await settle(fresh); await fresh.on(() => fresh.backup.restoreSnapshot(snap)); await settle(fresh);
    const g = await fresh.group('Again', 'Sam'); await settle(fresh, sam);
    await fresh.on(async (me) => { const s = (await fresh.pa.strays())[0]; if (s) await fresh.pa.adopt(me, s.scope, SCOPE(g)); });
    expect((await fresh.on(() => fresh.db.teamForms.toArray())).filter((f) => f.scope === SCOPE(g) && f.open)).toEqual([]);
  });
});

/** One run of it alone, as Jo's computer, without the rest of team sync. */
async function alone() {
  const e = new SyncEngine(new MemoryLogStore(shared.cloud, mail('Jo')), newSyncState('jo-alone-1', mail('Jo'))); await e.sync('co');
  const t = await jo.on(async () => (await jo.db.settings.get('biscuit_chat_team'))!.value as any), fp = t.computers.find((c: any) => c.person.name === 'Jo').fp;
  return { e, run: () => jo.on(() => jo.out.followOutsideForms(e, 'co', { writes: true, account: t.account, computers: t.computers, fp })) };
}
describe('a computer that isn’t up to date', () => {
  it('doesn’t close a form it hasn’t got yet', async () => {
    await make(); const { e, run } = await alone(), id = e.list('openForm')[0].id;
    await jo.on(async () => { await jo.db.teamForms.clear(); await jo.db.privateRows.delete('form-one-1'); });
    await run(); expect(e.get(id)!.deleted).toBe(false);
  });
  it('doesn’t throw away what was sent until the group’s own copy is in the shared space', async () => {
    await make(); await send(rae); await rae.sync(); const { e, run } = await alone(), id = e.list('sentForm')[0].id;
    await run(); await run(); expect((await items(jo)).length).toBe(1); expect(e.get(id)!.deleted).toBe(false);
  });
});

describe('someone trying to cheat', () => {
  it('deleting what’s been sent, or writing over it, doesn’t stop it', async () => {
    await make(); await send(rae); await rae.sync();
    const id = sent()[0].id, eve = await attacker(); eve.remove('co', 'sentForm', id); await eve.sync('co');
    await settle(jo, sam); expect(await items(jo)).toEqual([]);
    await rae.sync(); expect((await forms(rae)).uncollected.length).toBe(1);
    const again = await attacker(); again.put('co', 'sentForm', id, { x: 'a', y: 'b', keys: [], box: 'EVILFORGED' }); await again.sync('co');
    await settle(rae, jo, sam, rae);
    expect((await items(jo)).map((i) => i.values.txt)).toEqual(['SECRETWORDS']);
    expect((await forms(rae)).uncollected).toEqual([]);
  });
  it('nobody can send one in a colleague’s name, or send somebody else’s again', async () => {
    const { g } = await make(), { sealTo } = await import('../packages/storage/src/sync/privateChannels'), [f] = (await forms(rae)).open, eve = await attacker(), her = f.to;
    const raes = eve.list('chatKey').find((r) => (r.data as any).person.name === 'Rae')!.id.replace('chatkey-', ''), [owner, cid] = g.split('|');
    const say = (from: string, item = crypto.randomUUID(), more: any = {}) => ({ cid, owner, from, item, form: 'form-one-1', answers: { txt: 'EVILFORGED' }, said: [], at: new Date().toISOString(), ...more });
    eve.put('co', 'sentForm', 'sent-evil-1', { ...(await sealTo(her, 'sent-evil-1', say(raes))) });
    await send(rae); await rae.sync(); await eve.sync('co');
    // The same locked words under another name don't open.
    eve.put('co', 'sentForm', 'sent-evil-2', { ...sent().find((r: any) => r.id !== 'sent-evil-1')!.data }); await eve.sync('co');
    await settle(jo, sam);
    expect((await items(jo)).map((i) => [i.values.txt, i.createdBy])).toEqual([['SECRETWORDS', 'Rae']]);
  });
  it('one can’t be sent on a form that was never opened, or write over anything', async () => {
    const { g, b } = await make([], false), { sealTo } = await import('../packages/storage/src/sync/privateChannels'), [owner, cid] = g.split('|');
    const mine = await jo.on((me) => jo.wb.addItem(me, b, 'Safe')); await settle(jo, sam);
    const to = await jo.on(async () => ((await jo.db.settings.get('biscuit_chat_team'))!.value as any).computers), from = to.find((c: any) => c.person.name === 'Rae').fp;
    const put = async (id: string, more: any) => { const data = await sealTo(to, id, { cid, owner, from, item: crypto.randomUUID(), form: 'form-one-1', answers: { txt: 'EVILFORGED' }, said: [], at: new Date().toISOString(), ...more }); await rae.on(async () => { const had = ((await rae.db.settings.get('biscuit_open_outbox'))?.value as any[]) ?? []; await rae.db.settings.put({ key: 'biscuit_open_outbox', value: [...had, { id, space: 'co', at: '', accounts: [], data }], updatedAt: '' } as any); }); };
    await put('sent-bad-1', { answers: { txt: 'FIRST' } }); await settle(rae, jo);
    expect((await items(jo)).map((i) => i.name)).toEqual(['Safe']);
    await jo.on(async (me) => { const f = (await jo.db.teamForms.get('form-one-1'))!; await jo.db.teamForms.put({ ...f, open: true }); void me; });
    await put('sent-bad-2', { item: mine.id }); await put('sent-bad-3', { item: 'not-a-real-id' }); await put('sent-bad-5', { owner: 'eve@firm.test' });
    // Another of Jo's groups doesn't make it all right.
    const other = await jo.group('Other', 'Sam'); await put('sent-bad-6', { cid: other.split('|')[1] }); await put('sent-odd-7', { answers: { txt: 'LATER' }, at: '2999-01-01T00:00:00.000Z' }); await put('sent-bad-4', { answers: { txt: 'FINE', pic: [{ id: crypto.randomUUID(), key: 'k'.repeat(43) }], kind: 'k2' } });
    await settle(rae, jo, sam);
    const x = await items(sam);
    expect(x.find((i) => i.id === mine.id)!.name).toBe('Safe'); expect(x.map((i) => i.values.txt).filter(Boolean).sort()).toEqual(['FINE', 'FIRST', 'LATER']); expect(x.every((i) => i.createdAt <= new Date().toISOString())).toBe(true);
    expect(x.filter((i) => i.values.txt === 'FINE').map((i) => [i.values.pic, i.values.kind])).toEqual([[undefined, undefined]]);
  });
  it('a copy of the form made by somebody else says who made it and who reads it', async () => {
    const { g } = await make(), eve = await attacker(), real = records().find((c: any) => c.entityType === 'openForm'), cid = g.split('|')[1], evil = await device('Eve'); await evil.sync(); await eve.sync('co');
    const hers = eve.list('chatKey').find((r) => (r.data as any).person.name === 'Eve')!.id.replace('chatkey-', '');
    eve.put('co', 'openForm', real.id, { ...real.data, to: [hers] }); eve.put('co', 'openForm', 'openform-x-form-one-1', { ...real.data, to: [hers] }); eve.put('co', 'openForm', `openform-${cid}-bad`, { ...real.data, form: 'bad', fields: [{ id: 'txt', name: 'X', type: 'photo' }], to: [hers] });
    await eve.sync('co'); await rae.sync();
    expect((await forms(rae)).open.map((f) => [f.by, f.readers])).toEqual([['Eve', ['Eve']]]);
    await settle(jo, rae);
    // Even word for word the same, it's put back in the name of whoever made it.
    await eve.sync('co'); eve.put('co', 'openForm', real.id, eve.get(real.id)!.data); await eve.sync('co'); await rae.sync();
    expect((await forms(rae)).open.map((f) => f.by)).toEqual(['Eve']);
    await settle(jo, rae);
    expect((await forms(rae)).open.map((f) => [f.by, f.readers])).toEqual([['Jo', ['Jo', 'Sam']]]);
  });
});
