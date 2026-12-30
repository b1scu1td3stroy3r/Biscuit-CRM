// packages/storage/src/outsideFormStore.ts
//
// Forms in a private app that people outside its group can send, but not read
// (docs/private-apps.md). "Report a concern" is the reason they exist.
//
//   openForm  the questions, and which computers can open the answers. Everyone can
//             read it. Written by whoever made the group, and nobody else counts
//   sentForm  the answers, locked for those computers. It doesn't say who they are,
//             or which form it was
//
// Everybody can write to the shared space, so what's been sent could be deleted by
// someone who can't read it. The sender's computer keeps the locked copy, and puts
// it back, until one of the computers it was locked for has taken it away.

import { newRecordId } from './contract/ids';
import { CHECKED_KEY, chatKey, samePerson } from './messageStore';
import { db, EmployeeProfile } from './db';
import { groupList } from './lockStore';
import { groupOf, inCharge, isLocked, knowGroups, lockedScope } from './privateApps';
import type { SyncEngine } from './sync/engine';
import { heads } from './sync/lockedDetails';
import { belongs, Computer, Dropped, openDropped, PrivateRoom, sealTo } from './sync/privateChannels';
import { SEALED_ROW } from './sync/sealedRows';
import { loadTeamSyncSettings } from './sync/teamSync';
import { canAskOutside, cleanTeamForm, formProblem, inWords, readAnswers, TeamForm } from './teamForms';
import { FromOutside, placeFromOutside } from './teamFormStore';
import { cleanBoard, Ref, WorkBoard } from './workBoards';
import { findRef } from './workBoardStore';

export const OPEN_FORM = 'openForm', SENT_FORM = 'sentForm';
const OPEN_KEY = 'biscuit_open_forms', OUT_KEY = 'biscuit_open_outbox';
const MAX_SENT = 300_000;
const now = () => new Date().toISOString();
const put = (key: string, value: unknown) => db.settings.put({ key, value, updatedAt: now() } as any);
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const UUID = /^[0-9a-f-]{36}$/;

export interface OpenForm {
  key: string;
  cid: string;
  owner: string;
  form: TeamForm;
  board: WorkBoard;
  /** Who made it, and who can read what's sent. */
  by: string;
  readers: string[];
  to: Pick<Computer, 'fp' | 'jwk' | 'account'>[];
  /** The storage says who everybody is. A shared folder can't, so names there are only what people call themselves. */
  sure: boolean;
}
interface Seen { space: string; writes: boolean; forms: OpenForm[] }
interface Out { id: string; space: string; at: string; accounts: string[]; data: Dropped }
const seenNow = async (): Promise<Seen | null> => { const v = (await db.settings.get(OPEN_KEY))?.value as any; return isObj(v) && Array.isArray(v.forms) ? (v as Seen) : null; };
const outbox = async (): Promise<Out[]> => { const v = (await db.settings.get(OUT_KEY))?.value; return Array.isArray(v) ? v : []; };

/** Who a computer belongs to: by the account, where there are accounts, because anyone can call themselves anything. */
function whose(c: Pick<Computer, 'account' | 'person'> | undefined, account: string, people: EmployeeProfile[]): { ref?: Ref; name: string } {
  const p = account.includes('@') ? people.find((x) => x.email?.trim().toLowerCase() === account) : c && findRef(people, c.person);
  if (p) return { ...((p as any).syncId ? { ref: { id: (p as any).syncId, name: p.name } } : {}), name: p.name };
  return { name: account.includes('@') ? account : c?.person.name || 'Someone' };
}

// ------------------------------------------------------------------ sending one

/** For the Forms screen. Nothing if team sync's off, or this is another team's. */
export async function outsideNow(): Promise<{ open: OpenForm[]; uncollected: string[] }> {
  const s = loadTeamSyncSettings(), seen = await seenNow();
  if (!s?.enabled) return { open: [], uncollected: [] };
  return { open: seen?.space === s.spaceId ? seen.forms : [], uncollected: (await outbox()).filter((o) => o.space === s.spaceId).map((o) => o.at) };
}

/** Locks the answers here, before anything leaves. After this nobody but the group can open them. */
export async function sendOutside(key: string, title: string | undefined, answers: Record<string, unknown>): Promise<void> {
  const s = loadTeamSyncSettings(), seen = await seenNow(), f = s?.enabled && seen?.space === s.spaceId ? seen.forms.find((x) => x.key === key) : undefined;
  if (!s || !f) throw new Error('This form is no longer in use, or team sync is off.');
  if (!seen!.writes) throw new Error('You can only look at your team’s shared folder, so nothing can be sent from here. Tell someone in person.');
  if (f.form.title && !title?.trim()) throw new Error(`${f.form.title}: this one’s needed.`);
  const { values, problems } = readAnswers(f.form, f.board, answers);
  if (problems.length) throw new Error(problems[0].why);
  const { fp } = await chatKey(), id = `sent-${newRecordId()}`;
  // Only what was asked. An answer to a question that's no longer showing isn't sent.
  const said = [...(f.form.title ? [{ q: f.form.title, a: title!.trim().slice(0, 200) }] : []), ...inWords(f.form, f.board, values)];
  const data = await sealTo(f.to, id, { cid: f.cid, owner: f.owner, from: fp, item: newRecordId(), form: f.form.id, title: f.form.title ? title!.trim().slice(0, 200) : undefined, answers: values, said, at: now() });
  await db.transaction('rw', db.settings, async () => put(OUT_KEY, [...(await outbox()), { id, space: s.spaceId, at: now(), accounts: [...new Set(f.to.map((c) => c.account))], data } satisfies Out]));
}

/** Sends what's waiting, and puts back anything that's gone missing, until it's been collected. */
async function deliver(engine: SyncEngine, spaceId: string, account: string): Promise<boolean> {
  const done = new Set<string>();
  let changed = false;
  for (const o of (await outbox()).filter((x) => x.space === spaceId)) {
    const r = engine.get(o.id), by = r ? engine.authorOf(r).toLowerCase() : '';
    // Only someone who could open it can say it's been collected.
    if (r?.deleted && by !== account && o.accounts.includes(by)) { done.add(o.id); continue; }
    if (r && !r.deleted && by === account && (r.data as any).box === o.data.box) continue;
    engine.put(spaceId, SENT_FORM, o.id, { ...o.data });
    changed = true;
  }
  if (done.size) await db.transaction('rw', db.settings, async () => put(OUT_KEY, (await outbox()).filter((o) => !done.has(o.id))));
  return changed;
}

// ------------------------------------------------------------- letting people send

const openId = (cid: string, form: string) => `openform-${cid}-${form}`;
/** What everybody gets: the questions people outside can be asked, and nothing else about the board. */
function published(f: TeamForm, b: WorkBoard, cid: string, to: string[]): Record<string, unknown> {
  const fields = b.fields.filter((x) => !x.calc && canAskOutside(x) && f.questions.some((q) => q.field === x.id)).map((x) => ({ id: x.id, name: f.questions.find((q) => q.field === x.id)!.ask || x.name, type: x.type, ...(x.options ? { options: x.options.filter((o) => !o.manager).map(({ id, label, tone }) => ({ id, label, tone })) } : {}) }));
  return { cid, form: f.id, name: f.name, ...(f.about ? { about: f.about } : {}), ...(f.title ? { title: f.title } : {}), questions: f.questions.filter((q) => fields.some((x) => x.id === q.field)), fields, to };
}
/** Run by the computer of whoever made the group: they decide who's in it, so they say whose computers can open the answers. */
async function publish(engine: SyncEngine, spaceId: string, groups: PrivateRoom[], o: { account: string; computers: Computer[]; fp: string }): Promise<boolean> {
  const mine = groups.filter((g) => g.owner === o.account), people = await db.employees.toArray(), checked = (await db.settings.get(CHECKED_KEY))?.value, sure = new Set<string>(Array.isArray(checked) ? checked : []), same = samePerson(people);
  let changed = false;
  const want = new Map<string, Record<string, unknown>>(), known = new Set<string>();
  for (const g of mine) for (const raw of await db.teamForms.filter((x) => x.scope === lockedScope(g)).toArray()) {
    known.add(openId(g.channelId, raw.id));
    const f = cleanTeamForm(raw), b = f && cleanBoard(await db.workBoards.get(f.boardId)), to = o.computers.filter((c) => c.fp === o.fp || g.members.some((m) => belongs(c, m, sure, same))).map((c) => c.fp).sort();
    if (f?.open && b && !g.removed && !formProblem(f, b) && to.length) want.set(openId(g.channelId, f.id), published(f, b, g.channelId, to));
  }
  for (const [id, d] of want) {
    const r = engine.get(id);
    if (r && !r.deleted && !r.conflicts.length && engine.authorOf(r).toLowerCase() === o.account && JSON.stringify(r.data) === JSON.stringify(d)) continue;
    engine.put(spaceId, OPEN_FORM, id, d);
    changed = true;
  }
  for (const r of engine.list(OPEN_FORM)) {
    const d = r.data as any;
    if (r.spaceId !== spaceId || want.has(r.id) || engine.authorOf(r).toLowerCase() !== o.account || !mine.some((g) => g.channelId === d.cid)) continue;
    // A new computer may not have the form yet, so it has to know that it's closed or gone.
    if (!known.has(r.id) && !(await db.privateRows.get(String(d.form)))) continue;
    engine.remove(spaceId, OPEN_FORM, r.id);
    changed = true;
  }
  return changed;
}

/** The forms colleagues' groups have opened, checked like anything else that arrives. */
async function look(engine: SyncEngine, spaceId: string, groups: PrivateRoom[], o: { writes: boolean; computers: Computer[] }): Promise<void> {
  const people = await db.employees.toArray(), byFp = new Map(o.computers.map((c) => [c.fp, c])), forms: OpenForm[] = [];
  for (const { id, d, author } of heads(engine, spaceId, OPEN_FORM)) {
    if (!isObj(d) || typeof d.cid !== 'string' || typeof d.form !== 'string' || id !== openId(d.cid, d.form) || !Array.isArray(d.to)) continue;
    // Its own group fills it in as usual.
    if (groups.some((g) => g.channelId === d.cid && g.owner === author)) continue;
    const board = cleanBoard({ id: 'outside', name: String(d.name ?? ''), scope: 'company', fields: Array.isArray(d.fields) ? d.fields : [] }), form = cleanTeamForm({ id: d.form, boardId: 'outside', name: d.name, about: d.about, title: d.title, questions: d.questions, scope: 'company', steps: [] });
    const to = [...new Set(d.to)].slice(0, 200).flatMap((fp) => byFp.get(fp as string) ?? []), writer = o.computers.find((c) => c.account === author);
    if (!board || !form || !to.length || board.fields.some((f) => !canAskOutside(f)) || formProblem(form, board)) continue;
    forms.push({ key: `${author}|${id}`, cid: d.cid, owner: author, form, board, by: whose(writer, author, people).name, readers: [...new Set(to.map((c) => whose(c, c.account, people).name))].sort((a, b) => a.localeCompare(b)), to: to.map(({ fp, jwk, account }) => ({ fp, jwk, account })), sure: author.includes('@') && to.every((c) => c.account.includes('@')) });
  }
  const next: Seen = { space: spaceId, writes: o.writes, forms: forms.sort((a, b) => a.form.name.localeCompare(b.form.name) || a.key.localeCompare(b.key)) }, was = await seenNow();
  if ((was || forms.length) && JSON.stringify(was) !== JSON.stringify(next)) await put(OPEN_KEY, next);
}

// ------------------------------------------------------------- collecting what's sent

const opened = new Map<string, any>(); // so each is only tried once while Biscuit is open
function cleanSent(x: any): (FromOutside & { cid: string; owner: string; from: string }) | null {
  if (!isObj(x) || !UUID.test(String(x.item)) || !isObj(x.answers) || ![x.cid, x.owner, x.from, x.form].every((s) => typeof s === 'string') || typeof x.at !== 'string' || Number.isNaN(Date.parse(x.at))) return null;
  const at = new Date(Math.min(Date.parse(x.at), Date.now())).toISOString();
  return { cid: x.cid, owner: x.owner, from: x.from, form: x.form, item: x.item, at, ...(typeof x.title === 'string' && x.title.trim() ? { title: x.title.slice(0, 200) } : {}), answers: x.answers, said: (Array.isArray(x.said) ? x.said : []).filter(isObj).slice(0, 40).map((s: any) => ({ q: String(s.q ?? '').slice(0, 200), a: String(s.a ?? '').slice(0, 5000) })) };
}
async function collect(engine: SyncEngine, spaceId: string, groups: PrivateRoom[], o: { writes: boolean; computers: Computer[] }): Promise<boolean> {
  const live = groups.filter((g) => !g.removed);
  if (!live.length) return false;
  const key = await chatKey(), account = new Map(o.computers.map((c) => [c.fp, c])), people = await db.employees.toArray();
  let changed = false, safe: Set<string> | null = null;
  for (const { id, d, author } of heads(engine, spaceId, SENT_FORM)) {
    if (typeof d?.box !== 'string' || d.box.length > MAX_SENT) continue;
    const k = `${id} ${d.box}`;
    if (!opened.has(k)) opened.set(k, cleanSent(await openDropped(key, id, d)));
    const x = opened.get(k) as ReturnType<typeof cleanSent>, g = x && live.find((y) => y.channelId === x.cid && y.owner === x.owner);
    // Sent from the account whose computer it says, or somebody could put words in a colleague's mouth.
    if (!x || !g || account.get(x.from)?.account !== author) continue;
    if (await db.privateRows.get(x.item) || await db.workItems.get(x.item)) {
      // Only once the group's own copy is in the shared space. Until then this may be the only one.
      safe ??= new Set(heads(engine, spaceId, SEALED_ROW).map((r) => `${r.d.cid}|${r.d.rec}`));
      if (o.writes && safe.has(`${g.channelId}|${x.item}`)) { engine.remove(spaceId, SENT_FORM, id); changed = true; }
      continue;
    }
    await placeFromOutside(x, lockedScope(g), whose(account.get(x.from), author, people));
  }
  return changed;
}

/** Runs with each team sync, after private apps. True if there's something to send. */
export async function followOutsideForms(engine: SyncEngine, spaceId: string, o: { writes: boolean; account: string; computers: Computer[]; fp: string }): Promise<boolean> {
  if (!o.fp || !o.account) return false;
  await knowGroups();
  const groups = await groupList(), sends = o.writes && o.computers.some((c) => c.fp === o.fp && c.account === o.account);
  let changed = sends && (await publish(engine, spaceId, groups, o));
  await look(engine, spaceId, groups.filter((g) => !g.removed), o);
  if (sends && (await deliver(engine, spaceId, o.account))) changed = true;
  if (await collect(engine, spaceId, groups, o)) changed = true;
  return changed;
}

/** Whether this person can let people outside send this board's forms. */
export const canOpenForms = (scope: string, me: EmployeeProfile) => isLocked(scope) && !!groupOf(scope) && inCharge(scope, me);
