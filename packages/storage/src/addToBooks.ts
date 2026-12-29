// packages/storage/src/addToBooks.ts
//
// How a sale, payment, refund or till that anyone can record reaches the books.
// Where the books can't be opened it writes nothing, and booksWaiting.ts finds
// it on a computer that can.

import { db, JournalEntry } from './db';
import { inMoney } from './inMoney';
import { addRecord } from './recordTables';

export async function addEntries(entries: Omit<JournalEntry, 'id'>[]): Promise<void> {
  if (entries.length && !inMoney()) await db.journalEntries.bulkAdd(entries as JournalEntry[]);
}
/** A bill, refund or repayment. */
export async function addBill(bill: Record<string, unknown>): Promise<void> {
  if (!inMoney()) await addRecord('financialTransactions', bill);
}
