// packages/storage/src/marketingFigures.ts
//
// Marketing → Results: from a page being opened to money in the bank, for a
// period. Leads are followed by when they arrived: "bought" is what the leads
// from this period have done since, so a recent period will still grow.

import type { Contact } from './db';
import { belongsTo, Invoice } from './invoicing';
import { Campaign, moneyPaid } from './marketing';
import type { Quote } from './quoting';
import { tagOf, Visits } from './visits';
import type { Enquiry } from './webFormStore';
import type { WebForm } from './webForms';

export interface Outcome { leads: number; quoted: number; bought: number; paid: number }
export interface PlaceRow extends Outcome { from: string; name: string; opened: number | null; enquiries: number }
export interface FormRow { id: string; name: string; opened: number; enquiries: number }
export interface SourceRow extends Outcome { source: string }
export interface Figures {
  opened: number;
  enquiries: number;
  /** Enquiries for every hundred openings. Only from people whose visit was counted, and only once there are enough. */
  rate: number | null;
  before: { opened: number | null; enquiries: number } | null;
  places: PlaceRow[];
  forms: FormRow[];
  sources: SourceRow[];
  /** Leads with no date they were added, so they can't be put in a period. */
  undated: number;
  /** The first day anything was counted. */
  since: string | null;
}
export interface FigureRecords { visits: Visits[]; enquiries: Enquiry[]; forms: WebForm[]; contacts: Contact[]; quotes: Quote[]; invoices: Invoice[]; campaigns: Campaign[] }

/** Fewer openings than this and a percentage says more than it knows. */
export const ENOUGH_OPENINGS = 30;
const DAY = 86_400_000;
const back = (day: string, n: number) => new Date(Date.parse(day) - n * DAY).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const counted = (e: Pick<Enquiry, 'from'>) => !!e.from && e.from !== 'chat';

export function placeName(from: string, campaigns: Pick<Campaign, 'code' | 'name'>[]): string {
  if (from === 'direct') return 'Straight to the page';
  if (from === 'chat') return 'Chat button';
  if (from === 'other') return 'Everywhere else';
  if (!from) return 'Before counting began';
  const [kind, value] = [from.slice(0, 4), from.slice(5)];
  if (kind === 'site') return value;
  const c = campaigns.find((x) => x.code && tagOf(x.code) === value);
  return c ? `${c.name || c.code} (campaign)` : `Link: ${value}`;
}

/** `days` null is all time. `today` is a UK date. */
export function marketingFigures(r: FigureRecords, days: number | null, today: string): Figures {
  const start = days === null ? '' : back(today, days - 1);
  const inside = (d: string) => d >= start && d <= today;
  const visits = r.visits.filter((v) => inside(v.day)), real = r.enquiries.filter((e) => e.status !== 'spam' && !e.via);
  const enquiries = real.filter((e) => inside(e.receivedAt.slice(0, 10)));
  const total = (vs: Visits[]) => vs.reduce((a, v) => a + Object.values(v.from).reduce((x, n) => x + n, 0), 0);

  // Looked up once each, so a long customer list doesn't mean reading every invoice for every customer.
  const invoices = r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
  const bySync = new Map<string, Invoice[]>(), byId = new Map<number, Invoice[]>();
  for (const i of invoices) {
    if (i.contactSyncId) bySync.set(i.contactSyncId, [...(bySync.get(i.contactSyncId) || []), i]);
    if (i.contactId !== undefined) byId.set(i.contactId, [...(byId.get(i.contactId) || []), i]);
  }
  const quoted = new Set(r.quotes.filter((q) => q.sentAt || ['accepted', 'converted'].includes(q.status)).map((q) => q.contactId));
  const outcome = (people: Contact[]): Outcome => {
    const out = { leads: people.length, quoted: 0, bought: 0, paid: 0 };
    for (const c of people) {
      const mine = [...new Set([...(bySync.get((c as any).syncId) || []), ...(byId.get(c.id!) || [])])].filter((i) => belongsTo(i, c));
      if (mine.length) out.bought++;
      if (mine.length || quoted.has(c.id)) out.quoted++;
      out.paid += mine.reduce((a, i) => a + moneyPaid(i), 0);
    }
    return { ...out, paid: r2(out.paid) };
  };

  const live = new Map(r.contacts.filter((c) => !c.isDeleted).map((c) => [c.id!, c]));
  const froms = new Set([...visits.flatMap((v) => Object.keys(v.from)), ...enquiries.map((e) => e.from || '')]);
  const places = [...froms].map((from): PlaceRow => {
    const mine = enquiries.filter((e) => (e.from || '') === from);
    // Someone who was already a customer isn't a new lead, however they got in touch this time.
    const people = [...new Set(mine.filter((e) => e.added && e.contactId !== undefined).map((e) => e.contactId!))].map((id) => live.get(id)).filter((c): c is Contact => !!c);
    return { from, name: placeName(from, r.campaigns), opened: from && from !== 'chat' ? visits.reduce((a, v) => a + (v.from[from] || 0), 0) : null, enquiries: mine.length, ...outcome(people) };
  }).sort((a, b) => b.paid - a.paid || b.enquiries - a.enquiries || (b.opened || 0) - (a.opened || 0));

  const opened = total(visits), told = enquiries.filter(counted).length;
  const names = new Map<string, string>([...r.enquiries.map((e): [string, string] => [e.formId, e.formName]), ...r.forms.map((f): [string, string] => [f.id, f.name])]);
  const ids = new Set([...visits.map((v) => v.form), ...enquiries.map((e) => e.formId)]);
  const since = r.visits.map((v) => v.day).sort()[0] || null;

  let before: Figures['before'] = null;
  if (days !== null) {
    const from = back(start, days), was = (d: string) => d >= from && d < start;
    before = { opened: since && since <= from ? total(r.visits.filter((v) => was(v.day))) : null, enquiries: real.filter((e) => was(e.receivedAt.slice(0, 10))).length };
  }

  const people = [...live.values()], dated = days === null ? people : people.filter((c) => c.createdAt && inside(c.createdAt.slice(0, 10)));
  const groups = new Map<string, Contact[]>();
  for (const c of dated) { const k = c.leadSource || 'Not set'; const g = groups.get(k); if (g) g.push(c); else groups.set(k, [c]); }

  return {
    opened, enquiries: enquiries.length,
    rate: opened >= ENOUGH_OPENINGS && told <= opened ? Math.round((told / opened) * 1000) / 10 : null,
    before, places, since,
    forms: [...ids].map((id) => ({ id, name: names.get(id) || 'A form that’s been deleted', opened: total(visits.filter((v) => v.form === id)), enquiries: enquiries.filter((e) => e.formId === id).length })).sort((a, b) => b.enquiries - a.enquiries || b.opened - a.opened),
    sources: [...groups].map(([source, cs]) => ({ source, ...outcome(cs) })).sort((a, b) => b.paid - a.paid || b.leads - a.leads),
    undated: days === null ? 0 : people.filter((c) => !c.createdAt).length,
  };
}
