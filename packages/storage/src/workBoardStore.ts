// packages/storage/src/workBoardStore.ts
//
// Saves the boards people design (workBoards.ts). Items are their own records,
// and a change is made to the latest copy inside a transaction, so two windows
// changing different columns of one item don't undo each other.

import { locale } from './country';
import { Contact, db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { AppChoices, BoardApp, planApp } from './boardApps';
import { cleanDashboards, DASH_KEY, MAX_DASHBOARDS, starter } from './dashboards';
import { cleanApp, startFront, WorkApp } from './ownApps';
import { checkGroup, checkRoom } from './ownAppStore';
import { inGroup, isLocked, isOn, knowGroups } from './privateApps';
import { rank } from './progression';
import { BoardScope, canUseBoard } from './whiteboard';
import { toStore } from './boardLinks';
import { cleanPics, picsIn } from './boardPics';
import { dropPics } from './boardPicStore';
import { Checks, cleanChecks, cleanSums, NeedsMore, Sum, sumsProblem, workOut, wrongWith } from './boardSums';
import { cleanBoard, cleanFields, cleanItem, cleanValue, Field, fieldsProblem, MAX_ITEMS, Ref, showValue, WorkBoard, WorkItem } from './workBoards';

const now = () => new Date().toISOString();
const isPersonal = (scope: BoardScope) => scope.startsWith('personal:');
/** Goes on whatever's on the board, so team sync knows not to send it as it is. */
export const marks = (scope: BoardScope): { personal?: true; locked?: string } => (isPersonal(scope) ? { personal: true } : isLocked(scope) ? { locked: scope } : {});
const top = (me: EmployeeProfile) => rank(me.tier) >= 3 || me.department === 'MD';

/** Directors see every shared board. A personal one is only ever its owner's, and a locked one its group's. */
export function canOpen(scope: BoardScope, me: EmployeeProfile, people: EmployeeProfile[]): boolean {
  if (isLocked(scope)) return inGroup(scope, me);
  if (isPersonal(scope)) return scope === `personal:${me.id}`;
  return top(me) || canUseBoard(scope, me, people);
}
/** Whoever made it, or anyone who manages people, can change the columns or delete it. Everyone on it can work on the items. */
export const canDesign = (b: Pick<WorkBoard, 'scope' | 'createdById'>, me: EmployeeProfile) => (me.id != null && b.createdById === me.id) || top(me) || rank(me.tier) >= 1;

/** Who can give an approval: anyone who manages people, and the MD. */
export const canApprove = (me: EmployeeProfile) => top(me) || rank(me.tier) >= 1;
/** Choices this person can't make, by ID. */
const locked = (fields: Field[]) => fields.flatMap((f) => (f.options ?? []).filter((o) => o.manager).map((o) => `${f.id}:${o.id}`));
const needsManager = (f: Field, v: unknown, me: EmployeeProfile) => { const o = f.options?.find((x) => x.id === v); if (o?.manager && !canApprove(me)) throw new Error(`Only a manager can choose “${o.label}”.`); return o?.manager ? o : undefined; };

/** The boards this person can open, with their items, and the columns that work something out. For showing: saving starts from what's stored. */
export async function loadWorkBoards(me: EmployeeProfile): Promise<{ board: WorkBoard; items: WorkItem[] }[]> {
  await knowGroups();
  const [boards, items, people] = await Promise.all([db.workBoards.toArray(), db.workItems.toArray(), db.employees.toArray()]);
  const by = new Map<string, WorkItem[]>();
  for (const i of items) by.set(i.boardId, [...(by.get(i.boardId) ?? []), i]);
  return workOut(boards.map(cleanBoard).filter((b): b is WorkBoard => !!b && canOpen(b.scope, me, people))
    .map((board) => ({ board, items: (by.get(board.id) ?? []).filter((i) => isOn(board.scope, i)).map((i) => cleanItem(i, board.fields)).filter((i): i is WorkItem => !!i) }))
    .sort((a, b) => a.board.name.localeCompare(b.board.name)), new Date().toLocaleDateString('sv-SE'));
}

async function open(id: string, me: EmployeeProfile): Promise<WorkBoard> {
  const b = cleanBoard(await db.workBoards.get(id));
  if (!b) throw new Error('That board no longer exists.');
  if (!canOpen(b.scope, me, await db.employees.toArray())) throw new Error('You don’t have access to that board.');
  return b;
}

export interface Design { name: string; about?: string; scope: BoardScope; fields: Field[]; /** Left as they are if not given. */ sums?: Sum[]; checks?: Checks }

export async function saveWorkBoard(me: EmployeeProfile, d: Design, id?: string): Promise<WorkBoard> {
  const fields = cleanFields(d.fields.map((f) => ({ ...f, name: f.name.trim() })));
  const problem = fieldsProblem(d.name, d.fields.filter((f) => !f.calc));
  if (problem) throw new Error(problem);
  return db.transaction('rw', db.workBoards, db.workItems, db.workComments, db.employees, db.boardPics, async () => {
    if (!canOpen(d.scope, me, await db.employees.toArray())) throw new Error('You can’t make a board for that group.');
    const was = id ? await open(id, me) : undefined;
    if (was && !canDesign(was, me)) throw new Error('Only the person who made this board, or a manager, can change it.');
    if ((isLocked(d.scope) || isLocked(was?.scope)) && was?.scope !== d.scope) throw new Error(was ? (isLocked(was.scope) ? 'This board is in a private app, so who it’s for can’t change.' : 'A board you have already can’t be locked, because colleagues have had what’s on it.') : 'Make a private board from its app.');
    // The names of what it points at would go with it, to people who can't open them.
    if (!isLocked(d.scope)) for (const x of [...fields.map((f) => f.boardId), ...(d.sums ?? was?.sums ?? []).map((x) => (x.kind === 'linked' ? x.board : undefined))]) if (x && isLocked((await db.workBoards.get(x))?.scope)) throw new Error('That board is in a private app, so a board outside it can’t point at it.');
    // Colleagues already have a shared board, so it can't be taken back by calling it personal.
    if (was && isPersonal(d.scope) && !isPersonal(was.scope)) throw new Error('This board is already shared, so it can’t become a personal one. Make a new board instead.');
    // Otherwise whoever made the board could switch the lock off, approve their own, and switch it back.
    if (!canApprove(me) && locked(fields).sort().join() !== locked(was?.fields ?? []).sort().join()) throw new Error('Only a manager can change which choices need a manager.');
    const b: WorkBoard = { ...(was ?? { id: newRecordId(), createdById: me.id, createdAt: now() }), name: d.name.trim().slice(0, 80), about: d.about?.trim().slice(0, 300) || undefined, scope: d.scope, fields, updatedAt: now(), updatedBy: me.name };
    const given = d.sums?.map((s) => ({ ...s, name: s.name.trim() })) ?? was?.sums ?? [], sums = cleanSums(given, fields), checks = cleanChecks(d.checks ?? was?.checks, fields);
    if (given.some((s) => !s.name)) throw new Error('Give every column a name.');
    if (d.sums && sums.length < given.length) throw new Error('One of the columns that work something out isn’t finished.');
    if (sums.length) b.sums = sums; else delete b.sums;
    if (Object.keys(checks).length) b.checks = checks; else delete b.checks;
    // Only when they've changed them: something else going from the board mustn't be stuck because of an old sum.
    const people = await db.employees.toArray(), wrong = d.sums && sumsProblem(b, (await db.workBoards.toArray()).map(cleanBoard).filter((x): x is WorkBoard => !!x && canOpen(x.scope, me, people)).map((board) => ({ board, items: [] })));
    if (wrong) throw new Error(wrong);
    const upside = Object.entries(checks).find(([, c]) => c.min !== undefined && c.max !== undefined && c.min > c.max);
    if (upside) throw new Error(`${fields.find((f) => f.id === upside[0])!.name}: the lowest is more than the highest.`);
    await db.workBoards.put(toStore(b));
    // They were told what's in a column goes with it, and a photo would otherwise stay in the shared folder for good.
    for (const f of (was?.fields ?? []).filter((x) => x.type === 'photo' && !fields.some((y) => y.id === x.id))) for (const i of await db.workItems.where('boardId').equals(b.id).toArray()) {
      const pics = cleanPics(i.values?.[f.id]);
      if (!pics) continue;
      const { [f.id]: _gone, ...values } = i.values;
      await dropPics(pics); await db.workItems.put({ ...i, values, updatedAt: now() });
    }
    if (was && isPersonal(was.scope) && !isPersonal(b.scope)) await shareItems(b.id);
    return b;
  });
}

/** What's on a personal board goes to colleagues with it. */
async function shareItems(boardId: string) {
  await db.workItems.where('boardId').equals(boardId).modify((i) => { delete i.personal; });
  await db.workComments.where('boardId').equals(boardId).modify((c) => { delete c.personal; });
}
/** Gives a personal board to a group. For use inside a transaction that's checked who's asking. */
export async function shareBoard(id: string, scope: BoardScope, me: EmployeeProfile) {
  await db.workBoards.update(id, { scope, updatedAt: now(), updatedBy: me.name });
  await shareItems(id);
}

/** Makes every board of an app, the app itself, and its dashboard if they have dashboards, or nothing at all. */
export async function makeApp(me: EmployeeProfile, app: BoardApp, scope: BoardScope, dashboard?: { money: boolean }, o: AppChoices = {}): Promise<{ app: WorkApp; boards: WorkBoard[]; dashboardId?: string }> {
  return db.transaction('rw', db.workBoards, db.workApps, db.employees, db.settings, async () => {
    checkGroup(scope, me, await db.employees.toArray());
    await checkRoom();
    const plan = planApp(app, { ...o, scope, taken: (await db.workBoards.toArray()).flatMap((b) => [String(b.name ?? ''), String(b.app ?? '')]), newId: newRecordId, at: now(), by: me.name, byId: me.id });
    for (const b of plan.boards) { const problem = fieldsProblem(b.name, b.fields); if (problem) throw new Error(problem); }
    await db.workBoards.bulkAdd(plan.boards.map(toStore));
    const own = cleanApp({ id: newRecordId(), name: plan.boards[0].app, about: app.about, icon: o.icon ?? app.icon, scope, boards: plan.boards.map((b) => b.id), front: startFront(plan.boards, newRecordId, plan.charts), createdById: me.id, createdAt: now(), updatedAt: now(), updatedBy: me.name })!;
    await db.workApps.add(own);
    // A dashboard can be shared, and it would have the app's name.
    if (!dashboard || isLocked(scope)) return { app: own, boards: plan.boards };
    const saved = cleanDashboards((await db.settings.get(DASH_KEY))?.value);
    // The one everybody starts with is only kept once it's changed, so keep it now or it would vanish.
    const all = saved.length ? saved : [starter(dashboard.money, newRecordId)];
    if (all.length >= MAX_DASHBOARDS) return { app: own, boards: plan.boards };
    const mine = { id: newRecordId(), name: plan.boards[0].app!.slice(0, 60), tiles: plan.charts.map((chart) => ({ id: newRecordId(), chart })) };
    await db.settings.put({ key: DASH_KEY, value: [...all, mine], updatedAt: now() });
    return { app: own, boards: plan.boards, dashboardId: mine.id };
  });
}

export async function deleteWorkBoard(me: EmployeeProfile, id: string): Promise<void> {
  await db.transaction('rw', [db.workBoards, db.workItems, db.workComments, db.employees, db.teamForms, db.approvals, db.workApps, db.boardPics], async () => {
    const b = await open(id, me);
    if (!canDesign(b, me)) throw new Error('Only the person who made this board, or a manager, can delete it.');
    await db.teamForms.where('boardId').equals(id).delete();
    await stopAsking(await db.workItems.where('boardId').equals(id).primaryKeys());
    for (const i of await db.workItems.where('boardId').equals(id).toArray()) await dropPics(picsIn(i.values));
    await db.workItems.where('boardId').equals(id).delete();
    await db.workComments.where('boardId').equals(id).delete();
    await db.workBoards.delete(id);
    await db.workApps.filter((a) => Array.isArray(a.boards) && a.boards.includes(id)).modify((a) => { a.boards = a.boards.filter((x) => x !== id); a.updatedAt = now(); });
  });
}

/** Adds an item. A board of choices starts it at the first one, so it shows up as a card. */
export async function addItem(me: EmployeeProfile, boardId: string, name: string, values: WorkItem['values'] = {}, o: { /** For an automation: nobody's there to ask, so it's added and listed as unfinished. */ unchecked?: boolean } = {}): Promise<WorkItem> {
  if (!name.trim()) throw new Error('Give it a name.');
  return db.transaction('rw', db.workBoards, db.workItems, db.workComments, db.employees, async () => {
    const b = await open(boardId, me);
    if (await db.workItems.where('boardId').equals(boardId).count() >= MAX_ITEMS) throw new Error(`A board holds up to ${MAX_ITEMS.toLocaleString(locale())} items. Start another, or delete some.`);
    const first = b.fields.find((f) => f.type === 'status'), start = first?.options?.find((o) => !o.manager);
    for (const f of b.fields) needsManager(f, values[f.id], me);
    const item = cleanItem({ id: newRecordId(), boardId, name: name.trim(), values: { ...(start ? { [first!.id]: start.id } : {}), ...values }, createdBy: me.name, createdAt: now(), updatedAt: now() }, b.fields)!;
    if (!o.unchecked) await insist(b, item, (more) => addItem(me, boardId, name, { ...values, ...more } as WorkItem['values']));
    Object.assign(item, marks(b.scope));
    await db.workItems.add(item);
    return item;
  });
}

/** Throws if an item breaks its board's rules. With `changed`, only if those columns are why. */
async function insist(b: WorkBoard, item: WorkItem, again: (more: Record<string, unknown>) => Promise<unknown>, changed?: string[]) {
  if (!b.checks) return;
  const others = Object.values(b.checks).some((c) => c.once) ? (await db.workItems.where('boardId').equals(b.id).toArray()).map((i) => cleanItem(i, b.fields)).filter((i): i is WorkItem => !!i) : [];
  const wrong = wrongWith(b, item, others, showValue, changed), bad = wrong.find((w) => !w.empty || changed?.includes(w.field));
  if (bad) throw new Error(`${b.fields.find((f) => f.id === bad.field)!.name} ${bad.why}`);
  if (wrong.length) throw new NeedsMore(b, item.name, wrong.map((w) => w.field), again);
}

/** Changes the name, or some of the columns together. Throws if what was typed doesn't fit the column. */
export async function setItem(me: EmployeeProfile, itemId: string, change: { name: string } | { field: string; value: unknown } | { values: Record<string, unknown> }): Promise<void> {
  await db.transaction('rw', db.workBoards, db.workItems, db.workComments, db.employees, db.boardPics, async () => {
    const i = await db.workItems.get(itemId);
    if (!i) throw new Error('That item no longer exists.');
    const b = await open(i.boardId, me);
    if ('name' in change) {
      if (!change.name.trim()) throw new Error('Give it a name.');
      await db.workItems.put({ ...i, name: change.name.trim().slice(0, 200), updatedAt: now() });
      return;
    }
    const all = 'values' in change ? change.values : { [change.field]: change.value }, values = { ...(i.values && typeof i.values === 'object' ? i.values : {}) }, agreed: string[] = [];
    for (const [id, value] of Object.entries(all)) {
      const f = b.fields.find((x) => x.id === id);
      if (!f) throw new Error('That column no longer exists.');
      const v = cleanValue(f, value);
      const blank = value === undefined || value === null || value === false || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
      if (v === undefined && !blank) throw new Error(f.type === 'photo' ? `${f.name}: that isn’t a photo.` : f.type === 'link' ? `${f.name}: that isn’t a web address.` : f.type === 'date' ? `${f.name}: that isn’t a date.` : f.type === 'status' ? `${f.name}: that choice no longer exists.` : `${f.name}: that isn’t a number.`);
      const approved = values[f.id] === v ? undefined : needsManager(f, v, me);
      if (approved) agreed.push(`Set ${f.name} to ${approved.label}.`);
      if (v === undefined) delete values[f.id]; else values[f.id] = v;
    }
    await insist(b, cleanItem({ ...i, values }, b.fields)!, (more) => setItem(me, itemId, { values: { ...all, ...more } }), Object.keys(all));
    const kept = new Set(picsIn(values).map((p) => p.id));
    await dropPics(picsIn(i.values).filter((p) => !kept.has(p.id)));
    // Who said yes, kept where everyone on the board can see it.
    for (const text of agreed) await db.workComments.add({ id: newRecordId(), boardId: b.id, itemId, by: { id: 'approval', name: me.name }, text, at: now(), ...marks(b.scope) });
    await db.workItems.put({ ...i, values, updatedAt: now() });
  });
}

/** Nobody needs to agree something that's gone. */
async function stopAsking(itemIds: string[]) {
  await db.approvals.where('ref').anyOf(itemIds).filter((r) => r.kind === 'form' && r.status === 'pending').modify({ status: 'withdrawn' });
}

export async function deleteItem(me: EmployeeProfile, itemId: string): Promise<void> {
  await db.transaction('rw', [db.workBoards, db.workItems, db.workComments, db.employees, db.approvals, db.boardPics], async () => {
    const i = await db.workItems.get(itemId);
    if (!i) return;
    await open(i.boardId, me);
    await stopAsking([itemId]);
    await dropPics(picsIn(i.values));
    await db.workItems.delete(itemId);
    await db.workComments.where('itemId').equals(itemId).delete();
  });
}

/**
 * Points at a person or customer by the ID every computer shares, because the
 * number they have here is different on a colleague's. Gives them one if team
 * sync hasn't yet.
 */
export async function refTo(kind: 'person' | 'customer', id: number): Promise<Ref> {
  const table = kind === 'person' ? db.employees : db.contacts;
  return db.transaction('rw', table, async () => {
    const row: any = await (table as any).get(id);
    if (!row) throw new Error(kind === 'person' ? 'That person is no longer on the team list.' : 'That customer no longer exists.');
    if (!row.syncId) { row.syncId = newRecordId(); await (table as any).update(id, { syncId: row.syncId }); }
    return { id: row.syncId, name: kind === 'customer' ? row.company || row.name : row.name };
  });
}

/** The record here that a reference means, including one matched to a colleague's copy of the same person. */
export const findRef = <T extends EmployeeProfile | Contact>(rows: T[], ref: Ref | undefined): T | undefined =>
  ref && rows.find((r: any) => r.syncId === ref.id || (Array.isArray(r.syncAliases) && r.syncAliases.includes(ref.id)));
