// packages/storage/src/payLinks.ts
//
// "Pay by card" links on invoices, through the business's own Stripe account.
// Stripe can't tell Biscuit about a payment by itself, because there's no
// Biscuit server keeping anyone's records. So Biscuit asks, when Invoices is
// open, and records what's been paid. Each payment keeps Stripe's own ID, so
// it's recorded once however many computers ask.

import { db } from './db';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { payInvoice } from './invoiceStore';

export interface PayLink { id: string; url: string; amount: number; turn: number; closed?: true }
type Asked = { ok: boolean; status: number; data: any };
export type Ask = (body: object) => Promise<Asked>;

const ask: Ask = async (body) => {
  const res = await fetch('/api/stripe/payment-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};
const orThrow = (a: Asked) => { if (!a.ok) throw new Error(a.data?.error || 'Stripe had a problem. Try again in a moment.'); return a.data; };
export const paymentId = (session: string) => `stripe-${session}`;
export const canHaveLink = (inv: Invoice) => isOpen(inv) && inv.currency === 'GBP' && invoiceTotals(inv).balance >= 0.3;

/** The invoice with a link for exactly what's still owed. A link for a different amount is switched off first. */
export async function withPayLink(inv: Invoice, call: Ask = ask): Promise<Invoice> {
  if (!canHaveLink(inv)) return inv;
  const owed = invoiceTotals(inv).balance;
  const old = inv.payLink;
  if (old && !old.closed && old.amount === owed) return inv;
  if (old && !old.closed) {
    orThrow(await call({ close: old.id }));
    // Closed first, then asked: nobody can pay the old one in between.
    const { payments } = orThrow(await call({ check: old.id })) as { payments: { id: string }[] };
    if (payments.some((p) => !inv.payments.some((x) => x.id === paymentId(p.id)))) throw new Error(`${inv.number} has just been paid by card. Press “Check card payments” to record it.`);
  }
  const turn = (old?.turn ?? -1) + 1;
  const made = orThrow(await call({ invoice: inv.id, number: inv.number, amount: owed, turn }));
  const payLink: PayLink = { id: made.id, url: made.url, amount: owed, turn };
  await db.invoices.update(inv.id, { payLink, updatedAt: new Date().toISOString() });
  return { ...inv, payLink };
}

export interface LinkCheck { paid: { number: string; amount: number }[]; look: string[]; changed: Invoice[] }

/** Asks Stripe about every link still open, and records the payments. */
export async function checkPayLinks(call: Ask = ask): Promise<LinkCheck> {
  const out: LinkCheck = { paid: [], look: [], changed: [] };
  for (const { id } of (await db.invoices.toArray()).filter((i) => i.payLink && !i.payLink.closed)) {
    const link = (await db.invoices.get(id))!.payLink!;
    const { payments } = orThrow(await call({ check: link.id })) as { payments: { id: string; amount: number; date: string }[] };
    for (const p of payments) {
      const inv = (await db.invoices.get(id))!;
      if (inv.payments.some((x) => x.id === paymentId(p.id))) continue;
      const owed = isOpen(inv) ? invoiceTotals(inv).balance : 0;
      if (p.amount > owed) { out.look.push(`${inv.number}: £${p.amount.toFixed(2)} was paid by card, but only £${owed.toFixed(2)} was owed. Look in Stripe: it may need refunding.`); continue; }
      const after = await payInvoice(id, { id: paymentId(p.id), date: p.date, amount: p.amount, amountGBP: p.amount, method: 'Card (Stripe link)', reference: p.id.slice(-12) });
      out.paid.push({ number: inv.number, amount: p.amount });
      out.changed.push(after);
    }
    // Paid some other way, or void: nobody should be able to pay it again.
    const now = (await db.invoices.get(id))!;
    if (payments.length || !isOpen(now)) {
      if (!payments.length) orThrow(await call({ close: link.id }));
      // A payment that needs looking at keeps being mentioned until someone deals with it.
      if (!out.look.some((l) => l.startsWith(`${now.number}:`))) await db.invoices.update(id, { payLink: { ...link, closed: true }, updatedAt: new Date().toISOString() });
    }
  }
  return out;
}
