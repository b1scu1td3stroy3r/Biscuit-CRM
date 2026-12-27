// packages/storage/src/paymentGuard.ts
//
// Holds a supplier payment when the bank details are new or have changed, until
// someone confirms them with the supplier. A changed account number is how
// invoice fraud gets paid, whether the request came by email, phone or post, so
// this checks the payment itself.
//
// A confirmation belongs to one exact sort code and account number. Change a
// digit and it no longer counts; put the old details back and the old
// confirmation doesn't come back with them, because the latest one decides.

import { db } from './db';
import { localDocs } from './localDocs';
import { normaliseAccountNumber, normaliseSortCode } from './bacs';
import { glance, isUnproven, oneSlip } from './scamDomains';

export const BANK_KEY = 'biscuit_crm_supplier_bank_details';
export const CHECKS_KEY = 'biscuit_crm_supplier_bank_checks';

export interface BankDetails { sortCode: string; accountNumber: string }
/** rang: on a number you already had. person: face to face. paid: money has reached this exact account before. */
export type HowChecked = 'rang' | 'person' | 'paid';
export interface BankCheck extends BankDetails { at: string; by: string; how: HowChecked; number?: string }
type Banks = Record<string, BankDetails>;
type Checks = Record<string, BankCheck[]>;

export const HOW_LABEL: Record<HowChecked, string> = {
  rang: 'rang them on a number already held',
  person: 'checked face to face',
  paid: 'this account has been paid before',
};

export const supplierKey = (name: string) => String(name || '').trim().toLowerCase();

function own<T>(all: Record<string, T> | null | undefined, key: string): T | undefined {
  return all && Object.hasOwn(all, key) ? all[key] : undefined;
}
function read<T>(text: string | null | undefined): Record<string, T> {
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
export const loadBanks = (): Banks => read<BankDetails>(localDocs.getItem(BANK_KEY));
export const loadChecks = (): Checks => read<BankCheck[]>(localDocs.getItem(CHECKS_KEY));

/** What's stored now, not what this tab read when it opened: another tab may have changed it. */
export async function storedBanksAndChecks(): Promise<{ banks: Banks; checks: Checks }> {
  const [b, c] = await Promise.all([db.localDocs.get(BANK_KEY), db.localDocs.get(CHECKS_KEY)]);
  return { banks: read<BankDetails>(b?.value), checks: read<BankCheck[]>(c?.value) };
}

/** Six and eight digits, or null if either isn't right yet. */
export function tidyBank(d?: Partial<BankDetails>): BankDetails | null {
  const sortCode = normaliseSortCode(d?.sortCode || ''), accountNumber = normaliseAccountNumber(d?.accountNumber || '');
  return sortCode && accountNumber ? { sortCode, accountNumber } : null;
}
export const sameBank = (a?: BankDetails | null, b?: BankDetails | null) => !!a && !!b && a.sortCode === b.sortCode && a.accountNumber === b.accountNumber;

export interface Held {
  /** missing: not filled in yet. new: never confirmed. changed: different from the ones confirmed. waiting: somebody else has to confirm. ok: confirmed. */
  state: 'missing' | 'new' | 'changed' | 'waiting' | 'ok';
  last?: BankCheck;
}

export function bankState(name: string, banks: Banks, checks: Checks): Held {
  const now = tidyBank(own(banks, supplierKey(name)));
  const past = own(checks, supplierKey(name));
  const latest = Array.isArray(past) ? past[past.length - 1] : undefined;
  // A damaged one counts as never confirmed.
  const last = latest && tidyBank(latest) ? latest : undefined;
  if (!now) return { state: 'missing', last };
  if (!last) return { state: 'new' };
  return { state: sameBank(now, tidyBank(last)) ? 'ok' : 'changed', last };
}
export const isHeld = (h: Held) => h.state === 'new' || h.state === 'changed' || h.state === 'waiting';

/** Things worth a second look, whatever has been confirmed. */
export function bankWarnings(name: string, banks: Banks): string[] {
  const key = supplierKey(name), now = tidyBank(own(banks, key));
  const plain = glance(key.replace(/[^\p{L}\p{N}]/gu, ''));
  return Object.keys(banks).flatMap((other) => {
    if (other === key) return [];
    const theirs = tidyBank(own(banks, other));
    if (sameBank(now, theirs)) return [`This is the same account as “${other}”. Two suppliers rarely share one.`];
    const like = glance(other.replace(/[^\p{L}\p{N}]/gu, ''));
    return theirs && plain.length >= 5 && (plain === like || oneSlip(plain, like)) ? [`The name is very close to “${other}”, which has a different account.`] : [];
  });
}

/**
 * Records that the details were confirmed. `seen` is what the person was
 * looking at: if the stored ones have moved on since, nothing is confirmed.
 */
export async function confirmBank(name: string, seen: BankDetails, how: HowChecked, by: string, number = ''): Promise<void> {
  const key = supplierKey(name);
  const { banks, checks } = await storedBanksAndChecks();
  const now = tidyBank(own(banks, key));
  if (!key || !now || !sameBank(now, tidyBank(seen))) throw new Error('These bank details have changed since you opened this. Look at them again before confirming.');
  const past = own(checks, key) || [];
  if (how === 'paid' && past.length) throw new Error('These details are different from the ones confirmed before, so ring the supplier or check in person.');
  if (how === 'rang' && String(number).replace(/\D/g, '').length < 6) throw new Error('Add the number you rang.');
  const check: BankCheck = { ...now, at: new Date().toISOString(), by: String(by || 'Unknown').slice(0, 80), how, ...(how === 'rang' ? { number: String(number).trim().slice(0, 40) } : {}) };
  // A null prototype, so a supplier called "__proto__" is only a name.
  const next: Checks = Object.assign(Object.create(null), checks);
  next[key] = [...past, check].slice(-20);
  const value = JSON.stringify(next);
  await db.localDocs.put({ key: CHECKS_KEY, value, updatedAt: check.at });
  localDocs.setItem(CHECKS_KEY, value);
}

/** Numbers you already hold for a supplier, from customers with that name. Never a lead's: a scammer could have typed it into a website form. */
export function numbersHeld(name: string, contacts: { name?: string; company?: string; phone?: string; stage?: string; isDeleted?: boolean }[]): string[] {
  const key = supplierKey(name);
  return key ? [...new Set(contacts.filter((c) => !c.isDeleted && !isUnproven(c) && c.phone && (supplierKey(c.company || '') === key || supplierKey(c.name || '') === key)).map((c) => c.phone!.trim()))] : [];
}
