// packages/storage/src/moneyIn.ts
//
// Money received in a period, for the tiles at the top of the Finance desk.

import { CIS_METHOD } from './cis';
import { CREDIT_METHOD, type Invoice } from './invoicing';

interface Party { id?: number; company?: string; name: string; invoiceStatus?: string; dealValue?: number; updatedAt?: string; invoiceDate?: string }
interface Receipt { type: string; status: string; category: string; counterparty: string; grossAmount: number; timestamp: string }

/**
 * Payments on invoices, plus other money in. A receipt logged alongside an
 * invoice payment (the same customer on the same day) is the same money, so
 * it's counted once.
 */
export function moneyIn(invoices: Invoice[], contacts: Party[], transactions: Receipt[], within: (date: string) => boolean): number {
  const live = invoices.filter((i) => i.status !== 'void');
  const paidOn = new Set<string>();
  const invoiced = new Set<string>();
  let total = 0;
  for (const inv of live) {
    const c = contacts.find((x) => x.id != null && x.id === inv.contactId);
    const names = [inv.customerName, c?.company || c?.name].filter(Boolean) as string[];
    names.forEach((n) => invoiced.add(n));
    for (const p of inv.payments || []) {
      if (p.method === CREDIT_METHOD || p.method === CIS_METHOD) continue; // it lowers what's owed, but no money came in
      names.forEach((n) => paidOn.add(`${n}|${p.date.slice(0, 10)}`));
      if (within(p.date)) total += p.amountGBP;
    }
  }
  const receipts = transactions.filter((t) => t.type === 'incoming' && t.status === 'Settled');
  for (const t of receipts) {
    const same = t.category === 'Customer Settlement' && paidOn.has(`${t.counterparty}|${t.timestamp.slice(0, 10)}`);
    if (!same && within(t.timestamp)) total += t.grossAmount;
  }
  // Customers marked paid before invoices had their own records.
  const settled = new Set(receipts.filter((t) => t.category === 'Customer Settlement').map((t) => t.counterparty));
  for (const c of contacts) {
    const who = c.company || c.name;
    if (c.invoiceStatus !== 'Paid' || invoiced.has(who) || settled.has(who)) continue;
    if (within(c.updatedAt || c.invoiceDate || new Date().toISOString())) total += Number(c.dealValue) || 0;
  }
  return Math.round(total * 100) / 100;
}
