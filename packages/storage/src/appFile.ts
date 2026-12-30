// packages/storage/src/appFile.ts
//
// An app as a file somebody else can open: its boards, columns, links between
// them, sums, rules, forms, front page and automations. Never what's on the
// boards, and never the name of a customer or a colleague.
//
// A file can come from anyone, so nothing in it is trusted. Everything's rebuilt
// from the parts that pass the same checks as a colleague's records, with new
// IDs, and anything that points outside the file is left out. It's data: there's
// nothing in it that runs.

import { BoardRule, newRule, ruleProblem, Then, When } from './boardRules';
import { sumsProblem, workOut } from './boardSums';
import { cleanApp, FrontTile, MAX_APP_BOARDS, showTile, WorkApp } from './ownApps';
import { cleanTeamForm, formProblem, TeamForm } from './teamForms';
import type { BoardScope } from './whiteboard';
import { cleanBoard, fieldsProblem, WorkBoard } from './workBoards';

export const APP_FORMAT = 'biscuit-app', APP_VERSION = 1, MAX_APP_FILE = 1_000_000;
const MAX_FORMS = 30, MAX_RULES = 50;

/** The only places an ID can be. Anywhere else, the same letters are a coincidence. */
const IDS = new Set(['id', 'boardId', 'board', 'boards', 'field', 'option', 'is', 'link', 'of', 'a', 'b', 'by', 'sum', 'yes', 'no', 'person']);
/** The same thing with its IDs swapped. An ID that isn't one of the app's is left as it is. */
function swap(x: unknown, to: (id: string) => string | undefined, key = '', depth = 0): unknown {
  if (depth > 12) return undefined;
  if (typeof x === 'string') return IDS.has(key) ? to(x) ?? x : x;
  // A list of boards is IDs, or whole boards.
  if (Array.isArray(x)) return x.map((y) => swap(y, to, key, depth + 1));
  if (!x || typeof x !== 'object') return x;
  // What columns insist on is kept by the column's ID.
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [key === 'checks' ? to(k) ?? k : k, swap(v, to, k, depth + 1)]));
}

// ------------------------------------------------------------------ saving one

export interface AppFile { format: string; version: number; app: unknown; boards: unknown[]; forms: unknown[]; rules: unknown[] }
/** `boards` are the app's, as they're saved. `left` says what couldn't go in the file. */
export function packApp(app: WorkApp, boards: WorkBoard[], forms: TeamForm[], rules: BoardRule[]): { file: AppFile; left: string[] } {
  const inside = new Set(boards.map((b) => b.id)), left: string[] = [], ids = new Map<string, string>(), id = (x: string) => { if (!ids.has(x)) ids.set(x, `i${ids.size + 1}`); };
  const plain = boards.map((b) => {
    const fields = b.fields.filter((f) => { if (f.calc) return false; const out = f.type === 'item' && !inside.has(f.boardId!); if (out) left.push(`${b.name}: ${f.name}, because it points at a board that isn’t in this app`); return !out; });
    const sums = (b.sums ?? []).filter((s) => { const out = s.kind === 'linked' && !inside.has(s.board); if (out) left.push(`${b.name}: ${s.name}, because it uses a board that isn’t in this app`); return !out; });
    id(b.id); for (const f of fields) { id(f.id); f.options?.forEach((o) => id(o.id)); } sums.forEach((s) => id(s.id));
    return { id: b.id, name: b.name, about: b.about, fields, sums, checks: Object.fromEntries(Object.entries(b.checks ?? {}).filter(([k]) => fields.some((f) => f.id === k))) };
  });
  const mine = forms.filter((f) => inside.has(f.boardId)).map((f) => {
    id(f.id); f.steps.forEach((s) => id(s.id));
    // A named person means nothing to somebody else, and isn't theirs to know.
    const steps = f.steps.map((s) => { if (s.who.kind === 'person') { left.push(`${f.name}: who agrees it. It’s set to their manager`); return { ...s, who: { kind: 'manager' } }; } return s; });
    return { id: f.id, boardId: f.boardId, name: f.name, about: f.about, questions: f.questions, title: f.title, steps, outcome: f.outcome };
  });
  const auto = rules.filter((r) => inside.has(r.boardId)).map((r) => {
    r.then.forEach((t) => id(t.id));
    const person = boards.find((b) => b.id === r.boardId)!.fields.find((f) => f.type === 'person');
    const then = r.then.flatMap((t): unknown[] => {
      if (t.kind === 'add' && !inside.has(t.boardId)) { left.push('An automation’s step that adds to a board that isn’t in this app'); return []; }
      if ((t.kind === 'tell' || t.kind === 'task') && t.who && 'staff' in t.who) { left.push('Who an automation is for, where it was somebody by name'); const { who: _w, ...rest } = t; return person ? [{ ...rest, who: { person: person.id } }] : t.kind === 'task' ? [rest] : []; }
      return [t];
    });
    return { boardId: r.boardId, when: r.when, then };
  });
  app.front.forEach((t) => id(t.id));
  const front = app.front.filter((t) => { const b = (t.figure ?? t.chart)?.boardId; return !b || inside.has(b); });
  const to = (x: string) => ids.get(x);
  return { file: { format: APP_FORMAT, version: APP_VERSION, ...(swap({ app: { name: app.name, about: app.about, icon: app.icon, boards: app.boards.filter((b) => inside.has(b)), front }, boards: plain, forms: mine, rules: auto }, to) as Omit<AppFile, 'format' | 'version'>) }, left: [...new Set(left)] };
}

// ----------------------------------------------------------------- opening one

export interface Opened { app: { name: string; about?: string; icon: WorkApp['icon']; front: FrontTile[] }; boards: WorkBoard[]; forms: TeamForm[]; rules: BoardRule[]; /** What was in it that couldn't be used. */ left: string[] }
const list = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);
/** What each part of an automation is made of. Nothing else in the file gets in. */
const WHEN: Record<When['kind'], string[]> = { added: [], becomes: ['field', 'option'], date: ['field', 'days'], every: ['unit', 'on', 'name', 'dueIn'] };
const THEN: Record<Then['kind'], string[]> = { task: ['title', 'who', 'dueInDays'], tell: ['text', 'who'], choose: ['field', 'option'], date: ['field', 'days'], add: ['boardId', 'name'] };
const CHECK = ['must', 'when', 'min', 'max', 'once'];
const pick = (x: any, keys: string[]) => Object.fromEntries(keys.filter((k) => x[k] !== undefined).map((k) => [k, typeof x[k] === 'string' ? x[k].slice(0, 500) : x[k]]));
const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max);

/** Reads a file, or says why it can't be. Nothing's saved. */
export function openApp(text: string, newId: () => string): Opened {
  if (text.length > MAX_APP_FILE) throw new Error('That file is too big to be an app.');
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error('That isn’t an app from Biscuit CRM.'); }
  if (!raw || typeof raw !== 'object' || raw.format !== APP_FORMAT || !raw.app || typeof raw.app !== 'object') throw new Error('That isn’t an app from Biscuit CRM.');
  if (!Number.isInteger(raw.version) || raw.version > APP_VERSION) throw new Error('That app was made with a newer version of Biscuit CRM. Reload Biscuit CRM to get the latest, then try again.');
  // Every ID in the file is replaced, so it can't point at, or write over, anything that's here already.
  const ids = new Map<string, string>(), to = (x: string) => { if (!/^i\d{1,6}$/.test(x)) return undefined; if (!ids.has(x)) ids.set(x, newId()); return ids.get(x); };
  const ours = (x: any) => !!x && typeof x === 'object' && typeof x.id === 'string' && /^i\d{1,6}$/.test(x.id), left: string[] = [], at = new Date().toISOString();
  const stamp = { scope: 'company' as BoardScope, createdAt: at, updatedAt: at, updatedBy: '' }, damaged = (why: string) => new Error(`That app is damaged. ${why}`);

  let boards = list(raw.boards, MAX_APP_BOARDS).filter(ours).map((b): WorkBoard => {
    const fields = list(b.fields, 100).filter(ours).map((f) => ({ ...f, options: list(f.options, 100).filter(ours) })), sums = list(b.sums, 100).filter(ours);
    const { id, name, about } = b, checks = Object.fromEntries(Object.entries(b.checks && typeof b.checks === 'object' ? b.checks : {}).filter(([, v]) => v && typeof v === 'object').map(([k, v]) => [k, pick(v, CHECK)])), c = cleanBoard({ ...(swap({ id, name, about, fields, sums, checks }, to) as object), ...stamp });
    if (!c) throw damaged('One of its boards can’t be read.');
    const lost = fields.length - c.fields.length + sums.length - (c.sums?.length ?? 0);
    if (lost) left.push(`${c.name}: ${lost} ${lost === 1 ? 'column' : 'columns'} this version of Biscuit CRM doesn’t know`);
    return c;
  });
  if (!boards.length) throw damaged('There are no boards in it.');
  if (new Set(boards.map((b) => b.id)).size < boards.length) throw damaged('Two of its boards are mixed up.');
  boards = boards.map((b) => ({ ...b, fields: b.fields.filter((f) => { const lost = f.type === 'item' && !boards.some((x) => x.id === f.boardId); if (lost) left.push(`${b.name}: ${f.name}, because the board it points at isn’t in the file`); return !lost; }) }));
  for (const b of boards) { const wrong = fieldsProblem(b.name, b.fields); if (wrong) throw damaged(`${b.name}: ${wrong}`); }
  // Sums are tried on empty boards, and any that can't work are left out.
  const tried = workOut(boards.map((board) => ({ board, items: [] })), at.slice(0, 10));
  boards = boards.map((b, n) => {
    const works = new Set(tried[n].board.fields.filter((f) => f.calc && !f.broken).map((f) => f.id)), { sums, ...rest } = b, keep = (sums ?? []).filter((x) => { if (!works.has(x.id)) left.push(`${b.name}: ${x.name}, because it can’t be worked out`); return works.has(x.id); });
    const next = keep.length ? { ...rest, sums: keep } : rest, wrong = sumsProblem(next, tried);
    if (wrong) throw damaged(`${b.name}: ${wrong}`);
    return next;
  });
  const loaded = workOut(boards.map((board) => ({ board, items: [] })), at.slice(0, 10)), on = (id: unknown) => loaded.find((b) => b.board.id === id)?.board;

  const forms = list(raw.forms, MAX_FORMS).filter(ours).flatMap((x): TeamForm[] => {
    // Nobody in the file is anybody here, whatever it says.
    const steps = Array.isArray(x.steps) ? x.steps.map((s: any) => (s?.who?.kind === 'person' ? { ...s, who: { kind: 'manager' } } : s)) : x.steps;
    const f = cleanTeamForm({ ...(swap({ id: x.id, boardId: x.boardId, name: x.name, about: x.about, questions: x.questions, title: x.title, steps, outcome: x.outcome }, to) as object), scope: 'company', updatedAt: at, updatedBy: '' }), b = f && boards.find((y) => y.id === f.boardId);
    if (f && b && !formProblem(f, b)) return [f];
    left.push(`The form ${str(x.name, 80) || 'with no name'}`);
    return [];
  });

  const rules = list(raw.rules, MAX_RULES).flatMap((x): BoardRule[] => {
    const r: any = swap({ boardId: x?.boardId, when: x?.when, then: x?.then }, to), b = on(r.boardId);
    try {
      if (!b || !Object.hasOwn(WHEN, r.when?.kind)) throw 0;
      const then = list(r.then, 20).map((t): Then => { if (!Object.hasOwn(THEN, t?.kind)) throw 0; const step = { id: newId(), kind: t.kind, ...pick(t, THEN[t.kind as Then['kind']]) } as any; if (step.who) step.who = { person: String(step.who.person ?? '') }; return step; });
      const rule = newRule(b.id, { kind: r.when.kind, ...pick(r.when, WHEN[r.when.kind as When['kind']]) } as When, then);
      if (ruleProblem(rule, b, loaded)) throw 0;
      return [rule];
    } catch { left.push('An automation that isn’t finished'); return []; }
  });

  const app = cleanApp({ ...(swap({ name: raw.app.name, about: raw.app.about, icon: raw.app.icon, front: raw.app.front, boards: raw.app.boards }, to) as object), id: newId(), ...stamp })!;
  // In the order their tabs were, with any the app forgot at the end.
  const order = (b: WorkBoard) => { const n = app.boards.indexOf(b.id); return n < 0 ? 99 : n; };
  return { app: { name: app.name, about: app.about, icon: app.icon, front: app.front.filter((t) => showTile(t, loaded, at.slice(0, 10))) }, boards: [...boards].sort((a, b) => order(a) - order(b)), forms, rules, left: [...new Set(left)] };
}
