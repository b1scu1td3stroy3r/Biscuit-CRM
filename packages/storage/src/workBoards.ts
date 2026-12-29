// packages/storage/src/workBoards.ts
//
// Boards people design themselves: a list of anything (vehicles, vacancies,
// bugs, building sites), with whatever columns that work needs. Rules only;
// workBoardStore.ts saves. Not the whiteboard, which is a drawing canvas.
//
// Boards and items can arrive from a colleague's computer, so cleanBoard and
// cleanItem check the shape of everything before a screen uses it.

import { locale } from './country';
import { isLinkType, LinkType, withLinks } from './boardLinks';
import { cleanPics, Pic, sayPics } from './boardPics';
import { addsUp, Checks, cleanChecks, cleanSums, sayDays, Sum } from './boardSums';
import type { BoardScope } from './whiteboard';
import { validDate } from './leave';
import { home, homeUnit } from './homeCurrency';

export type FieldType = 'status' | 'text' | 'notes' | 'number' | 'money' | 'hours' | 'percent' | 'date' | 'person' | 'customer' | 'tick' | 'link' | 'item' | LinkType | 'photo';
export const FIELD_LABEL: Record<FieldType, string> = {
  status: 'Choices (status, stage, type)', text: 'Short text', notes: 'Notes', number: 'Number', money: `Money (${homeUnit()})`, hours: 'Hours of work', percent: 'Percentage done',
  date: 'Date', person: 'Person on your team', customer: 'Customer', tick: 'Tick box', link: 'Web link', item: 'Item on another board', job: 'Job', supplier: 'Supplier', stock: 'Something in stock', photo: 'Photos',
};
export const FIELD_TYPES = Object.keys(FIELD_LABEL) as FieldType[];

export type Tone = 'grey' | 'blue' | 'amber' | 'green' | 'red' | 'purple';
export const TONES: Tone[] = ['grey', 'blue', 'amber', 'green', 'red', 'purple'];

export interface Option { id: string; label: string; tone: Tone; /** Items with this choice are finished. */ done?: boolean; /** Only someone who manages people can choose it. */ manager?: boolean }
export interface Field {
  id: string;
  name: string;
  type: FieldType;
  options?: Option[];
  /** The date an item has to be finished by. One per board. */
  deadline?: boolean;
  /** For 'item': the board it points at. */
  boardId?: string;
  /** Worked out, not typed (boardSums.ts). Only on boards that have been loaded to show: it's never saved here. */
  calc?: Sum;
  /** Why it can't be worked out. */
  broken?: string;
}

/** A person, customer or item: found by an ID every computer shares, with the name as it was in case they've gone. */
export interface Ref { id: string; name: string }
export type Value = string | number | boolean | Ref | Pic[];

export interface WorkBoard {
  id: string;
  name: string;
  about?: string;
  /** The app it was made with (boardApps.ts), so its boards are listed together. */
  app?: string;
  /** Who it's for: the same groups as the whiteboard. 'personal:' boards never leave this computer. */
  scope: BoardScope;
  fields: Field[];
  /** Columns that work something out, and what the others insist on. Beside `fields`, where older versions leave them alone. */
  sums?: Sum[];
  checks?: Checks;
  /** Columns kept beside the others when it's saved (boardLinks.ts). Once it's been read, only kinds a newer version added. */
  links?: unknown[];
  createdById?: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WorkItem {
  id: string;
  boardId: string;
  name: string;
  values: Record<string, Value>;
  /** On a personal board, so it isn't shared. */
  personal?: boolean;
  /** In a private app: who it's locked for (privateApps.ts). */
  locked?: string;
  /** Added by an automation (boardRules.ts). */
  auto?: boolean;
  /** The form it was sent on, and who by (teamForms.ts). */
  form?: Ref;
  sentBy?: Ref;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export const MAX_FIELDS = 30;
export const MAX_OPTIONS = 20;
export const MAX_ITEMS = 5000;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').slice(0, max);
/** IDs are used as object keys, so the names of built-in object parts are refused. */
const goodId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype);
const isRef = (v: unknown): v is Ref => !!v && typeof v === 'object' && typeof (v as Ref).id === 'string' && typeof (v as Ref).name === 'string';

export function safeLink(v: string): string | null {
  const s = v.trim();
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(s) ? s : `https://${s}`);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

/** A value of the right kind for its column, or undefined. Used on what's typed and on what arrives. */
export function cleanValue(f: Field, v: unknown): Value | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  switch (f.type) {
    case 'status': return typeof v === 'string' && f.options?.some((o) => o.id === v) ? v : undefined;
    case 'text': return str(v, 200) || undefined;
    case 'notes': return str(v, 5000) || undefined;
    case 'link': return typeof v === 'string' ? safeLink(v)?.slice(0, 500) : undefined;
    case 'date': return typeof v === 'string' && validDate(v) ? v : undefined;
    case 'tick': return v === true ? true : undefined;
    case 'photo': return cleanPics(v);
    case 'person': case 'customer': case 'item': case 'job': case 'supplier': case 'stock': return isRef(v) && v.id ? { id: v.id.slice(0, 80), name: v.name.slice(0, 200) } : undefined;
    default: {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[£,%\s]/g, '')) : NaN;
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) return undefined;
      if (f.type === 'percent') return Math.min(100, Math.max(0, Math.round(n)));
      if (f.type === 'hours') return Math.min(100000, Math.max(0, Math.round(n * 100) / 100));
      return f.type === 'money' ? Math.round(n * 100) / 100 : n;
    }
  }
}

function cleanField(x: any): Field | null {
  if (!x || typeof x !== 'object' || x.calc || !goodId(x.id) || !FIELD_TYPES.includes(x.type)) return null;
  const f: Field = { id: x.id, name: str(x.name, 60) || 'Untitled', type: x.type };
  if (f.type === 'status') {
    const seen = new Set<string>();
    f.options = (Array.isArray(x.options) ? x.options : []).filter((o: any) => o && goodId(o.id) && !seen.has(o.id) && !!seen.add(o.id)).slice(0, MAX_OPTIONS)
      .map((o: any): Option => ({ id: o.id, label: str(o.label, 40) || 'Untitled', tone: TONES.includes(o.tone) ? o.tone : 'grey', ...(o.done === true ? { done: true } : {}), ...(o.manager === true ? { manager: true } : {}) }));
  }
  if (f.type === 'date' && x.deadline === true) f.deadline = true;
  if (f.type === 'item' && goodId(x.boardId)) f.boardId = x.boardId;
  return f;
}

/** Columns with a known type and an ID of their own, and at most one deadline. */
export function cleanFields(raw: unknown): Field[] {
  const seen = new Set<string>();
  let deadline = false;
  const out: Field[] = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const f = cleanField(x);
    if (!f || seen.has(f.id) || out.length >= MAX_FIELDS) continue;
    seen.add(f.id);
    if (f.deadline && deadline) delete f.deadline;
    deadline ||= !!f.deadline;
    out.push(f);
  }
  return out;
}

export function cleanBoard(x: any): WorkBoard | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || typeof x.scope !== 'string') return null;
  const put = withLinks(cleanFields(x.fields), x.links, MAX_FIELDS), fields = put.fields, sums = cleanSums(x.sums, fields), checks = cleanChecks({ ...(x.checks && typeof x.checks === 'object' ? x.checks : {}), ...put.checks }, fields), { sums: _s, checks: _c, links: _l, ...rest } = x;
  return { ...rest, name: str(x.name, 80) || 'Untitled board', about: str(x.about, 300) || undefined, app: str(x.app, 80) || undefined, fields, ...(put.left.length ? { links: put.left } : {}), ...(sums.length ? { sums } : {}), ...(Object.keys(checks).length ? { checks } : {}), createdAt: str(x.createdAt, 40), updatedAt: str(x.updatedAt, 40), updatedBy: str(x.updatedBy, 200) };
}

export function cleanItem(x: any, fields: Field[]): WorkItem | null {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string') return null;
  const raw = x.values && typeof x.values === 'object' ? x.values : {};
  const values: Record<string, Value> = {};
  for (const f of fields) {
    const v = Object.hasOwn(raw, f.id) ? cleanValue(f, raw[f.id]) : undefined;
    if (v !== undefined) values[f.id] = v;
  }
  const ref = (v: unknown) => (isRef(v) && v.id ? { id: v.id.slice(0, 80), name: v.name.slice(0, 200) } : undefined);
  return { ...x, form: ref(x.form), sentBy: ref(x.sentBy), name: str(x.name, 200) || 'Untitled', values, createdBy: str(x.createdBy, 200) || undefined, createdAt: str(x.createdAt, 40), updatedAt: str(x.updatedAt, 40) };
}

// ------------------------------------------------------------- what it means

export const optionOf = (f: Field | undefined, i: Pick<WorkItem, 'values'>): Option | undefined => f?.options?.find((o) => o.id === i.values[f.id]);
export const statusFields = (b: Pick<WorkBoard, 'fields'>) => b.fields.filter((f) => f.type === 'status');
export const deadlineField = (b: Pick<WorkBoard, 'fields'>) => b.fields.find((f) => f.deadline);
/** Finished if any of its choices says so. */
export const isDone = (b: Pick<WorkBoard, 'fields'>, i: Pick<WorkItem, 'values'>) => statusFields(b).some((f) => optionOf(f, i)?.done);
export const dueOn = (b: Pick<WorkBoard, 'fields'>, i: Pick<WorkItem, 'values'>): string | undefined => { const f = deadlineField(b); return f ? (i.values[f.id] as string | undefined) : undefined; };
export const isLate = (b: Pick<WorkBoard, 'fields'>, i: Pick<WorkItem, 'values'>, today: string) => { const d = dueOn(b, i); return !!d && d < today && !isDone(b, i); };

const nf = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 2 });
const uk = (d: string) => d.split('-').reverse().join('/');
/** A value as people read it, on cards and in searches. */
export function showValue(f: Field, v: Value | undefined): string {
  if (v === undefined) return '';
  if (isRef(v)) return v.name;
  if (Array.isArray(v)) return sayPics(v.length);
  if (f.calc?.kind === 'days') return sayDays(Number(v), f.calc.way);
  switch (f.type) {
    case 'status': return f.options?.find((o) => o.id === v)?.label ?? '';
    case 'money': return Number(v).toLocaleString(locale(), { style: 'currency', currency: home() });
    case 'hours': return `${nf(Number(v))} h`;
    case 'percent': return `${v}%`;
    case 'number': return nf(Number(v));
    case 'date': return uk(String(v));
    case 'tick': return 'Yes';
    default: return String(v);
  }
}

export interface Look { search?: string; personId?: string; open?: boolean; sort?: { field: string; down: boolean } }

/** The items to show, in order. Blank values always go last. */
export function arrange(b: WorkBoard, items: WorkItem[], look: Look): WorkItem[] {
  const q = (look.search || '').trim().toLowerCase();
  const people = b.fields.filter((f) => f.type === 'person');
  const rows = items.filter((i) => (!look.open || !isDone(b, i))
    && (!look.personId || people.some((f) => (i.values[f.id] as Ref | undefined)?.id === look.personId))
    && (!q || [i.name, ...b.fields.map((f) => showValue(f, i.values[f.id]))].some((t) => t.toLowerCase().includes(q))));
  const f = b.fields.find((x) => x.id === look.sort?.field);
  const key = (i: WorkItem): string | number | undefined => {
    if (!f) return i.name.toLowerCase();
    const v = i.values[f.id];
    if (v === undefined) return undefined;
    if (f.type === 'status') return f.options!.findIndex((o) => o.id === v);
    return typeof v === 'number' ? v : f.type === 'date' ? String(v) : showValue(f, v).toLowerCase();
  };
  if (!look.sort) return rows.sort((a, z) => a.createdAt.localeCompare(z.createdAt) || a.id.localeCompare(z.id));
  const way = look.sort.down ? -1 : 1;
  return rows.sort((a, z) => {
    const x = key(a), y = key(z);
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined);
    return way * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
  });
}

/** What goes under each column: totals, or how far along it is on average. */
export function totals(b: Pick<WorkBoard, 'fields'>, items: WorkItem[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of b.fields) {
    if (!['number', 'money', 'hours', 'percent'].includes(f.type) || !addsUp(f)) continue;
    const ns = items.map((i) => i.values[f.id]).filter((v): v is number => typeof v === 'number');
    if (!ns.length) continue;
    const sum = ns.reduce((a, n) => a + n, 0);
    out[f.id] = f.type === 'percent' ? `${Math.round(sum / items.length)}% on average` : showValue(f, Math.round(sum * 100) / 100);
  }
  return out;
}

export interface BoardSummary { items: number; done: number; late: number; dueSoon: number }
export function summarise(b: WorkBoard, items: WorkItem[], today: string): BoardSummary {
  const week = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const s = { items: items.length, done: 0, late: 0, dueSoon: 0 };
  for (const i of items) {
    const d = dueOn(b, i);
    if (isDone(b, i)) s.done++;
    else if (d && d < today) s.late++;
    else if (d && d <= week) s.dueSoon++;
  }
  return s;
}

export type When = 'late' | 'week' | 'later' | 'none' | 'done';
export const WHEN_LABEL: Record<When, string> = { late: 'Late', week: 'In the next 7 days', later: 'Later', none: 'No date', done: 'Finished' };
/** Items by when they're due, soonest first. */
export function byDate(b: WorkBoard, items: WorkItem[], fieldId: string, today: string): { when: When; items: WorkItem[] }[] {
  const week = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const groups: Record<When, WorkItem[]> = { late: [], week: [], later: [], none: [], done: [] };
  for (const i of items) {
    const d = i.values[fieldId] as string | undefined;
    groups[isDone(b, i) ? 'done' : !d ? 'none' : d < today ? 'late' : d <= week ? 'week' : 'later'].push(i);
  }
  const at = (i: WorkItem) => String(i.values[fieldId] ?? '');
  return (Object.keys(groups) as When[]).filter((w) => groups[w].length).map((when) => ({ when, items: groups[when].sort((a, z) => at(a).localeCompare(at(z)) || a.name.localeCompare(z.name)) }));
}

export function toRows(b: WorkBoard, items: WorkItem[]): unknown[][] {
  // Plain numbers and dates, so a spreadsheet can use them.
  const cell = (f: Field, v: Value | undefined) => (typeof v === 'number' || f.type === 'date' ? v ?? '' : showValue(f, v));
  return [['Name', ...b.fields.map((f) => f.name)], ...items.map((i) => [i.name, ...b.fields.map((f) => cell(f, i.values[f.id]))])];
}

export function fieldsProblem(name: string, fields: Field[]): string | null {
  if (!name.trim()) return 'Give the board a name.';
  if (fields.some((f) => !f.name.trim())) return 'Give every column a name.';
  const names = fields.map((f) => f.name.trim().toLowerCase());
  if (new Set(names).size < names.length) return 'Two columns have the same name.';
  if (fields.some((f) => f.type === 'status' && !f.options?.length)) return 'Add at least one choice to each column of choices.';
  if (fields.some((f) => f.options?.some((o) => !o.label.trim()))) return 'Give every choice a name.';
  if (fields.some((f) => f.type === 'item' && !f.boardId)) return 'Say which board an “Item on another board” column points at.';
  return null;
}

// ----------------------------------------------------------------- templates

export type Draft = [name: string, type: FieldType, extra?: string[] | 'deadline' | `>${string}`];
export interface Template { id: string; name: string; about: string; columns: Draft[] }

// Choices are "Label:tone", with ! in front of the tone if it means finished.
export const TEMPLATES: Template[] = [
  { id: 'blank', name: 'Blank board', about: 'A name and a status. Add the rest yourself.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Done:!green']]] },
  { id: 'projects', name: 'Projects', about: 'What you’re delivering, for whom, and how it’s going.', columns: [['Status', 'status', ['Planned:grey', 'On track:blue', 'At risk:amber', 'Stuck:red', 'Finished:!green']], ['Customer', 'customer'], ['Manager', 'person'], ['Starts', 'date'], ['Finish by', 'date', 'deadline'], ['Hours of work', 'hours'], ['Budget', 'money'], ['Progress', 'percent']] },
  { id: 'construction', name: 'Building sites', about: 'Each site with its budget, contractors and inspections.', columns: [['Stage', 'status', ['Pricing:grey', 'On site:blue', 'Waiting:amber', 'Snagging:purple', 'Handed over:!green']], ['Customer', 'customer'], ['Site address', 'text'], ['Project manager', 'person'], ['Contractors', 'text'], ['Budget', 'money'], ['Starts', 'date'], ['Next inspection', 'date'], ['Finish by', 'date', 'deadline'], ['Progress', 'percent'], ['Materials needed', 'notes'], ['Customer has approved', 'tick']] },
  { id: 'vehicles', name: 'Vehicles', about: 'MOTs, services, drivers and repairs.', columns: [['Status', 'status', ['On the road:green', 'In for work:amber', 'Off the road:red', 'Sold:!grey']], ['Registration', 'text'], ['Driver', 'person'], ['MOT due', 'date', 'deadline'], ['Service due', 'date'], ['Insurance renews', 'date'], ['Mileage', 'number'], ['Repairs this year', 'money'], ['Notes', 'notes']] },
  { id: 'recruitment', name: 'Recruitment', about: 'Applicants, from CV to start date.', columns: [['Stage', 'status', ['Applied:grey', 'Phone call:blue', 'Interview:purple', 'Offer:amber', 'Hired:!green', 'Not this time:!red']], ['Role', 'text'], ['Who’s dealing with it', 'person'], ['Interview', 'date'], ['Email', 'text'], ['Phone', 'text'], ['Notes', 'notes']] },
  { id: 'onboarding', name: 'New customers', about: 'Everything between “yes” and up and running.', columns: [['Stage', 'status', ['Welcome:grey', 'Setting up:blue', 'Waiting for them:amber', 'Live:!green']], ['Customer', 'customer'], ['Owner', 'person'], ['Live by', 'date', 'deadline'], ['Contract signed', 'tick'], ['Notes', 'notes']] },
  { id: 'marketing', name: 'Content plan', about: 'Posts, emails and events, with dates.', columns: [['Status', 'status', ['Idea:grey', 'Writing:blue', 'Checking:amber', 'Published:!green']], ['Where', 'status', ['Website:blue', 'Email:purple', 'Social:amber', 'Print:grey', 'Event:green']], ['Who', 'person'], ['Goes out', 'date', 'deadline'], ['Cost', 'money'], ['Link', 'link']] },
  { id: 'cases', name: 'Cases and matters', about: 'Legal, claims or casework, with key dates.', columns: [['Stage', 'status', ['Opened:grey', 'Working on it:blue', 'With the other side:amber', 'Closed:!green']], ['Client', 'customer'], ['Reference', 'text'], ['Handler', 'person'], ['Next date', 'date', 'deadline'], ['Value', 'money'], ['Notes', 'notes']] },
  { id: 'software', name: 'Software: features and sprints', about: 'A backlog, sprints and releases.', columns: [['Status', 'status', ['Backlog:grey', 'Ready:purple', 'In progress:blue', 'In review:amber', 'Released:!green']], ['Type', 'status', ['Feature:blue', 'Improvement:purple', 'Chore:grey']], ['Sprint', 'text'], ['Release', 'text'], ['Developer', 'person'], ['Points', 'number'], ['Hours of work', 'hours'], ['Starts', 'date'], ['Due', 'date', 'deadline'], ['Link', 'link']] },
  { id: 'bugs', name: 'Bug tracker', about: 'What’s broken, how badly, and who’s on it.', columns: [['Status', 'status', ['New:grey', 'Confirmed:purple', 'Fixing:blue', 'Fixed:!green', 'Won’t fix:!grey']], ['How bad', 'status', ['Critical:red', 'High:amber', 'Normal:blue', 'Low:grey']], ['Reported by', 'customer'], ['Developer', 'person'], ['Fix by', 'date', 'deadline'], ['Hours of work', 'hours'], ['Steps to see it', 'notes']] },
];

export const fromTemplate = (t: Template, newId: () => string): Field[] => fromColumns(t.columns, newId);

/** `boardFor` turns `>key` into the ID of another board made at the same time. */
export function fromColumns(columns: Draft[], newId: () => string, boardFor: (key: string) => string | undefined = () => undefined): Field[] {
  return columns.map(([name, type, extra]) => ({
    id: newId(), name, type,
    ...(Array.isArray(extra) ? { options: extra.map((o) => { const at = o.lastIndexOf(':'); const tone = o.slice(at + 1); return { id: newId(), label: o.slice(0, at), tone: tone.replace(/[!^]/, '') as Tone, ...(tone.startsWith('!') ? { done: true } : {}), ...(tone.startsWith('^') ? { manager: true } : {}) }; }) } : {}),
    ...(extra === 'deadline' ? { deadline: true } : {}),
    ...(typeof extra === 'string' && extra.startsWith('>') ? { boardId: boardFor(extra.slice(1)) } : {}),
  }));
}
