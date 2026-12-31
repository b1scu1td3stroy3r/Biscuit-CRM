// packages/storage/src/keptStore.ts
//
// Follows details only some people can change (kept.ts) through team sync:
//
//   keepRule   which details a group looks after, and whose computers count.
//              The account that wrote it is its owner, as for a lock
//   keptValue  one computer's copy of one agreed value. It's only believed if
//              that computer is one of them, and its own account wrote it
//
// Every computer puts the agreed value on its records, so a change that isn't
// allowed is put right by whoever sees it first, and never lasts.

import { loadStructure } from './approvals';
import { newRecordId } from './contract/ids';
import { db, EmployeeProfile } from './db';
import { Agreed, BUILT_IN, cleanKeepRule, cleanKeeps, followKeepRules, isKeepable, Keep, KEEP_BOOK, KeepRule, keepOn, keepsOf, KeptValue, knowsKept, Marks, okValue, ownDetail, placeOf, plainValue } from './kept';
import { accept, assign, claimsOn, Detail, fieldOf, ignore, loadLocks, Lock, LockBook } from './locks';
import { byId, groupList, ownerName } from './lockStore';
import { CHECKED_KEY, chatKey, samePerson, TEAM_KEY, teamAccount, whoAmI } from './messageStore';
import type { OwnField } from './ownFields';
import type { SyncEngine } from './sync/engine';
import { heads, STAMP, stamp } from './sync/lockedDetails';
import { belongs, Computer, Team } from './sync/privateChannels';
import { stable } from './sync/tableBridge';
import type { Row, TableSpec } from './sync/tableBridge';
import { findRef } from './workBoardStore';

export const KEEP_RULE = 'keepRule', KEPT_VALUE = 'keptValue';
export const UNDONE_KEY = 'biscuit_kept_undone';
/** Tables whose records may still have marks on them. */
const MARKED = 'biscuit_kept_tables';
const now = () => new Date().toISOString();
const setting = async (key: string) => (await db.settings.get(key))?.value as any;
const put = (key: string, value: unknown) => db.settings.put({ key, value, updatedAt: now() } as any);
const loadKeeps = async (): Promise<LockBook> => cleanKeeps(await setting(KEEP_BOOK));
const change = (f: (b: LockBook) => LockBook) => db.transaction('rw', db.settings, async () => { const b = f(await loadKeeps()); await put(KEEP_BOOK, b); return b; });
const allFields = async (): Promise<OwnField[]> => (await loadStructure()).ownFields ?? [];
type Places = [Detail, NonNullable<ReturnType<typeof placeOf>>][];
/** What's looked after now. Something that's locked as well is left to the lock. */
async function inForce(): Promise<{ keeps: Map<Detail, Keep>; places: Places }> {
  const [book, fields, locks] = await Promise.all([loadKeeps(), allFields(), loadLocks()]), keeps = keepsOf(book);
  for (const d of [...keeps.keys()]) if (locks.has(d)) keeps.delete(d);
  return { keeps, places: [...keeps.keys()].flatMap((d) => { const p = placeOf(d, fields); return p ? [[d, p] as Places[number]] : []; }) };
}

export interface Undone { at: string; detail: Detail; label: string; name: string; tried: KeptValue; back: KeptValue }
interface Team1 { account: string; computers: Computer[]; fp: string }
const teamNow = async (): Promise<Team1> => { const t = (await setting(TEAM_KEY)) as Team | undefined; return { account: t?.account ?? '', computers: t?.computers ?? [], fp: (await chatKey().catch(() => null))?.fp ?? '' }; };

// ------------------------------------------------------------- through team sync

const copyId = (d: Detail, rec: string, by: string) => `kept-${d.replace(':', '_')}-${rec}-${by}`;
/** The latest agreed value of each. A copy only counts from a computer that's allowed, written by its own account. */
function agreedIn(engine: SyncEngine, spaceId: string, keeps: Map<Detail, Keep>, computers: Computer[]): Map<string, Agreed> {
  const account = new Map(computers.map((c) => [c.fp, c.account])), out = new Map<string, Agreed>();
  if (keeps.size) for (const { id, d, author } of heads(engine, spaceId, KEPT_VALUE)) {
    const k = isKeepable(d.detail) ? keeps.get(d.detail) : undefined;
    if (!k || d.cid !== k.cid || typeof d.rec !== 'string' || typeof d.by !== 'string' || id !== copyId(d.detail, d.rec, d.by) || !k.who.includes(d.by) || account.get(d.by) !== author || !STAMP.test(String(d.n)) || !okValue(d.v)) continue;
    const at = `${d.detail}|${d.rec}`, had = out.get(at);
    if (!had || d.n > had.n) out.set(at, { n: d.n, v: d.v });
  }
  return out;
}

/** What was agreed as of the last look, because reading thousands takes a while and this runs every few seconds. Forgotten if who's in charge of what has changed. */
let last: { key: string; agreed: Map<string, Agreed>; sign: string } | null = null;
const keyFor = (spaceId: string, keeps: Map<Detail, Keep>, computers: Computer[]) => JSON.stringify([spaceId, [...keeps.values()], computers.map((c) => [c.fp, c.account])]);

/**
 * Goes through the records. A change made here by someone who's allowed becomes
 * the agreed value. By anyone else, it's put back and they're told. True if
 * there's something to send.
 */
export async function settleKept(engine: SyncEngine, spaceId: string, writes = true, tidy = false): Promise<boolean> {
  const { keeps, places } = await inForce(), used = [...new Set(places.map(([, p]) => p.table))], marked = await setting(MARKED), all = [...new Set([...used, ...(Array.isArray(marked) ? marked as string[] : [])])];
  if (!all.length && !keeps.size && !engine.list(KEPT_VALUE).length) return false;
  if (used.some((x) => !(marked ?? []).includes(x))) await put(MARKED, all);
  const t = await teamNow(), key = keyFor(spaceId, keeps, t.computers), agreed = last?.key === key ? last.agreed : agreedIn(engine, spaceId, keeps, t.computers), undone: Undone[] = [];
  // Nobody would believe a copy from a computer they've never heard of.
  const sends = writes && !!t.fp && t.computers.some((c) => c.fp === t.fp && c.account === t.account) && !!engine.get(`chatkey-${t.fp}`);
  let changed = false;
  for (const table of all) {
    const shared = table === 'jobs' || table === 'procurementVendors';
    const mine = places.filter(([, p]) => p.table === table), copies: { d: Detail; rec: string; v: KeptValue; n: string }[] = [];
    await db.transaction('rw', db.table(table), async () => {
      for (const row of (await db.table(table).toArray()) as Row[]) {
        if (row.isDeleted) continue;
        const marks: Marks = {}, patch: Row = {}, was: Marks = row.kept ?? {}, had = row.syncId as string | undefined;
        // One with an ID everybody shares is given its other one by team sync, which may know it already.
        const rec = had ?? (shared || !mine.length ? undefined : (patch.syncId = newRecordId()));
        const madeHere = shared ? !row.synced && (!row.syncVersion || row.syncVersion.endsWith(`-${engine.deviceId}`)) : !row.syncHash;
        let next = row;
        for (const [d, p] of mine) {
          const a = rec ? agreed.get(`${d}|${rec}`) : undefined, k = was[d], here = plainValue(p.get(next)), may = keeps.get(d)!.who.includes(t.fp), fresh = a && (!k || a.n > k.n);
          const say = (v: KeptValue) => { next = p.set(next, v); };
          if (k && here !== k.v) {
            if (may && rec && sends) { const n = stamp(t.fp, [k.n, a?.n ?? '']); copies.push({ d, rec, v: here, n }); marks[d] = { n, v: here }; }
            else if (may) marks[d] = k; // not sent yet: next time
            else { const to = fresh ? { n: a.n, v: a.v } : k; say(to.v); marks[d] = to; if (here !== to.v) undone.push({ at: now(), detail: d, label: p.label, name: String(row.name || row.title || row.company || 'Untitled').slice(0, 100), tried: here, back: to.v }); }
          } else if (fresh) { if (here !== a.v) say(a.v); marks[d] = { n: a.n, v: a.v }; }
          else if (k) { marks[d] = k; if (may && sends && rec && k.n && (a?.n ?? '') < k.n) copies.push({ d, rec, v: k.v, n: k.n }); } // it's gone missing, or whoever wrote it isn't one of them now
          else if (here === null) marks[d] = { n: '', v: null };
          // Something new, made here by someone who's allowed. Anybody else's waits to be agreed.
          else if (may && sends && rec && madeHere) { const n = stamp(t.fp); copies.push({ d, rec, v: here, n }); marks[d] = { n, v: here }; }
        }
        if (next !== row) for (const k of new Set([...Object.keys(row), ...Object.keys(next)])) if (row[k] !== next[k]) patch[k] = next[k];
        const now1 = Object.keys(marks).length ? marks : undefined;
        if (JSON.stringify(now1) !== JSON.stringify(row.kept)) patch.kept = now1;
        if (Object.keys(patch).length) await db.table(table).update(row.id, patch);
      }
    });
    for (const c of copies) { engine.put(spaceId, KEPT_VALUE, copyId(c.d, c.rec, t.fp), { detail: c.d, rec: c.rec, by: t.fp, cid: keeps.get(c.d)!.cid, v: c.v, n: c.n }); agreed.set(`${c.d}|${c.rec}`, { n: c.n, v: c.v }); changed = true; }
  }
  if (all.length > used.length) await put(MARKED, used);
  // Copies of what isn't looked after any more, or of what's been deleted.
  if (sends && tidy) for (const r of engine.list(KEPT_VALUE)) {
    const d = r.data as any;
    if (r.spaceId !== spaceId || d.by !== t.fp || (keeps.get(d.detail)?.cid === d.cid && !engine.get(d.rec)?.deleted)) continue;
    engine.remove(spaceId, KEPT_VALUE, r.id); changed = true;
  }
  if (undone.length) await db.transaction('rw', db.settings, async () => { const old = await setting(UNDONE_KEY); await put(UNDONE_KEY, [...undone, ...(Array.isArray(old) ? old : [])].slice(0, 20)); });
  return changed;
}

/** After what's new is in, and before it reaches the records. `keep` goes on each table's rules, so what arrives says what was agreed. */
export async function followKept(engine: SyncEngine, spaceId: string, o: { writes: boolean; account: string; computers: Computer[]; fp: string }): Promise<{ changed: boolean; /** Something's been agreed since last time, or who can has changed. */ fresh: boolean; keep: (type: string) => TableSpec['keep'] }> {
  const old = await loadKeeps(), id = (cid: string) => `keeprule-${cid}`;
  const seen = heads(engine, spaceId, KEEP_RULE).flatMap((v) => (v.id === id(v.d.cid) ? cleanKeepRule(v.d, v.author, v.version) ?? [] : []));
  let changed = false;
  if (seen.length || old.rules.length) {
    const groups = byId(await groupList()), people = await db.employees.toArray(), checked = await setting(CHECKED_KEY), sure = new Set<string>(Array.isArray(checked) ? checked : []), same = samePerson(people);
    const book = await change((b) => {
      const next = followKeepRules(b, seen);
      // Whoever's in charge says whose computers count, and says it again when that changes.
      return { ...next, rules: next.rules.map((r) => {
        const g = r.owner === o.account ? groups.get(`${r.owner}|${r.cid}`) : undefined;
        if (!g || !o.fp) return r;
        const who = o.computers.filter((c) => c.fp === o.fp || g.members.some((m) => belongs(c, m, sure, same))).map((c) => c.fp).sort();
        return who.length && JSON.stringify(who) !== JSON.stringify((r as KeepRule).who ?? []) ? { ...r, who, e: r.e + 1, v: '' } : r;
      }) };
    });
    if (o.writes && o.account) for (const r of book.rules as KeepRule[]) {
      if (r.owner !== o.account) continue;
      const at = engine.get(id(r.cid)), d = { cid: r.cid, e: r.e, details: r.details, name: r.name, who: r.who };
      if (at && !at.deleted && engine.authorOf(at).toLowerCase() === o.account && JSON.stringify(at.data) === JSON.stringify(d)) continue;
      engine.put(spaceId, KEEP_RULE, id(r.cid), d); changed = true;
    }
  }
  const { keeps, places } = await inForce(), agreed = agreedIn(engine, spaceId, keeps, o.computers), key = keyFor(spaceId, keeps, o.computers);
  let newest = ''; for (const a of agreed.values()) if (a.n > newest) newest = a.n;
  const sign = `${agreed.size}|${newest}`, fresh = last?.key !== key || last.sign !== sign;
  last = { key, agreed, sign };
  // Two people changing one apart isn't something to ask about: the later one is what's agreed. Only if nothing else differs.
  if (o.writes) for (const type of new Set(places.map(([, p]) => p.type))) {
    const mine = places.filter(([, p]) => p.type === type);
    for (const r of engine.conflicts()) {
      if (r.spaceId !== spaceId || r.entityType !== type || r.deleted || r.conflicts.some((c) => c.deleted)) continue;
      const [first, ...rest] = [r, ...r.conflicts].map((c) => { const { kept: _, ...d } = keepOn(c.data, r.id, undefined, mine, agreed); return d; });
      if (rest.some((d) => stable(d) !== stable(first))) continue;
      engine.put(spaceId, type, r.id, first, { resolves: [r, ...r.conflicts].map((c) => c.version) }); changed = true;
    }
  }
  return { changed, fresh, keep: (type) => { const mine = places.filter(([, p]) => p.type === type); return mine.length ? (row, rec, had) => keepOn(row, rec, had, mine, agreed) : undefined; } };
}

// ----------------------------------------------------------------- choosing them

/** Only people in one of this person's groups can change it from now on. What it says now, here, is what's agreed. */
export async function keepDetail(detail: Detail, groupId: string): Promise<void> {
  if (!isKeepable(detail)) throw new Error('Choose which detail.');
  const people = await db.employees.toArray(), me = whoAmI(people), account = await teamAccount(), g = byId(await groupList()).get(groupId), place = placeOf(detail, await allFields());
  if (!me) throw new Error('Add yourself to the team list first.');
  if (!g || g.removed || g.owner !== account) throw new Error('Choose one of your own groups.');
  if (!place) throw new Error('That field no longer exists.');
  if ((await loadLocks()).has(detail)) throw new Error('Only some people can see that, so they’re already the only ones who can change it.');
  const { fp, computers } = await teamNow(), was = keepsOf(await loadKeeps()).get(detail);
  // Without this, the prices on this computer would look like a change by somebody who isn't allowed.
  if (!fp || !computers.some((c) => c.fp === fp && c.account === account)) throw new Error('Your team hasn’t heard of this computer yet. Wait for the next sync, then try again.');
  await db.transaction('rw', db.settings, db.table(place.table), async () => {
    await change((b) => { const next = assign(b, account, me.name, detail, g.channelId); return { ...next, rules: next.rules.map((r) => (r.owner === account && r.cid === g.channelId ? { ...r, who: [...new Set([...((r as KeepRule).who ?? []), fp])].sort() } : r)) }; });
    // As if each had just been typed in here, so each gets a record saying it's agreed.
    if (!was) await db.table(place.table).toCollection().modify((r: Row) => { r.kept = { ...(r.kept ?? {}), [detail]: { n: '', v: null } }; });
  });
}
export async function letEveryone(detail: Detail): Promise<void> {
  const account = await teamAccount(), keep = keepsOf(await loadKeeps()).get(detail);
  if (!keep || keep.owner !== account) throw new Error('Only whoever set this up can undo it.');
  await change((b) => assign(b, account, '', detail, null));
}
export const acceptKeep = (c: Lock) => change((b) => accept(b, c)).then(() => {});
export const ignoreKeep = (c: Lock) => change((b) => ignore(b, c)).then(() => {});

// -------------------------------------------------------------- what a screen shows

export interface KeptBy { detail: Detail; /** Whether this person's one of them. */ may: boolean; who: string[]; owner: string }
const names = (k: Keep, t: Team1, people: EmployeeProfile[]) => {
  const l = [...new Set(t.computers.filter((c) => k.who.includes(c.fp)).map((c) => (c.account.includes('@') ? people.find((p) => p.email?.trim().toLowerCase() === c.account)?.name : undefined) ?? findRef(people, c.person)?.name ?? c.person.name))].sort((a, b) => a.localeCompare(b));
  return l.length ? l : [ownerName(k, people)];
};
export async function keptBy(): Promise<Record<Detail, KeptBy>> {
  const [{ keeps }, t, people] = await Promise.all([inForce(), teamNow(), db.employees.toArray()]);
  return Object.fromEntries([...keeps].map(([d, k]) => [d, { detail: d, may: k.who.includes(t.fp), who: names(k, t, people), owner: k.owner }]));
}
export const sayNames = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? 'someone else');
/** Throws if this person can't change one of these. For what saves them. */
export async function checkMay(...details: Detail[]): Promise<void> {
  const by = await keptBy(), no = details.map((d) => by[d]).find((k) => k && !k.may);
  if (no) { const p = placeOf(no.detail, await allFields()); throw new Error(`Only ${sayNames(no.who)} can change ${p ? `“${p.label}”` : 'that'}. Ask them.`); }
}
export const checkMayOwn = (ids: string[]) => checkMay(...ids.map(ownDetail));
knowsKept(checkMayOwn);

export interface Waiting { detail: Detail; label: string; table: string; id: number | string; name: string; v: KeptValue }
/** Set by someone who isn't allowed to, on something nobody had agreed yet. It stays, but someone who is allowed has to say so. */
export async function notAgreed(): Promise<Waiting[]> {
  const { places } = await inForce(), out: Waiting[] = [];
  for (const table of new Set(places.map(([, p]) => p.table))) for (const row of (await db.table(table).toArray()) as Row[]) {
    if (row.isDeleted || !row.syncHash) continue;
    for (const [d, p] of places) if (p.table === table && !row.kept?.[d]) { const v = plainValue(p.get(row)); if (v !== null) out.push({ detail: d, label: p.label, table, id: row.id, name: String(row.name || row.title || row.company || 'Untitled'), v }); }
  }
  return out;
}
/** Goes by what it said on the screen: if it's changed since, it's left for them to look at again. */
export async function agreeTo(list: Waiting[], yes: boolean): Promise<void> {
  await checkMay(...new Set(list.map((w) => w.detail)));
  const fields = await allFields();
  for (const w of list) await db.transaction('rw', db.table(w.table), async () => {
    const row = await db.table(w.table).get(w.id as any), p = placeOf(w.detail, fields);
    if (!row || !p || row.kept?.[w.detail] || plainValue(p.get(row)) !== w.v) return;
    // Marked as empty before, so the next sync sees it as set here.
    const next = yes ? row : p.set(row, null), patch: Row = { kept: { ...(row.kept ?? {}), [w.detail]: { n: '', v: null } } };
    for (const k of Object.keys(next)) if (next[k] !== row[k]) patch[k] = next[k];
    await db.table(w.table).update(w.id as any, patch);
  });
}

export interface KeepView { keeps: Map<Detail, Keep>; by: Record<Detail, KeptBy>; claims: Lock[]; waiting: Waiting[]; choices: { d: Detail; name: string }[] }
export async function loadKeepView(): Promise<KeepView> {
  const [book, by, waiting, fields, locks] = await Promise.all([loadKeeps(), keptBy(), notAgreed(), allFields(), loadLocks()]);
  return { keeps: keepsOf(book), by, claims: claimsOn(book), waiting, choices: [...Object.entries(BUILT_IN).map(([d, p]) => ({ d, name: p.label })), ...fields.filter((f) => !f.off && f.label.trim() && !locks.has(ownDetail(f.id))).map((f) => ({ d: ownDetail(f.id), name: `${f.label} (${f.on === 'stock' ? 'stock' : `${f.on}s`})` }))] };
}
export const loadUndone = async (): Promise<Undone[]> => { const v = await setting(UNDONE_KEY); return Array.isArray(v) ? v : []; };
export const clearUndone = () => put(UNDONE_KEY, []).then(() => {});
export { fieldOf };
