// packages/storage/src/ownFields.ts
//
// A business's own fields on customers, jobs, stock and suppliers. The fields
// are saved with the business set-up, so team sync shares them. What's typed in
// is on each record, in `customFields`, under the field's ID. Rules only; saving
// is in ownFieldStore.ts.

import { locale, monthFirst } from './country';
import { safeLink } from './workBoards';
import { homeSign, homeUnit } from './homeCurrency';

export type OwnOn = 'customer' | 'job' | 'stock' | 'supplier';
export type OwnType = 'text' | 'notes' | 'number' | 'money' | 'date' | 'tick' | 'choice' | 'link';
export interface OwnField {
  id: string;
  on: OwnOn;
  label: string;
  type: OwnType;
  /** Choices keep their ID, so renaming one doesn't change anyone's record. */
  options?: { id: string; label: string }[];
  /** Jobs only: has to be filled in before a job is finished. */
  must?: boolean;
  /** Taken away. What's on records is kept, and comes back with it. */
  off?: boolean;
}
export type OwnValue = string | number | boolean;
export type OwnValues = Record<string, unknown> | undefined;

export const OWN_ON: Record<OwnOn, string> = { customer: 'Customers', job: 'Jobs', stock: 'Stock', supplier: 'Suppliers' };
export const OWN_TYPE: Record<OwnType, string> = { text: 'Short text', notes: 'Long text', number: 'Number', money: `Money (${homeUnit()})`, date: 'Date', tick: 'Yes or no', choice: 'One of a list', link: 'Web link' };
export const MAX_OWN = 30;
/** Short enough to be a website form's question code too. */
export const OWN_ID = /^o[a-z0-9]{10,20}$/;
export const newOwnId = () => `o${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

const has = (o: object, k: unknown): boolean => typeof k === 'string' && Object.hasOwn(o, k);
const line = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').slice(0, max);

/** From a backup or a colleague's computer, so it can hold anything. */
export function cleanOwnFields(raw: unknown): OwnField[] {
  const out: OwnField[] = [], seen = new Set<string>();
  for (const f of Array.isArray(raw) ? raw : []) {
    if (!f || typeof f !== 'object' || !OWN_ID.test(String(f.id)) || seen.has(f.id) || !has(OWN_ON, f.on) || !has(OWN_TYPE, f.type)) continue;
    // Taken-away ones don't use up the places.
    if (f.off !== true && out.filter((x) => x.on === f.on && !x.off).length >= MAX_OWN) continue;
    seen.add(f.id);
    const ids = new Set<string>();
    const options = (Array.isArray(f.options) ? f.options : []).slice(0, 50).flatMap((o: any) => (o && OWN_ID.test(String(o.id)) && !ids.has(o.id) && ids.add(o.id) ? [{ id: o.id as string, label: line(o.label, 80) }] : []));
    out.push({ id: f.id, on: f.on, label: line(f.label, 80), type: f.type, ...(f.type === 'choice' ? { options } : {}), ...(f.on === 'job' && f.must === true ? { must: true } : {}), ...(f.off === true ? { off: true } : {}) });
  }
  return out.slice(0, 400);
}
export const fieldsOn = (fields: OwnField[] | undefined, on: OwnOn) => (fields ?? []).filter((f) => f.on === on && !f.off);

export function ownFieldsProblem(fields: OwnField[]): string | null {
  for (const on of Object.keys(OWN_ON) as OwnOn[]) {
    const mine = fieldsOn(fields, on), at = `Your own fields, ${OWN_ON[on].toLowerCase()}: `;
    if (mine.some((f) => !f.label.trim())) return `${at}give each one a name.`;
    if (new Set(mine.map((f) => f.label.trim().toLowerCase())).size < mine.length) return `${at}two have the same name.`;
    for (const f of mine) if (f.type === 'choice') {
      const labels = (f.options ?? []).map((o) => o.label.trim().toLowerCase());
      if (labels.length < 2 || labels.some((l) => !l)) return `${at}${f.label.trim()} needs at least two choices, with nothing left empty.`;
      if (new Set(labels).size < labels.length) return `${at}${f.label.trim()} has the same choice twice.`;
    }
  }
  return null;
}

const realDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/** A record's value for a field, or undefined if it's empty or doesn't fit. */
export function ownValue(f: OwnField, values: OwnValues): OwnValue | undefined {
  if (!values || typeof values !== 'object' || !Object.hasOwn(values, f.id)) return undefined;
  const v = values[f.id];
  switch (f.type) {
    case 'number': case 'money': return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    case 'tick': return v === true ? true : undefined;
    case 'date': return realDay(v) ? v : undefined;
    case 'choice': return typeof v === 'string' && f.options?.some((o) => o.id === v) ? v : undefined;
    case 'link': return (typeof v === 'string' && safeLink(v)) || undefined;
    default: return typeof v === 'string' && v.trim() ? v : undefined;
  }
}

/** For reading: '' if it's empty. */
export function showOwn(f: OwnField, values: OwnValues): string {
  const v = ownValue(f, values);
  if (v === undefined) return '';
  switch (f.type) {
    case 'money': return `${(v as number) < 0 ? '-' : ''}${homeSign()}${Math.abs(v as number).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'number': return (v as number).toLocaleString(locale(), { maximumFractionDigits: 6 });
    case 'date': return new Date(v as string).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    case 'tick': return 'Yes';
    case 'choice': return f.options!.find((o) => o.id === v)!.label;
    default: return String(v);
  }
}

/** Reads what someone typed, or a cell in a spreadsheet. Undefined is empty; null means it can't be read as this. */
export function readOwn(f: OwnField, text: string): OwnValue | undefined | null {
  const t = text.trim();
  if (!t) return undefined;
  switch (f.type) {
    case 'number': case 'money': {
      const n = t.replace(/^(-?)£/, '$1').replace(/,(?=\d{3}(\D|$))/g, '');
      return /^-?\d+(\.\d+)?$/.test(n) && Math.abs(Number(n)) < 1e12 ? (f.type === 'money' ? Math.round(Number(n) * 100) / 100 : Number(n)) : null;
    }
    case 'date': {
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t), [month, day] = m ? (monthFirst() ? [m[1], m[2]] : [m[2], m[1]]) : ['', ''], d = m ? `${m[3]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : t;
      return realDay(d) ? d : null;
    }
    case 'tick': return /^(yes|y|true|1|x|✓)$/i.test(t) ? true : /^(no|n|false|0)$/i.test(t) ? undefined : null;
    case 'choice': return f.options?.find((o) => o.id === t || o.label.trim().toLowerCase() === t.toLowerCase())?.id ?? null;
    case 'link': return safeLink(t);
    case 'notes': return t.slice(0, 2000);
    default: return line(t, 200);
  }
}
export const cantRead = (f: OwnField) => `${f.label}: ${f.type === 'date' ? 'give a date, such as 31/01/2027' : f.type === 'choice' ? 'choose one from the list' : f.type === 'link' ? 'give a web address starting with https://' : f.type === 'tick' ? 'say yes or no' : 'give a number'}.`;

/** Jobs: what still has to be filled in. */
export const stillToFill = (fields: OwnField[] | undefined, values: OwnValues) => fieldsOn(fields, 'job').filter((f) => f.must && ownValue(f, values) === undefined);

// ------------------------------------------------------- in customer groups

/** One question about a field. Which make sense depends on its type. */
export type OwnTest = { field: string; op: 'filled' | 'has' | 'choice' | 'least' | 'most' | 'next' | 'last'; is: boolean; value?: string | number };
export const OWN_OPS: Record<OwnType, OwnTest['op'][]> = {
  text: ['filled', 'has'], notes: ['filled', 'has'], link: ['filled', 'has'], tick: ['filled'], choice: ['choice', 'filled'],
  number: ['least', 'most', 'filled'], money: ['least', 'most', 'filled'], date: ['next', 'last', 'filled'],
};
export function startTest(f: OwnField): OwnTest {
  const op = OWN_OPS[f.type][0];
  return { field: f.id, op, is: true, ...(op === 'choice' ? { value: f.options?.[0]?.id ?? '' } : op === 'next' || op === 'last' ? { value: 30 } : op === 'least' ? { value: 0 } : {}) };
}
/** What's wrong with it, or null. Without the fields, only its shape can be checked. */
export function testProblem(t: OwnTest, fields?: OwnField[]): string | null {
  if (!t.field) return 'Choose one of your fields.';
  const f = fields?.find((x) => x.id === t.field && x.on === 'customer' && !x.off);
  if (fields && !f) return 'This uses a field that’s been taken away or locked. Choose another, or remove the rule.';
  if (f && !OWN_OPS[f.type].includes(t.op)) return 'Choose what to ask about this field.';
  switch (t.op) {
    case 'filled': return null;
    case 'has': return typeof t.value === 'string' && t.value.trim() ? null : 'Say what words to look for.';
    case 'choice': return typeof t.value === 'string' && t.value && (!f || f.options?.some((o) => o.id === t.value)) ? null : 'Choose one from the list.';
    case 'least': case 'most': return Number.isFinite(t.value) ? null : 'Give a number.';
    case 'next': case 'last': return Number.isInteger(t.value) && (t.value as number) >= 0 && (t.value as number) <= 3650 ? null : 'Give a number of days up to 3,650.';
    default: return 'One of these rules needs a newer version of Biscuit CRM. Reload the page.';
  }
}
const day = (now: number, plus: number) => new Date(now + plus * 864e5).toISOString().slice(0, 10);
export function testHolds(t: OwnTest, f: OwnField, values: OwnValues, now: number): boolean {
  const v = ownValue(f, values);
  const yes = (() => {
    switch (t.op) {
      case 'filled': return v !== undefined;
      case 'has': return String(v ?? '').toLowerCase().includes(String(t.value).trim().toLowerCase());
      case 'choice': return v === t.value;
      case 'least': return typeof v === 'number' && v >= Number(t.value);
      case 'most': return typeof v === 'number' && v <= Number(t.value);
      case 'next': return typeof v === 'string' && v >= day(now, 0) && v <= day(now, Number(t.value));
      case 'last': return typeof v === 'string' && v <= day(now, 0) && v >= day(now, -Number(t.value));
      default: return false;
    }
  })();
  return yes === t.is;
}
export function sayTest(t: OwnTest, fields?: OwnField[]): string {
  const f = fields?.find((x) => x.id === t.field), name = f?.label.trim() || 'one of your fields', days = Number(t.value) === 1 ? 'day' : `${Number(t.value).toLocaleString(locale())} days`;
  switch (t.op) {
    case 'filled': return f?.type === 'tick' ? `${t.is ? 'have' : 'don’t have'} ${name} ticked` : `have ${name} ${t.is ? 'filled in' : 'empty'}`;
    case 'has': return `${t.is ? 'have' : 'don’t have'} “${String(t.value ?? '').trim()}” in ${name}`;
    case 'choice': return `${t.is ? 'have' : 'don’t have'} ${name} as ${f?.options?.find((o) => o.id === t.value)?.label ?? 'something'}`;
    case 'least': return `have ${name} at ${Number(t.value).toLocaleString(locale())} or more`;
    case 'most': return `have ${name} at ${Number(t.value).toLocaleString(locale())} or less`;
    case 'next': return `${t.is ? 'have' : 'don’t have'} ${name} in the next ${days}`;
    case 'last': return `${t.is ? 'have' : 'don’t have'} ${name} in the last ${days}`;
    default: return 'match a rule this version doesn’t know';
  }
}

// ------------------------------------------------------------- automations

/** What an automation puts in a field: for a date, a number of days from when it runs. */
export function fillWith(f: OwnField, value: string, now: Date): OwnValue | undefined | null {
  if (f.type !== 'date') return readOwn(f, value);
  if (!value.trim()) return undefined;
  return /^-?\d{1,4}$/.test(value.trim()) ? day(now.getTime(), Number(value)) : null;
}

/** Your own columns, for a download. */
export const ownHeads = (fields: OwnField[]) => fields.map((f) => f.label);
export const ownCells = (fields: OwnField[], values: OwnValues) => fields.map((f) => { const v = ownValue(f, values); return f.type === 'choice' || f.type === 'tick' || f.type === 'date' ? showOwn(f, values) : v === undefined ? '' : String(v); });
/** Matches a spreadsheet's headings to your fields. */
export function ownColumns(headings: string[], fields: OwnField[]): { f: OwnField; at: number }[] {
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return fields.flatMap((f) => { const at = flat(f.label) ? headings.findIndex((h) => flat(h) === flat(f.label)) : -1; return at < 0 ? [] : [{ f, at }]; });
}

/** A record with its own fields shown by name, for a person choosing between two versions of it. */
export function spellOwn(data: Record<string, unknown>, fields: OwnField[]): Record<string, unknown> {
  const { customFields: own, ...rest } = data ?? {};
  if (!own || typeof own !== 'object') return data;
  const out: Record<string, unknown> = { ...rest };
  for (const [id, v] of Object.entries(own)) {
    const f = fields.find((x) => x.id === id), name = f?.label ?? id;
    out[name in rest ? `${name} (your field)` : name] = f ? showOwn(f, own as Record<string, unknown>) : v;
  }
  return out;
}
