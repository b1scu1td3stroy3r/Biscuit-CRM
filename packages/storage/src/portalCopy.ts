// packages/storage/src/portalCopy.ts
//
// Chooses what one customer's copy holds: quotes they've been sent, invoices
// that have been issued, and their visits. Everything is picked by name. See
// "What's shared" in docs/customer-portal.md.

import type { Contact } from './db';
import type { Party, RawTalk } from './outsideChat';
import { dayHere } from './country';
import { isHome } from './homeCurrency';
import { placeHere } from './portalHtml';
import { portalFileId } from './portalKeys';
import { MAX_PORTAL_FILE } from './portalStore';
import { addDays, belongsTo, CompanyDetails, Invoice, invoiceTotals, lineNet } from './invoicing';
import type { Job } from './jobs';
import { cleanCopy, MAX_INVOICES, MAX_LINES, MAX_QUOTES, MAX_VISITS, PortalContract, PortalCopy, PortalPurchase, TalkMessage } from './portalPage';
import type { PortalOrder, PortalShop } from './portalOrder';
import { lineText, lineTotals, Quote, quoteTotals } from './quoting';

export interface PortalSource { contact: Contact; company: CompanyDetails; invoices: Invoice[]; quotes: Quote[]; jobs: Job[]; /** Already chosen, by toPortal. */ contracts?: PortalContract[]; /** Already chosen, by portalShop.ts. */ shop?: PortalShop | null; orders?: PortalOrder[]; /** What's been said in the channel shared with them. */ talk?: RawTalk[] | null; /** Every record a message could be about, by its ID in the message. */ named?: Named }
/** What a linked record is called on the other side: only its number or title. */
export type Named = Map<string, { kind: string; number: string }>;
/** Leaves room for the locked copy to be about a third bigger, under the portal's limit. */
export const MAX_COPY_BYTES = 300_000;

/** The conversation can fill at most this much of the page. */
const MAX_TALK_BYTES = 100_000;
/** A record is only named if it's on the page already, so linking the wrong one tells them nothing. */
export function buildTalk(talk: RawTalk[], named: Named, onPage: (kind: string, number: string) => boolean): TalkMessage[] {
  const out = talk.map((m): TalkMessage => ({
    at: m.at, who: m.who, us: m.us, text: m.text,
    about: m.links.flatMap((l) => { const r = named.get(`${l.kind} ${l.id}`); return r && onPage(r.kind, r.number) ? [r.number] : []; }),
    files: m.files.map((f) => ({ id: portalFileId(f.id), name: f.name, type: f.type, size: f.size, key: f.size <= MAX_PORTAL_FILE ? f.key : '' })),
  }));
  // Room for 20 files of theirs to come in as well. Older ones stay named.
  let files = 20;
  for (const m of [...out].reverse()) for (const f of m.files) if (f.key && files-- <= 0) f.key = '';
  const size = (m: TalkMessage) => new TextEncoder().encode(JSON.stringify(m)).length;
  let all = out.reduce((n, m) => n + size(m), 0);
  while (all > MAX_TALK_BYTES && out.length > 1) all -= size(out.shift()!);
  return out;
}
/** A supplier's page: the conversation, and the orders they've been sent. */
export function buildSupplierCopy(p: Party, company: CompanyDetails, talk: RawTalk[] | null, purchases: PortalPurchase[], named: Named, now = Date.now()): PortalCopy {
  return cleanCopy({ supplier: true, place: placeHere(), business: { name: company.name, phone: company.phone, email: company.email }, customer: p.name, updated: now, trimmed: purchases.length > 50, purchases, talk: talk && buildTalk(talk, named, (kind, n) => kind === 'purchase' && purchases.some((o) => o.number === n)) });
}

const newest = <T>(rows: T[], by: (r: T) => string) => [...rows].sort((a, b) => by(b).localeCompare(by(a)));
const bytes = (c: PortalCopy) => new TextEncoder().encode(JSON.stringify(c)).length;
const n = (v: unknown) => Number(v) || 0;

export function buildCopy(d: PortalSource, now = Date.now()): PortalCopy {
  const today = dayHere(now), twoYears = addDays(today, -730), lastYear = addDays(today, -365), { contact } = d;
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
    place: placeHere(),
    business: { name: d.company.name, phone: d.company.phone, email: d.company.email },
    customer: contact.company || contact.name,
    updated: now,
    trimmed: ordered.length > MAX_INVOICES || quotes.length > MAX_QUOTES || visits.length > MAX_VISITS,
    invoices: ordered.map(({ i, t }) => ({
      number: i.number, issued: i.issueDate, due: i.dueDate, currency: i.currency, net: t.net, vat: t.vat, total: t.gross, paid: t.paid, owed: t.balance,
      // Only while the link is for exactly what's owed. A different amount means it's about to be replaced.
      pay: i.payLink && !i.payLink.closed && isHome(i.currency) && i.payLink.amount === t.balance ? i.payLink.url : '',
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
  if (d.talk) copy.talk = cleanCopy({ talk: buildTalk(d.talk, d.named ?? new Map(), (kind, n) => (kind === 'invoice' ? copy.invoices.some((i) => i.number === n) : kind === 'quote' ? copy.quotes.some((q) => q.number === n) : kind === 'job' && copy.visits.some((v) => v.title === n))) }).talk;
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
