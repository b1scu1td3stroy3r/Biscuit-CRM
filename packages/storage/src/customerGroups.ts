// packages/storage/src/customerGroups.ts
//
// Customer groups: saved rules such as "bought before, but not in the last six
// months". Who's in one is worked out when it's looked at, so it's never out of
// date. Pure functions; the screen is components/CustomerGroups.tsx.
//
// A group decides who a campaign goes to. So anything wrong with it, a rule
// that isn't finished or one this version doesn't know, means nobody's in it.
// It must never mean everybody.

import { dayHere, locale, inUK } from './country';
import type { Contact } from './db';
import { dayOf, withWorked, workedFields } from './workedOut';
import { OwnField, OwnTest, sayTest, testHolds, testProblem } from './ownFields';
import { newRecordId } from './contract/ids';
import { belongsTo, CREDIT_METHOD, daysOverdue, Invoice, invoiceTotals, isOpen } from './invoicing';
import { Band, scoreLeads } from './leadScore';
import type { LeadRecords } from './leadScore';
import { moneyPaid } from './marketing';
import { isExpired, Quote } from './quoting';
import type { SurveyInvite, SurveyResponse } from './surveyStore';
import { home } from './homeCurrency';

/** `days` null is ever. `is` false turns a rule round. */
export type Rule =
  | { kind: 'bought'; is: boolean; days: number | null }
  | { kind: 'paid'; at: 'least' | 'most'; amount: number; days: number | null }
  | { kind: 'times'; at: 'least' | 'most'; count: number; days: number | null }
  | { kind: 'item'; is: boolean; text: string }
  | { kind: 'owes'; what: 'anything' | 'overdue' | 'nothing' }
  | { kind: 'quote'; is: boolean }
  | { kind: 'stage'; is: boolean; stage: string }
  | { kind: 'source'; is: boolean; source: string }
  | { kind: 'score'; band: Band }
  | { kind: 'added'; is: boolean; days: number }
  | { kind: 'place'; is: boolean; text: string }
  | { kind: 'survey'; said: 'happy' | 'unhappy' }
  | ({ kind: 'own' } & OwnTest);
export type RuleKind = Rule['kind'];

export interface CustomerGroup {
  id: string;
  name: string;
  /** Every rule, or any one of them. */
  match: 'all' | 'any';
  rules: Rule[];
  createdAt: string;
  updatedAt: string;
}

export const MAX_RULES = 10;
export const RULES: { kind: RuleKind; label: string; start: Rule }[] = [
  { kind: 'bought', label: 'When they last bought', start: { kind: 'bought', is: true, days: 365 } },
  { kind: 'paid', label: 'How much they’ve paid', start: { kind: 'paid', at: 'least', amount: 500, days: 365 } },
  { kind: 'times', label: 'How often they’ve bought', start: { kind: 'times', at: 'least', count: 2, days: 365 } },
  { kind: 'item', label: 'What they’ve bought', start: { kind: 'item', is: true, text: '' } },
  { kind: 'owes', label: 'What they owe', start: { kind: 'owes', what: 'overdue' } },
  { kind: 'quote', label: 'A quote to answer', start: { kind: 'quote', is: true } },
  { kind: 'stage', label: 'Stage', start: { kind: 'stage', is: true, stage: '' } },
  { kind: 'source', label: 'Lead source', start: { kind: 'source', is: true, source: '' } },
  { kind: 'score', label: 'Lead score', start: { kind: 'score', band: 'hot' } },
  { kind: 'added', label: 'When they were added', start: { kind: 'added', is: true, days: 30 } },
  { kind: 'place', label: 'Where they are', start: { kind: 'place', is: true, text: '' } },
  { kind: 'survey', label: 'What they said in a survey', start: { kind: 'survey', said: 'unhappy' } },
  { kind: 'own', label: 'One of your own fields', start: { kind: 'own', field: '', op: 'filled', is: true } },
];
const KINDS = new Set<string>(RULES.map((r) => r.kind));

/** Groups most businesses want, to start from. */
export const STARTERS: { name: string; match: 'all' | 'any'; rules: Rule[] }[] = [
  { name: 'Haven’t bought for six months', match: 'all', rules: [{ kind: 'bought', is: true, days: null }, { kind: 'bought', is: false, days: 180 }] },
  { name: 'Best customers this year', match: 'all', rules: [{ kind: 'paid', at: 'least', amount: 1000, days: 365 }] },
  { name: 'Bought once', match: 'all', rules: [{ kind: 'times', at: 'least', count: 1, days: null }, { kind: 'times', at: 'most', count: 1, days: null }] },
  { name: 'Unhappy last time', match: 'all', rules: [{ kind: 'survey', said: 'unhappy' }] },
];

export const newGroup = (from: Partial<Pick<CustomerGroup, 'name' | 'match' | 'rules'>> = {}, now = new Date().toISOString()): CustomerGroup =>
  ({ id: newRecordId(), name: from.name || '', match: from.match || 'all', rules: (from.rules || []).map((r) => ({ ...r })), createdAt: now, updatedAt: now });

const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const goodDays = (d: unknown) => d === null || whole(d, 1, 3650);

/** What's wrong with a rule, or null. */
export function ruleProblem(r: Rule, fields?: OwnField[]): string | null {
  if (!KINDS.has(r?.kind)) return 'One of these rules needs a newer version of Biscuit CRM. Reload the page.';
  if ('days' in r && !(r.kind === 'added' ? whole(r.days, 1, 3650) : goodDays(r.days))) return 'Give a number of days from 1 to 3,650.';
  switch (r.kind) {
    case 'paid': return Number.isFinite(r.amount) && r.amount >= 0 ? null : `Give an amount${inUK() ? ' in pounds' : ''}.`;
    case 'times': return whole(r.count, 0, 10_000) ? null : 'Give a whole number of times.';
    case 'item': return r.text.trim() ? null : 'Say what they bought, such as a word from the invoice.';
    case 'place': return r.text.trim() ? null : 'Give a town or the start of a postcode.';
    case 'stage': return r.stage ? null : 'Choose a stage.';
    case 'source': return r.source ? null : 'Choose a lead source.';
    case 'own': return testProblem(r, fields);
    default: return null;
  }
}
export function groupProblems(g: Pick<CustomerGroup, 'name' | 'rules'>, fields?: OwnField[]): string[] {
  const out = g.name.trim() ? [] : ['Give the group a name.'];
  if (!g.rules.length) out.push('Add a rule.');
  if (g.rules.length > MAX_RULES) out.push(`Use up to ${MAX_RULES} rules.`);
  for (const r of g.rules) { const p = ruleProblem(r, fields); if (p && !out.includes(p)) out.push(p); }
  return out;
}

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), minimumFractionDigits: 0, maximumFractionDigits: 2 });
const within = (d: number | null) => (d === null ? '' : ` in the last ${d === 1 ? 'day' : `${d.toLocaleString(locale())} days`}`);
export function sayRule(r: Rule, fields?: OwnField[]): string {
  switch (r.kind) {
    case 'bought': return r.is ? (r.days === null ? 'have bought before' : `bought${within(r.days)}`) : r.days === null ? 'have never bought' : `haven’t bought${within(r.days)}`;
    case 'paid': return `paid ${gbp(r.amount)} or ${r.at === 'least' ? 'more' : 'less'}${within(r.days)}`;
    case 'times': return `bought ${r.count} ${r.count === 1 ? 'time' : 'times'} or ${r.at === 'least' ? 'more' : 'fewer'}${within(r.days)}`;
    case 'item': return `${r.is ? 'have' : 'haven’t'} bought “${r.text.trim()}”`;
    case 'owes': return r.what === 'overdue' ? 'have something overdue' : r.what === 'anything' ? 'owe you money' : 'don’t owe you anything';
    case 'quote': return r.is ? 'have a quote to answer' : 'have no quote to answer';
    case 'stage': return `${r.is ? 'are' : 'aren’t'} in ${r.stage}`;
    case 'source': return `${r.is ? 'came' : 'didn’t come'} from ${r.source}`;
    case 'score': return `are a ${r.band} lead`;
    case 'added': return r.is ? `were added${within(r.days)}` : `were added more than ${r.days === 1 ? 'a day' : `${r.days.toLocaleString(locale())} days`} ago`;
    case 'place': return `${r.is ? 'have' : 'don’t have'} “${r.text.trim()}” in their address`;
    case 'survey': return r.said === 'happy' ? 'gave you 4 or 5 in their last survey' : 'gave you 1 or 2 in their last survey';
    case 'own': return sayTest(r, fields);
    default: return 'match a rule this version doesn’t know';
  }
}
export const sayGroup = (g: Pick<CustomerGroup, 'match' | 'rules'>, fields?: OwnField[]) => (g.rules.length ? `People who ${g.rules.map((r) => sayRule(r, fields)).join(g.match === 'all' ? ', and ' : ', or ')}` : 'No rules yet');

export interface GroupRecords extends LeadRecords { quotes: Quote[]; invites: SurveyInvite[]; responses: SurveyResponse[]; /** The business's own fields. Without them, a rule about one means nobody. */ fields?: OwnField[] }

const DAY = 86_400_000;
const flat = (s: unknown) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const billed = (i: Invoice) => String(i.issueDate || i.createdAt).slice(0, 10);
/** Taken back in full with a credit note, so it isn't a purchase. */
const undone = (i: Invoice) => { const t = invoiceTotals(i), back = i.payments.reduce((a, p) => a + (p.method === CREDIT_METHOD ? Number(p.amount) || 0 : 0), 0); return t.gross > 0 && back >= t.gross - 0.005; };

/** Works out who's in a group. Make one, then ask it about as many groups as you like. */
export function groupFinder(contacts: Contact[], r: GroupRecords, now = Date.now()) {
  const people = contacts.filter((c) => !c.isDeleted && c.id !== undefined), today = dayHere(now);
  const since = (days: number | null) => (days === null ? '' : new Date(now - days * DAY).toISOString().slice(0, 10));
  const bySync = new Map<string, Invoice[]>(), byId = new Map<number, Invoice[]>();
  const push = <K,>(m: Map<K, Invoice[]>, k: K, i: Invoice) => { const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); };
  for (const i of r.invoices) {
    if (i.status === 'draft' || i.status === 'void') continue;
    if (i.contactSyncId) push(bySync, i.contactSyncId, i);
    if (i.contactId != null) push(byId, i.contactId, i);
  }
  const known = new Map<number, Invoice[]>();
  const invoicesOf = (c: Contact) => {
    let l = known.get(c.id!);
    if (!l) known.set(c.id!, (l = [...new Set([...(bySync.get((c as any).syncId) || []), ...(byId.get(c.id!) || [])])].filter((i) => belongsTo(i, c as any))));
    return l;
  };
  const waiting = new Set(r.quotes.filter((q) => q.status === 'sent' && !isExpired(q, today)).map((q) => q.contactId));
  let scores: ReturnType<typeof scoreLeads> | null = null; // only worked out if a group asks
  const replies = new Map(r.responses.map((x) => [x.id, x])), last = new Map<number, SurveyResponse>();
  for (const i of r.invites) {
    const x = replies.get(i.id);
    if (x && i.contactId !== undefined && (!last.get(i.contactId) || x.receivedAt > last.get(i.contactId)!.receivedAt)) last.set(i.contactId, x);
  }

  // `fields` can include ones that work themselves out; `scoring` has their formulas.
  const sums = new Set(workedFields(r.scoring?.worked, 'customer').map((f) => f.id)), answers = new Map<number, Record<string, unknown>>();
  const valuesOf = (c: Contact) => { let v = answers.get(c.id!); if (!v) answers.set(c.id!, (v = withWorked('customer', c, r.scoring!, dayOf(now)))); return v; };
  const holds = (c: Contact, x: Rule): boolean => {
    const purchases = (days: number | null) => invoicesOf(c).filter((i) => billed(i) >= since(days) && !undone(i));
    switch (x.kind) {
      case 'bought': return purchases(x.days).length > 0 === x.is;
      case 'times': { const n = purchases(x.days).length; return x.at === 'least' ? n >= x.count : n <= x.count; }
      case 'paid': {
        const from = since(x.days), sum = invoicesOf(c).reduce((a, i) => a + moneyPaid({ payments: i.payments.filter((p) => String(p.date) >= from) }), 0);
        return x.at === 'least' ? sum >= x.amount - 0.005 : sum <= x.amount + 0.005;
      }
      case 'item': return purchases(null).some((i) => i.lines.some((l) => flat(l.description).includes(flat(x.text)))) === x.is;
      case 'owes': { const open = invoicesOf(c).filter(isOpen); return x.what === 'nothing' ? !open.length : x.what === 'overdue' ? open.some((i) => daysOverdue(i, today) > 0) : open.length > 0; }
      case 'quote': return waiting.has(c.id!) === x.is;
      case 'stage': return ((c.stage || '') === x.stage) === x.is;
      case 'source': return ((c.leadSource || '') === x.source) === x.is;
      case 'score': return (scores ??= scoreLeads(people, r, now)).get(c.id!)?.band === x.band;
      // No date means they were here before dates were kept, so they aren't new.
      case 'added': return (!!c.createdAt && now - Date.parse(c.createdAt) <= x.days * DAY) === x.is;
      case 'place': return [c.billingAddress, c.shippingAddress].some((a) => flat(a).includes(flat(x.text))) === x.is;
      case 'survey': { const s = last.get(c.id!)?.score; return s !== undefined && (x.said === 'happy' ? s >= 4 : s <= 2); }
      case 'own': { const f = r.fields?.find((y) => y.id === x.field); return !!f && testHolds(x, f, sums.has(f.id) ? valuesOf(c) : c.customFields, now); }
      default: return false;
    }
  };
  return (g: Pick<CustomerGroup, 'match' | 'rules'> | undefined): Contact[] => {
    if (!g?.rules?.length || g.rules.some((x) => ruleProblem(x, r.fields ?? []))) return [];
    return people.filter((c) => (g.match === 'any' ? g.rules.some((x) => holds(c, x)) : g.rules.every((x) => holds(c, x))));
  };
}
