// packages/storage/src/portalCopy.ts
//
// Chooses what one customer's copy holds: quotes they've been sent, invoices
// that have been issued, and their visits. Everything is picked by name. See
// "What's shared" in docs/customer-portal.md.

import type { Contact } from './db';
import { addDays, belongsTo, CompanyDetails, Invoice, invoiceTotals, lineNet } from './invoicing';
import type { Job } from './jobs';
import { cleanCopy, londonDay, MAX_INVOICES, MAX_LINES, MAX_QUOTES, MAX_VISITS, PortalContract, PortalCopy } from './portalPage';
import type { PortalOrder, PortalShop } from './portalOrder';
import { lineText, lineTotals, Quote, quoteTotals } from './quoting';

export interface PortalSource { contact: Contact; company: CompanyDetails; invoices: Invoice[]; quotes: Quote[]; jobs: Job[]; /** Already chosen, by toPortal. */ contracts?: PortalContract[]; /** Already chosen, by portalShop.ts. */ shop?: PortalShop | null; orders?: PortalOrder[] }
/** Leaves room for the locked copy to be about a third bigger, under the portal's limit. */
export const MAX_COPY_BYTES = 300_000;

const newest = <T>(rows: T[], by: (r: T) => string) => [...rows].sort((a, b) => by(b).localeCompare(by(a)));
const bytes = (c: PortalCopy) => new TextEncoder().encode(JSON.stringify(c)).length;
const n = (v: unknown) => Number(v) || 0;

export function buildCopy(d: PortalSource, now = Date.now()): PortalCopy {
  const today = londonDay(now), twoYears = addDays(today, -730), lastYear = addDays(today, -365), { contact } = d;
  const invoices = d.invoices
    .filter((i) => belongsTo(i, contact) && !!i.number && !!i.issueDate && ['issued', 'sent', 'part_paid', 'paid'].includes(i.status))
    .map((i) => ({ i, t: invoiceTotals(i) }))
    .filter(({ i, t }) => t.balance > 0 || i.issueDate! >= twoYears);
  // What's still owed first, so it's never the part that doesn't fit.
  const ordered = [...newest(invoices.filter((x) => x.t.balance > 0), (x) => x.i.issueDate!), ...newest(invoices.filter((x) => x.t.balance <= 0), (x) => x.i.issueDate!)];
  const quotes = newest(d.quotes.filter((q) => contact.id != null && q.contactId === contact.id && !!q.sentAt && q.sentAt.slice(0, 10) >= twoYears && ['sent', 'accepted', 'converted'].includes(q.status)), (q) => q.sentAt!);
  const visits = newest(d.jobs.filter((j) => contact.id != null && j.contactId === contact.id && j.date >= lastYear && (j.status !== 'cancelled' || j.date >= today)), (j) => j.date);

  // cleanCopy drops anything not named in it, and is what the preview and the portal both show.
  const copy = cleanCopy({
    business: { name: d.company.name, phone: d.company.phone, email: d.company.email },
    customer: contact.company || contact.name,
    updated: now,
    trimmed: ordered.length > MAX_INVOICES || quotes.length > MAX_QUOTES || visits.length > MAX_VISITS,
    invoices: ordered.map(({ i, t }) => ({
      number: i.number, issued: i.issueDate, due: i.dueDate, currency: i.currency, net: t.net, vat: t.vat, total: t.gross, paid: t.paid, owed: t.balance,
      // Only while the link is for exactly what's owed. A different amount means it's about to be replaced.
      pay: i.payLink && !i.payLink.closed && i.currency === 'GBP' && i.payLink.amount === t.balance ? i.payLink.url : '',
      // Part of a list would look like all of it, so a very long one is left to the emailed invoice.
      lines: i.lines.length > MAX_LINES ? [] : i.lines.map((l) => ({ what: l.description, qty: n(l.quantity), each: n(l.unitPrice), off: 0, net: lineNet(l) })),
    })),
    quotes: quotes.map((q) => {
      const t = quoteTotals(q);
      return {
        number: q.number, version: n(q.version), accepted: q.status !== 'sent', validUntil: q.validUntil, net: t.net, vat: t.vat, total: t.total, deposit: t.deposit, notes: q.notes, terms: q.terms,
        lines: q.lines.length > MAX_LINES ? [] : q.lines.map((l) => ({ what: lineText(l), qty: n(l.quantity), each: n(l.unitPrice), off: n(l.discountPct), net: lineTotals(l).net })),
      };
    }),
    visits: visits.map((j) => ({ date: j.date, time: j.startTime, title: j.title, status: j.status })),
    contracts: [...(d.contracts ?? [])].sort((a, b) => Number(!!a.signed) - Number(!!b.signed) || a.title.localeCompare(b.title)),
    shop: d.shop ?? null, orders: d.orders ?? [],
  });
  while (bytes(copy) > MAX_COPY_BYTES) {
    copy.trimmed = true;
    const settled = copy.invoices.findLastIndex((i) => i.owed <= 0), old = copy.quotes.findLastIndex((q) => q.accepted || q.validUntil < today);
    const read = copy.contracts.findLastIndex((c) => c.signed);
    if (read >= 0) copy.contracts.splice(read, 1);
    else if (copy.orders.length > 10) copy.orders.pop(); // the oldest
    else if (settled >= 0) copy.invoices.splice(settled, 1);
    else if (old >= 0) copy.quotes.splice(old, 1);
    else { for (const x of [...copy.invoices, ...copy.quotes]) x.lines = []; while (bytes(copy) > MAX_COPY_BYTES && copy.contracts.length) copy.contracts.pop(); break; } // whole ones; askToSign checks first
  }
  return copy;
}
