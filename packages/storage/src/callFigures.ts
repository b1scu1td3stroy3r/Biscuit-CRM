// packages/storage/src/callFigures.ts
//
// What the phones are doing for the business, from the call log, missed calls,
// quotes and invoices. "After a call" means just that: a sale within 30 days of
// speaking to someone. It can't prove the call was why.

import type { CallLog, Contact } from './db';
import { belongsTo, Invoice, invoiceTotals } from './invoicing';
import type { Missed, RungBack } from './missedCalls';
import type { Quote } from './quoting';

export const AFTER_DAYS = 30, ASKED_DAYS = 14;
const DAY = 86_400_000;
const spoke = (l: CallLog) => l.outcome === 'Spoke with DM';
const day = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const less = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);

export interface Row { made: number; taken: number; spoke: number; spokeOut: number; seconds: number; sales: number; soldTo: number }
export interface Figures {
  all: Row;
  people: ({ name: string } & Row)[];
  outcomes: { outcome: CallLog['outcome']; n: number }[];
  /** Calls out in each hour of the day, and how many got through. */
  hours: { hour: number; made: number; spoke: number }[];
  /** Customers whose lead source is a phone call, and what they've been invoiced in this time. */
  phoneLeads: { n: number; sales: number };
  /** What's been quoted for soon after a call. */
  asked: { what: string; n: number }[];
}
const none = (): Row => ({ made: 0, taken: 0, spoke: 0, spokeOut: 0, seconds: 0, sales: 0, soldTo: 0 });
/** Share of calls out that got through, as a whole number. Null if there were none. */
export const through = (r: Pick<Row, 'made' | 'spokeOut'>) => (r.made ? Math.round((r.spokeOut / r.made) * 100) : null);

/** From one day to another, both included. `names` limits it to those people's calls; `campaign` to one campaign's. */
export function callFigures(w: { logs: CallLog[]; contacts: Contact[]; quotes: Quote[]; invoices: Invoice[] }, from: string, to: string, o: { names?: Set<string>; campaign?: string } = {}): Figures {
  const good = w.logs.filter((l) => l && !Number.isNaN(Date.parse(l.timestamp)) && (!o.names || o.names.has(l.callerName)) && (!o.campaign || l.campaignId === o.campaign)).map((l) => ({ ...l, day: day(l.timestamp) }));
  const within = good.filter((l) => l.day >= from && l.day <= to);
  const all = none(), people = new Map<string, Row>(), outcomes = new Map<CallLog['outcome'], number>(), hours = new Map<number, { made: number; spoke: number }>();
  const rowOf = (name: string) => { let r = people.get(name); if (!r) people.set(name, (r = none())); return r; };
  for (const l of within) {
    for (const r of [all, rowOf(l.callerName || 'Someone')]) {
      if (l.direction === 'Outbound') { r.made++; if (spoke(l)) r.spokeOut++; } else r.taken++;
      if (spoke(l)) { r.spoke++; r.seconds += Math.max(0, Number(l.durationSeconds) || 0); }
    }
    outcomes.set(l.outcome, (outcomes.get(l.outcome) ?? 0) + 1);
    if (l.direction === 'Outbound') { const h = new Date(l.timestamp).getHours(), x = hours.get(h) ?? { made: 0, spoke: 0 }; x.made++; if (spoke(l)) x.spoke++; hours.set(h, x); }
  }

  const talks = new Map<number, typeof good>();
  for (const l of good) if (spoke(l)) { const t = talks.get(l.contactId); if (t) t.push(l); else talks.set(l.contactId, [l]); }
  for (const t of talks.values()) t.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const byId = new Map(w.contacts.map((c) => [c.id, c])), bySync = new Map(w.contacts.filter((c) => c.syncId).map((c) => [c.syncId as string, c]));
  const customer = (i: Invoice) => { const c = i.contactSyncId ? bySync.get(i.contactSyncId) ?? byId.get(i.contactId) : byId.get(i.contactId); return c && belongsTo(i, c as any) ? c : undefined; };
  const lastTalk = (id: number | undefined, on: string, days: number) => (id === undefined ? undefined : talks.get(id)?.find((l) => l.day <= on && l.day >= less(on, days)));

  const sold = new Map<Row, Set<number>>(), leadSales = { sales: 0 };
  const phone = new Set(w.contacts.filter((c) => !c.isDeleted && c.leadSource === 'Phone call').map((c) => c.id));
  for (const i of w.invoices) {
    if (i.status === 'draft' || i.status === 'void' || i.importedFrom || !i.issueDate || i.issueDate < from || i.issueDate > to) continue;
    const c = customer(i), net = invoiceTotals(i).netGBP;
    if (!c) continue;
    if (phone.has(c.id)) leadSales.sales += net;
    const l = lastTalk(c.id, i.issueDate, AFTER_DAYS);
    if (!l) continue;
    // Whoever spoke to them last before it.
    for (const r of [all, rowOf(l.callerName || 'Someone')]) { r.sales += net; const s = sold.get(r) ?? new Set(); s.add(c.id!); sold.set(r, s); }
  }
  for (const [r, s] of sold) r.soldTo = s.size;

  const asked = new Map<string, Set<number>>();
  for (const q of w.quotes) {
    const on = String(q.createdAt || '').slice(0, 10);
    if (on < from || on > to || !lastTalk(q.contactId, on, ASKED_DAYS)) continue;
    for (const line of q.lines ?? []) { const what = String(line.description || '').trim(); if (what) asked.set(what, (asked.get(what) ?? new Set()).add(q.contactId!)); }
  }
  const p2 = (n: number) => Math.round(n * 100) / 100;
  for (const r of [all, ...people.values()]) r.sales = p2(r.sales);
  return {
    all, people: [...people].map(([name, r]) => ({ name, ...r })).sort((a, b) => b.made + b.taken - (a.made + a.taken) || a.name.localeCompare(b.name)),
    outcomes: [...outcomes].map(([outcome, n]) => ({ outcome, n })).sort((a, b) => b.n - a.n),
    hours: [...hours].map(([hour, x]) => ({ hour, ...x })).sort((a, b) => a.hour - b.hour),
    phoneLeads: { n: phone.size, sales: p2(leadSales.sales) },
    asked: [...asked].map(([what, s]) => ({ what, n: s.size })).sort((a, b) => b.n - a.n || a.what.localeCompare(b.what)).slice(0, 5),
  };
}

export interface MissedFigures { callers: number; back: number; waiting: number; /** Half were got back to within this many working minutes. */ middle: number | null; late: number }
export function missedFigures(m: { waiting: Missed[]; back: RungBack[] }, from: string, to: string, took: (b: RungBack) => number, hours: number, isLate: (w: Missed) => boolean): MissedFigures {
  const within = (x: Missed) => day(x.first) >= from && day(x.first) <= to;
  const back = m.back.filter(within), waiting = m.waiting.filter(within), times = back.map(took).sort((a, b) => a - b);
  return { callers: back.length + waiting.length, back: back.length, waiting: waiting.length, middle: times.length ? Math.round(times[Math.floor((times.length - 1) / 2)]) : null, late: times.filter((t) => t > hours * 60).length + waiting.filter(isLate).length };
}
