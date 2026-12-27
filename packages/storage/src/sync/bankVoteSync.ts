// packages/storage/src/sync/bankVoteSync.ts
//
// Carries bankVotes.ts through team sync. A vote's author is the account that
// Google Drive or SharePoint says wrote the file it came in, or on a folder or
// your own server, the device whose key signed it. If anyone changes a
// colleague's vote it becomes their own, so the most they can do is put the
// payment back on hold.

import { newRecordId } from '../contract/ids';
import { db } from '../db';
import { BankVote, storedBook, teamBankState, VoteBook, VOTES_KEY } from '../bankVotes';
import { localDocs } from '../localDocs';
import { BANK_KEY, BankDetails, HowChecked, sameBank, storedBanksAndChecks, supplierKey, tidyBank } from '../paymentGuard';
import { loadStructure } from '../approvals';
import { line } from '../webForms';
import type { SyncEngine } from './engine';

export const BANK_VOTE = 'bankVote';
export const BANK_VOTES_EVENT = 'biscuit-bank-votes';
const HOW: HowChecked[] = ['rang', 'person', 'paid'];

/** Every vote in the space, checked, with who really cast it. */
export function votesIn(engine: SyncEngine, spaceId: string): BankVote[] {
  return engine.list(BANK_VOTE).filter((r) => r.spaceId === spaceId).flatMap((r): BankVote[] => {
    const d = r.data as any, bank = tidyBank(d), supplier = supplierKey(line(d.supplier));
    if (!bank || !supplier || !['entered', 'confirmed'].includes(d.act)) return [];
    return [{ id: r.id, supplier, ...bank, act: d.act, how: HOW.includes(d.how) ? d.how : undefined, number: line(d.number, 40) || undefined, name: line(d.name, 80) || 'Someone', at: Number.isNaN(Date.parse(d.at)) ? '' : new Date(d.at).toISOString(), author: engine.authorOf(r).toLowerCase(), version: r.version }];
  });
}

async function saveBook(book: VoteBook): Promise<void> {
  const value = JSON.stringify(book);
  if (value === JSON.stringify(await storedBook())) return;
  await db.localDocs.put({ key: VOTES_KEY, value, updatedAt: new Date().toISOString() });
  localDocs.setItem(VOTES_KEY, value);
  globalThis.dispatchEvent?.(new Event(BANK_VOTES_EVENT));
}

/** Brings this device's copy up to date, and fills in the newest details the team has. */
export async function followBankVotes(engine: SyncEngine, spaceId: string): Promise<void> {
  if (!(await loadStructure()).twoForPayments) return;
  const book: VoteBook = { ...(await storedBook()), me: engine.authorOf({ spaceId, version: null }).toLowerCase(), votes: votesIn(engine, spaceId) };
  const { banks } = await storedBanksAndChecks();
  const newest = new Map<string, BankVote>();
  for (const v of book.votes) if (v.version > (newest.get(v.supplier)?.version || '')) newest.set(v.supplier, v);
  const next: Record<string, BankDetails> = Object.assign(Object.create(null), banks);
  let changed = false;
  for (const [supplier, v] of newest) {
    if (v.version <= (book.taken[supplier] || '')) continue;
    book.taken[supplier] = v.version;
    if (sameBank(tidyBank(next[supplier]), v)) continue;
    next[supplier] = { sortCode: v.sortCode, accountNumber: v.accountNumber };
    changed = true;
  }
  if (changed) {
    const value = JSON.stringify(next);
    await db.localDocs.put({ key: BANK_KEY, value, updatedAt: new Date().toISOString() });
    localDocs.setItem(BANK_KEY, value);
  }
  await saveBook(book);
}

export interface Cast { supplier: string; seen: BankDetails; act: 'entered' | 'confirmed'; name: string; how?: HowChecked; number?: string }

/** Casts a vote for exactly what the person was looking at, if they're allowed to. */
export async function castBankVote(engine: SyncEngine, spaceId: string, c: Cast): Promise<void> {
  const supplier = supplierKey(c.supplier), bank = tidyBank(c.seen);
  const { banks } = await storedBanksAndChecks();
  if (!supplier || !bank || !sameBank(bank, tidyBank(Object.hasOwn(banks, supplier) ? banks[supplier] : undefined))) throw new Error('These bank details have changed since you opened this. Look at them again.');
  const me = engine.authorOf({ spaceId, version: null }).toLowerCase();
  const state = teamBankState(supplier, banks, { me, votes: votesIn(engine, spaceId), taken: {} });
  if (c.act === 'confirmed') {
    if (state.state !== 'waiting') throw new Error('There’s nothing waiting to be confirmed for these details. Look at them again.');
    if (state.mine) throw new Error('You entered these details, so somebody else needs to confirm them.');
    if (!c.how) throw new Error('Say how you checked.');
    if (c.how === 'paid' && state.last) throw new Error('These details are different from the ones confirmed before, so ring the supplier or check in person.');
    if (c.how === 'rang' && String(c.number || '').replace(/\D/g, '').length < 6) throw new Error('Add the number you rang.');
  }
  engine.put(spaceId, BANK_VOTE, newRecordId(), { supplier, ...bank, act: c.act, name: line(c.name, 80) || 'Someone', at: new Date().toISOString(), ...(c.act === 'confirmed' ? { how: c.how, ...(c.how === 'rang' ? { number: line(c.number, 40) } : {}) } : {}) });
}
