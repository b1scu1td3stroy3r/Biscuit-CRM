// packages/storage/src/privateAppStore.ts
//
// Follows private apps through team sync (privateApps.ts, sync/sealedRows.ts).
//
// On the computers of people in the group the records are in the same tables as
// any other board's, so everything works on them, marked so that team sync leaves
// them alone. privateRows remembers which version of each this computer has.

import { dropPics } from './boardPicStore';
import { picsIn } from './boardPics';
import { newRecordId } from './contract/ids';
import { db } from './db';
import { groupList } from './lockStore';
import { chatKey, TEAM_KEY } from './messageStore';
import { inCharge, isLocked, isStray, knowGroups, lockedScope } from './privateApps';
import type { EmployeeProfile } from './db';
import type { SyncEngine } from './sync/engine';
import { stamp } from './sync/lockedDetails';
import type { Computer, PrivateRoom, Team } from './sync/privateChannels';
import { choose, MAX_SEALED, Picked, Plain, readRows, RowKind, SharedCopy, tidyRows, Version, writeRow } from './sync/sealedRows';
import { fingerprint } from './sync/tableBridge';

/** Which version of a private app's record this computer has. */
export interface PrivateRow {
  /** The record's own ID. */
  id: string;
  scope: string;
  t: RowKind;
  n: string;
  b: string;
  /** The latest version anybody's written, as far as this computer knows. */
  seen: string;
  /** What the record said then, so a change made here shows. '' once it's deleted. */
  hash: string;
  clash?: { n: string; d: Plain };
}
const TABLE: Record<RowKind, 'workApps' | 'workBoards' | 'workItems' | 'workComments' | 'teamForms' | 'approvals' | 'timeEntries'> = { board: 'workBoards', app: 'workApps', form: 'teamForms', item: 'workItems', comment: 'workComments', approval: 'approvals', time: 'timeEntries' };
const ORDER = Object.keys(TABLE) as RowKind[];
const own = (t: RowKind) => (t === 'app' || t === 'board' || t === 'form' ? 'scope' : 'locked');
const TABLES = () => [...ORDER.map((t) => db.table(TABLE[t])), db.privateRows, db.employees];

/** Other columns that say who, by the number they have on this computer. */
const PEOPLE: Partial<Record<RowKind, string[]>> = { approval: ['requestedById', 'decidedById', 'approverIds'], time: ['employeeId'] };
/** Never in a private app's time: an invoice, and the customer's record, are seen outside it. */
const NO_BILL = ['contactId', 'customerName', 'rate', 'invoiceId'];
const without = (d: any, keys: string[]) => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)));

/** A record as it's sealed. People go as the ID everybody shares: the number they have here means someone else on another computer. */
function outgoing(t: RowKind, row: any, people: EmployeeProfile[]): Plain {
  const shared = (id: unknown) => (people.find((p) => p.id === id) as any)?.syncId as string | undefined;
  const { [own(t)]: _s, createdById, syncId: _i, syncHash: _h, who: said, ...d } = row, maker = row.maker ?? shared(createdById);
  const who = Object.fromEntries((PEOPLE[t] ?? []).map((f) => [f, said?.[f] ?? (Array.isArray(row[f]) ? row[f].map(shared).filter(Boolean) : shared(row[f]))]).filter(([, v]) => v !== undefined));
  return { ...without(d, [...(PEOPLE[t] ?? []), ...(t === 'time' ? NO_BILL : [])]), ...(maker ? { maker } : {}), ...(PEOPLE[t] ? { who } : {}) };
}
function incoming(t: RowKind, d: Plain, rec: string, scope: string, people: EmployeeProfile[]): any {
  const { scope: _s, locked: _l, personal: _p, createdById: _c, syncId: _i, syncHash: _h, ...all } = d as any, rest = without(all, [...(PEOPLE[t] ?? []), ...(t === 'time' ? NO_BILL : [])]) as any;
  const here = (x: unknown) => people.find((p: any) => p.syncId && (p.syncId === x || p.syncAliases?.includes(x)))?.id, maker = own(t) === 'scope' ? here(rest.maker) : undefined, who: any = {};
  for (const f of PEOPLE[t] ?? []) { const x = rest.who?.[f]; if (Array.isArray(x)) who[f] = x.map(here).filter((id) => id !== undefined); else if (here(x) !== undefined) who[f] = here(x); }
  return { ...rest, id: rec, [own(t)]: scope, ...(maker !== undefined ? { createdById: maker } : {}), ...(t === 'approval' ? { approverIds: [] } : {}), ...who, ...(t === 'time' ? { billable: false } : {}) };
}

/** Whether something from a colleague can go here. Somebody in one group mustn't be able to write over, or into, anything outside it. */
async function fits(t: RowKind, row: any, scope: string): Promise<boolean> {
  if (JSON.stringify(row).length > MAX_SEALED) return false;
  const had: any = await db.table(TABLE[t]).get(row.id);
  const item = async (id: unknown) => { const i = typeof id === 'string' ? await db.workItems.get(id) : null; return i === undefined || i?.locked === scope; };
  if (t === 'approval') {
    if (row.kind !== 'form' || row.id !== `form-${row.ref}-${row.step}` || !(await item(row.ref))) return false;
    // An unlocked request that says it's about this item isn't one of the group's, so it doesn't get to stand in the way.
    return !had || had.locked === scope || (had.locked === undefined && had.kind === 'form' && had.ref === row.ref);
  }
  if (had && had[own(t)] !== scope) return false;
  if (t === 'app') return true;
  if (t === 'time') return row.on?.kind === 'item' && item(row.on.id);
  if (t !== 'board') {
    if (typeof row.boardId !== 'string') return false;
    const b = await db.workBoards.get(row.boardId);
    if (b && b.scope !== scope) return false;
  }
  return t !== 'comment' || item(row.itemId);
}

async function rowsOf(scope: string): Promise<Map<string, { t: RowKind; row: any }>> {
  const out = new Map<string, { t: RowKind; row: any }>();
  for (const t of ORDER) for (const row of await db.table(TABLE[t]).filter((r: any) => r[own(t)] === scope).toArray()) out.set(row.id, { t, row });
  return out;
}

/** Notes what's been changed, added or deleted here since the last sync. */
async function note(scope: string, fp: string): Promise<void> {
  await db.transaction('rw', TABLES(), async () => {
    const people = await db.employees.toArray(), here = await rowsOf(scope), had = new Map((await db.privateRows.where('scope').equals(scope).toArray()).map((m) => [m.id, m]));
    const next: PrivateRow[] = [];
    for (const [id, { t, row }] of here) {
      const m = had.get(id), hash = fingerprint(outgoing(t, row, people));
      if (m && m.hash === hash) continue;
      const n = stamp(fp, m ? [m.seen] : [], Math.min(Date.now(), Date.parse(row.updatedAt ?? row.decidedAt ?? row.at ?? row.createdAt) || Date.now()));
      next.push({ id, scope, t, n, b: m?.seen ?? '', seen: n, hash, ...(m?.clash ? { clash: m.clash } : {}) });
    }
    for (const m of had.values()) if (m.hash && !here.has(m.id)) { const n = stamp(fp, [m.seen]); next.push({ id: m.id, scope, t: m.t, n, b: m.seen, seen: n, hash: '' }); }
    if (next.length) await db.privateRows.bulkPut(next);
  });
}

/** Puts what counts into the tables. Anything changed here while this was going on is left for next time. */
async function take(scope: string, picks: Picked[]): Promise<number> {
  if (!picks.length) return 0;
  let changed = 0;
  await db.transaction('rw', TABLES(), async () => {
    const people = await db.employees.toArray();
    for (const t of ORDER) for (const p of picks.filter((x) => x.t === t)) {
      const m = await db.privateRows.get(p.rec), had: any = await db.table(TABLE[t]).get(p.rec), mine = had && had[own(t)] === scope;
      if (m && (m.scope !== scope || m.t !== t)) continue;
      const now = mine ? fingerprint(outgoing(t, had, people)) : '';
      if (now !== (m?.hash ?? '')) continue;
      let hash = m?.n === p.n ? now : '';
      if (m?.n !== p.n) {
        if (p.d) {
          const row = incoming(t, p.d, p.rec, scope, people);
          if (!(await fits(t, row, scope))) continue;
          await db.table(TABLE[t]).put(row);
          hash = fingerprint(outgoing(t, row, people));
        } else if (mine) await db.table(TABLE[t]).delete(p.rec);
        changed++;
      }
      await db.privateRows.put({ id: p.rec, scope, t, n: p.n, b: p.b, seen: p.seen, hash, ...(p.c ? { clash: p.c } : {}) });
    }
  });
  return changed;
}

/** Someone who's been taken out of a group: what it held goes from this computer. Its photos too, but only from here. */
async function forget(scope: string): Promise<void> {
  await db.transaction('rw', [...TABLES(), db.boardPics, db.settings], async () => {
    const here = await rowsOf(scope);
    if (here.size) {
      await db.boardPics.bulkDelete([...here.values()].flatMap(({ t, row }) => (t === 'item' ? picsIn(row.values).map((p) => p.id) : [])));
      for (const t of ORDER) await db.table(TABLE[t]).bulkDelete([...here].filter(([, x]) => x.t === t).map(([id]) => id));
      // An automation's own record of what it did has items' names in it.
      await db.settings.where('key').equals('biscuit_board_rules').modify((r: any) => { if (Array.isArray(r.value)) r.value = r.value.filter((x: any) => !here.has(x?.boardId)); });
    }
    await db.privateRows.where('scope').equals(scope).delete();
  });
}

/** Runs with each team sync, once this computer's groups are up to date. True if there's something to send. */
export async function followPrivateApps(engine: SyncEngine, spaceId: string, o: { writes: boolean; account: string; computers: Computer[]; fp: string }): Promise<boolean> {
  await knowGroups();
  const all = await groupList();
  if (!all.length) return false;
  const live: PrivateRoom[] = [];
  for (const g of all) if (g.removed) await forget(lockedScope(g)); else live.push(g);
  if (!live.length || !o.fp) return false;
  const shared = await readRows(engine, spaceId, live, o.computers), sends = o.writes && !!o.account && o.computers.some((c) => c.fp === o.fp && c.account === o.account);
  let changed = false;
  for (const g of live) {
    const scope = lockedScope(g), copies = shared.get(g.id)!;
    await note(scope, o.fp);
    const people = await db.employees.toArray(), here = await rowsOf(scope), metas = await db.privateRows.where('scope').equals(scope).toArray();
    const by = new Map<string, SharedCopy[]>();
    for (const c of copies) { const l = by.get(c.rec); if (l) l.push(c); else by.set(c.rec, [c]); }
    const picks = new Map<string, Picked>(), fresh: Picked[] = [], send: Version[] = [], known = new Map(metas.map((m) => [m.id, m]));
    for (const rec of new Set([...by.keys(), ...known.keys()])) {
      const m = known.get(rec), at = here.get(rec), theirs = by.get(rec) ?? [];
      // Changed since it was noted a moment ago: next time.
      if (m && (at ? fingerprint(outgoing(at.t, at.row, people)) : '') !== m.hash) continue;
      const mine: Version[] = m ? [{ rec, t: m.t, d: at ? outgoing(at.t, at.row, people) : null, n: m.n, b: m.b, ...(m.clash ? { c: m.clash } : {}) }] : [];
      const pick = choose([...mine, ...theirs]);
      picks.set(rec, pick);
      if (!m || m.n !== pick.n || m.seen !== pick.seen || m.clash?.n !== pick.c?.n) fresh.push(pick);
      // What was written here goes out first, or nobody would know it lost to something else.
      if (mine.length && m!.n.endsWith(`-${o.fp}`) && !theirs.some((c) => c.n === m!.n) && m!.n !== pick.n && m!.n > pick.b) send.push(mine[0]);
      else if (!theirs.some((c) => c.n === pick.n)) send.push(pick);
    }
    if (sends) {
      for (const v of send) { const { rec, t, d, n, b, c } = v; await writeRow(engine, spaceId, g, o.fp, { rec, t, d, n, b, ...(c ? { c } : {}) }); copies.push({ rec, t, d, n, b, ...(c ? { c } : {}), by: o.fp }); changed = true; }
      const sent = new Set(send.map((v) => v.rec));
      if (tidyRows(engine, spaceId, g, o.fp, copies.filter((c) => !sent.has(c.rec)), new Map([...picks].filter(([rec]) => !sent.has(rec))))) changed = true;
    }
    await take(scope, fresh);
  }
  return changed;
}

// ------------------------------------------------------------- choosing between two

export interface Clash { id: string; t: RowKind; /** Whose the other one is. */ who: string; other: Plain }
export async function clashOn(id: string): Promise<Clash | null> {
  const m = await db.privateRows.get(id);
  if (!m?.clash || !m.hash) return null;
  const fp = m.clash.n.slice(16), team = (await db.settings.get(TEAM_KEY))?.value as Team | undefined, me = (await chatKey().catch(() => null))?.fp;
  return { id, t: m.t, who: fp === me ? 'You' : team?.computers.find((c) => c.fp === fp)?.person.name ?? 'Someone', other: m.clash.d };
}
/** Keeps what's showing, or uses the other one. Everybody else's follows. */
export async function settleClash(id: string, use: 'this' | 'other'): Promise<void> {
  const { fp } = await chatKey();
  await db.transaction('rw', [...TABLES(), db.boardPics], async () => {
    const m = await db.privateRows.get(id);
    if (!m?.clash) return;
    const people = await db.employees.toArray(), t = db.table(TABLE[m.t]), was = await t.get(id);
    if (!was) return;
    const other = incoming(m.t, m.clash.d, id, m.scope, people), keep = use === 'this' ? was : other;
    if (use === 'other') { if (!(await fits(m.t, other, m.scope))) throw new Error('That version can’t be used here.'); await t.put(other); }
    if (m.t === 'item') { const kept = new Set(picsIn(keep.values).map((p) => p.id)); await dropPics([...picsIn(was.values), ...picsIn(other.values)].filter((p) => !kept.has(p.id))); }
    const seen = [m.seen, m.clash.n].sort().pop()!, n = stamp(fp, [seen]), { clash: _c, ...rest } = m;
    await db.privateRows.put({ ...rest, n, b: seen, seen: n, hash: fingerprint(outgoing(m.t, keep, people)) });
  });
}

// -------------------------------------------------------- after a backup, or a lost key

/** Private apps here that are locked for nobody, because they came from a backup or their group's gone. */
export async function strays(): Promise<{ scope: string; names: string[] }[]> {
  await knowGroups();
  const by = new Map<string, string[]>();
  for (const x of [...(await db.workApps.toArray()), ...(await db.workBoards.toArray()).filter((b) => !b.app)]) if (isStray(x.scope)) by.set(x.scope, [...(by.get(x.scope) ?? []), String(x.name ?? 'Untitled')]);
  return [...by].map(([scope, names]) => ({ scope, names }));
}
/** A record with its IDs swapped for new ones, wherever they are in it. */
export function remap(row: any, ids: Map<string, string>): any {
  const swap = (x: any): any => (typeof x === 'string' ? ids.get(x) ?? x : Array.isArray(x) ? x.map(swap) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, swap(v)])) : x);
  const out = swap(row);
  // What was agreed is kept as text (teamForms.ts, sumOf), with the IDs of links and photos in it. Left alone, it would look changed since.
  if (row.kind === 'form' && typeof row.sum === 'string') try { out.sum = JSON.stringify(swap(JSON.parse(row.sum))); } catch { /* from another version: it shows as changed */ }
  return out;
}
/** Locks one for a group of this person's. Everything gets a new ID, because colleagues may still have the old ones. */
export async function adopt(me: EmployeeProfile, from: string, to: string): Promise<void> {
  await knowGroups();
  if (!isStray(from)) throw new Error('That’s already locked for a group.');
  if (!isLocked(to) || !inCharge(to, me)) throw new Error('Choose one of your own groups.');
  await db.transaction('rw', TABLES(), async () => {
    const here = await rowsOf(from), ids = new Map([...here.keys()].map((id) => [id, newRecordId()]));
    // A request's ID says which item and step it's for.
    for (const { t, row } of here.values()) if (t === 'approval') ids.set(row.id, `form-${ids.get(row.ref) ?? row.ref}-${row.step}`);
    for (const t of ORDER) {
      const rows = [...here.values()].filter((x) => x.t === t).map((x) => x.row);
      await db.table(TABLE[t]).bulkDelete(rows.map((r) => r.id));
      await db.table(TABLE[t]).bulkAdd(rows.map((r) => ({ ...remap(r, ids), [own(t)]: to, ...(t === 'form' ? { open: undefined } : {}) })));
    }
    await db.privateRows.where('scope').equals(from).delete();
  });
}
