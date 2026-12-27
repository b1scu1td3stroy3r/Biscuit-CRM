// packages/storage/src/supplierBills.ts
//
// The ledger entries for a supplier's bill, from whichever screen it came.

import { db, JournalEntry } from './db';
import { liveEntries } from './postings';
import type { BillCis } from './cis';
import { onAccount } from './costKinds';
import { ACCOUNTS, postingsForPurchaseInvoice, rateFor, splitNet, VatCode } from './vat';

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
  /** The ledger account for the cost (costKinds.ts). */
  costAccount?: string;
  /** Tax held back under the Construction Industry Scheme. `grossAmount` is then what the subcontractor is paid. */
  cis?: BillCis;
  /** The supplier charged no VAT, and this business accounts for it instead. `vatCode` says the rate. */
  reverseCharge?: boolean;
}

/** The cost and its VAT, owed to the supplier. */
export function billPostings(tx: SupplierBill, date: string, memo = billMemo(tx)): JournalEntry[] {
  const net = Number(tx.netAmount) || Number(tx.grossAmount) || 0;
  const code = billVatCode(tx), reference = billReference(tx);
  const entries = onAccount(postingsForPurchaseInvoice({ date, reference, memo, net, vat: tx.reverseCharge ? 0 : Number(tx.vatAmount) || 0, code }), tx.costAccount);
  const due = tx.reverseCharge && rateFor(code) ? splitNet(net, code).vat : 0;
  // Due to HMRC in box 1 and reclaimed in box 4: it comes to nothing, but both have to show.
  if (due) entries.push({ ...entries[0], memo: `Reverse charge VAT: ${memo}`, debitAccount: ACCOUNTS.inputVat, creditAccount: ACCOUNTS.outputVat, amount: due });
  return entries;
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
  return billPostings(tx, date, memo);
}
