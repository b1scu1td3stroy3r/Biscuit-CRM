// packages/storage/src/cardPayouts.ts
//
// Card payments taken through Stripe don't reach the bank one by one. Stripe
// holds them, takes its fee, and pays out what's left in one go. So they wait
// in an account of their own, and when the payout turns up on the bank
// statement, the difference is the fee.

import { db, BankStatementLine, JournalEntry } from './db';
import { toIsoDate } from './dates';
import { bankLineKey, liveEntries, posting, SOURCE } from './postings';
import { ACCOUNTS } from './vat';

export const STRIPE_BALANCE = '1210 Stripe Balance';
export const CARD_FEES = '7901 Bank and Card Charges';
/** Payment methods that mean the money is with Stripe. */
export const STRIPE_METHODS = ['Card (Stripe link)', 'Card (Stripe)'];
export const heldByStripe = (method: string) => STRIPE_METHODS.includes(method);

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
export interface Waiting { source: string; date: string; label: string; amount: number }

/** Card payments that no payout has covered yet, oldest first. */
export function waitingPayouts(ledger: JournalEntry[]): Waiting[] {
  const live = liveEntries(ledger) as (JournalEntry & { covers?: string[] })[];
  const covered = new Set(live.flatMap((e) => e.covers ?? []));
  return live.filter((e) => e.debitAccount === STRIPE_BALANCE && e.source && !covered.has(e.source))
    .map((e) => ({ source: e.source!, date: toIsoDate(e.entryDate) || '', label: e.memo || e.reference, amount: Number(e.amount) || 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** The most a fee could reasonably be: 5% and 50p a payment covers non-UK cards. */
const believable = (picked: Waiting[], paidOut: number) => {
  const total = picked.reduce((t, w) => t + pence(w.amount), 0), fee = total - pence(paidOut);
  return picked.length > 0 && fee >= 0 && fee <= total * 0.05 + picked.length * 50;
};
export const feeFor = (picked: Waiting[], paidOut: number) => (picked.reduce((t, w) => t + pence(w.amount), 0) - pence(paidOut)) / 100;

/** Which payments a payout most likely covers. Stripe pays out in order, so it's a run of them. */
export function likelyPayout(line: Pick<BankStatementLine, 'date' | 'amount' | 'type' | 'description'>, waiting: Waiting[]): Waiting[] | null {
  const date = toIsoDate(line.date);
  if (line.type !== 'CREDIT' || !date || !/stripe/i.test(line.description)) return null;
  const before = waiting.filter((w) => w.date <= date);
  for (let from = 0; from < before.length; from++) for (let to = from + 1; to <= before.length; to++) if (believable(before.slice(from, to), line.amount)) return before.slice(from, to);
  return null;
}

/** Records a payout: what reached the bank, and Stripe's fee. */
export async function recordPayout(lineId: number, sources: string[]): Promise<number> {
  return db.transaction('rw', db.bankLines, db.journalEntries, async () => {
    const line = await db.bankLines.get(lineId);
    if (!line || line.status !== 'PENDING') throw new Error('This bank line is already dealt with.');
    if (line.type !== 'CREDIT') throw new Error('A payout is money coming in.');
    const picked = waitingPayouts(await db.journalEntries.toArray()).filter((w) => sources.includes(w.source));
    if (!picked.length || picked.length !== new Set(sources).size) throw new Error('One of those payments has already been paid out. Look again.');
    const fee = feeFor(picked, line.amount);
    if (fee < 0) throw new Error('Those payments come to less than reached your bank. Tick the others it covers.');
    if (!believable(picked, line.amount)) throw new Error(`That would make Stripe’s fee £${fee.toFixed(2)}, which is too much. Untick any payments this payout doesn’t cover.`);
    const key = bankLineKey(line), date = toIsoDate(line.date) || line.date, createdAt = new Date().toISOString();
    const base = { entryDate: date, reference: `PAYOUT-${key.slice(0, 8).toUpperCase()}`, creditAccount: STRIPE_BALANCE, reconciled: true, createdAt };
    const entries: (JournalEntry & { covers?: string[] })[] = [{ ...base, memo: `Paid out by Stripe: ${picked.length} card payment${picked.length === 1 ? '' : 's'}`, debitAccount: ACCOUNTS.bank, amount: Number(line.amount), covers: picked.map((w) => w.source) }];
    // Taking card payments is exempt from VAT, so there's none to reclaim.
    if (fee > 0) entries.push({ ...base, memo: 'Stripe’s fee', debitAccount: CARD_FEES, amount: fee, vatCode: 'exempt', vatRate: 0 });
    await db.journalEntries.bulkAdd(posting(entries, SOURCE.bankLine(key)));
    await db.bankLines.update(lineId, { status: 'RECONCILED', matchedTo: { kind: 'posted', label: `Stripe payout, £${fee.toFixed(2)} fee` } });
    return fee;
  });
}
