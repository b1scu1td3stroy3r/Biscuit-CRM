// packages/storage/src/cardOrders.ts
//
// Purchase orders paid for by card as they're placed. The payment and its ledger
// entries are saved together, and when the supplier's invoice turns up there's
// nothing left to pay (approveSupplierInvoice in stockStore.ts).

import { db, JournalEntry } from './db';
import { loadInvoiceSettings } from './invoiceSettings';
import { posting, SOURCE } from './postings';
import { addRecord } from './recordTables';
import { randomRef } from './refs';
import { dayHere } from './country';
import { buyCode, chargesTax, postingsForBankLine } from './vat';

const MARK = ' (Corporate Card Upfront)';
export interface CardPayment { id: string; type: 'outgoing'; category: 'Supplier Payable'; reference: string; counterparty: string; grossAmount: number; vatAmount: number; netAmount: number; status: 'Settled'; paymentMethod: 'Corporate Card'; timestamp: string }

export const isCardOrder = (t: { type?: string; reference?: string; status?: string }) => t.type === 'outgoing' && t.status === 'Settled' && !!t.reference?.endsWith(MARK);

/** The cost, and the VAT if this business can claim it back, straight out of the bank. Left to be ticked off against the statement. */
export function cardOrderPostings(t: Pick<CardPayment, 'reference' | 'counterparty' | 'grossAmount' | 'netAmount' | 'vatAmount' | 'timestamp'>, registered: boolean): JournalEntry[] {
  return postingsForBankLine({ date: dayHere(t.timestamp), description: `Paid ${t.counterparty} by card for ${t.reference.replace(MARK, '')}`, amount: t.grossAmount, type: 'DEBIT' }, registered ? buyCode(t.netAmount, t.vatAmount) : buyCode(t.grossAmount, 0), t.reference)
    .map((e) => ({ ...e, reconciled: false }));
}

export async function payOrderByCard(o: { poNumber: string; vendorName: string; net: number; vat: number }, at = new Date().toISOString()): Promise<CardPayment> {
  const gross = Math.round((o.net + o.vat) * 100) / 100;
  const paid: CardPayment = { id: randomRef('TX', 10), type: 'outgoing', category: 'Supplier Payable', reference: `${o.poNumber}${MARK}`, counterparty: o.vendorName, grossAmount: gross, vatAmount: o.vat, netAmount: o.net, status: 'Settled', paymentMethod: 'Corporate Card', timestamp: at };
  const registered = chargesTax((await loadInvoiceSettings()).company);
  await db.transaction('rw', db.table('financialTransactions'), db.journalEntries, async () => {
    await addRecord('financialTransactions', paid as any);
    await db.journalEntries.bulkAdd(posting(cardOrderPostings(paid, registered), SOURCE.billPayment(paid.id)) as JournalEntry[]);
  });
  return paid;
}

/** How a supplier's bill names the order it's for. How it was paid is added after that. */
export const forOrder = (poNumber: string) => `[PO: ${poNumber}]`;

/**
 * Bills for the whole of an order that was paid by card as well, by the bill's
 * ID. Until 29 December 2026, approving the invoice for one added the whole bill
 * to pay again. A bill for only what the invoice came to over the card payment
 * is marked `overCard`, and isn't one of these.
 */
export function billedAgain(money: any[]): Map<string, CardPayment> {
  const cards = new Map<string, CardPayment>((money as CardPayment[]).filter(isCardOrder).map((t) => [`${forOrder(t.reference.slice(0, -MARK.length))}|${t.counterparty}`, t]));
  const out = new Map<string, CardPayment>();
  if (cards.size) for (const b of money) {
    const card = b.type === 'outgoing' && !b.overCard && cards.get(`${/\[PO: [^\]]+\]/.exec(b.reference || '')?.[0]}|${b.counterparty}`);
    if (card) out.set(b.id, card);
  }
  return out;
}

/** Whether a card payment has reached the ledger. */
export const cardInBooks = async (id: string) => (await db.journalEntries.filter((e) => e.source === SOURCE.billPayment(id)).count()) > 0;

/** What was paid by card for an order, or nothing. */
export async function paidByCard(poNumber: string): Promise<CardPayment | undefined> {
  return (await db.table('financialTransactions').toArray()).find((t: any) => isCardOrder(t) && t.reference === `${poNumber}${MARK}`) as CardPayment | undefined;
}
