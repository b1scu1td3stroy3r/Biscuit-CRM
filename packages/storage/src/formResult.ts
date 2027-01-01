// packages/storage/src/formResult.ts
//
// A form that gives something back: a quiz with a result, or a calculator with
// an estimate. They see it on the page after they press Send, because the pages
// have no script. Used by the relay, which works it out, and by Biscuit, for the
// preview and to check. Kept free of the database.
//
// The sums are the business's, and anybody can work them out by trying answers,
// so nothing secret belongs in one. The page never shows the points or prices.

import { taxWord } from './country';
import type { Answer, FormField, PublicForm } from './webForms';

/** The key the result comes back under, next to their answers. A question can't have it. */
export const RESULT = 'result';
export const MAX_BANDS = 6;
export interface Band { /** Points from here up. */ from: number; title: string; text: string }
export interface Quiz { kind: 'quiz'; /** Points for each choice, by question. */ points: Record<string, number[]>; bands: Band[] }
export interface Calc {
  kind: 'calc';
  /** Always added. */
  base: number;
  /** Money for each one, by question that takes a number. */
  each: Record<string, number>;
  /** Money each choice adds, by question. */
  adds: Record<string, number[]>;
  /** Per cent each choice puts on or takes off the whole thing, by question. */
  pct: Record<string, number[]>;
  /** Never less than this. */
  least?: number;
  /** Shown as a range this many per cent either way. */
  give?: number;
  /** What the figure is, and what it doesn't include. */
  note: string;
  currency: string;
  locale: string;
}
export type FormResult = Quiz | Calc;
export interface Shown { title: string; text: string; /** One line, for the lead. */ short: string }

type Line = (v: unknown, max?: number) => string;
const num = (v: unknown, most: number) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= most ? Math.round(v * 100) / 100 : NaN);
const MOST = 1_000_000;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Fit to publish, or why it isn't. Only what belongs to a question that's there is kept. */
export function cleanResult(raw: unknown, fields: FormField[], line: Line, long: Line): { result?: FormResult; problems: string[] } {
  const r = obj(raw), problems: string[] = [], choices = fields.filter((f) => f.type === 'choice'), numbers = fields.filter((f) => f.type === 'number');
  /** One figure for each choice. A blank is nothing. */
  const list = (from: unknown, what: string) => Object.fromEntries(choices.flatMap((f) => {
    const v = obj(from)[f.key];
    if (!Array.isArray(v)) return [];
    const ns = (f.options ?? []).map((_, i) => (v[i] === undefined || v[i] === null ? 0 : num(v[i], MOST)));
    if (ns.some(Number.isNaN)) problems.push(`“${f.label}” has ${what} that isn’t a number.`);
    return ns.some((n) => n !== 0) ? [[f.key, ns.map((n) => n || 0)]] : [];
  }));
  if (r.kind === 'quiz') {
    const points = list(r.points, 'a score');
    const bands = (Array.isArray(r.bands) ? r.bands : []).slice(0, MAX_BANDS).map((b): Band => ({ from: num(obj(b).from, MOST), title: line(obj(b).title, 120), text: long(obj(b).text, 1500) })).sort((a, b) => a.from - b.from);
    if (!Object.keys(points).length) problems.push('Give the choices some points, or everybody gets the same result.');
    if (bands.length < 2) problems.push('Write at least two results.');
    bands.forEach((b, i) => { if (Number.isNaN(b.from)) problems.push('Say how many points each result starts from.'); else if (!b.title) problems.push(`Result ${i + 1} needs a heading.`); });
    if (new Set(bands.map((b) => b.from)).size !== bands.length) problems.push('Two results start from the same points.');
    return { result: { kind: 'quiz', points, bands }, problems: [...new Set(problems)] };
  }
  if (r.kind === 'calc') {
    const each = Object.fromEntries(numbers.flatMap((f) => { const v = obj(r.each)[f.key]; if (v === undefined || v === null) return []; const n = num(v, MOST); if (Number.isNaN(n)) problems.push(`The price for “${f.label}” isn’t a number.`); return n ? [[f.key, n]] : []; }));
    const adds = list(r.adds, 'a price'), pct = list(r.pct, 'a percentage'), base = r.base == null ? 0 : num(r.base, MOST), least = r.least == null ? undefined : num(r.least, MOST), give = r.give == null ? undefined : num(r.give, 100);
    if (Number.isNaN(base) || base < 0) problems.push('The starting price isn’t a number.');
    if (least !== undefined && !(least >= 0)) problems.push('The lowest price isn’t a number.');
    if (give !== undefined && !(give >= 0 && give <= 50)) problems.push('A range goes from 0 to 50% either way.');
    if (Object.values(pct).some((ns) => ns.some((n) => n < -100))) problems.push('A choice can’t take off more than 100%.');
    if (!Object.keys(each).length && !Object.keys(adds).length && !Object.keys(pct).length) problems.push('Give at least one question a price, or everybody gets the same figure.');
    const note = long(r.note, 500);
    if (!note) problems.push(`Say what the estimate is and isn’t, such as whether it includes ${taxWord()}.`);
    return { result: { kind: 'calc', base: base || 0, each, adds, pct, ...(least ? { least } : {}), ...(give ? { give } : {}), note, currency: /^[A-Z]{3}$/.test(String(r.currency)) ? String(r.currency) : 'GBP', locale: /^[a-z]{2}(-[A-Z]{2})?$/.test(String(r.locale)) ? String(r.locale) : 'en-GB' }, problems: [...new Set(problems)] };
  }
  return { problems: ['Choose a quiz or a calculator.'] };
}

/** For another business: a calculator with its prices taken out can't go live until it has some. */
export const withoutPrices = (r: FormResult): FormResult => (r.kind === 'calc' ? { kind: 'calc', base: 0, each: {}, adds: {}, pct: {}, note: r.note, currency: 'GBP', locale: 'en-GB' } : r);

/** What a number question will take. */
export const NUMBER = /^\d{1,6}([.,]\d{1,2})?$/;
export const asNumber = (v: string) => Number(v.replace(',', '.'));

const picked = (fields: FormField[], answers: Answer[], by: Record<string, number[]>) => Object.entries(by).map(([key, ns]) => { const i = fields.find((f) => f.key === key)?.options?.indexOf(answers.find((a) => a.key === key)?.value ?? '') ?? -1; return i < 0 ? 0 : ns[i] ?? 0; });

/** What they're told. Every answer has been checked first. */
export function resultFor(form: Pick<PublicForm, 'fields' | 'result'>, answers: Answer[]): Shown | null {
  const r = form.result;
  if (!r) return null;
  if (r.kind === 'quiz') {
    const got = picked(form.fields, answers, r.points).reduce((a, b) => a + b, 0);
    // Fewer points than any result starts from is the lowest one.
    const b = [...r.bands].reverse().find((x) => got >= x.from) ?? r.bands[0];
    return { title: b.title, text: b.text, short: b.title };
  }
  const nums = Object.entries(r.each).reduce((t, [key, price]) => { const v = answers.find((a) => a.key === key)?.value; return t + (v && NUMBER.test(v) ? asNumber(v) * price : 0); }, 0);
  const sum = r.base + nums + picked(form.fields, answers, r.adds).reduce((a, b) => a + b, 0), all = picked(form.fields, answers, r.pct).reduce((t, p) => t * (1 + p / 100), sum), total = Math.max(r.least ?? 0, all, 0);
  // Whole numbers: pennies would make a guess look exact.
  const say = (n: number) => new Intl.NumberFormat(r.locale, { style: 'currency', currency: r.currency, maximumFractionDigits: 0 }).format(n);
  const low = Math.max(r.least ?? 0, total * (1 - (r.give ?? 0) / 100)), high = total * (1 + (r.give ?? 0) / 100), money = say(low) === say(high) ? say(total) : `${say(low)} to ${say(high)}`;
  return { title: money, text: r.note, short: money };
}
