// packages/storage/src/lockStore.ts
//
// Saves details only some people can see (locks.ts), and follows them through
// team sync (sync/lockedDetails.ts). On the computers of people in the group a
// locked detail is kept in a table of its own, never on the record, so search,
// exports, automations and the rest can't come across it.

import { locale } from './country';
import { db, EmployeeProfile } from './db';
import { loadStructure } from './approvals';
import { newRecordId } from './contract/ids';
import { accept, assign, claimsOn, Detail, fieldOf, followRules, ignore, COST, isDetail, Lock, LOCK_BEHIND, LOCK_BOOK, LOCK_GROUPS, LockBook, LockedValue, Locks, locksOf, loadBook, MAX_NOTE, NOTE, ownDetail, strip, valueId, loadLocks } from './locks';
import { chatKey, CHECKED_KEY, member, meRef, samePerson, self, TEAM_KEY, teamAccount, whoAmI } from './messageStore';
import { isLocked, lockedScope } from './privateApps';
import { cleanKeeps, KEEP_BOOK, keepsOf } from './kept';
import { cantRead, OWN_ON, OwnField, OwnOn, OwnValue, ownValue } from './ownFields';
import { OWN_TABLE } from './ownFieldStore';
import { COSTS, costsOn, stripAll, withCosts } from './costs';
import { costsByRecord, followCosts, unmarkCosts } from './costStore';
import type { SyncEngine } from './sync/engine';
import { cleanShared, Copy, dropCopies, groupFor, Groups, newest, notReady, publishRules, readCopies, rulesIn, sayReady, stamp, writeCopy } from './sync/lockedDetails';
import { belongs, Computer, followPrivate, Member, newRoom, PrivateRoom, Team, withMember, withoutMember } from './sync/privateChannels';
import { fingerprint, outgoingData, RefIndex, Row, TableSpec } from './sync/tableBridge';
import { findRef } from './workBoardStore';
import type { Ref } from './workBoards';

const now = () => new Date().toISOString();
const setting = async (key: string) => (await db.settings.get(key))?.value as any;
const put = (key: string, value: unknown) => db.settings.put({ key, value, updatedAt: now() } as any);
export const groupList = async (): Promise<PrivateRoom[]> => { const v = await setting(LOCK_GROUPS); return Array.isArray(v) ? v : []; };
export const byId = (list: PrivateRoom[]): Groups => new Map(list.map((g) => [g.id, g]));
const changeBook = (f: (b: LockBook) => LockBook) => db.transaction('rw', db.settings, async () => { const b = f(await loadBook()); await put(LOCK_BOOK, b); return b; });
const TABLES = [...new Set(Object.values(OWN_TABLE))];
const isKept = async (d: Detail) => keepsOf(cleanKeeps(await setting(KEEP_BOOK))).has(d);

// ---------------------------------------------------------------- what a screen shows

/** 'in' can see and change it. 'copy' has it from a backup or an old group, but hasn't the key. 'out' can't see it. */
export type Sight = 'in' | 'copy' | 'out';
export interface LockView {
  me: EmployeeProfile | null;
  /** This computer's account, or its key on a folder or server. '' until the first sync. */
  account: string;
  people: EmployeeProfile[];
  groups: PrivateRoom[];
  locks: Lock[];
  claims: Lock[];
  behind: { list: { who: string; at: string }[]; at: string } | null;
  team: Team | null;
  checked: string[];
  fields: OwnField[];
  /** How many of each this computer holds. */
  held: Record<Detail, number>;
  /** The names of each group's private apps, by group. */
  apps: Record<string, string[]>;
}
export async function loadLockView(): Promise<LockView> {
  const [people, groups, book, behind, team, checked, setup, rows] = await Promise.all([db.employees.toArray(), groupList(), loadBook(), setting(LOCK_BEHIND), setting(TEAM_KEY), setting(CHECKED_KEY), loadStructure(), db.lockedValues.toArray()]);
  const apps: Record<string, string[]> = {};
  for (const a of await db.workApps.toArray()) if (isLocked(a.scope)) { const id = a.scope.slice(lockedScope({ id: '' }).length); apps[id] = [...(apps[id] ?? []), String(a.name)]; }
  const held: Record<Detail, number> = {};
  for (const r of rows) held[r.detail] = (held[r.detail] ?? 0) + 1;
  return { me: whoAmI(people) ?? null, account: (team as Team)?.account ?? '', people, groups, locks: [...locksOf(book).values()], claims: claimsOn(book), behind: behind ?? null, team: team ?? null, checked: Array.isArray(checked) ? checked : [], fields: setup.ownFields ?? [], held, apps };
}
export const detailName = (d: Detail, fields: OwnField[]) => { if (d === NOTE) return 'Private note on customers'; if (d === COST) return 'What things cost you, and margins'; const f = fields.find((x) => x.id === fieldOf(d)); return f ? `${f.label} (${OWN_ON[f.on].toLowerCase()})` : 'A field that’s no longer in use'; };
/** Who to ask. The name comes from the team list if the account's on it, because anyone can call themselves anything. */
export function ownerName(lock: Pick<Lock, 'owner' | 'name'>, people: EmployeeProfile[]): string {
  const p = lock.owner.includes('@') ? people.find((x) => x.email?.trim().toLowerCase() === lock.owner) : undefined;
  return p?.name ?? (lock.owner.includes('@') ? lock.owner : lock.name || 'whoever locked it');
}
export const membersOf = (g: PrivateRoom, people: EmployeeProfile[]) => g.members.map((m) => findRef(people, m)?.name ?? m.name);

export interface Seen { lock: Lock; sight: Sight; value: LockedValue | null; who: string[]; ask: string; claims: Lock[]; other?: { v: LockedValue['v']; by: string } }
/** One record's locked details, as this person sees them. */
export async function lockedOn(on: OwnOn, id: number | string): Promise<(Seen & { field?: OwnField })[]> {
  const book = await loadBook(), locks = locksOf(book);
  if (!locks.size) return [];
  const [row, setup, groups, people, team] = await Promise.all([db.table(OWN_TABLE[on]).get(id as any), loadStructure(), groupList(), db.employees.toArray(), setting(TEAM_KEY) as Promise<Team | undefined>]);
  const claims = claimsOn(book), all = byId(groups), out: (Seen & { field?: OwnField })[] = [];
  const wanted: { d: Detail; field?: OwnField }[] = [...(setup.ownFields ?? []).filter((f) => f.on === on && !f.off).map((field) => ({ d: ownDetail(field.id), field })), ...(on === 'customer' ? [{ d: NOTE }] : [])];
  for (const { d, field } of wanted) {
    const lock = locks.get(d);
    if (!lock) continue;
    const group = groupFor(all, lock), value = row?.syncId ? (await db.lockedValues.get(valueId(d, row.syncId))) ?? null : null;
    const named = (fp: string) => { const c = team?.computers.find((x) => x.fp === fp); return c ? findRef(people, c.person)?.name ?? c.person.name : 'Someone'; };
    out.push({ lock, field, sight: group ? 'in' : value ? 'copy' : 'out', value, who: group ? membersOf(group, people) : [], ask: ownerName(lock, people), claims: claims.filter((c) => c.detail === d), ...(value?.clash ? { other: { v: value.clash.v, by: named(value.clash.by) } } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------- groups

const nameOf = async () => { const me = whoAmI(await db.employees.toArray()); if (!me) throw new Error('Add yourself to the team list first.'); return me; };
export async function makeGroup(raw: string, people: EmployeeProfile[]): Promise<string> {
  const name = raw.trim(), me = await nameOf();
  if (!name) throw new Error('Give the group a name.');
  if (name.length > 80) throw new Error('Names can be up to 80 characters.');
  const owner = await teamAccount();
  const g = newRoom(owner, 'private', name, [await self(me, owner), ...(await Promise.all(people.filter((p) => p.id !== me.id).map((p) => member(p, owner))))]);
  await db.transaction('rw', db.settings, async () => put(LOCK_GROUPS, [...(await groupList()), g]));
  return g.id;
}
async function changeGroup(id: string, f: (g: PrivateRoom) => PrivateRoom): Promise<void> {
  const owner = await teamAccount();
  await db.transaction('rw', db.settings, async () => {
    const all = await groupList(), g = all.find((x) => x.id === id);
    if (!g || g.removed) throw new Error('That group no longer exists.');
    if (g.owner !== owner) throw new Error('Only whoever made a group can change who’s in it.');
    await put(LOCK_GROUPS, all.map((x) => (x.id === id ? f(g) : x)));
  });
}
export async function addToGroup(id: string, p: EmployeeProfile): Promise<void> {
  const m = await member((await db.employees.get(p.id!))!, await teamAccount());
  await changeGroup(id, (g) => (g.members.some((x) => findRef([p], x)) ? g : withMember(g, m)));
}
/** They keep what they've already had, and get nothing new. */
export async function takeOutOfGroup(id: string, who: Ref): Promise<void> {
  await changeGroup(id, (g) => {
    if (g.members[0]?.id === who.id) throw new Error('You made this group, so you can’t leave it. Someone else in it can make another, and move the details there.');
    return withoutMember(g, (m) => m.id === who.id);
  });
}
/** Where each person stands: whether a computer of theirs has been let in, and any waiting for its code to be checked. */
export function groupStanding(v: LockView, g: PrivateRoom): { member: Member; ready: Computer[]; waiting: Computer[] }[] {
  const checked = new Set(v.checked), same = samePerson(v.people);
  return g.members.map((m) => {
    const theirs = (v.team?.computers ?? []).filter((c) => (m.account && c.account === m.account) || same(c.person, m));
    const ready = theirs.filter((c) => belongs(c, m, checked, same) || (v.me && !!findRef([v.me], m) && c.account === v.account));
    return { member: m, ready, waiting: theirs.filter((c) => !ready.includes(c)) };
  });
}

// ---------------------------------------------------------------- locking

/** What uses a field, and so would stop working or give it away. Empty if nothing does. */
export async function usesOf(d: Detail): Promise<string[]> {
  const id = fieldOf(d);
  if (!id) return [];
  const setup = await loadStructure(), out: string[] = [], named = (rows: any[], what: string) => { for (const r of rows) if (!r.isDeleted && JSON.stringify(r).includes(id)) out.push(`${what} “${r.name || 'Untitled'}”`); };
  if (setup.ownFields?.some((f) => f.id === id && f.must)) out.push('“Needed to finish a job”');
  if (setup.salesSteps?.some((s) => s.field === id)) out.push('a sales step');
  for (const w of setup.workedOut ?? []) if (w.sum.includes(`{${id}}`)) out.push(`the formula for “${w.label}”`);
  if (JSON.stringify(setup.leadScoring?.rules ?? []).includes(id)) out.push('scoring leads');
  named(await db.customerGroups.toArray(), 'the customer group');
  named(await db.automations.toArray(), 'the automation');
  named(await db.webForms.toArray(), 'the website form');
  return out;
}

/** Locks a detail for a group, or moves it to another. What's on records now goes with it. */
export async function lockDetail(detail: Detail, groupId: string): Promise<void> {
  if (!isDetail(detail)) throw new Error('Choose which detail.');
  const me = await nameOf(), account = await teamAccount(), all = byId(await groupList()), g = all.get(groupId), book = await loadBook(), was = locksOf(book).get(detail);
  if (!g || g.removed || g.owner !== account) throw new Error('Choose one of your own groups.');
  if (was?.owner === account && was.cid === g.channelId) return;
  if (was && !groupFor(all, was)) {
    // Someone who can't see it can't take it over, unless a backup gave them the details.
    if (!(await db.lockedValues.where('detail').equals(detail).count())) throw new Error(`Only someone who can see it can move it. Ask ${ownerName(was, await db.employees.toArray())}.`);
  }
  const behind = (await setting(LOCK_BEHIND)) as LockView['behind'];
  if (!behind) throw new Error('Biscuit CRM hasn’t checked everyone’s version yet. Wait for the next sync, then try again.');
  if (behind.list.length) throw new Error(`${behind.list.length === 1 ? 'One computer used' : `${behind.list.length} computers used`} in the last 30 days ${behind.list.length === 1 ? 'isn’t' : 'aren’t'} up to date, and could share it again. Open Biscuit CRM there first.`);
  if (await isKept(detail)) throw new Error('Only some people can change that. Let everyone change it first, under Who can change what.');
  const uses = await usesOf(detail);
  if (uses.length) throw new Error(`It’s used by ${uses.join(', ')}. Take it out of there first.`);
  await changeBook((b) => assign(b, account, me.name, detail, g.channelId));
  const locks = await loadLocks(), groups = byId(await groupList()), { fp } = await chatKey();
  await sweep(locks, groups, fp);
  if (detail === COST) await followCosts(locks, groups, fp);
}

/** Puts a field back on the shared records, for everyone. */
export async function unlockDetail(detail: Detail): Promise<void> {
  if (detail === NOTE) throw new Error('Private notes can move to another group, but can’t be shared with everyone.');
  const account = await teamAccount(), lock = (await loadLocks()).get(detail), field = (await loadStructure()).ownFields?.find((f) => f.id === fieldOf(detail));
  if (!lock || lock.owner !== account) throw new Error('Only whoever locked it can unlock it.');
  if (!groupFor(byId(await groupList()), lock)) throw new Error('This computer hasn’t got the group’s key, so it can’t unlock it.');
  if (detail === COST) {
    // They're on this computer's records already, so they only need to stop being taken off.
    await followCosts(await loadLocks(), byId(await groupList()), (await chatKey()).fp);
    await db.transaction('rw', db.lockedValues, db.settings, async () => { await db.lockedValues.where('detail').equals(COST).delete(); await changeBook((b) => assign(b, account, '', COST, null)); });
    return unmarkCosts(false);
  }
  if (!field) throw new Error('That field no longer exists.');
  await db.transaction('rw', [db.table(OWN_TABLE[field.on]), db.lockedValues, db.settings], async () => {
    const t = db.table(OWN_TABLE[field.on]), values = new Map((await db.lockedValues.where('detail').equals(detail).toArray()).map((v) => [v.rec, v]));
    for (const row of await t.toArray()) {
      const v = values.get(row.syncId);
      if (v && v.v !== null) await t.update(row.id, { customFields: { ...row.customFields, [field.id]: v.v }, updatedAt: now() });
    }
    await db.lockedValues.where('detail').equals(detail).delete();
    await changeBook((b) => assign(b, account, '', detail, null));
  });
  globalThis.dispatchEvent?.(new Event('biscuit-contacts-changed'));
}

/** From now on this computer follows the new owner. Colleagues each decide for themselves. */
export const acceptClaim = async (c: Lock) => { await changeBook((b) => (claimsOn(b).some((x) => x.detail === c.detail && x.owner === c.owner) ? accept(b, c) : b)); };
export const ignoreClaim = async (c: Lock) => { await changeBook((b) => ignore(b, c)); };

export async function saveLocked(on: OwnOn, id: number | string, detail: Detail, value: OwnValue | undefined): Promise<void> {
  const lock = (await loadLocks()).get(detail), field = (await loadStructure()).ownFields?.find((f) => f.id === fieldOf(detail) && f.on === on);
  if (!lock || !groupFor(byId(await groupList()), lock)) throw new Error('You can’t change this any more. Close this and open it again.');
  let v: LockedValue['v'] = value === undefined || value === false || value === '' ? null : value;
  if (detail === NOTE) {
    if (on !== 'customer' || (v !== null && typeof v !== 'string')) throw new Error('That can’t go in a private note.');
    if (typeof v === 'string') { v = v.trim() || null; if (v && v.length > MAX_NOTE) throw new Error(`Private notes can be up to ${MAX_NOTE.toLocaleString(locale())} characters.`); }
  } else {
    if (!field) throw new Error('This field has been taken away. Close this and open it again.');
    if (v !== null && ownValue(field, { [field.id]: v }) === undefined) throw new Error(cantRead(field));
  }
  const fp = (await chatKey()).fp, t = db.table(OWN_TABLE[on]);
  await db.transaction('rw', t, db.lockedValues, async () => {
    const row = await t.get(id as any);
    if (!row) throw new Error('That no longer exists.');
    const rec: string = row.syncId ?? newRecordId();
    if (!row.syncId) await t.update(row.id, { syncId: rec });
    const key = valueId(detail, rec), had = await db.lockedValues.get(key), seen = [had?.n, had?.clash?.n].filter((x): x is string => !!x).sort();
    await db.lockedValues.put({ id: key, rec, detail, v, n: stamp(fp, seen), b: seen.pop() ?? '', by: fp, cid: lock.cid });
  });
}

// ---------------------------------------------------------------- team sync

/** What's shared, without anything that's locked. */
export const withoutLocked = (specs: TableSpec[], locks: Locks, costs?: Map<string, unknown>): TableSpec[] => (locks.size ? specs.map((s) => {
  const priced = locks.has(COST) && Object.hasOwn(COSTS, s.entityType);
  if (!priced && !TABLES.includes(s.table)) return s;
  return {
    ...s, strip: (d: Row) => stripAll(s.entityType, d, locks),
    // For someone in the group. What's on the record here may be newer than what was sent.
    ...(priced && costs ? { fill: (row: Row, syncId: string, mine?: Row) => withCosts(s.entityType, row, (mine && costsOn(s.entityType, mine)) || costs.get(syncId)) } : {}),
  };
}) : specs);

/**
 * Takes locked details off the records on this computer. Someone in the group
 * keeps what was there, in lockedValues. Returns any that differ from what the
 * group already has, so they can be shown beside it instead of lost.
 */
async function sweep(locks: Locks, groups: Groups, fp: string, hashes?: { before: TableSpec[]; after: TableSpec[]; ix?: RefIndex }): Promise<Omit<Copy, 'by'>[]> {
  const others: Omit<Copy, 'by'>[] = [];
  if (!locks.size) return others;
  for (const table of TABLES) await db.transaction('rw', db.table(table), db.lockedValues, async () => {
    const t = db.table(table), before = hashes?.before.find((s) => s.table === table), after = hashes?.after.find((s) => s.table === table);
    for (const row of await t.toArray()) {
      const clean = strip(row, locks);
      if (clean === row) continue;
      const rec: string = row.syncId ?? newRecordId();
      for (const [k, v] of Object.entries(row.customFields as Record<string, any>)) {
        const lock = locks.get(ownDetail(k));
        if (!lock || !groupFor(groups, lock) || !['string', 'number', 'boolean'].includes(typeof v)) continue;
        const id = valueId(lock.detail, rec), had = await db.lockedValues.get(id), n = stamp(fp, [], Date.parse(row.updatedAt) || 1);
        if (!had) await db.lockedValues.put({ id, rec, detail: lock.detail, v, n, b: '', by: fp, cid: lock.cid });
        else if (had.v !== v && had.by !== fp && !row.isDeleted) others.push({ rec, detail: lock.detail, v, n, b: '' });
      }
      const patch: Row = { customFields: clean.customFields, ...(row.syncId ? {} : { syncId: rec }) };
      // Nobody has changed this record. Without a new fingerprint every computer would send it again.
      if (before && after && row.syncHash && fingerprint(outgoingData(before, row, hashes!.ix)) === row.syncHash) patch.syncHash = fingerprint(outgoingData(after, row, hashes!.ix));
      await t.update(row.id, patch);
    }
  });
  // Edits waiting to be counted for Google Sheets have a copy of the fields too.
  await db.transaction('rw', db.outbox, async () => {
    for (const o of await db.outbox.toArray()) { const p = strip((o.payload ?? {}) as Row, locks); if (o.payload && p !== o.payload) await db.outbox.update(o.id!, { payload: p } as any); }
  });
  return others;
}

/** Runs with each team sync, after colleagues' changes are in and before they reach the records. */
export async function followLocks(engine: SyncEngine, spaceId: string, writes: boolean, specs: TableSpec[], ix?: RefIndex): Promise<{ locks: Locks; changed: boolean; /** Costs by record, for someone who can see them. */ costs?: Map<string, unknown>; /** Who's here, for private apps. */ team: { account: string; computers: Computer[]; fp: string } }> {
  let changed = writes && sayReady(engine, spaceId);
  const people = await db.employees.toArray(), me = whoAmI(people), key = await chatKey().catch(() => null), was = locksOf(await loadBook());
  let account = engine.authorOf({ spaceId, version: null }).toLowerCase(), computers: Computer[] = [];
  // With no key (a browser that can't keep one) this person sees nothing locked, but must still never share it.
  if (me?.id != null && key) {
    const checked = await setting(CHECKED_KEY);
    const r = await followPrivate(engine, spaceId, { me: await meRef(me), key, rooms: await groupList(), checked: new Set(Array.isArray(checked) ? checked : []), same: samePerson(people), writes }, 'lock');
    ({ account, computers } = r.team);
    changed = r.changed || changed;
    await db.transaction('rw', db.settings, async () => {
      const mine = byId(await groupList()); // someone may have changed one meanwhile
      let fresh = false;
      for (const g of r.rooms) { const had = mine.get(g.id); if (!had || g.epoch > had.epoch) { mine.set(g.id, g); fresh = true; } }
      if (fresh) await put(LOCK_GROUPS, [...mine.values()]);
    });
  }
  const seen = rulesIn(engine, spaceId), old = await loadBook();
  const book = seen.length || old.rules.length ? await changeBook((b) => followRules(b, seen)) : old;
  if (writes && publishRules(engine, spaceId, book, account)) changed = true;
  const locks = locksOf(book), groups = byId(await groupList());
  await put(LOCK_BEHIND, { list: notReady(engine, spaceId), at: now() });

  if (locks.size || (await db.lockedValues.count())) {
    const copies = await readCopies(engine, spaceId, locks, groups, computers);
    const sends = writes && !!account && !!key && computers.some((c) => c.fp === key.fp);
    // What was written here goes out first, or a colleague's later change would replace it before anyone saw it.
    const sent = new Map(copies.map((c) => [`${valueId(c.detail, c.rec)}|${c.by}`, c.n]));
    if (sends) for (const v of await db.lockedValues.toArray()) {
      const lock = locks.get(v.detail), g = groupFor(groups, lock);
      if (v.by !== key!.fp || !g || v.cid !== lock!.cid || engine.get(v.rec)?.deleted || (sent.get(`${v.id}|${v.by}`) ?? '') >= v.n) continue;
      await writeCopy(engine, spaceId, g, key!, v);
      copies.push({ rec: v.rec, detail: v.detail, by: v.by, v: v.v, n: v.n, b: v.b });
      changed = true;
    }
    const top = newest(copies);
    await db.transaction('rw', db.lockedValues, async () => {
      for (const [id, c] of top) {
        const had = await db.lockedValues.get(id);
        if (engine.get(c.rec)?.deleted || (had && had.n > c.n)) continue;
        const next: LockedValue = { id, rec: c.rec, detail: c.detail, v: c.v, n: c.n, b: c.b, by: c.by, cid: locks.get(c.detail)!.cid, ...(had?.sent && had.n === c.n ? { sent: had.sent } : {}), ...(c.clash ? { clash: c.clash } : {}) };
        if (JSON.stringify(had) !== JSON.stringify(next)) await db.lockedValues.put(next);
      }
    });
    const others = await sweep(locks, groups, key?.fp ?? '', { before: withoutLocked(specs, was), after: withoutLocked(specs, locks), ix });
    await followCosts(locks, groups, key?.fp ?? '', was.has(COST) ? undefined : { before: withoutLocked(specs, was), after: withoutLocked(specs, locks), ix });
    if (was.has(COST) && !locks.has(COST)) await unmarkCosts(was.get(COST)!.owner !== account);
    // What's been unlocked or deleted, or is for a group this person has left. A copy from a backup with no key is kept: it may be the only one.
    await db.transaction('rw', db.lockedValues, async () => {
      for (const v of await db.lockedValues.toArray()) {
        const lock = locks.get(v.detail), had = lock && groups.get(`${lock.owner}|${v.cid}`);
        const gone = !lock || engine.get(v.rec)?.deleted || (!groupFor(groups, lock) && (had?.removed || v.cid !== lock.cid));
        if (gone) await db.lockedValues.delete(v.id);
        else if (groupFor(groups, lock) && v.cid !== lock!.cid) await db.lockedValues.update(v.id, { cid: lock!.cid });
      }
    });
    if (sends) {
      const best = new Map<string, string>();
      for (const c of copies) { const id = valueId(c.detail, c.rec); if (c.n > (best.get(id) ?? '')) best.set(id, c.n); }
      for (const v of await db.lockedValues.toArray()) {
        const g = groupFor(groups, locks.get(v.detail));
        if (!g || (best.get(v.id) ?? '') >= v.n) continue;
        await writeCopy(engine, spaceId, g, key!, v);
        changed = true;
      }
      for (const o of others) { const g = groupFor(groups, locks.get(o.detail)); if (g) { await writeCopy(engine, spaceId, g, key!, o); changed = true; } }
      if (dropCopies(engine, spaceId, locks, key!.fp)) changed = true;
    }
  }
  engine.clean = (type, d) => (locks.size ? stripAll(type, d, locks) : d);
  const mine: Locks = new Map([...locks].filter(([, l]) => l.owner === account));
  if (writes && cleanShared(engine, spaceId, mine, (type, d) => stripAll(type, d, mine))) changed = true;
  return { locks, changed, costs: await costsByRecord(locks, groups), team: { account, computers, fp: me?.id != null && key ? key.fp : '' } };
}
