// packages/storage/src/boardRules.ts
//
// Automations on a board: when a choice changes, a date comes up or an item is
// added, do something about it. They run on the computer that switched them on,
// while Biscuit is open there, like the ones for customers (automation.ts).
// None of them sends email, so everything one does happens in one database
// transaction: all of it or none of it, and never twice from two tabs.

import { locale } from './country';
import { BoardTask, db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { automationDevice } from './automationRunner';
import { workspaceIsCurrent } from './workspace';
import { workOut } from './boardSums';
import { cleanBoard, cleanItem, Field, isDone, Ref, showValue, WorkBoard, WorkItem } from './workBoards';
import { addItem, canOpen, findRef, refTo, marks } from './workBoardStore';
import { isLocked, isOn, knowGroups } from './privateApps';

export const RULES_KEY = 'biscuit_board_rules';
export const SURGE = 25;
/** Goes one rule can have at one item in a day. More means two rules are setting each other off. */
export const PER_DAY = 3;
/** Goes one rule can have at everything in a day, for two that keep adding items to each other's boards. */
export const RULE_DAY = 100;
const DAY = 86_400_000;
/** The teams the task board can show. A director's tasks go under Operations. */
const TASK_TEAMS = ['sales', 'operations', 'procurement', 'customer services', 'finance', 'hr', 'marketing', 'it'];

export type When =
  | { kind: 'becomes'; field: string; option: string }
  /** `days` before the date; negative is after it. */
  | { kind: 'date'; field: string; days: number }
  | { kind: 'added' }
  /** On a weekday (0 is Sunday) or a day of the month: adds an item of its own, then does the rest to it. `dueIn` sets its deadline. */
  | { kind: 'every'; unit: 'week' | 'month'; on: number; name: string; dueIn?: number };
/** `person` is a column on the board, `staff` the shared ID of somebody on the team. */
export type Who = { person: string } | { staff: Ref };
export type Then =
  | { id: string; kind: 'task'; title: string; who?: Who; dueInDays: number }
  | { id: string; kind: 'tell'; text: string; who: Who }
  | { id: string; kind: 'choose'; field: string; option: string }
  | { id: string; kind: 'date'; field: string; days: number }
  | { id: string; kind: 'add'; boardId: string; name: string };

export interface BoardRule {
  id: string;
  boardId: string;
  when: When;
  then: Then[];
  enabled: boolean;
  deviceId?: string;
  /** What already matched, so only new things set it off. */
  seen: string[];
  /** Too many at once to be a day's work: somebody decides. */
  held: string[];
  /** Goes at each item today. */
  goes: { day: string; n: Record<string, number> };
  log: { at: string; text: string; bad?: boolean }[];
  createdAt: string;
}
type Loaded = { board: WorkBoard; items: WorkItem[] };

export const newRule = (boardId: string, when: When, then: Then[] = []): BoardRule => ({ id: newRecordId(), boardId, when, then, enabled: false, seen: [], held: [], goes: { day: '', n: {} }, log: [], createdAt: new Date().toISOString() });
export const ruleRunsHere = (r: BoardRule) => r.enabled && r.deviceId === automationDevice();

const obj = (v: any) => v && typeof v === 'object';
/** From settings, which can come from an old backup. */
export function cleanRules(raw: unknown): BoardRule[] {
  return (Array.isArray(raw) ? raw : []).filter((r) => obj(r) && typeof r.id === 'string' && typeof r.boardId === 'string' && obj(r.when) && Array.isArray(r.then)).map((r) => ({
    ...r, then: r.then.filter((t: any) => obj(t) && typeof t.id === 'string'), enabled: r.enabled === true,
    seen: Array.isArray(r.seen) ? r.seen : [], held: Array.isArray(r.held) ? r.held : [], goes: obj(r.goes) && obj(r.goes.n) ? r.goes : { day: '', n: {} }, log: Array.isArray(r.log) ? r.log : [],
  }));
}

// ----------------------------------------------------------------- the words

const FILL = /\{\{([^{}]*)\}\}/g;
const fieldNamed = (b: Pick<WorkBoard, 'fields'>, name: string) => b.fields.find((f) => f.name.trim().toLowerCase() === name.trim().toLowerCase());
/** {{name}} is the item's; {{Garage}} is what's in that column. */
export const fill = (text: string, b: WorkBoard, i: WorkItem) => text.replace(FILL, (_, n: string) => { if (n.trim().toLowerCase() === 'name') return i.name; const f = fieldNamed(b, n); return f ? showValue(f, i.values[f.id]) : ''; }).trim();
const unknown = (text: string, b: WorkBoard) => [...text.matchAll(FILL)].map((m) => m[1]).filter((n) => n.trim().toLowerCase() !== 'name' && !fieldNamed(b, n));

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
/** The last day it was due, today included. A month without a 31st uses its last day. */
export function lastDue(w: Extract<When, { kind: 'every' }>, today: string): string {
  const t = Date.parse(today);
  if (w.unit === 'week') return new Date(t - ((new Date(t).getUTCDay() - w.on + 7) % 7) * DAY).toISOString().slice(0, 10);
  const [y, m] = today.split('-').map(Number), at = (n: number) => { const end = new Date(Date.UTC(y, m - n, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 - n, Math.min(w.on, end))).toISOString().slice(0, 10); };
  return at(0) <= today ? at(0) : at(1);
}
/** {{date}}, {{week}} and {{month}} in the name of something that repeats. */
const datedName = (name: string, d: string) => { const at = new Date(`${d}T00:00:00Z`), say = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString(locale(), { ...o, timeZone: 'UTC' }); return name.replace(FILL, (all, n: string) => ({ date: say({ day: 'numeric', month: 'long', year: 'numeric' }), month: say({ month: 'long', year: 'numeric' }) })[n.trim().toLowerCase()] ?? all).trim().slice(0, 200); };

const of = (b: Pick<WorkBoard, 'fields'>, id: string, type: Field['type']) => b.fields.find((f) => f.id === id && f.type === type);
const plural = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
export function sayWhen(w: When, b: WorkBoard): string {
  if (w.kind === 'added') return 'When an item is added';
  if (w.kind === 'every') return `Every ${w.unit === 'week' ? WEEKDAYS[w.on] ?? 'week' : `month on the ${nth(w.on)}`}, add “${w.name}”${w.dueIn !== undefined && b.fields.some((f) => f.deadline) ? `, due ${w.dueIn ? `${plural(w.dueIn)} later` : 'that day'}` : ''}`;
  if (w.kind === 'becomes') { const f = of(b, w.field, 'status'); return `When ${f?.name ?? 'a column that’s gone'} becomes ${f?.options!.find((o) => o.id === w.option)?.label ?? 'a choice that’s gone'}`; }
  const f = of(b, w.field, 'date'), n = f?.name ?? 'a column that’s gone';
  return w.days === 0 ? `On the day of ${n}` : w.days > 0 ? `${plural(w.days)} before ${n}` : `${plural(-w.days)} after ${n}`;
}
const sayWho = (w: Who | undefined, b: WorkBoard) => (!w ? 'you' : 'person' in w ? `whoever’s in ${of(b, w.person, 'person')?.name ?? 'a column that’s gone'}` : w.staff.name);
export function sayThen(t: Then, b: WorkBoard, boards: Loaded[]): string {
  switch (t.kind) {
    case 'task': return `add a task for ${sayWho(t.who, b)}: ${t.title}`;
    case 'tell': return `tell ${sayWho(t.who, b)}: ${t.text}`;
    case 'choose': { const f = of(b, t.field, 'status'); return `set ${f?.name ?? 'a column that’s gone'} to ${f?.options!.find((o) => o.id === t.option)?.label ?? 'a choice that’s gone'}`; }
    case 'date': return `set ${of(b, t.field, 'date')?.name ?? 'a column that’s gone'} to ${t.days ? `${plural(t.days)} later` : 'that day'}`;
    case 'add': return `add “${t.name}” to ${boards.find((x) => x.board.id === t.boardId)?.board.name ?? 'a board that’s gone'}`;
  }
}

/** What stops one being switched on, or carrying on if the board changes under it. */
export function ruleProblem(r: Pick<BoardRule, 'when' | 'then'>, b: WorkBoard, boards: Loaded[]): string | null {
  const w = r.when, days = (n: unknown, from = 0) => Number.isInteger(n) && (n as number) >= from && (n as number) <= 365;
  if (w.kind === 'becomes' && !of(b, w.field, 'status')?.options!.some((o) => o.id === w.option)) return 'Choose the column and what it changes to.';
  if (w.kind === 'date' && !of(b, w.field, 'date')) return 'Choose the date.';
  if (w.kind === 'date' && !days(w.days, -365)) return 'Use a whole number of days, up to 365.';
  if (w.kind === 'every') {
    if (!(w.unit === 'week' ? Number.isInteger(w.on) && w.on >= 0 && w.on <= 6 : w.unit === 'month' && Number.isInteger(w.on) && w.on >= 1 && w.on <= 31)) return 'Choose the day.';
    if (!w.name?.trim()) return 'Say what to add.';
    const bad = [...w.name.matchAll(FILL)].map((m) => m[1]).filter((n) => !['date', 'month'].includes(n.trim().toLowerCase()));
    if (bad.length) return `The name can use {{date}} and {{month}}, not ${bad.map((n) => `{{${n}}}`).join(', ')}.`;
    if (w.dueIn !== undefined && !days(w.dueIn)) return 'It’s due in 0 to 365 days.';
  } else if (!r.then.length) return 'Add something for it to do.';
  for (const t of r.then) {
    const who = t.kind === 'task' || t.kind === 'tell' ? t.who : undefined;
    if (who && 'person' in who && !of(b, who.person, 'person')) return 'Choose who it’s for.';
    if (t.kind === 'tell' && !who) return 'Choose who to tell.';
    const text = t.kind === 'task' ? t.title : t.kind === 'tell' ? t.text : t.kind === 'add' ? t.name : null;
    if (text !== null && !text.trim()) return t.kind === 'task' ? 'Say what the task is.' : t.kind === 'tell' ? 'Write what to tell them.' : 'Give the new item a name.';
    const bad = text ? unknown(text, b) : [];
    if (bad.length) return `There’s no column called ${bad.map((n) => `{{${n}}}`).join(', ')}.`;
    if (t.kind === 'task' && !days(t.dueInDays)) return 'A task is due in 0 to 365 days.';
    if (t.kind === 'choose' && !of(b, t.field, 'status')?.options!.some((o) => o.id === t.option)) return 'Choose the column and what to set it to.';
    if (t.kind === 'choose' && of(b, t.field, 'status')!.options!.find((o) => o.id === t.option)!.manager) return 'That choice needs a manager to make it each time, so an automation can’t.';
    if (t.kind === 'choose' && w.kind === 'becomes' && t.field === w.field && t.option === w.option) return 'It’s already that, so there’s nothing to set.';
    if (t.kind === 'date' && (!of(b, t.field, 'date') || of(b, t.field, 'date')!.calc || !days(t.days))) return 'Choose the date to set, 0 to 365 days ahead.';
    if (t.kind === 'date' && w.kind === 'date' && t.field === w.field && t.days <= Math.max(0, w.days)) return 'That would set it off again straight away.';
    if (t.kind === 'add' && !boards.some((x) => x.board.id === t.boardId)) return 'Choose the board to add to.';
    // Anything it wrote outside the app would be there for everyone.
    if (isLocked(b.scope) && t.kind === 'task') return 'This app is private, and everyone can see tasks. Tell someone in the group instead.';
    if (isLocked(b.scope) && t.kind === 'add' && boards.find((x) => x.board.id === t.boardId)!.board.scope !== b.scope) return 'This app is private, so it can only add to its own boards.';
    if (t.kind === 'add' && (w.kind === 'added' || w.kind === 'every') && t.boardId === b.id) return 'Adding to the same board would never stop.';
  }
  return null;
}

/** A useful place to start, from the columns a board has. */
export function starters(b: WorkBoard): { when: When; then: Then[] }[] {
  const due = b.fields.find((f) => f.deadline), person = b.fields.find((f) => f.type === 'person'), first = b.fields.find((f) => f.type === 'status'), red = first?.options!.find((o) => o.tone === 'red' && !o.done);
  if (!person) return [];
  const who = { person: person.id };
  return [
    ...(due ? [{ when: { kind: 'date', field: due.id, days: 3 } as When, then: [{ id: newRecordId(), kind: 'tell', who, text: `{{name}} is due on {{${due.name}}}.` } as Then] }] : []),
    ...(first && red ? [{ when: { kind: 'becomes', field: first.id, option: red.id } as When, then: [{ id: newRecordId(), kind: 'task', who, title: `Sort out {{name}}`, dueInDays: 1 } as Then] }] : []),
  ];
}

// ------------------------------------------------------------------- running

/** Everything that matches right now. */
export function matching(w: When, b: WorkBoard, items: WorkItem[], today: string): { key: string; item: WorkItem }[] {
  // One an automation added doesn't count, or two boards could fill each other up.
  if (w.kind === 'added') return items.filter((i) => !i.auto).map((item) => ({ key: item.id, item }));
  if (w.kind === 'every') return [];
  if (w.kind === 'becomes') return items.filter((i) => i.values[w.field] === w.option).map((item) => ({ key: item.id, item }));
  // The date is part of the key, so moving it sets it off again when the new one comes round.
  return items.filter((i) => !isDone(b, i) && typeof i.values[w.field] === 'string' && Date.parse(String(i.values[w.field])) - w.days * DAY <= Date.parse(today)).map((item) => ({ key: `${item.id}:${item.values[w.field]}`, item }));
}
/** What a rule should ignore when it's switched on. A date still to come counts as new, even if its reminder day has passed. */
const already = (w: When, b: WorkBoard, items: WorkItem[], today: string) =>
  matching(w, b, items, today).filter(({ item }) => w.kind !== 'date' || w.days < 0 || String(item.values[w.field]) < today).map((m) => m.key);

const TABLES = () => [db.settings, db.workBoards, db.workItems, db.workComments, db.tasks, db.employees];
const loadAll = async (me: EmployeeProfile, people: EmployeeProfile[], today: string): Promise<Loaded[]> => {
  const items = await db.workItems.toArray();
  return workOut((await db.workBoards.toArray()).map(cleanBoard).filter((b): b is WorkBoard => !!b && canOpen(b.scope, me, people)).map((board) => ({ board, items: items.filter((i) => i.boardId === board.id && isOn(board.scope, i)).map((i) => cleanItem(i, board.fields)).filter((i): i is WorkItem => !!i) })), today);
};
const read = async () => cleanRules((await db.settings.get(RULES_KEY))?.value);
const write = (rules: BoardRule[]) => db.settings.put({ key: RULES_KEY, value: rules, updatedAt: new Date().toISOString() });
const day = (now: Date) => now.toLocaleDateString('sv-SE');
const inDays = (today: string, n: number) => new Date(Date.parse(today) + n * DAY).toISOString().slice(0, 10);

/** Saves a rule, switched off. Changing one switches it off too, so it's looked at again. */
export async function saveRule(r: BoardRule): Promise<void> {
  await db.transaction('rw', db.settings, async () => { const all = await read(); const next = { ...r, enabled: false, held: [], seen: [] }; await write(all.some((x) => x.id === r.id) ? all.map((x) => (x.id === r.id ? next : x)) : [...all, next]); });
}
export async function removeRule(id: string): Promise<void> {
  await db.transaction('rw', db.settings, async () => write((await read()).filter((r) => r.id !== id)));
}
export async function switchRule(me: EmployeeProfile, id: string, on: boolean, now = new Date()): Promise<void> {
  await db.transaction('rw', TABLES(), async () => {
    const all = await read(), r = all.find((x) => x.id === id);
    if (!r) throw new Error('That automation no longer exists.');
    if (!on) return void (await write(all.map((x) => (x.id === id ? { ...x, enabled: false, held: [] } : x))));
    const boards = await loadAll(me, await db.employees.toArray(), day(now)), here = boards.find((b) => b.board.id === r.boardId);
    if (!here) throw new Error('That board no longer exists, or you can’t open it.');
    const problem = ruleProblem(r, here.board, boards);
    if (problem) throw new Error(problem);
    await write(all.map((x) => (x.id === id ? { ...x, enabled: true, deviceId: automationDevice(), seen: x.when.kind === 'every' ? [lastDue(x.when, day(now))] : already(x.when, here.board, here.items, day(now)), held: [], goes: { day: '', n: {} } } : x)));
  });
}

/** Does everything a rule asks for one item. Call inside a transaction. */
async function act(r: BoardRule, me: EmployeeProfile, here: Loaded, boards: Loaded[], people: EmployeeProfile[], start: WorkItem, now: Date): Promise<string> {
  const { board } = here, today = day(now), said: string[] = [];
  let item = start;
  const person = (w: Who | undefined): EmployeeProfile | undefined => (!w ? people.find((p) => p.id === me.id) ?? me : findRef(people.filter((p) => p.status !== 'Dormant'), 'person' in w ? (item.values[w.person] as Ref | undefined) : w.staff));
  const put = async (field: Field, v: string) => { const raw = (await db.workItems.get(item.id))!; const values = { ...(raw.values ?? {}), [field.id]: v }; await db.workItems.put({ ...raw, values, updatedAt: now.toISOString() }); item = { ...item, values: { ...item.values, [field.id]: v } }; };
  for (const t of r.then) {
    if (t.kind === 'choose') {
      const f = of(board, t.field, 'status')!, o = f.options!.find((x) => x.id === t.option)!;
      if (item.values[f.id] !== o.id) { await put(f, o.id); said.push(`set ${f.name} to ${o.label}`); }
    } else if (t.kind === 'date') {
      const f = of(board, t.field, 'date')!, v = inDays(today, t.days);
      if (item.values[f.id] !== v) { await put(f, v); said.push(`set ${f.name}`); }
    } else if (t.kind === 'task') {
      const p = person(t.who), title = fill(t.title, board, item).slice(0, 200) || item.name;
      const task: BoardTask = { id: newRecordId(), projectId: TASK_TEAMS.includes((p?.department ?? '').toLowerCase()) ? p!.department.toLowerCase() : 'operations', title, assignee: p?.name ?? me.name, status: 'Backlog', startDate: today, dueDate: inDays(today, t.dueInDays), priority: 'Medium', progress: 0, dependencies: [], durationDays: Math.max(1, t.dueInDays) };
      await db.tasks.add(task);
      said.push(`added a task for ${task.assignee}${p ? '' : ', as nobody’s down for it'}`);
    } else if (t.kind === 'tell') {
      const p = person(t.who);
      if (!p?.id) { said.push('told nobody, as nobody’s down for it'); continue; }
      if (!canOpen(board.scope, p, people)) { said.push(`couldn’t tell ${p.name}, who can’t open this board`); continue; }
      await db.workComments.add({ id: newRecordId(), boardId: board.id, itemId: item.id, by: { id: 'automation', name: 'Biscuit CRM, automatically' }, text: fill(t.text, board, item).slice(0, 2000) || item.name, at: now.toISOString(), to: [await refTo('person', p.id)], ...marks(board.scope) });
      said.push(`told ${p.name}`);
    } else {
      const to = boards.find((x) => x.board.id === t.boardId)!.board, values: WorkItem['values'] = {};
      for (const f of to.fields) if (f.type === 'item') {
        // Linked to this item, or to the same thing this one is: a failed check on a van adds a repair for that van.
        const same = f.boardId === board.id ? { id: item.id, name: item.name } : board.fields.filter((x) => x.type === 'item' && x.boardId === f.boardId).map((x) => item.values[x.id] as Ref | undefined).find(Boolean);
        if (same) values[f.id] = same;
      }
      const made = await addItem(people.find((p) => p.id === me.id) ?? me, to.id, fill(t.name, board, item).slice(0, 200) || item.name, values, { unchecked: true });
      await db.workItems.update(made.id, { auto: true });
      said.push(`added “${made.name}” to ${to.name}`);
    }
  }
  return said.join(', ') || 'nothing needed changing';
}

const log = (r: BoardRule, at: string, text: string, bad = false): BoardRule => ({ ...r, log: [{ at, text, ...(bad ? { bad } : {}) }, ...r.log].slice(0, 30) });

/** One rule, in one transaction. `only` is for things that were held back and somebody has said yes to. */
async function runRule(me: EmployeeProfile, id: string, now: Date, only?: string[]): Promise<number> {
  return db.transaction('rw', TABLES(), async () => {
    const rules = await read(); let r = rules.find((x) => x.id === id);
    if (!r || !ruleRunsHere(r)) return 0;
    const save = (next: BoardRule) => write(rules.map((x) => (x.id === id ? next : x)));
    const people = await db.employees.toArray(), boards = await loadAll(me, people, day(now)), here = boards.find((b) => b.board.id === r!.boardId), at = now.toISOString(), today = day(now);
    // The board went, a colleague changed its columns, or somebody else signed in. Stop, and say why.
    const problem = here ? ruleProblem(r, here.board, boards) : 'The board has gone, or you can’t open it.';
    if (problem) { await save(log({ ...r, enabled: false, held: [] }, at, `Switched off: ${problem}`, true)); return 0; }
    if (r.when.kind === 'every') {
      // Closed for a month? One catch-up, not one for every week that was missed.
      const w = r.when, due = lastDue(w, today);
      if (r.seen.some((d) => d >= due)) return 0;
      const dead = here!.board.fields.find((f) => f.deadline && !f.calc), who = people.find((p) => p.id === me.id) ?? me;
      const made = await addItem(who, r.boardId, datedName(w.name, due), dead && w.dueIn !== undefined ? { [dead.id]: inDays(due, w.dueIn) } : {}, { unchecked: true });
      await db.workItems.update(made.id, { auto: true });
      const did = r.then.length ? `, ${await act(r, me, here!, boards, people, made, now)}` : '';
      await save(log({ ...r, seen: [due] }, at, `Added “${made.name}”${did}`));
      return 1;
    }
    const all = matching(r.when, here!.board, here!.items, today), seen = new Set(r.seen);
    const fresh = only ? all.filter((m) => only.includes(m.key)) : all.filter((m) => !seen.has(m.key));
    if (!fresh.length && !only && all.length === seen.size) return 0;
    r = { ...r, seen: all.map((m) => m.key), held: only ? [] : r.held.filter((k) => all.some((m) => m.key === k)) };
    if (!only && (fresh.length > SURGE || (fresh.length && r.held.length))) { await save({ ...r, held: [...r.held, ...fresh.map((m) => m.key)] }); return 0; }
    const goes = r.goes.day === today ? { ...r.goes.n } : {};
    let done = 0;
    if (!only && Object.values(goes).reduce((a, n) => a + n, 0) + fresh.length > RULE_DAY) {
      await save(log({ ...r, enabled: false, held: [] }, at, `Switched off: it would have gone more than ${RULE_DAY} times today. Check whether two automations are setting each other off.`, true));
      return 0;
    }
    for (const { item } of fresh) {
      goes[item.id] = (goes[item.id] ?? 0) + 1;
      if (goes[item.id] > PER_DAY) { if (goes[item.id] === PER_DAY + 1) r = log(r, at, `${item.name}: stopped for today after ${PER_DAY} goes. Check whether two automations are setting each other off.`, true); continue; }
      r = log(r, at, `${item.name}: ${await act(r, me, here!, boards, people, item, now)}`);
      done++;
    }
    await save({ ...r, goes: { day: today, n: goes } });
    return done;
  });
}

/** Do what was held back, or leave it out. */
export async function settleRule(me: EmployeeProfile, id: string, go: boolean, now = new Date()): Promise<void> {
  const r = (await read()).find((x) => x.id === id);
  if (!r) return;
  if (go) await runRule(me, id, now, r.held);
  else await db.transaction('rw', db.settings, async () => write((await read()).map((x) => (x.id === id ? { ...x, held: [] } : x))));
}

let busy = false;
/** One pass over every rule. One that fails is switched off with the reason, and the others carry on. */
export async function runBoardRules(me: EmployeeProfile, now = new Date()): Promise<number> {
  if (busy || !workspaceIsCurrent()) return 0;
  busy = true;
  await knowGroups().catch(() => {});
  let n = 0;
  try {
    for (const { id } of (await read()).filter(ruleRunsHere)) {
      try { n += await runRule(me, id, now); } catch (e: any) {
        await db.transaction('rw', db.settings, async () => write((await read()).map((x) => (x.id === id ? log({ ...x, enabled: false }, now.toISOString(), `Switched off: ${String(e?.message || e).slice(0, 200)}`, true) : x))));
      }
    }
  } finally { busy = false; }
  return n;
}
/** Every minute while Biscuit is open. */
export function startBoardRules(me: EmployeeProfile, everyMs = 60_000): () => void {
  const run = () => { runBoardRules(me).catch(() => {}); };
  const first = setTimeout(run, 12_000), timer = setInterval(run, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
