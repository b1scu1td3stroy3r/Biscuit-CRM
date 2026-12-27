// packages/storage/src/bankVotes.ts
//
// Two people for supplier bank details, if the business asks for it
// (Management → Business set-up). One person enters the details, and a
// different one confirms them with the supplier.
//
// Each step is a "vote" for one exact account, shared through team sync. Who
// cast it is taken from the storage (sync/bankVoteSync.ts), never from the vote
// itself, so nobody can confirm in a colleague's name. This file only decides
// what the votes add up to.

import { db } from './db';
import { localDocs } from './localDocs';
import { BankCheck, BankDetails, Held, HowChecked, sameBank, supplierKey, tidyBank } from './paymentGuard';

export const VOTES_KEY = 'biscuit_crm_supplier_bank_votes';

export interface BankVote extends BankDetails {
  id: string;
  supplier: string;
  act: 'entered' | 'confirmed';
  how?: HowChecked;
  number?: string;
  /** As they call themselves, to show. Never used to tell people apart. */
  name: string;
  at: string;
  /** The account or device that wrote it, from the storage. Empty until it has been sent. */
  author: string;
  /** Puts them in order, the same on every device. */
  version: string;
}
/**
 * Whether two people are needed, and on a shared folder or own server, whose
 * computer is whose. It belongs to whoever set it: each device remembers the
 * first author it saw, and takes changes from nobody else unless told to.
 */
export interface BankRule {
  on: boolean;
  /** Device key → the person who uses it. Only needed where storage can't name people. */
  owners: Record<string, string>;
  name: string;
  author: string;
  version: string;
}
export interface VoteBook {
  /** This device, as the storage knows it. */
  me: string;
  votes: BankVote[];
  /** For each supplier, the last details taken from the team, so typing something new isn't undone. */
  taken: Record<string, string>;
  rule?: BankRule;
  /** Somebody else has set the rule since. It changes nothing until a person here accepts it. */
  claim?: BankRule;
}

const empty = (): VoteBook => ({ me: '', votes: [], taken: {} });
export function readBook(text?: string | null): VoteBook {
  try {
    const v = JSON.parse(text || 'null');
    return v && Array.isArray(v.votes) ? { me: String(v.me || ''), votes: v.votes, taken: Object.assign(Object.create(null), v.taken), ...(v.rule ? { rule: v.rule } : {}), ...(v.claim ? { claim: v.claim } : {}) } : empty();
  } catch { return empty(); }
}
export const loadBook = () => readBook(localDocs.getItem(VOTES_KEY));
/** What's stored now, for use inside a transaction. */
export const storedBook = async () => readBook((await db.localDocs.get(VOTES_KEY))?.value);

/** The rule's own setting wins over the business set-up, which any director's computer can change. */
export const needsTwo = (setup: { twoForPayments?: boolean }, book: VoteBook) => !!book.rule?.on || (!!setup.twoForPayments && !(book.rule && !book.rule.on));

/** Accounts name people. Device keys only name computers, so those count as whoever they've been put down to. */
export function personOf(author: string, book: Pick<VoteBook, 'rule'>): string {
  if (!author || author === 'unknown') return '';
  if (!author.startsWith('key:')) return author;
  const owner = book.rule && Object.hasOwn(book.rule.owners, author) ? supplierKey(book.rule.owners[author]) : '';
  return owner && `person:${owner}`;
}

export interface TeamHeld extends Held {
  /** The computer that entered or confirmed them hasn't been put down to anyone. */
  unowned?: boolean;
  /** Who entered the details, when they're waiting for somebody else. */
  enteredBy?: string;
  /** This device entered them, so it can't be the one to confirm. */
  mine?: boolean;
}

/**
 * The newest run of votes for a supplier that are all for the same account.
 * Whoever started it proposed the details; they count once a different person
 * in the same run has confirmed them. A vote for anything else starts again.
 */
export function teamBankState(name: string, banks: Record<string, BankDetails>, book: VoteBook): TeamHeld {
  const key = supplierKey(name);
  const now = tidyBank(Object.hasOwn(banks, key) ? banks[key] : undefined);
  const votes = book.votes.filter((v) => v.supplier === key).sort((a, b) => a.version.localeCompare(b.version));
  let start = votes.length;
  while (start > 0 && sameBank(votes[start - 1], votes[votes.length - 1])) start--;
  const run = votes.slice(start), first = run[0];
  const check = (v: BankVote): BankCheck => ({ sortCode: v.sortCode, accountNumber: v.accountNumber, at: v.at, by: v.name, how: v.how || 'person', ...(v.number ? { number: v.number } : {}) });
  const who = (v: BankVote) => personOf(v.author, book);
  const second = first && who(first) ? run.find((v) => v.act === 'confirmed' && who(v) && who(v) !== who(first)) : undefined;
  // The last account two people agreed on, to show what has changed.
  let last: BankCheck | undefined, opener: BankVote | undefined;
  for (const v of votes) {
    if (!sameBank(v, opener)) opener = v;
    else if (v.act === 'confirmed' && who(v) && who(opener!) && who(v) !== who(opener!)) last = check(v);
  }
  if (!now) return { state: 'missing', last };
  if (!first || !sameBank(now, first)) return { state: last ? 'changed' : 'new', last };
  if (second) return { state: 'ok', last: check(second), enteredBy: first.name };
  return { state: 'waiting', last, enteredBy: first.name, mine: !first.author || first.author === book.me || (!!who(first) && who(first) === personOf(book.me, book)), ...(run.some((v) => v.author.startsWith('key:') && !who(v)) ? { unowned: true } : {}) };
}
