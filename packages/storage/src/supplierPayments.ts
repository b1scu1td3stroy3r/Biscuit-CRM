// packages/storage/src/supplierPayments.ts
//
// Turns supplier bills waiting to be paid into a file for the bank. The checks
// are made here, on what's stored at that moment and in one transaction, so no
// screen, second tab or colleague's edit can get an unconfirmed account into a
// file, or the same bill into two.

import { db } from './db';
import { billedAgain } from './cardOrders';
import { loadStructure } from './approvals';
import { needsTwo, storedBook, teamBankState } from './bankVotes';
import { buildPaymentCsv, buildStandard18, BuiltBatch, PayerAccount, SupplierPayment } from './bacs';
import { bankState, isHeld, storedBanksAndChecks, supplierKey, tidyBank } from './paymentGuard';
import { billReference, isForeign, SupplierBill } from './supplierBills';
import { randomRef } from './refs';

export interface PayableBill extends SupplierBill {
  id: string;
  category?: string;
  status?: string;
  counterparty: string;
  grossAmount: number;
  /** Set once it's in a payment file, so it can't go in another. */
  bacsBatchRef?: string;
  bacsExportedAt?: string;
}

const PAYABLE = new Set(['Supplier Payable', 'Shipping Courier']);
/** Bacs only pays pounds, so a bill in another currency never goes in a file. */
export const waitingToPay = (t: { category?: string; status?: string; currency?: string }) => PAYABLE.has(String(t.category)) && t.status === 'Pending' && !isForeign(t);

export async function makePaymentFile(o: { ids: string[]; payer: PayerAccount; format: 'std18' | 'csv'; references?: Record<string, string> }): Promise<BuiltBatch & { batchRef: string }> {
  const bills = db.table<PayableBill, string>('financialTransactions');
  return db.transaction('rw', bills, db.localDocs, db.settings, async () => {
    const book = await storedBook(), two = needsTwo(await loadStructure(), book);
    const rows = await bills.bulkGet([...new Set(o.ids)]);
    const { banks, checks } = await storedBanksAndChecks();
    const twice = billedAgain(await bills.toArray());
    const payments = rows.map((b): SupplierPayment => {
      if (!b || !waitingToPay(b)) throw new Error('One of these bills has been paid or removed since you opened this. Look at the list again.');
      if (twice.has(b.id)) throw new Error(`${b.counterparty}: ${billReference(b)} was paid by card when it was ordered, so it can’t go in a payment file.`);
      if (b.bacsBatchRef) throw new Error(`${b.counterparty}: this bill is already in payment file ${b.bacsBatchRef}.`);
      if (isHeld(two ? teamBankState(b.counterparty, banks, book) : bankState(b.counterparty, banks, checks))) throw new Error(`${b.counterparty}: their bank details haven’t been confirmed${two ? ' by a second person' : ''}, so this payment is on hold.`);
      const key = supplierKey(b.counterparty);
      const bank = tidyBank(Object.hasOwn(banks, key) ? banks[key] : undefined) || { sortCode: '', accountNumber: '' };
      return { id: b.id, payeeName: b.counterparty, ...bank, amount: b.grossAmount, reference: o.references?.[b.id] ?? billReference(b) };
    });
    const built = o.format === 'std18' ? buildStandard18(o.payer, payments) : buildPaymentCsv(o.payer, payments);
    const batchRef = randomRef('BACS', 8);
    const bacsExportedAt = new Date().toISOString();
    for (const p of payments) await bills.update(p.id, { bacsBatchRef: batchRef, bacsExportedAt } as Partial<PayableBill>);
    return { ...built, batchRef };
  });
}

/** Puts a file's unpaid bills back on the list, for when it never went to the bank. */
export async function cancelPaymentFile(batchRef: string): Promise<number> {
  const bills = db.table<PayableBill, string>('financialTransactions');
  return db.transaction('rw', bills, async () => {
    const rows = await bills.filter((b) => !!batchRef && b.bacsBatchRef === batchRef && waitingToPay(b)).toArray();
    for (const b of rows) await bills.update(b.id, { bacsBatchRef: undefined, bacsExportedAt: undefined } as Partial<PayableBill>);
    return rows.length;
  });
}
