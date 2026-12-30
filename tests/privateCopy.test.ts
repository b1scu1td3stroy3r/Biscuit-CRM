// A private copy of an app everyone has, with whole computers syncing through one shared space: Jo and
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
  const pics = await import('../packages/storage/src/boardPicStore'), backup = await import('../packages/storage/src/driveBackup'), panels = await import('../packages/storage/src/boardApps'), copy = await import('../packages/storage/src/privateCopy');
  await db.open();
  localStorage.setItem('biscuit_team_sync', JSON.stringify({ enabled: true, provider: 'google', spaceId: 'co', spaceName: 'Company', actor: name }));
  localStorage.setItem('biscuit_identity', JSON.stringify({ provider: 'google', email: mail(name), accountId: account, name, role: name === 'Jo' ? 'MD' : 'Sales' }));
  const d = {
    name, db, enter, localStorage, store, team, wb, apps, pa, rules, br, forms, time, talk, pics, backup, panels, copy,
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
const JPG = (t: string) => `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, ...Buffer.from(t)]).toString('base64')}`;
/** An app everybody has: two linked boards, a photo, a comment, a form that's been agreed and one that's waiting, time and automations. */
async function old(scope = 'company') {
  const made = await jo.on(async (me) => {
    const st = { id: 'st-1', name: 'Status', type: 'status' as const, options: [{ id: 'op-1', label: 'New', tone: 'grey' as const }, { id: 'op-2', label: 'Done', tone: 'green' as const, done: true }] };
    const people = await jo.wb.saveWorkBoard(me, { name: 'People', scope, fields: [st] });
    const cases = await jo.wb.saveWorkBoard(me, { name: 'Cases', scope, fields: [st, { id: 'who-1', name: 'About', type: 'item', boardId: people.id }, { id: 'pic-1', name: 'Pictures', type: 'photo' }, { id: 'hrs-1', name: 'Hours', type: 'hours' }] });
    const elsewhere = await jo.wb.saveWorkBoard(me, { name: 'Elsewhere', scope, fields: [st] });
    const app = await jo.apps.saveApp(me, { name: 'HR', icon: 'key', scope, boards: [{ id: people.id }, { id: cases.id }] });
    const kim = await jo.wb.addItem(me, people.id, 'Kim'), pic = await jo.pics.addPic(JPG('OLDPHOTO'));
    const one = await jo.wb.addItem(me, cases.id, 'One', { 'who-1': { id: kim.id, name: 'Kim' }, 'pic-1': [pic] });
    await jo.talk.addComment(me, one.id, 'Said something');
    await jo.apps.saveFront(me, app.id, [{ id: 'tile-1', figure: { boardId: cases.id, what: 'all' } }] as any);
    await jo.br.saveRule(jo.br.newRule(cases.id, { kind: 'added' }, [{ id: 't1', kind: 'task', title: 'Out', dueInDays: 1 }, { id: 't2', kind: 'add', boardId: people.id, name: 'In' }, { id: 't3', kind: 'add', boardId: elsewhere.id, name: 'Out' }]));
    await jo.br.saveRule(jo.br.newRule(cases.id, { kind: 'added' }, [{ id: 't4', kind: 'task', title: 'Out', dueInDays: 1 }]));
    if (scope === 'company') await jo.time.saveTime({ employeeId: me.id, employeeName: 'Jo', date: '2026-01-02', minutes: 30, note: 'Work', billable: false, on: { kind: 'item', id: one.id } });
    return { app, people: people.id, cases: cases.id, elsewhere: elsewhere.id, kim: kim.id, one: one.id, pic };
  });
  if (scope === 'company') {
    await jo.on(async (me) => jo.forms.saveTeamForm(me, { id: 'form-one-1', boardId: made.cases, name: 'Report', scope: 'company', questions: [{ field: 'who-1' }], steps: [{ id: 's1', who: { kind: 'person', person: await jo.wb.refTo('person', (await person(jo, 'Rae')).id!) } }], updatedAt: '', updatedBy: '' } as any));
    await settle(jo, sam, rae);
    for (const id of ['sent-done-1', 'sent-wait-1']) await sam.on((me) => sam.forms.sendForm(me, { id, formId: 'form-one-1', answers: { 'who-1': { id: made.kim, name: 'Kim' } } }));
    await settle(sam, rae);
    await rae.on((me) => rae.forms.decideForm('form-sent-done-1-0', me, true, 'Fine'));
    await settle(rae, jo, sam);
  }
  return made;
}
const group = async () => { const g = await jo.group('Heads', 'Sam'); await settle(jo, sam, rae); await jo.on(() => jo.rules.knowGroups()); return SCOPE(g); };
const all = (d: Device) => d.on(async () => ({ apps: await d.db.workApps.toArray(), boards: await d.db.workBoards.toArray(), items: await d.db.workItems.toArray(), comments: await d.db.workComments.toArray(), forms: await d.db.teamForms.toArray(), asked: await d.db.approvals.toArray(), pics: await d.db.boardPics.toArray(), rules: (await d.db.settings.get('biscuit_board_rules'))?.value as any[] ?? [] }));
const run = (id: string, scope: string, o: any = {}) => jo.on((me) => jo.copy.copyPrivate(me, id, { name: 'PRIVATEMARKHR', scope, ...o }));

describe('a private copy', () => {
  it('has everything in it, pointing at itself, and the group gets it', async () => {
    const o = await old(), scope = await group(), plan = await jo.on((me) => jo.copy.planCopy(me, o.app.id));
    expect([plan.boards, plan.items, plan.forms, plan.photos, plan.mine]).toEqual([2, 4, 1, 1, false]);
    expect(plan.left).toEqual([expect.stringMatching(/^1 request still waiting/), expect.stringMatching(/^1 time record, or/)]);
    const before = await all(jo), r = await run(o.app.id, scope);
    expect(r.left.slice(2)).toEqual(['3 automation steps that would have added something outside the app']);
    expect(r.check).toEqual(['Report: Rae agrees this, but isn’t in the group. Choose someone who is']);
    await settle(jo, sam, rae);
    for (const d of [jo, sam]) {
      const x = await all(d), app = x.apps.find((a) => a.name === 'PRIVATEMARKHR')!, boards = x.boards.filter((b) => b.scope === scope), cases = boards.find((b) => b.name === 'Cases (private)')!, people = boards.find((b) => b.name === 'People (private)')!;
      expect([app.scope, app.boards, (app.front as any)[0].figure.boardId, boards.length, cases.app]).toEqual([scope, [people.id, cases.id], cases.id, 2, 'PRIVATEMARKHR']);
      expect((cases.fields as any).find((f: any) => f.id === 'who-1').boardId).toBe(people.id);
      const items = x.items.filter((i) => i.locked === scope), one = items.find((i) => i.name === 'One')!, kim = items.find((i) => i.name === 'Kim')!;
      expect([items.length, one.boardId, (one.values as any)['who-1'].id]).toEqual([4, cases.id, kim.id]);
      expect(x.comments.filter((c) => c.locked === scope).map((c) => [c.text, items.some((i) => i.id === c.itemId), c.boardId])).toContainEqual(['Said something', true, cases.id]);
      expect(x.forms.filter((f) => f.scope === scope).map((f) => [f.name, f.boardId])).toEqual([['Report', cases.id]]);
      // What was agreed still is. What was waiting isn't asked for again, or shown as agreed.
      const sent = items.filter((i) => i.form), asked = x.asked.filter((a) => a.locked === scope), who = await d.on(() => d.db.employees.toArray());
      expect(asked.length).toBe(1);
      expect(sent.map((i) => d.forms.standing(i, asked.filter((a) => a.ref === i.id), who)).map((s) => [s.text, !!s.changed]).sort()).toEqual([['', false], ['Agreed by Rae', false]]);
    }
    // Every record has a new ID, and the old ones haven't changed.
    const after = await all(jo), olds = new Set([...before.apps, ...before.boards, ...before.items, ...before.comments, ...before.forms, ...before.asked].map((x) => x.id));
    for (const k of ['apps', 'boards', 'items', 'comments', 'forms', 'asked'] as const) { expect((after[k] as any[]).filter((x) => olds.has(x.id))).toEqual(before[k]); expect(JSON.stringify((after[k] as any[]).filter((x) => !olds.has(x.id)))).not.toMatch(new RegExp([o.app.id, o.people, o.cases, o.kim, o.one, o.pic.id, 'sent-done-1', 'form-one-1'].join('|'))); }
    expect(await jo.on(() => jo.db.timeEntries.count())).toBe(1);
    const auto = after.rules.filter((x) => !before.rules.some((y) => y.id === x.id));
    expect(auto.map((x) => [x.enabled, x.then.map((t: any) => [t.kind, t.boardId === after.boards.find((b) => b.name === 'People (private)')!.id])])).toEqual([[false, [['add', true]]]]);
  });
  it('nobody else has a word of it', async () => {
    const o = await old(), scope = await group(); await run(o.app.id, scope);
    await jo.on(async (me) => { const b = (await jo.db.workBoards.toArray()).find((x) => x.scope === scope)!; await jo.wb.addItem(me, b.id, 'PRIVATEMARKNEW'); });
    await settle(jo, sam, rae, jo, sam);
    await nothing(rae); expect(folder()).not.toContain('PRIVATEMARK'); expect(folder()).not.toContain('(private)');
    expect((await sam.on(() => sam.everything()))).toContain('PRIVATEMARKNEW');
  });
  it('a photo in it has its own key, and stays when the old app’s boards are deleted', async () => {
    const o = await old(), scope = await group(); await run(o.app.id, scope);
    const pic = async () => ((await all(jo)).items.find((i) => i.locked === scope && i.name === 'One')!.values as any)['pic-1'][0], p = await pic();
    expect([p.id === o.pic.id, p.key === o.pic.key]).toEqual([false, false]);
    await jo.on(async (me) => { for (const id of [o.cases, o.people]) await jo.wb.deleteWorkBoard(me, id); });
    await settle(jo, sam, rae);
    expect(await jo.on(() => jo.pics.fetchPic(p))).toBe(JPG('OLDPHOTO'));
    for (const d of [jo, sam]) { const x = await all(d); expect([x.items.filter((i) => i.locked === scope).length, x.boards.filter((b) => b.scope === scope).length, x.forms.length, x.asked.filter((a) => a.locked === scope).length]).toEqual([4, 2, 1, 1]); }
  });
  it('stops if a photo can’t be fetched, and leaves nothing behind, unless it’s told to go on', async () => {
    const o = await old(), scope = await group();
    const kept = await jo.on(async (me) => { const p = await jo.pics.addPic(JPG('SECOND')); await jo.wb.setItem(me, o.one, { field: 'pic-1', value: [p, o.pic] }); await jo.db.boardPics.delete(o.pic.id); return p; });
    const before = JSON.stringify(await all(jo));
    await expect(run(o.app.id, scope)).rejects.toThrow(/1 photo couldn’t be fetched.*nothing’s been copied/);
    expect(JSON.stringify(await all(jo))).toBe(before);
    const r = await run(o.app.id, scope, { without: true });
    expect(r.left).toContain('1 photo that couldn’t be fetched');
    const got = ((await all(jo)).items.find((i) => i.locked === scope && i.name === 'One')!.values as any)['pic-1'];
    expect([got.length, got[0].id === kept.id, await jo.on(() => jo.pics.fetchPic(got[0]))]).toEqual([1, false, JPG('SECOND')]);
  });
  it('copies one that was only ever yours', async () => {
    const mine = `personal:${(await jo.on(() => person(jo, 'Jo'))).id}`, o = await old(mine), scope = await group();
    expect((await jo.on((me) => jo.copy.planCopy(me, o.app.id))).mine).toBe(true);
    await run(o.app.id, scope); await settle(jo, sam, rae);
    const x = await all(sam);
    expect([x.items.map((i) => [i.name, i.locked, i.personal]).sort(), x.comments.map((c) => c.personal)]).toEqual([[['Kim', scope, undefined], ['One', scope, undefined]], [undefined]]);
    await nothing(rae);
    // Marked as personal, its photos would never be sent.
    const here = await all(jo); expect([...here.items, ...here.comments].filter((i) => i.locked === scope && i.personal)).toEqual([]);
  });
  it('something agreed with a photo in it doesn’t look changed', async () => {
    const o = await old(), scope = await group(), { sumOf } = await import('../packages/storage/src/teamForms');
    await jo.on(async () => {
      const p = await jo.pics.addPic(JPG('AGREED')), i = (await jo.db.workItems.get('sent-done-1'))!, values = { ...i.values, 'pic-1': [p] }, asked = ['who-1', 'pic-1'];
      await jo.db.workItems.update(i.id, { values }); await jo.db.approvals.update('form-sent-done-1-0', { asked, sum: sumOf({ ...i, values }, asked) });
    });
    await run(o.app.id, scope);
    const x = await all(jo), r = x.asked.find((a) => a.locked === scope)!;
    expect(jo.forms.hasChanged(r, x.items.find((i) => i.id === r.ref)!)).toBe(false);
  });
  it('isn’t for just anybody', async () => {
    const o = await old(), scope = await group();
    await expect(run(o.app.id, 'company')).rejects.toThrow(/one of your groups/);
    await expect(run(o.app.id, scope, { name: ' ' })).rejects.toThrow(/a name/);
    // Sam's in the group, but it isn't Sam's, and Sam doesn't manage anybody.
    await sam.on(async (me) => { await expect(sam.copy.copyPrivate(me, o.app.id, { name: 'X', scope })).rejects.toThrow(/Only someone who manages people can copy/); });
    await rae.on(async (me) => { await expect(rae.copy.copyPrivate(me, o.app.id, { name: 'X', scope })).rejects.toThrow(/Only whoever made that group/); });
    const { app } = await run(o.app.id, scope);
    await expect(run(app.id, scope)).rejects.toThrow(/private already/);
    await jo.on(async (me) => { await expect(jo.apps.saveApp(me, { name: 'HR', icon: 'key', scope, boards: [{ id: o.cases }] }, o.app.id)).rejects.toThrow(/Make a private copy of it/); });
  });
  it('leaves out what isn’t really on its boards, and says so about boards you can’t open', async () => {
    const o = await old(), scope = await group();
    await jo.on(async (me) => {
      await jo.db.workItems.add({ id: 'odd-item-1', boardId: o.cases, name: 'ODD', values: {}, locked: 'locked:other', createdAt: '', updatedAt: '' } as any);
      await jo.db.workComments.add({ id: 'odd-said-1', boardId: o.cases, itemId: o.one, by: { id: 'x', name: 'X' }, text: 'ODD', at: '2026-01-01', locked: 'locked:other' } as any);
      await jo.db.approvals.add({ id: 'odd-asked-1', kind: 'form', ref: o.one, title: 'ODD', amount: 0, reasons: [], needRank: 1, requestedBy: 'X', approverIds: [], status: 'approved', step: 0, createdAt: '2026-01-01', locked: 'locked:other' });
      await jo.db.workBoards.add({ id: 'hers-1', name: 'Hers', scope: 'personal:999', fields: [], createdAt: '', updatedAt: '', updatedBy: '' } as any);
      await jo.db.workApps.update(o.app.id, { boards: [o.people, o.cases, 'hers-1'] });
      expect((await jo.copy.planCopy(me, o.app.id)).left[0]).toBe('1 board in it that you can’t open');
      expect((await jo.copy.planCopy(me, o.app.id)).items).toBe(4);
    });
    await run(o.app.id, scope);
    const x = await all(jo);
    expect(JSON.stringify([x.items.filter((i) => i.locked === scope), x.comments.filter((c) => c.locked === scope), x.asked.filter((c) => c.locked === scope), x.boards.filter((b) => b.scope === scope)])).not.toMatch(/ODD|Hers/);
  });
  it('a photo added while it’s copying stops it', async () => {
    const o = await old(), scope = await group();
    await jo.on(async (me) => {
      await expect(jo.copy.copyPrivate(me, o.app.id, { name: 'X', scope }, () => { void jo.db.workItems.update(o.kim, { values: { 'pic-1': [{ id: crypto.randomUUID(), key: 'k'.repeat(43) }] } }); })).rejects.toThrow(/added a photo while/);
    });
    expect((await all(jo)).items.filter((i) => i.locked)).toEqual([]);
  });
});

it('after a backup, what was agreed about something else in the app doesn’t look changed', async () => {
  const o = await old(), scope = await group(); await run(o.app.id, scope);
  const snap = await jo.on(() => jo.backup.buildSnapshot()), fresh = await device('Jo');
  await settle(fresh); await fresh.on(() => fresh.backup.restoreSnapshot(snap)); await settle(fresh);
  await fresh.on(async () => { const m = await fresh.db.settings.get('biscuit_lock_groups'); if (m) await fresh.db.settings.put({ ...m, value: [] } as any); });
  const to = SCOPE(await fresh.group('Again', 'Sam'));
  await fresh.on(async (me) => { const s = (await fresh.pa.strays()).find((x) => x.scope === scope)!; await fresh.pa.adopt(me, s.scope, to); });
  const x = await all(fresh), i = x.items.filter((y) => y.locked === to && y.form).map((y) => fresh.forms.standing(y, x.asked.filter((a) => a.ref === y.id), [])).find((s) => s.text)!;
  expect([i.text, i.changed]).toEqual(['Agreed by Rae', false]);
});
