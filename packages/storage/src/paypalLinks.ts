// packages/storage/src/paypalLinks.ts
//
// "Pay with PayPal" links on invoices, through the business's own PayPal
// account. They work like card links (payLinks.ts): Biscuit CRM asks PayPal when
// Invoices is open, and records what's been paid. Each payment keeps PayPal's
// own ID, so it's recorded once however many computers ask.

import { db } from './db';
import { PAYPAL_METHOD } from './cardPayouts';
import { cardIn, home, homeMoney, isHome, takesCards } from './homeCurrency';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { payInvoice } from './invoiceStore';
import type { Ask, LinkCheck } from './payLinks';

export interface PayPalLink { id: string; url: string; amount: number; turn: number; closed?: true }
interface Looked { id: string; payments: { id: string; amount: number; date: string }[]; gone?: true; refunded?: true; pending?: true }

/** As many as the server asks PayPal about in one go (app/api/paypal/link). */
const AT_ONCE = 20;
export const askPayPal: Ask = async (body) => {
  const res = await fetch('/api/paypal/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...cardIn() }) });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
};
const orThrow = (a: Awaited<ReturnType<Ask>>) => { if (!a.ok) throw new Error(a.data?.error || 'PayPal had a problem. Try again in a moment.'); return a.data; };
export const paypalPaymentId = (id: string) => `paypal-${id}`;
export const canHavePayPal = (inv: Invoice) => takesCards() && isOpen(inv) && isHome(inv.currency) && invoiceTotals(inv).balance >= 1;
const close = (id: string, link: PayPalLink) => db.invoices.update(id, { paypalLink: { ...link, closed: true }, updatedAt: new Date().toISOString() });

/** The invoice with a PayPal link for exactly what's still owed. One for a different amount is switched off first. */
export async function withPayPalLink(inv: Invoice, call: Ask = askPayPal): Promise<Invoice> {
  if (!canHavePayPal(inv)) return inv;
  const owed = invoiceTotals(inv).balance, old = inv.paypalLink;
  if (old && !old.closed && old.amount === owed) return inv;
  if (old && !old.closed) {
    // Asked first, because PayPal won't cancel one that's been paid.
    const seen = (orThrow(await call({ check: [old.id] })).links as Looked[])[0];
    if (seen?.pending || seen?.payments.some((p) => !inv.payments.some((x) => x.id === paypalPaymentId(p.id)))) throw new Error(`${inv.number} has just been paid with PayPal. Press “Check payments” to record it.`);
    if (!seen?.gone && !seen?.payments.length) orThrow(await call({ close: old.id }));
  }
  const turn = (old?.turn ?? -1) + 1;
  const made = orThrow(await call({ invoice: inv.id, number: inv.number, amount: owed, turn }));
  // A link in the wrong currency would ask for a different amount of money.
  if (made.currency !== home()) {
    await call({ close: made.id }).catch(() => {});
    throw new Error('PayPal didn’t say which currency that link is in, so it wasn’t used. Reload Biscuit CRM and try again.');
  }
  const paypalLink: PayPalLink = { id: made.id, url: made.url, amount: owed, turn };
  await db.invoices.update(inv.id, { paypalLink, updatedAt: new Date().toISOString() });
  return { ...inv, paypalLink };
}

/** Asks PayPal about every link still open, and records the payments. */
export async function checkPayPalLinks(call: Ask = askPayPal): Promise<LinkCheck> {
  const out: LinkCheck = { paid: [], look: [], changed: [] };
  const open = (await db.invoices.toArray()).filter((i) => i.paypalLink && !i.paypalLink.closed);
  for (let n = 0; n < open.length; n += AT_ONCE) {
    const some = open.slice(n, n + AT_ONCE), links = orThrow(await call({ check: some.map((i) => i.paypalLink!.id) })).links as Looked[];
    for (const { id, paypalLink } of some) {
      const link = paypalLink!, seen = links.find((l) => l.id === link.id);
      if (!seen) continue; // PayPal couldn't say. It's asked again next time.
      let look = false;
      const say = (inv: Invoice, words: string) => { look = true; out.look.push(`${inv.number}: ${words}`); };
      for (const p of seen.payments) {
        const inv = (await db.invoices.get(id))!;
        if (inv.payments.some((x) => x.id === paypalPaymentId(p.id))) continue;
        const owed = isOpen(inv) ? invoiceTotals(inv).balance : 0;
        if (p.amount > owed) { say(inv, `${homeMoney(p.amount)} was paid with PayPal, but only ${homeMoney(owed)} was owed. Look in PayPal: it may need refunding.`); continue; }
        const after = await payInvoice(id, { id: paypalPaymentId(p.id), date: p.date, amount: p.amount, amountGBP: p.amount, method: PAYPAL_METHOD, reference: p.id });
        out.paid.push({ number: inv.number, amount: p.amount });
        out.changed.push(after);
      }
      const now = (await db.invoices.get(id))!;
      if (seen.refunded) say(now, 'a PayPal payment was given back, so nothing was recorded. If only part of it was, record what you kept by hand.');
      if (seen.pending && !isOpen(now)) say(now, 'a PayPal payment is still going through, but nothing is owed. Look in PayPal: it may need refunding.');
      if (look || seen.pending) { if (seen.refunded) await close(id, link); continue; }
      if (seen.payments.length || seen.gone) await close(id, link);
      // Paid some other way, or void: nobody should be able to pay it again.
      else if (!isOpen(now)) {
        // One PayPal won't switch off mustn't stop the rest being recorded. It's tried again next time.
        const off = await call({ close: link.id }).catch(() => null);
        if (off?.ok) await close(id, link);
        else say(now, 'nothing is owed, but its PayPal link couldn’t be switched off. Cancel it in PayPal so nobody pays twice.');
      }
    }
  }
  return out;
}
