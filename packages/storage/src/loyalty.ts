// packages/storage/src/loyalty.ts
//
// Loyalty: spend so much, earn money off. What counts is what a customer has
// really paid, so there are no points to keep: it's worked out from their
// invoices each time. A reward is a promo code of their own that works once.

import type { Contact } from './db';
import type { CreditNote } from './creditNotes';
import { belongsTo, Invoice } from './invoicing';
import type { PriceRule } from './pricing';
import { reallyPaid } from './referrals';
import { homeSign } from './homeCurrency';

export interface Loyalty { /** Pounds before VAT for each reward. */ spend: number; /** Percent off. */ off: number; /** How long a reward lasts. */ days: number; /** Invoices from this day count. */ since: string }

export function cleanLoyalty(raw: unknown): Loyalty | undefined {
  const l = raw as Loyalty | undefined;
  if (!l || typeof l !== 'object' || ![l.spend, l.off, l.days].every((n) => Number.isFinite(n)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(l.since))) return undefined;
  return { spend: l.spend, off: l.off, days: l.days, since: l.since };
}
export function loyaltyProblem(l: Loyalty): string | null {
  if (!(l.spend >= 1)) return `Loyalty: a reward must take at least ${homeSign()}1 of spending.`;
  if (!(l.off > 0 && l.off <= 100)) return 'Loyalty: the reward goes from more than 0 to 100%.';
  if (!(Number.isInteger(l.days) && l.days >= 1 && l.days <= 730)) return 'Loyalty: a reward lasts 1 to 730 days.';
  return null;
}

export interface Standing { contact: Contact; spent: number; /** Towards the next one. */ towards: number; earned: number; rewards: PriceRule[]; due: number }
const r2 = (n: number) => Math.round(n * 100) / 100;

export function standing(contact: Contact, invoices: Invoice[], credits: CreditNote[], rules: PriceRule[], l: Loyalty): Standing {
  const mine = invoices.filter((i) => belongsTo(i, contact as { id?: number; syncId?: string }) && String(i.issueDate || '') >= l.since);
  const spent = r2(reallyPaid(mine, credits).reduce((t, x) => t + x.net, 0)), earned = Math.floor((spent + 0.001) / l.spend);
  const rewards = rules.filter((r) => r.reward && r.codeFor === contact.id && r.createdAt.slice(0, 10) >= l.since);
  // A refund can take back one already given. Nobody's asked for it back; the next just takes longer.
  return { contact, spent, earned, rewards, due: Math.max(0, earned - rewards.length), towards: r2(Math.max(0, spent - Math.max(earned, rewards.length) * l.spend)) };
}
export function standings(contacts: Contact[], invoices: Invoice[], credits: CreditNote[], rules: PriceRule[], l: Loyalty): Standing[] {
  return contacts.filter((c) => !c.isDeleted).map((c) => standing(c, invoices, credits, rules, l)).filter((s) => s.spent > 0 || s.rewards.length)
    .sort((a, b) => b.due - a.due || b.towards - a.towards || b.spent - a.spent);
}
