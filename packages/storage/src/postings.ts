// packages/storage/src/postings.ts
//
// How ledger entries stay right when several devices add them.
//
// Entries are never edited or merged. Each belongs to a posting (the entries
// made together), and each posting says what it came from: its source, such as
// "this payment on this invoice". If two people record the same thing while
// apart there are two postings with one source, and only one may count. The
// other is cancelled by a reversing posting, so nothing disappears. Every
// device works this out for itself and gets the same answer (settleLedger in
// sync/ledgerSync.ts), so the IDs here must never depend on the device.

import type { JournalEntry } from './db';

type Entry = Omit<JournalEntry, 'id'>;

/** Belongs to one stored row, not to what it says: never copied to a new entry. */
const ROW_FIELDS = ['id', 'syncId', 'syncHash', 'syncVersion', 'synced', 'source', 'posting', 'line', 'undoes'] as const;

/** A copy of what an entry says, ready to post as a new one. */
export function contentOf<T extends object>(e: T): Entry {
  const out: any = { ...e };
  for (const k of ROW_FIELDS) delete out[k];
  return out;
}

/** The same text for the same input on every device. 106 bits: two different entries won't meet by chance. */
export function stableKey(text: string): string {
  const half = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
  };
  return half(1) + half(2);
}

export const SOURCE = {
  issue: (invoiceId: string) => `issue:${invoiceId}`,
  void: (invoiceId: string) => `void:${invoiceId}`,
  payment: (invoiceId: string, paymentId: string) => `pay:${invoiceId}:${paymentId}`,
  credit: (creditNoteId: string) => `credit:${creditNoteId}`,
  bill: (id: string) => `bill:${id}`,
  billPayment: (transactionId: string) => `billpay:${transactionId}`,
  bankLine: (key: string) => `bank:${key}`,
  till: (shiftId: string, key: string) => `till:${shiftId}:${key}`,
  ticket: (session: string) => `ticket:${session}`,
  ticketRefund: (session: string) => `ticketback:${session}`,
  course: (session: string) => `course:${session}`,
  courseRefund: (session: string) => `courseback:${session}`,
  opening: 'opening',
};

/** Marks entries made together as one posting from one source. */
export function posting<T extends Entry>(entries: T[], source: string, id: string = globalThis.crypto.randomUUID()): T[] {
  return entries.map((e, line) => ({ ...e, source, posting: id, line }));
}

/** Entries that still count: cancelled postings and what cancelled them are left out. For matching and look-ups; totals can use every entry, because the pairs come to nothing. */
export function liveEntries<T extends Partial<JournalEntry>>(entries: T[]): T[] {
  const undone = timesUndone(entries);
  return entries.filter((e) => !e.undoes && !(e.posting && (undone.get(e.posting) ?? 0) % 2));
}

/** How many times each posting has been cancelled or put back. Odd means cancelled. */
export function timesUndone(entries: Partial<JournalEntry>[]): Map<string, number> {
  const by = new Map<string, Set<string>>();
  for (const e of entries) if (e.undoes && e.posting) by.set(e.undoes, (by.get(e.undoes) ?? new Set()).add(e.posting));
  return new Map([...by].map(([k, v]) => [k, v.size]));
}

/**
 * The posting that cancels another (or puts it back, the time after). Same
 * date as the original, so both fall in the same VAT period, and the same ID
 * and content whichever device makes it.
 */
export function undoPosting(entries: JournalEntry[], times: number): Entry[] {
  const target = entries[0].posting!;
  const cancel = times % 2 === 0;
  return entries.map((e, i) => {
    const c = contentOf(e);
    return {
      ...c,
      ...(cancel ? { debitAccount: e.creditAccount, creditAccount: e.debitAccount } : {}),
      memo: `${cancel ? 'Cancelled, recorded elsewhere' : 'Put back'}: ${e.memo}`,
      // Never offered against a bank line.
      reconciled: true,
      source: 'undo', posting: `undo-${times}-${target}`, line: e.line ?? i, undoes: target,
    };
  });
}

/** A bank line's identity on every device: what the bank said, not the number this browser gave it. */
export const bankLineKey = (l: { fingerprint?: string; date: string; description: string; amount: number; type: string }) =>
  stableKey(l.fingerprint || `${l.date}|${l.type}|${Number(l.amount).toFixed(2)}|${l.description}`);
