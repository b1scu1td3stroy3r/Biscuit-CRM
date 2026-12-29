// packages/storage/src/cardCheck.ts
//
// Card payments typed into Biscuit that went through at Stripe but never got
// recorded here, because the tab was closed or the connection dropped just
// after the card was charged. Stripe has them, marked with the invoice's ID.
// They aren't recorded without asking: someone may have refunded one in Stripe,
// or already typed it in by hand, and Biscuit can't tell.

import { cardIn, home, homeMoney, isHome } from './homeCurrency';
import { db } from './db';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { issueInvoice, mirrorToContact, payInvoice } from './invoiceStore';
import { loadInvoiceSettings } from './invoiceSettings';
import { Ask, paymentId } from './payLinks';

export interface Unrecorded { id: string; invoiceId: string; number: string; customer: string; amount: number; date: string }

const SEEN = 'card_payments_dealt_with';

const ask: Ask = async (body) => {
  const res = await fetch('/api/stripe/payment-intent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};

const dealtWith = async (): Promise<string[]> => ((await db.settings.get(SEEN)) as any)?.value ?? [];

/** Card payments Stripe took in the last 30 days for invoices here, that the invoices don't show. */
export async function unrecordedCards(call: Ask = ask): Promise<Unrecorded[]> {
  const r = await call({ check: true });
  if (!r.ok || !Array.isArray(r.data?.payments)) throw new Error(r.data?.error || 'Stripe had a problem. Try again in a moment.');
  const seen = new Set(await dealtWith());
  const out: Unrecorded[] = [];
  for (const p of r.data.payments as { id: string; invoice: string; amount: number; date: string }[]) {
    if (seen.has(p.id)) continue;
    const inv = await db.invoices.get(p.invoice);
    if (!inv || inv.payments.some((x) => x.id === paymentId(p.id))) continue;
    out.push({ id: p.id, invoiceId: inv.id, number: inv.number || 'a draft', customer: inv.customerName, amount: p.amount, date: p.date });
  }
  return out;
}

/** Puts it against its invoice. Doing it twice, or on two computers, records it once. */
export async function recordCard(u: Unrecorded): Promise<Invoice> {
  const { prefix } = await loadInvoiceSettings();
  const found = await db.invoices.get(u.invoiceId);
  if (!found) throw new Error('That invoice no longer exists.');
  if (found.payments.some((x) => x.id === paymentId(u.id))) return found;
  if (!isHome(found.currency)) throw new Error(`${found.number || 'That invoice'} isn’t in ${home()}, so Biscuit CRM can’t put this payment on it. Look in Stripe.`);
  const inv = await issueInvoice(found, { prefix, emailOptional: true });
  const owed = isOpen(inv) ? invoiceTotals(inv).balance : 0;
  if (u.amount > owed) throw new Error(`Only ${homeMoney(owed)} is owed on ${inv.number}, and the card payment was ${homeMoney(u.amount)}. If it's already recorded, press Not needed. If they've paid twice, refund it in Stripe first.`);
  const after = await payInvoice(inv.id, { id: paymentId(u.id), date: u.date, amount: u.amount, amountGBP: u.amount, method: 'Card (Stripe)', reference: u.id.slice(-12) });
  await mirrorToContact(after);
  return after;
}

/** Refunded in Stripe, or recorded by hand: don't mention it again on this computer. */
export async function forgetCard(id: string): Promise<void> {
  await db.settings.put({ key: SEEN, value: [...new Set([...(await dealtWith()), id])].slice(-500), updatedAt: new Date().toISOString() } as any);
}
