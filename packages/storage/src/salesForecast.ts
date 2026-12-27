// packages/storage/src/salesForecast.ts
//
// Sales still to come, over this month and the next two. It's built only from
// what the business has recorded, and says how sure it is:
//   Agreed   repeat invoices, drafts, accepted quotes, and orders and jobs not billed yet
//   Likely   that, plus open quotes at the rate this business's quotes are accepted
//   At most  that, if every open quote is accepted
// Without enough answered quotes there's no rate, so there's no "likely" figure:
// an invented percentage would look just as sure as a real one.
// Everything is before VAT and in pounds. Nothing here is saved.

import type { Contact } from './db';
import { Invoice, invoiceTotals } from './invoicing';
import type { Job } from './jobs';
import { jobBilled, jobPrice } from './jobs';
import { isOpenLead, YES_LASTS_DAYS } from './leadScore';
import { orderNet, OrderToInvoice } from './quoteStore';
import { isExpired, Quote, quoteTotals } from './quoting';
import { eachTime, occurrence, RecurringInvoice } from './recurring';

/** Answered quotes needed before their rate means anything. */
export const ENOUGH = 10;
/** Someone who's said they'll order, by this business's own definition (leadScore.ts). */
const SAID_YES = 0.95;
const YEAR = 365, DAY = 86_400_000;

export type Sure = 'agreed' | 'yes' | 'quote';
export interface ForecastItem { month: string; sure: Sure; what: string; who: string; amount: number }
export interface ForecastMonth { month: string; invoiced: number; agreed: number; likely: number | null; most: number; items: ForecastItem[] }
export interface Forecast {
  months: ForecastMonth[];
  /** Open quotes and agreed work expected after these months. */
  later: number;
  rate: { accepted: number; answered: number; low: number; high: number } | null;
  answered: number;
  /** Days from sending a quote to a yes, in the middle of the range. Null without enough of them. */
  days: number | null;
  /** The last three whole months' invoices, on average. */
  usual: number | null;
  /** Leads with a value but no quote. Mentioned, not counted. */
  uncounted: { count: number; value: number };
}
export interface ForecastRecords { quotes: Quote[]; invoices: Invoice[]; contacts: Contact[]; orders: OrderToInvoice[]; jobs: Job[]; repeats: RecurringInvoice[] }

const r2 = (n: number) => Math.round(n * 100) / 100;
const add = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const sum = (l: { amount: number }[]) => r2(l.reduce((a, x) => a + x.amount, 0));
const said = (q: Quote): 'yes' | 'no' | null => (q.status === 'accepted' || q.status === 'converted' ? 'yes' : q.status === 'declined' ? 'no' : null);

/** How sure a rate from so few answers can be: 7 in 10 could really be anywhere from about 40% to 90% (Wilson, 95%). */
export function range(yes: number, all: number): { low: number; high: number } {
  const z = 1.96, p = yes / all, d = 1 + (z * z) / all, mid = p + (z * z) / (2 * all), half = z * Math.sqrt((p * (1 - p)) / all + (z * z) / (4 * all * all));
  return { low: (mid - half) / d, high: (mid + half) / d };
}

/** For people who can see quotes but not the business's money: quotes and who's said yes, nothing from the books. */
export function withoutMoney(r: ForecastRecords, today: string): Forecast {
  const f = salesForecast({ ...r, jobs: [], orders: [], repeats: [], invoices: r.invoices.filter((i) => i.status !== 'draft') }, today);
  return { ...f, usual: null, months: f.months.map((m) => ({ ...m, invoiced: 0 })) };
}

export function salesForecast(r: ForecastRecords, today: string): Forecast {
  const now = Date.parse(today), month = today.slice(0, 7), months = [0, 1, 2].map((n) => add(month, n));
  const inTime = (d: string) => (d.slice(0, 7) < month ? month : d.slice(0, 7));

  // How this business's quotes have gone over the last year. One that ran out unanswered is a no.
  const recent = r.quotes.filter((q) => q.sentAt && now - Date.parse(q.sentAt) <= YEAR * DAY);
  const yes = recent.filter((q) => said(q) === 'yes'), no = recent.filter((q) => said(q) === 'no' || isExpired(q, today));
  const answered = yes.length + no.length;
  const rate = answered >= ENOUGH ? { accepted: yes.length, answered, ...range(yes.length, answered) } : null;
  // Imported quotes were "sent" and "decided" the moment they were imported, so they say nothing about how long it takes.
  const took = yes.filter((q) => q.decidedOn && q.sentAt !== q.createdAt).map((q) => Math.max(0, Math.round((Date.parse(q.decidedOn!) - Date.parse(q.sentAt!.slice(0, 10))) / DAY))).sort((a, b) => a - b);
  const days = took.length >= ENOUGH ? took[Math.floor(took.length / 2)] : null;

  const items: ForecastItem[] = [];
  for (const p of r.repeats) {
    if (p.status !== 'active') continue;
    for (let n = p.made; n < p.made + 200; n++) {
      const d = occurrence(p, n);
      if (d.slice(0, 7) > months[2] || (p.end && d > p.end)) break;
      items.push({ month: inTime(d), sure: 'agreed', what: 'Repeat invoice', who: p.customerName, amount: eachTime(p) });
    }
  }
  // Drafts, orders and jobs are counted from their own records, whether or not a quote came first, and a quote stops
  // counting once it's become one of them. So a sale is counted once, wherever it's got to.
  const spokenFor = new Set<number>();
  const put = (i: ForecastItem, contactId?: number) => { if (!(i.amount > 0)) return; items.push(i); if (contactId !== undefined) spokenFor.add(contactId); };
  for (const i of r.invoices) if (i.status === 'draft') put({ month, sure: 'agreed', what: 'Draft invoice, not sent', who: i.customerName, amount: invoiceTotals(i).netGBP }, i.contactId);
  for (const j of r.jobs) {
    if (j.status === 'cancelled' || jobBilled(j, r.invoices)) continue;
    // Work charged by the hour is worth what it was booked for until it's done.
    put({ month: inTime(j.date || today), sure: 'agreed', what: `Job ${j.number}, ${j.status === 'done' ? 'finished' : 'booked'}`, who: j.customerName, amount: jobPrice({ ...j, minutes: j.minutes || j.plannedMinutes }) }, j.contactId);
  }
  const live = new Set(r.invoices.filter((i) => i.status !== 'void').map((i) => i.id));
  for (const o of r.orders) {
    // Orders paid for up front are already sold, not still to come.
    if (o.status === 'Cancelled' || o.paymentRoute !== 'Invoice Terms' || (o.invoiceId && live.has(o.invoiceId))) continue;
    put({ month, sure: 'agreed', what: `Order ${o.orderNumber}`, who: o.customer, amount: orderNet(o) }, o.contactId);
  }
  for (const q of r.quotes) {
    const amount = quoteTotals(q).net;
    if (q.status === 'accepted') put({ month, sure: 'agreed', what: `Quote ${q.number}, accepted`, who: q.customerName, amount }, q.contactId);
    else if (q.status === 'sent' && !isExpired(q, today)) {
      const when = days === null ? q.validUntil || today : new Date(Date.parse(q.sentAt?.slice(0, 10) || today) + days * DAY).toISOString().slice(0, 10);
      put({ month: inTime(when), sure: 'quote', what: `Quote ${q.number}`, who: q.customerName, amount }, q.contactId);
    }
  }

  const uncounted = { count: 0, value: 0 };
  for (const c of r.contacts) {
    const value = Number(c.dealValue) || 0;
    if (!(value > 0) || !isOpenLead(c) || spokenFor.has(c.id!)) continue;
    const at = Date.parse(c.saidYesAt || '');
    // Bought since they said yes: the invoice has it.
    const bought = r.invoices.some((i) => i.contactId === c.id && i.status !== 'draft' && i.status !== 'void' && Date.parse(i.createdAt) > at);
    const turnedDown = r.quotes.some((q) => q.contactId === c.id && q.status === 'declined' && Date.parse(q.updatedAt) > at);
    if (at && now - at <= YES_LASTS_DAYS * DAY && !bought && !turnedDown) items.push({ month, sure: 'yes', what: 'Said they’ll order', who: c.company || c.name, amount: r2(value) });
    else if (!bought) { uncounted.count++; uncounted.value = r2(uncounted.value + value); }
  }

  const issued = r.invoices.filter((i) => i.status !== 'draft' && i.status !== 'void');
  const billed = (m: string) => r2(issued.filter((i) => String(i.issueDate || i.createdAt).slice(0, 7) === m).reduce((a, i) => a + invoiceTotals(i).netGBP, 0));
  const first = issued.map((i) => String(i.issueDate || i.createdAt).slice(0, 7)).sort()[0];
  const past = [1, 2, 3].map((n) => add(month, -n));

  return {
    months: months.map((m) => {
      const mine = items.filter((i) => i.month === m).sort((a, b) => b.amount - a.amount);
      const agreed = sum(mine.filter((i) => i.sure === 'agreed')), sayYes = sum(mine.filter((i) => i.sure === 'yes')), out = sum(mine.filter((i) => i.sure === 'quote'));
      // Someone saying yes can be weighed without a rate. Open quotes can't.
      const likely = out && !rate ? null : r2(agreed + sayYes * SAID_YES + (rate ? (out * rate.accepted) / rate.answered : 0));
      return { month: m, invoiced: m === month ? billed(m) : 0, agreed, likely, most: r2(agreed + sayYes + out), items: mine };
    }),
    later: sum(items.filter((i) => i.month > months[2])),
    rate, answered, days,
    // Only once there are three whole months to go on.
    usual: first && first <= past[2] ? r2(past.reduce((a, m) => a + billed(m), 0) / 3) : null,
    uncounted,
  };
}
