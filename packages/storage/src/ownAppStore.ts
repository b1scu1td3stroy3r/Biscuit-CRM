// packages/storage/src/ownAppStore.ts
//
// Saves the apps people make (ownApps.ts). Anyone can make one for themselves.
// One for other people takes someone who manages people, or the MD.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { appOf, AppIcon, boardsIn, cleanApp, cleanFront, FrontTile, justMe, MAX_APP_BOARDS, MAX_APPS, startFront, WorkApp } from './ownApps';
import type { BoardScope } from './whiteboard';
import { cleanBoard, fromTemplate, TEMPLATES, WorkBoard } from './workBoards';
import { canApprove, canOpen, shareBoard } from './workBoardStore';

/** Apps this person doesn't want in their menu. Kept on this computer. */
export const HIDDEN_KEY = 'biscuit_hidden_apps';
const now = () => new Date().toISOString();
const TABLES = () => [db.workApps, db.workBoards, db.workItems, db.workComments, db.employees];

export const canChangeApp = (a: Pick<WorkApp, 'scope'>, me: EmployeeProfile) => (justMe(a) ? a.scope === `personal:${me.id}` : canApprove(me));
const allApps = async () => (await db.workApps.toArray()).map(cleanApp).filter((a): a is WorkApp => !!a);

/** The apps this person has, with only the boards they can open. Someone who can change an app sees it even when it's empty. */
export async function loadApps(me: EmployeeProfile): Promise<WorkApp[]> {
  const [apps, boards, people] = await Promise.all([allApps(), db.workBoards.toArray(), db.employees.toArray()]);
  const open = new Set(boards.map(cleanBoard).filter((b): b is WorkBoard => !!b && canOpen(b.scope, me, people)).map((b) => b.id));
  return apps.filter((a) => canOpen(a.scope, me, people)).map((a) => ({ ...a, boards: boardsIn(a, apps).filter((id) => open.has(id)) }))
    .filter((a) => a.boards.length || canChangeApp(a, me)).sort((a, b) => a.name.localeCompare(b.name));
}

/** Boards that are in an app for the team, including apps this person can't see. */
export const taken = async (): Promise<string[]> => [...new Set((await allApps()).filter((a) => !justMe(a)).flatMap((a) => a.boards))];

/** What goes in the menu. */
export async function menuApps(me: EmployeeProfile): Promise<WorkApp[]> {
  const [apps, hidden] = await Promise.all([loadApps(me), hiddenApps()]);
  return apps.filter((a) => !hidden.includes(a.id));
}
export const hiddenApps = async (): Promise<string[]> => { const v = (await db.settings.get(HIDDEN_KEY))?.value; return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; };
export async function hideApp(id: string, hide: boolean): Promise<void> {
  await db.transaction('rw', db.settings, async () => { await db.settings.put({ key: HIDDEN_KEY, value: [...(await hiddenApps()).filter((x) => x !== id), ...(hide ? [id] : [])], updatedAt: now() }); });
}

/** Throws if they can't have an app for that group. */
export function checkGroup(scope: BoardScope, me: EmployeeProfile, people: EmployeeProfile[]) {
  if (!canOpen(scope, me, people)) throw new Error('You can’t make an app for that group.');
  if (!justMe({ scope }) && !canApprove(me)) throw new Error('Only someone who manages people can make an app for others. You can make one that’s just for you.');
}
export async function checkRoom() { if (await db.workApps.count() >= MAX_APPS) throw new Error(`Biscuit holds up to ${MAX_APPS} apps. Remove one first.`); }

/** An app as someone's changing it. A board is one there already, or a new one from a template. */
export interface AppDesign { name: string; about?: string; icon: AppIcon; scope: BoardScope; boards: ({ id: string } | { name: string; template: string })[]; /** They've been told which of their own boards other people will get. */ share?: boolean }

export async function saveApp(me: EmployeeProfile, d: AppDesign, id?: string): Promise<WorkApp> {
  const name = d.name.trim().slice(0, 60);
  if (!name) throw new Error('Give the app a name.');
  return db.transaction('rw', TABLES(), async () => {
    const people = await db.employees.toArray(), apps = await allApps(), was = id ? apps.find((a) => a.id === id) : undefined;
    if (id && !was) throw new Error('That app no longer exists.');
    if (was && !(canOpen(was.scope, me, people) && canChangeApp(was, me))) throw new Error('Only someone who manages people can change this app.');
    checkGroup(d.scope, me, people);
    if (was && justMe(d) && !justMe(was)) throw new Error('Other people already have this app, so it can’t become just yours.');
    if (!was) await checkRoom();

    const saved = new Map((await db.workBoards.toArray()).map(cleanBoard).filter((b): b is WorkBoard => !!b).map((b) => [b.id, b]));
    const opens = (x: string) => { const b = saved.get(x); return !!b && canOpen(b.scope, me, people); };
    const mine = justMe(d), chosen: string[] = [], made: WorkBoard[] = [], toShare: WorkBoard[] = [];
    for (const b of d.boards) {
      if (!('id' in b)) {
        const t = TEMPLATES.find((x) => x.id === b.template);
        if (!t || !b.name.trim()) throw new Error('Give each new board a name.');
        const board: WorkBoard = { id: newRecordId(), name: b.name.trim().slice(0, 80), about: t.id === 'blank' ? undefined : t.about, scope: d.scope, fields: fromTemplate(t, newRecordId), createdById: me.id, createdAt: now(), updatedAt: now(), updatedBy: me.name };
        made.push(board); chosen.push(board.id);
        continue;
      }
      if (chosen.includes(b.id)) continue;
      if (!opens(b.id)) throw new Error('One of those boards has gone, or isn’t shared with you.');
      const at = appOf(b.id, apps, mine);
      if (at && at.id !== id) throw new Error(`${saved.get(b.id)!.name} is already in ${canOpen(at.scope, me, people) ? at.name : 'another app'}. Take it out of there first.`);
      if (!mine && justMe(saved.get(b.id)!)) toShare.push(saved.get(b.id)!);
      chosen.push(b.id);
    }
    if (toShare.length && !d.share) throw new Error(`${toShare.map((b) => b.name).join(', ')}: only you can see ${toShare.length === 1 ? 'this' : 'these'}. Say that you want to share ${toShare.length === 1 ? 'it' : 'them'} first.`);
    // Boards in it that this person can't open, or that haven't reached this computer, stay. They can't be asked about something they can't see.
    const unseen = was?.boards.filter((x) => !opens(x)) ?? [];
    const boards = [...chosen, ...unseen];
    if (boards.length > MAX_APP_BOARDS) throw new Error(`An app holds up to ${MAX_APP_BOARDS} boards${unseen.length ? `, and ${unseen.length} in this one can’t be opened from here` : ''}.`);

    await db.workBoards.bulkAdd(made.map((b) => ({ ...b, app: name })));
    for (const b of toShare) await shareBoard(b.id, d.scope, me);
    const a: WorkApp = { ...(was ?? { id: newRecordId(), createdById: me.id, createdAt: now(), front: startFront(chosen.map((x) => made.find((b) => b.id === x) ?? saved.get(x)!), newRecordId) }), name, about: d.about?.trim().slice(0, 300) || undefined, icon: d.icon, scope: d.scope, boards, updatedAt: now(), updatedBy: me.name };
    await db.workApps.put(cleanApp(a)!);
    await label(chosen, name, mine);
    await label((was?.boards ?? []).filter((x) => opens(x) && !boards.includes(x)), undefined, mine, was?.name);
    return cleanApp(a)!;
  });
}

/** Versions before apps list boards under this name. Your own app leaves a board the team shares alone. */
async function label(ids: string[], app: string | undefined, mine: boolean, only?: string) {
  await db.workBoards.where('id').anyOf(ids).filter((b) => (!mine || justMe(b)) && b.app !== app && (!only || b.app === only)).modify((b) => { if (app) b.app = app; else delete b.app; b.updatedAt = now(); });
}

export async function saveFront(me: EmployeeProfile, id: string, front: FrontTile[]): Promise<void> {
  await db.transaction('rw', db.workApps, db.employees, async () => {
    const a = cleanApp(await db.workApps.get(id));
    if (!a) throw new Error('That app no longer exists.');
    if (!(canOpen(a.scope, me, await db.employees.toArray()) && canChangeApp(a, me))) throw new Error('Only someone who manages people can change this app.');
    await db.workApps.put({ ...a, front: cleanFront(front), updatedAt: now(), updatedBy: me.name });
  });
}

/** Removes the app. Its boards, and everything on them, stay. */
export async function removeApp(me: EmployeeProfile, id: string): Promise<void> {
  await db.transaction('rw', TABLES(), async () => {
    const a = cleanApp(await db.workApps.get(id));
    if (!a) return;
    if (!(canOpen(a.scope, me, await db.employees.toArray()) && canChangeApp(a, me))) throw new Error('Only someone who manages people can remove this app.');
    await label(a.boards, undefined, justMe(a), a.name);
    await db.workApps.delete(id);
  });
}
