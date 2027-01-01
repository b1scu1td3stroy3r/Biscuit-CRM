// packages/storage/src/referrals.ts
//
// Who sent each customer, what those customers went on to spend, and what the
// person who sent them is owed. Pure rules. The reward itself is a promise the
// business makes: Biscuit says when it's due and keeps a note once it's given,
// but it doesn't move any money or post anything to the books.

import { locale, taxWord } from './country';
import type { Contact } from './db';
import type { CreditNote } from './creditNotes';
import { belongsTo, CREDIT_METHOD, Invoice, invoiceTotals } from './invoicing';
import { homeSign } from './homeCurrency';

/** Saved with the business set-up. No reward means referrals are still counted. */
export interface ReferralReward { kind: 'amount' | 'percent'; value: number }
/** On the new customer's record, once the person who sent them has had their thank-you. */
export interface RewardGiven { amount: number; at: string; by: string; note?: string }

export const tidy = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 120) : '');

export function cleanReward(raw: unknown): ReferralReward | undefined {
  const r = raw as ReferralReward | undefined;
  if (!r || typeof r !== 'object' || !['amount', 'percent'].includes(r.kind) || !Number.isFinite(r.value)) return undefined;
  return { kind: r.kind, value: r.value };
}
export function rewardProblem(r: ReferralReward): string | null {
  if (!(r.value > 0)) return 'Referrals: the reward must be more than nothing.';
  return r.kind === 'percent' && r.value > 100 ? 'Referrals: the reward can’t be over 100%.' : null;
}
export const saysReward = (r: ReferralReward) => (r.kind === 'amount' ? `${homeSign()}${r.value.toLocaleString(locale(), { minimumFractionDigits: r.value % 1 ? 2 : 0, maximumFractionDigits: 2 })}` : `${r.value}% of their first invoice, before ${taxWord()}`);

export const isReferred = (c: Pick<Contact, 'referredById' | 'referredBy'>) => typeof c.referredById === 'number' || !!tidy(c.referredBy);
export const given = (c: Pick<Contact, 'referralReward'>): RewardGiven | null => {
  const g = c.referralReward as RewardGiven | undefined;
  return g && typeof g === 'object' && Number.isFinite(g.amount) && typeof g.at === 'string' ? g : null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Referred {
  contact: Contact;
  /** What they've been invoiced, before VAT, less anything credited. */
  sales: number;
  state: 'waiting' | 'due' | 'given' | 'none';
  /** What's due, or was given. */
  reward: number;
  /** The invoice that earned it, and when it was paid. */
  invoice?: string;
  paidOn?: string;
}
export interface Referrer { key: string; name: string; contactId?: number; people: Referred[]; sales: number; due: number; given: number }

/** An invoice's worth before VAT, in pounds, less credit notes against it. */
const worth = (i: Invoice, credits: CreditNote[]) => r2(invoiceTotals(i).netGBP - credits.filter((n) => n.invoiceNumber && n.invoiceNumber === i.number).reduce((a, n) => a + (Number(n.amount) || 0), 0));

/** The first invoice they've really paid. One cleared by a credit note alone wasn't, and neither was one brought in from older books. */
export function firstPaid(mine: Invoice[], credits: CreditNote[]): { invoice: Invoice; on: string; net: number } | null {
  const paid = mine
    .filter((i) => i.status === 'paid' && !i.importedFrom)
    .map((invoice) => ({ invoice, on: invoice.payments.filter((p) => p.method !== CREDIT_METHOD).map((p) => p.date).sort().at(-1) || '', net: worth(invoice, credits) }))
    .filter((x) => x.on && x.net > 0);
  return paid.sort((a, b) => a.on.localeCompare(b.on) || a.invoice.number.localeCompare(b.invoice.number))[0] ?? null;
}

/** Invoices they've really paid, and what each came to before VAT. */
export const reallyPaid = (mine: Invoice[], credits: CreditNote[]) =>
  mine.filter((i) => i.status === 'paid' && !i.importedFrom && i.payments.some((p) => p.method !== CREDIT_METHOD)).map((invoice) => ({ invoice, net: worth(invoice, credits) })).filter((x) => x.net > 0);

export function referrals(contacts: Contact[], invoices: Invoice[], credits: CreditNote[], reward?: ReferralReward): Referrer[] {
  const people = contacts.filter((c) => !c.isDeleted), byId = new Map(people.map((c) => [c.id, c]));
  const out = new Map<string, Referrer>();
  for (const c of people) {
    if (!isReferred(c)) continue;
    const from = typeof c.referredById === 'number' && c.referredById !== c.id ? byId.get(c.referredById) : undefined;
    const name = from ? from.company || from.name : tidy(c.referredBy) || 'Someone no longer in Biscuit CRM';
    const key = from ? `c:${from.id}` : `n:${name.toLowerCase()}`;
    const mine = invoices.filter((i) => i.status !== 'draft' && i.status !== 'void' && belongsTo(i, c as { id?: number; syncId?: string }));
    const had = given(c), first = firstPaid(mine, credits);
    const due = reward && first ? (reward.kind === 'amount' ? r2(reward.value) : r2((first.net * reward.value) / 100)) : 0;
    const row: Referred = {
      contact: c, sales: r2(mine.reduce((a, i) => a + worth(i, credits), 0)),
      state: had ? 'given' : !reward ? 'none' : first ? 'due' : 'waiting', reward: had ? had.amount : due,
      ...(first ? { invoice: first.invoice.number, paidOn: first.on } : {}),
    };
    let r = out.get(key);
    if (!r) out.set(key, (r = { key, name, contactId: from?.id, people: [], sales: 0, due: 0, given: 0 }));
    r.people.push(row);
    r.sales = r2(r.sales + row.sales);
    if (row.state === 'due') r.due = r2(r.due + row.reward);
    if (row.state === 'given') r.given = r2(r.given + row.reward);
  }
  for (const r of out.values()) r.people.sort((a, b) => Number(b.state === 'due') - Number(a.state === 'due') || b.sales - a.sales);
  return [...out.values()].sort((a, b) => Number(b.due > 0) - Number(a.due > 0) || b.sales - a.sales || a.name.localeCompare(b.name));
}
