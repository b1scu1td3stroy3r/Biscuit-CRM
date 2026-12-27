// packages/storage/src/callUpdates.ts
//
// What a call suggests changing on the customer's record. Worked out from the
// words by fixed rules, each with the line it came from. Nothing is changed
// until a person says so (callUpdateStore.ts), one at a time.

import type { Contact } from './db';
import { plain } from './callReview';
import type { CallReview } from './callReviewStore';
import { cleanNames, nameKey } from './competitors';
import { addDays } from './invoicing';
import { isOpenLead } from './leadScore';
import { isEmail } from './mailer';

export type UpdateKind = 'note' | 'rival' | 'email' | 'value' | 'yes' | 'stage' | 'task';
export interface Update {
  /** The same suggestion keeps the same key, so it isn't made again once it's been answered. */
  key: string;
  kind: UpdateKind;
  what: string;
  /** Where in the transcript. */
  line?: number;
  /** What would be saved. A date for a task and pounds for a value can be changed first. */
  value: string;
}
/** After this the record has probably moved on without the call. */
export const FRESH_DAYS = 14;

const EARLY: Contact['stage'][] = ['Prospect', 'Lead', 'Callback'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const monday = (d: string) => addDays(d, ((8 - new Date(`${d}T00:00:00Z`).getUTCDay()) % 7) || 7);

/** The day some words mean, counted from the day of the call. Null if they don't name one plainly. */
export function dayMeant(text: string, from: string): string | null {
  const t = ` ${plain(text)} `;
  if (/ (today|tonight|this (morning|afternoon|evening)) /.test(t)) return from;
  if (/ tomorrow /.test(t)) return addDays(from, 1);
  const name = DAYS.findIndex((d) => t.includes(` ${d} `));
  if (name >= 0) { const first = addDays(from, (name - new Date(`${from}T00:00:00Z`).getUTCDay() + 7) % 7 || 7); return new RegExp(` ${DAYS[name]} week | week on ${DAYS[name]} `).test(t) ? addDays(first, 7) : first; }
  const n = / (?:in|within) (an?|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}) (day|week)s? /.exec(t);
  if (n) return addDays(from, (NUMBER[n[1]] ?? Number(n[1])) * (n[2] === 'week' ? 7 : 1));
  return / next week /.test(t) ? monday(from) : null;
}

/** An amount of money someone said, if it's written as figures. */
export function poundsIn(text: string): number | null {
  const m = /£\s?(\d[\d,]*(?:\.\d+)?)\s?(k|grand|thousand)?\b|\b(\d[\d,]*(?:\.\d+)?)\s?(k|grand|thousand|pounds|quid)\b/i.exec(text);
  if (!m) return null;
  const n = Number((m[1] ?? m[3]).replace(/,/g, '')) * (/^(k|grand|thousand)$/i.test(m[2] ?? m[4] ?? '') ? 1000 : 1);
  return n > 0 && n <= 1e9 ? Math.round(n * 100) / 100 : null;
}

const NOT_INTERESTED = / not interested /;
const QUOTE = / (quote|quotation|estimate|proposal) /;

/** `nextDay` is the next working day, for something with no day of its own. */
export function callUpdates(r: CallReview, c: Contact, o: { today: string; nextDay: string }): Update[] {
  const called = new Date(r.at).toLocaleDateString('sv-SE'), done = r.decided ?? {};
  if (c.isDeleted || addDays(called, FRESH_DAYS) < o.today) return [];
  const out: Update[] = [], add = (u: Update) => { if (!Object.hasOwn(done, u.key) && !out.some((x) => x.key === u.key)) out.push(u); };
  const theirs = (test: RegExp) => { const i = r.lines.findIndex((l) => l.who === 'them' && test.test(` ${plain(l.text)} `)); return i < 0 ? undefined : i; };

  if (r.summary.trim()) add({ key: 'note', kind: 'note', what: 'Add the summary to their notes', value: r.summary.trim() });

  const had = new Set(cleanNames(c.rivals).map(nameKey));
  for (const s of r.signals) if (s.kind === 'competitor' && s.word && !had.has(nameKey(s.word))) add({ key: `rival:${nameKey(s.word)}`, kind: 'rival', what: `They’re also talking to ${s.word}`, line: s.line, value: s.word });

  // Only ever fills a gap. Changing where invoices go because of something said on a call is how people get robbed.
  if (!c.email?.trim()) for (const [line, l] of r.lines.entries()) {
    const found = l.who === 'them' ? /[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[a-z]{2,}/i.exec(l.text)?.[0] : undefined;
    if (found && isEmail(found)) { add({ key: `email:${found.toLowerCase()}`, kind: 'email', what: `Their email address is ${found}`, line, value: found }); break; }
  }

  const asked = r.marks.find((m) => m.id === 'budget' && m.result === 'yes')?.line;
  if (asked !== undefined && !(Number(c.dealValue) > 0)) for (let line = asked; line <= asked + 3 && line < r.lines.length; line++) {
    const n = r.lines[line].who === 'them' ? poundsIn(r.lines[line].text) : null;
    if (n) { add({ key: 'value', kind: 'value', what: 'What it’s worth to you, from the budget they gave', line, value: String(n) }); break; }
  }

  // The last thing heard counts: doubts after "let's go ahead" mean it isn't a yes.
  const last = (kinds: string[]) => Math.max(-1, ...r.signals.filter((s) => kinds.includes(s.kind)).map((s) => s.line));
  const buying = last(['buying']), doubts = last(['price', 'objection', 'decider', 'delay']), no = theirs(NOT_INTERESTED), keen = buying > doubts;
  if (keen && isOpenLead(c) && !c.saidYesAt) add({ key: 'yes', kind: 'yes', what: 'They’ve had the price, said they’ll order and have no objections', line: buying, value: 'yes' });

  if (!c.stage || EARLY.includes(c.stage)) {
    const wants = r.actions.find((a) => a.by === 'us' && QUOTE.test(` ${plain(a.text)} `)), later = last(['delay']);
    const to: [Contact['stage'], number | undefined, string] | null = no !== undefined && !keen ? ['Winback', no, 'they said they’re not interested']
      : keen || wants ? ['Lead', keen ? buying : wants!.line, keen ? 'they sound ready to buy' : 'a quote came up'] : later >= 0 ? ['Callback', later, 'they’re not in a hurry'] : null;
    // Not in a hurry matters less from someone who's also talking about buying.
    if (to && to[0] !== c.stage && !(to[0] === 'Callback' && c.stage === 'Lead' && buying >= 0)) add({ key: `stage:${to[0]}`, kind: 'stage', what: `Move them to ${to[0]}, because ${to[2]}`, line: to[1], value: to[0] });
  }

  for (const a of r.actions) if (a.by === 'us' && !a.taskId) {
    const near = a.line === undefined ? [] : [a.line, a.line + 1, a.line - 1].flatMap((i) => r.lines[i]?.text ?? []);
    // “How are you today?” in the line before isn't when it's due, so only what they promised can mean the same day.
    const day = dayMeant(a.text, called) ?? near.map((t) => dayMeant(t, called)).find((d) => d && d !== called) ?? o.nextDay;
    add({ key: `task:${plain(a.text)}`, kind: 'task', what: a.text, line: a.line, value: day < o.today ? o.nextDay : day });
  }
  return out;
}
