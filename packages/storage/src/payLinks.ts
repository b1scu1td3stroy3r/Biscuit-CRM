// packages/storage/src/payLinks.ts
//
// "Pay by card" links on invoices, through the business's own Stripe account.
// Stripe can't tell Biscuit about a payment by itself, because there's no
// Biscuit server keeping anyone's records. So Biscuit asks, when Invoices is
// open, and records what's been paid. Each payment keeps Stripe's own ID, so
// it's recorded once however many computers ask.

import { db } from './db';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { cardKept, NewCard } from './savedCards';
import { payInvoice } from './invoiceStore';
import { cardIn, home, homeMoney, isHome, leastCard, takesCards } from './homeCurrency';

export interface PayLink { id: string; url: string; amount: number; turn: number; closed?: true; /** Paying it also agrees to these terms for keeping their card (savedCards.ts). */ terms?: string }
type Asked = { ok: boolean; status: number; data: any };
export type Ask = (body: object) => Promise<Asked>;

export const askLinks: Ask = async (body) => {
  const res = await fetch('/api/stripe/payment-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};
const orThrow = (a: Asked) => { if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem. Try again in a moment.'); return a.data; };
export const paymentId = (session: string) => `stripe-${session}`;
export const canHaveLink = (inv: Invoice) => takesCards() && isOpen(inv) && isHome(inv.currency) && invoiceTotals(inv).balance >= leastCard();

/** The invoice with a link for exactly what's still owed. A link for a different amount is switched off first. */
export async function withPayLink(inv: Invoice, call: Ask = askLinks, terms?: string): Promise<Invoice> {
  if (!canHaveLink(inv)) return inv;
  const owed = invoiceTotals(inv).balance;
  const old = inv.payLink;
  // One that keeps their card is left alone unless a different one like it is asked for.
  if (old && !old.closed && old.amount === owed && (terms === undefined || old.terms === terms)) return inv;
  if (old && !old.closed) {
    orThrow(await call({ close: old.id }));
    // Closed first, then asked: nobody can pay the old one in between.
    const { payments } = orThrow(await call({ check: old.id })) as { payments: { id: string }[] };
    if (payments.some((p) => !inv.payments.some((x) => x.id === paymentId(p.id)))) throw new Error(`${inv.number} has just been paid by card. Press “Check card payments” to record it.`);
  }
  const turn = (old?.turn ?? -1) + 1;
  const made = orThrow(await call({ invoice: inv.id, number: inv.number, amount: owed, turn, ...(terms ? { terms } : {}) }));
  // A link in the wrong currency would ask for a different amount of money.
  if (home() !== 'GBP' && made.currency !== home().toLowerCase()) {
    await call({ close: made.id }).catch(() => {});
    throw new Error('Stripe didn’t say which currency that link is in, so it wasn’t used. Reload Biscuit CRM and try again.');
  }
  const payLink: PayLink = { id: made.id, url: made.url, amount: owed, turn, ...(terms ? { terms } : {}) };
  await db.invoices.update(inv.id, { payLink, updatedAt: new Date().toISOString() });
  return { ...inv, payLink };
}

export interface LinkCheck { paid: { number: string; amount: number }[]; look: string[]; changed: Invoice[] }

/** Asks Stripe about every link still open, and records the payments. */
export async function checkPayLinks(call: Ask = askLinks): Promise<LinkCheck> {
  const out: LinkCheck = { paid: [], look: [], changed: [] };
  for (const { id } of (await db.invoices.toArray()).filter((i) => i.payLink && !i.payLink.closed)) {
    const link = (await db.invoices.get(id))!.payLink!;
    const { payments } = orThrow(await call({ check: link.id, ...(link.terms ? { card: true } : {}) })) as { payments: { id: string; amount: number; date: string; card?: NewCard | null }[] };
    for (const p of payments) {
      const inv = (await db.invoices.get(id))!;
      if (link.terms && p.card) await cardKept(inv, p.card, link.terms);
      if (inv.payments.some((x) => x.id === paymentId(p.id))) continue;
      const owed = isOpen(inv) ? invoiceTotals(inv).balance : 0;
      if (p.amount > owed) { out.look.push(`${inv.number}: ${homeMoney(p.amount)} was paid by card, but only ${homeMoney(owed)} was owed. Look in Stripe: it may need refunding.`); continue; }
      const after = await payInvoice(id, { id: paymentId(p.id), date: p.date, amount: p.amount, amountGBP: p.amount, method: 'Card (Stripe link)', reference: p.id.slice(-12) });
      out.paid.push({ number: inv.number, amount: p.amount });
      out.changed.push(after);
    }
    // Paid some other way, or void: nobody should be able to pay it again.
    const now = (await db.invoices.get(id))!;
    if (payments.length || !isOpen(now)) {
      if (!payments.length && !(await call({ close: link.id }).catch(() => null))?.ok) {
        // One Stripe won't switch off mustn't stop the rest being recorded. It's tried again next time.
        out.look.push(`${now.number}: nothing is owed, but its card link couldn’t be switched off. Switch it off in Stripe so nobody pays twice.`);
        continue;
      }
      // A payment that needs looking at keeps being mentioned until someone deals with it.
      if (!out.look.some((l) => l.startsWith(`${now.number}:`))) await db.invoices.update(id, { payLink: { ...link, closed: true }, updatedAt: new Date().toISOString() });
    }
  }
  return out;
}
