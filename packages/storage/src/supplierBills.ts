// packages/storage/src/supplierBills.ts
//
// The ledger entries for a supplier's bill, from whichever screen it came.

import { db, JournalEntry } from './db';
import { liveEntries } from './postings';
import { ACCOUNTS, postingsForPurchaseInvoice, splitNet, VatCode } from './vat';

export interface SupplierBill {
  id?: string;
  reference?: string;
  /** The supplier's own invoice number. Older bills only have it at the start of `reference`. */
  invoiceNumber?: string;
  counterparty?: string;
  netAmount?: number;
  vatAmount?: number;
  grossAmount?: number;
  vatCode?: VatCode;
}

export const billReference = (tx: SupplierBill) => tx.invoiceNumber || String(tx.reference || '').split(/\s*\[/)[0].trim() || 'PAYMENT';
const billMemo = (tx: SupplierBill) => `Supplier invoice from ${tx.counterparty}`;

/** The VAT code to use: the one chosen, or worked out from the VAT charged on bills saved before it was asked for. */
export function billVatCode(tx: SupplierBill): VatCode {
  if (tx.vatCode) return tx.vatCode;
  const net = Number(tx.netAmount) || 0;
  const vat = Number(tx.vatAmount) || 0;
  return vat === 0 ? 'zero' : Math.abs(vat - splitNet(net, 'reduced').vat) < 0.05 ? 'reduced' : 'standard';
}

/** The cost and its VAT, or nothing if this bill is in the ledger already. */
export async function supplierBillPostings(tx: SupplierBill, date: string, memo = billMemo(tx)): Promise<JournalEntry[]> {
  const reference = billReference(tx);
  const already = liveEntries(await db.journalEntries.where('reference').equals(reference).toArray())
    .some((e) => e.creditAccount === ACCOUNTS.creditors && e.memo?.startsWith(billMemo(tx)));
  if (already) return [];
  const net = Number(tx.netAmount) || Number(tx.grossAmount) || 0;
  return postingsForPurchaseInvoice({ date, reference, memo, net, vat: Number(tx.vatAmount) || 0, code: billVatCode(tx) });
}
