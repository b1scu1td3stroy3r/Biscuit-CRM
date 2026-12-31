// packages/storage/src/ticketStore.ts
//
// Money for events with a price: Stripe's payment pages, checking what's been
// paid, and putting it in the books. Bookings are in happeningStore.ts. Biscuit
// never refunds anyone: it says who should have their money back, and somebody
// does it in Stripe.

import { dayHere, TaxWord } from './country';
import { cardIn, home, ukTax } from './homeCurrency';
import { STRIPE_BALANCE } from './cardPayouts';
import { db, JournalEntry } from './db';
import { Guest, Happening, owedBack, refundWords, ticketCode, ticketVat, toPublic } from './happenings';
import { needBooks } from './inMoney';
import { loadInvoiceSettings } from './invoiceSettings';
import type { Ask } from './payLinks';
import { liveEntries, posting, SOURCE } from './postings';
import { ACCOUNTS, chargesTax, rateFor, VatCode } from './vat';

const later = (was: string) => new Date(Math.max(Date.now(), (Date.parse(was) || 0) + 1)).toISOString();
export const askTickets: Ask = async (body) => {
  const res = await fetch('/api/stripe/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};
const orThrow = (a: Awaited<ReturnType<Ask>>) => { if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem. Try again in a moment.'); return a.data; };

/** Who people are buying from, as it is in the business details now. */
export async function sellerNow(): Promise<Pick<Happening, 'seller' | 'vat'>> {
  const c = (await loadInvoiceSettings()).company;
  return { seller: { address: c.address?.trim() ?? '', email: c.email?.trim() ?? '', phone: c.phone?.trim() ?? '' }, vat: chargesTax(c) };
}

/** Makes the payment pages that are missing. When something people are told has changed, it makes new ones, and leaves the old ones for anyone who's part way through paying. */
export async function readyLinks(id: string, base: string, call: Ask = askTickets): Promise<Happening> {
  let h = (await db.happenings.get(id))!;
  const p = toPublic(h), terms = refundWords(p), made = JSON.stringify([h.price, h.title, terms, base]);
  if (h.linksFor !== made) {
    const after = new Date(Date.now() + 25 * 3_600_000).toISOString();
    h = await change(id, (x) => ({ links: {}, linksFor: made, turn: (x.turn ?? -1) + 1, closing: [...(x.closing ?? []), ...Object.values(x.links ?? {}).map((l) => ({ id: l.id, after }))] }));
  }
  for (let n = 1; n <= h.most; n++) {
    if (h.links?.[n]) continue;
    const l = orThrow(await call({ event: id, title: h.title, price: h.price, n, turn: h.turn ?? 0, terms, back: `${base}/e/${id}/paid` }));
    // A page in the wrong currency would ask for a different amount of money.
    if (home() !== 'GBP' && l.currency !== home().toLowerCase()) { await call({ close: l.id }).catch(() => {}); throw new Error('Stripe didn’t say which currency that page is in, so it wasn’t used. Reload Biscuit CRM and try again.'); }
    // Kept one at a time, so a dropped connection doesn't lose track of any.
    h = await change(id, (x) => ({ links: { ...x.links, [n]: { id: l.id, url: l.url } } }));
  }
  return h;
}
/** `quiet` for tidying up, which isn't something its page has to catch up with. */
const change = (id: string, f: (h: Happening) => Partial<Happening>, quiet = false) => db.transaction('rw', db.happenings, async () => { const h = await db.happenings.get(id); if (!h) throw new Error('That event isn’t here any more.'); const at = later(h.updatedAt); await db.happenings.update(id, { ...f(h), updatedAt: at, ...(quiet && h.publishedAt && h.publishedAt >= h.updatedAt ? { publishedAt: at } : {}) }); return (await db.happenings.get(id))!; });

/** Every page it has goes on the list to switch off now. */
export const retireLinks = (id: string) => change(id, (h) => ({ links: {}, linksFor: '', closing: [...(h.closing ?? []).map((c) => ({ ...c, after: '' })), ...Object.values(h.links ?? {}).map((l) => ({ id: l.id, after: '' }))] }));
/** Switches off the ones whose time has come. How many are still on. */
export async function closeLinks(id: string, call: Ask = askTickets): Promise<number> {
  const h = await db.happenings.get(id), now = new Date().toISOString();
  // One that won't switch off stays on the list for next time, and mustn't leave the others on.
  let trouble: unknown;
  for (const c of h?.closing ?? []) if (c.after <= now) {
    try { orThrow(await call({ close: c.id })); } catch (e) { trouble ??= e; continue; }
    await change(id, (x) => ({ closing: x.closing?.filter((y) => y.id !== c.id) }), true);
  }
  if (trouble) throw trouble;
  return (await db.happenings.get(id))?.closing?.length ?? 0;
}

export interface Payment { id: string; pi?: string; amount: number; at: string; guest: string }
/** Asks Stripe itself, in case it couldn't tell the relay. Only the payments Biscuit hasn't heard of. One page Stripe can't answer for doesn't hide what the others took: `trouble` says what went wrong. */
export async function missedPayments(id: string, call: Ask = askTickets): Promise<{ missed: Payment[]; trouble?: unknown }> {
  const h = await db.happenings.get(id), known = new Set((await db.guests.where('eventId').equals(id).toArray()).map((g) => g.pay?.id)), out: Payment[] = [];
  let trouble: unknown;
  for (const link of [...Object.values(h?.links ?? {}), ...(h?.closing ?? [])]) {
    let after: string | undefined;
    try {
      for (let page = 0; page < 20; page++) {
        const r = orThrow(await call({ check: link.id, ...(after ? { after } : {}) })) as { payments: Payment[]; after?: string };
        out.push(...r.payments.filter((p) => !known.has(p.id)));
        if (!(after = r.after)) break;
      }
    } catch (e) { trouble ??= e; }
  }
  return { missed: out, trouble };
}

// --------------------------------------------------------------- the books

const ref = (session: string) => `TICKET-${session.slice(-10)}`;
/** Real money that's been paid, for a place. Money for no place goes straight back, so it's never a sale. */
const sold = (g: Guest) => !!g.pay?.id && !g.pay.test && g.n > 0 && g.state !== 'over';
export interface TicketMoney { /** Paid, and not in the books. */ sales: Guest[]; /** Refunded, and the books don't know. */ backs: Guest[]; owed: Guest[]; test: number }
export async function ticketMoney(h: Happening, guests: Guest[]): Promise<TicketMoney> {
  const paid = guests.filter(sold), entries = paid.length ? liveEntries(await db.journalEntries.where('reference').anyOf(paid.map((g) => ref(g.pay!.id!))).toArray()) : [], has = new Set(entries.map((e) => e.source));
  const inBooks = (g: Guest) => !!g.booked || has.has(SOURCE.ticket(g.pay!.id!));
  // Paid and refunded before anyone put it in the books comes to nothing, so it stays out.
  return { sales: paid.filter((g) => !inBooks(g) && !g.refunded), backs: paid.filter((g) => inBooks(g) && g.refunded && g.booked !== 2 && !has.has(SOURCE.ticketRefund(g.pay!.id!))), owed: guests.filter((g) => owedBack(h, g)), test: guests.filter((g) => g.pay?.id && g.pay.test).length };
}

/** A card sale that's waiting for Stripe's payout, or a refund of one. `key` is the same whoever does it, so it counts once. */
export function cardSale(p: { amount: number; at: string }, what: string, code: VatCode, refunded: string | undefined, key: { reference: string; source: string; posting: string }): JournalEntry[] {
  const { gross, net, vat: tax } = ticketVat(p.amount, code), back = !!refunded, memo = `${back ? 'Refund: ' : ''}${what}`;
  const base = { entryDate: dayHere(refunded ?? p.at), reference: key.reference, createdAt: new Date().toISOString(), reconciled: false }, sale = { vatCode: code, vatRate: rateFor(code), grossAmount: gross, reconciled: true }, dr = (a: string, b: string) => (back ? { debitAccount: b, creditAccount: a } : { debitAccount: a, creditAccount: b });
  return posting([
    { ...base, memo, ...dr(ACCOUNTS.debtors, ACCOUNTS.sales), amount: net, ...sale },
    ...(tax ? [{ ...base, memo: `${TaxWord()} on ${memo}`, ...dr(ACCOUNTS.debtors, ACCOUNTS.outputVat), amount: tax, ...sale }] : []),
    { ...base, memo, ...dr(STRIPE_BALANCE, ACCOUNTS.debtors), amount: gross, vatCode: 'outside_scope', vatRate: 0 },
  ] as JournalEntry[], key.source, key.posting) as JournalEntry[];
}
/** One sale for each booking, on the day it was paid, into the account that waits for Stripe's payouts. No names go in the books. */
export async function bookTickets(id: string): Promise<{ sales: number; backs: number; total: number }> {
  needBooks('Ticket sales go in the books');
  const { vat } = await sellerNow();
  return db.transaction('rw', db.happenings, db.guests, db.journalEntries, async () => {
    const h = await db.happenings.get(id);
    if (!h) throw new Error('That event isn’t here any more.');
    const code: VatCode = vat ? ticketCode(h) : ukTax() ? 'outside_scope' : 'exempt', m = await ticketMoney(h, await db.guests.where('eventId').equals(id).toArray());
    let total = 0;
    const put = (g: Guest, back: boolean) => {
      const p = g.pay!;
      total += (back ? -1 : 1) * p.amount!;
      return cardSale({ amount: p.amount!, at: p.at! }, `${g.n} × ${h.title}`, code, back ? g.refunded! : undefined, { reference: ref(p.id!), source: back ? SOURCE.ticketRefund(p.id!) : SOURCE.ticket(p.id!), posting: `ticket-${back ? 'refund-' : ''}${p.id}` });
    };
    await db.journalEntries.bulkAdd([...m.sales.flatMap((g) => put(g, false)), ...m.backs.flatMap((g) => put(g, true))]);
    for (const g of [...m.sales, ...m.backs]) await db.guests.update(g.id, { booked: m.backs.includes(g) ? 2 : 1, updatedAt: later(g.updatedAt) });
    return { sales: m.sales.length, backs: m.backs.length, total: total / 100 };
  });
}

/** Done in Stripe by somebody. Biscuit only writes it down. */
export const setRefunded = (gid: string, yes: boolean) => db.transaction('rw', db.guests, async () => { const g = await db.guests.get(gid); if (g?.pay?.id) await db.guests.update(gid, { refunded: yes ? new Date().toISOString() : undefined, updatedAt: later(g.updatedAt) }); });
/** That payment, in the business's own Stripe. */
export const inStripe = (g: Guest) => (g.pay?.pi ? `https://dashboard.stripe.com/${g.pay.test ? 'test/' : ''}payments/${g.pay.pi}` : 'https://dashboard.stripe.com/payments');
