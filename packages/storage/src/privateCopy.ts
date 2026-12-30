// packages/storage/src/privateCopy.ts
//
// A private copy of an app somebody has already (docs/private-apps.md). The old
// one is left as it is: colleagues have had what's in it, and nothing here can
// take that back.
//
// Everything in the copy has a new ID, and each photo a new key as well. The old
// keys are on the old items, which colleagues have. And deleting an old item
// deletes its photos from the shared space, so the copy can't rely on those.

import type { ApprovalRequest } from './approvals';
import { addPic, dropPics, fetchPic } from './boardPicStore';
import { Pic, picsIn } from './boardPics';
import { BoardRule, cleanRules, newRule, RULES_KEY, Then } from './boardRules';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { canChangeApp, checkGroup, checkRoom, loadApps } from './ownAppStore';
import { cleanApp, justMe, WorkApp } from './ownApps';
import { remap } from './privateAppStore';
import { inGroup, isLocked, isOn } from './privateApps';
import type { BoardScope } from './whiteboard';
import { findRef } from './workBoardStore';

const now = () => new Date().toISOString();
const say = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const strip = (row: any) => { const { personal: _p, locked: _l, syncId: _i, syncHash: _h, ...rest } = row; return rest; };

/** What would go in the copy, as it's saved. */
async function contents(me: EmployeeProfile, id: string) {
  const app = (await loadApps(me)).find((a) => a.id === id);
  if (!app) throw new Error('That app no longer exists.');
  if (isLocked(app.scope)) throw new Error('That app’s private already.');
  if (!canChangeApp(app, me)) throw new Error('Only someone who manages people can copy this app.');
  const boards = (await db.workBoards.bulkGet(app.boards)).filter((b): b is NonNullable<typeof b> => !!b), scopes = new Map(boards.map((b) => [b.id, b.scope])), on = [...scopes.keys()];
  const items = (await db.workItems.where('boardId').anyOf(on).toArray()).filter((i) => isOn(scopes.get(i.boardId)!, i)), here = new Set(items.map((i) => i.id));
  const comments = (await db.workComments.where('boardId').anyOf(on).toArray()).filter((c) => here.has(c.itemId) && c.locked === undefined);
  const forms = (await db.teamForms.where('boardId').anyOf(on).toArray()).filter((f) => !isLocked(f.scope));
  const asked = (await db.approvals.where('kind').equals('form').toArray()).filter((r) => here.has(r.ref) && r.locked === undefined);
  // Half of what's been agreed would look like all of it, so while one step's waiting none of them go.
  const waiting = new Set(asked.filter((r) => r.status === 'pending').map((r) => r.ref));
  const time = await db.timeEntries.filter((e) => e.locked === undefined && e.on?.kind === 'item' && here.has(e.on.id)).count();
  const unseen = ((await db.workApps.get(id))?.boards ?? []).filter((x: string) => !scopes.has(x)), gone = unseen.length ? (await db.workBoards.bulkGet(unseen)).filter(Boolean).length : 0;
  return { app, boards, items, comments, forms, requests: asked.filter((r) => !waiting.has(r.ref)), waiting: waiting.size, time, unseen: gone, pics: [...new Map(items.flatMap((i) => picsIn(i.values)).map((p) => [p.id, p])).values()] };
}

export interface CopyPlan { app: WorkApp; boards: number; items: number; comments: number; forms: number; photos: number; /** What won't be in it. */ left: string[]; /** Nobody but this person has had any of it. */ mine: boolean }
export async function planCopy(me: EmployeeProfile, id: string): Promise<CopyPlan> {
  const c = await contents(me, id);
  return {
    app: c.app, boards: c.boards.length, items: c.items.length, comments: c.comments.length, forms: c.forms.length, photos: c.pics.length, mine: c.boards.every((b) => justMe(b)),
    left: [
      ...(c.unseen ? [`${say(c.unseen, 'board')} in it that you can’t open`] : []),
      ...(c.waiting ? [`${say(c.waiting, 'request')} still waiting to be agreed. What was sent goes, but it’ll need sending again, to someone in the group`] : []),
      ...(c.time ? [`${say(c.time, 'time record')}, or the same hours would count twice`] : []),
    ],
  };
}

/** Automations for the copy, switched off. Nothing in a private app can write outside it. */
function rulesFor(all: BoardRule[], ids: Map<string, string>): { rules: BoardRule[]; left: number } {
  const rules: BoardRule[] = [];
  let left = 0;
  for (const r of all.filter((x) => ids.has(x.boardId))) {
    const then = r.then.flatMap((t): Then[] => (t.kind === 'task' || (t.kind === 'add' && !ids.has(t.boardId)) ? [] : [t.kind === 'add' ? { ...t, id: newRecordId(), boardId: ids.get(t.boardId)! } : { ...t, id: newRecordId() }]));
    left += r.then.length - then.length;
    if (then.length || r.when.kind === 'every') rules.push(newRule(ids.get(r.boardId)!, r.when, then));
  }
  return { rules, left };
}

/** Some photos couldn't be fetched. Copying without them has to be somebody's choice. */
export class MissingPhotos extends Error {
  constructor(public count: number) { super(`${say(count, 'photo')} couldn’t be fetched from your shared folder, so nothing’s been copied. Check team sync’s working and try again, or copy it without ${count === 1 ? 'it' : 'them'}.`); }
}

export interface CopyChoice { name: string; scope: BoardScope; /** Go ahead if some photos can't be fetched. */ without?: boolean }
/** All of it or none of it. `left` says what isn't in the copy. */
export async function copyPrivate(me: EmployeeProfile, id: string, o: CopyChoice, tell: (done: number, of: number) => void = () => {}): Promise<{ app: WorkApp; left: string[]; /** Worth a look before it's used. */ check: string[] }> {
  const name = o.name.trim().slice(0, 60);
  if (!name) throw new Error('Give the app a name.');
  if (!isLocked(o.scope)) throw new Error('Choose one of your groups.');
  const check = async () => { checkGroup(o.scope, me, await db.employees.toArray()); await checkRoom(); };
  const first = await planCopy(me, id), pics = (await contents(me, id)).pics;
  await check();

  const made = new Map<string, Pic>(), missing = new Set<string>();
  try {
    // The database can't be held open while photos are fetched, so what's copied is read again afterwards.
    for (const [n, p] of pics.entries()) {
      tell(n, pics.length);
      const data = await fetchPic(p).catch(() => null);
      if (data) made.set(p.id, await addPic(data)); else missing.add(p.id);
    }
    if (missing.size && !o.without) throw new MissingPhotos(missing.size);

    return await db.transaction('rw', [db.workApps, db.workBoards, db.workItems, db.workComments, db.teamForms, db.approvals, db.timeEntries, db.employees, db.settings], async () => {
      await check();
      const c = await contents(me, id);
      if (c.pics.some((p) => !made.has(p.id) && !missing.has(p.id))) throw new Error('Someone added a photo while this was being copied. Try again.');
      const ids = new Map<string, string>([...c.boards, ...c.items, ...c.comments, ...c.forms].map((x) => [x.id, newRecordId()])), mine = { scope: o.scope, createdById: me.id, updatedAt: now(), updatedBy: me.name };
      for (const r of c.requests) ids.set(r.id, `form-${ids.get(r.ref)}-${r.step}`);
      for (const [old, p] of made) ids.set(old, p.id);
      const values = (v: any) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).flatMap(([f, x]) => {
        if (!picsIn({ x }).length) return [[f, x]];
        const kept = picsIn({ x }).flatMap((p) => made.get(p.id) ?? []);
        return kept.length ? [[f, kept]] : [];
      }));
      const put = (row: any) => remap(strip(row), ids), lock = { locked: o.scope };

      await db.workBoards.bulkAdd(c.boards.map((b) => ({ ...put(b), ...mine, createdAt: now(), name: `${String(b.name ?? '').slice(0, 70)} (private)`, app: name })));
      await db.workItems.bulkAdd(c.items.map((i) => ({ ...put({ ...i, values: values(i.values) }), ...lock })));
      await db.workComments.bulkAdd(c.comments.map((x) => ({ ...put(x), ...lock })));
      await db.teamForms.bulkAdd(c.forms.map((f) => ({ ...put(f), ...mine })));
      await db.approvals.bulkAdd(c.requests.map((r): ApprovalRequest => ({ ...put(r), ...lock })));
      const all = cleanRules((await db.settings.get(RULES_KEY))?.value), auto = rulesFor(all, new Map(c.boards.map((b) => [b.id, ids.get(b.id)!])));
      if (auto.rules.length) await db.settings.put({ key: RULES_KEY, value: [...all, ...auto.rules], updatedAt: now() });
      const app = cleanApp({ ...put(c.app), ...mine, id: newRecordId(), name, createdAt: now() })!;
      await db.workApps.add(app);
      const group = (await db.employees.toArray()).filter((p) => inGroup(o.scope, p));
      const outside = c.forms.flatMap((f) => (Array.isArray(f.steps) ? f.steps : []).flatMap((s) => (s.who?.kind === 'person' && !findRef(group, s.who.person) ? [`${f.name}: ${s.who.person.name} agrees this, but isn’t in the group. Choose someone who is`] : [])));
      return { app, check: [...new Set(outside)], left: [
        ...first.left,
        ...(missing.size ? [`${say(missing.size, 'photo')} that couldn’t be fetched`] : []),
        ...(auto.left ? [`${say(auto.left, 'automation step')} that would have added something outside the app`] : []),
      ] };
    });
  } catch (e) {
    await dropPics([...made.values()]);
    throw e;
  }
}
