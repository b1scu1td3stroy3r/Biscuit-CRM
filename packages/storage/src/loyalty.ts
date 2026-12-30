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

/** What somebody's called once they've paid this much in the last 12 months, and what they get for it. */
export interface Level { id: string; name: string; spend: number; gets: string }
export interface PointsReward { id: string; name: string; points: number }
/** Points instead of a code. How many for each pound before VAT, and what they can be spent on. */
export interface Points { per: number; rewards: PointsReward[] }
/** Points somebody's spent. Never deleted: undoing one keeps it. */
export interface PointsUsed { id: string; contactId: number; what: string; points: number; by: string; at: string; undoneBy?: string; updatedAt: string }
export const MAX_LEVELS = 6, MAX_REWARDS = 20;

export interface Loyalty { /** Pounds before VAT for each reward. */ spend: number; /** Percent off. */ off: number; /** How long a reward lasts. */ days: number; /** Invoices from this day count. */ since: string; levels?: Level[]; points?: Points }

export function cleanLoyalty(raw: unknown): Loyalty | undefined {
  const l = raw as Loyalty | undefined;
  if (!l || typeof l !== 'object' || ![l.spend, l.off, l.days].every((n) => Number.isFinite(n)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(l.since))) return undefined;
  const say = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').slice(0, n) : ''), id = (v: unknown, i: number) => (typeof v === 'string' && /^[\w-]{1,60}$/.test(v) ? v : String(i));
  const levels = (Array.isArray(l.levels) ? l.levels : []).slice(0, MAX_LEVELS).filter((x) => x && typeof x === 'object').map((x, i): Level => ({ id: id(x.id, i), name: say(x.name, 40), spend: Number.isFinite(x.spend) ? x.spend : 0, gets: say(x.gets, 300) }));
  const rewards = (l.points && Array.isArray(l.points.rewards) ? l.points.rewards : []).slice(0, MAX_REWARDS).filter((x) => x && typeof x === 'object').map((x, i): PointsReward => ({ id: id(x.id, i), name: say(x.name, 80), points: Number.isFinite(x.points) ? x.points : 0 }));
  return { spend: l.spend, off: l.off, days: l.days, since: l.since, ...(levels.length ? { levels } : {}), ...(l.points && typeof l.points === 'object' ? { points: { per: Number.isFinite(l.points.per) ? l.points.per : 0, rewards } } : {}) };
}
export function loyaltyProblem(l: Loyalty): string | null {
  if (!(l.spend >= 1)) return `Loyalty: a reward must take at least ${homeSign()}1 of spending.`;
  if (!(l.off > 0 && l.off <= 100)) return 'Loyalty: the reward goes from more than 0 to 100%.';
  if (!(Number.isInteger(l.days) && l.days >= 1 && l.days <= 730)) return 'Loyalty: a reward lasts 1 to 730 days.';
  for (const x of l.levels ?? []) if (!x.name.trim()) return 'Loyalty: give each level a name.'; else if (!(x.spend > 0)) return `Loyalty: ${x.name} has to take some spending to reach.`;
  if (new Set((l.levels ?? []).map((x) => x.spend)).size !== (l.levels ?? []).length) return 'Loyalty: two levels take the same spending.';
  if (l.points) {
    if (!(l.points.per > 0 && l.points.per <= 1000)) return `Loyalty: people earn from more than 0 to 1,000 points for each ${homeSign()}1.`;
    if (!l.points.rewards.length) return 'Loyalty: add something points can be spent on.';
    for (const x of l.points.rewards) if (!x.name.trim()) return 'Loyalty: say what each reward is.'; else if (!(Number.isInteger(x.points) && x.points >= 1)) return `Loyalty: ${x.name} has to cost a whole number of points.`;
  }
  return null;
}

/** Which level somebody's on, from what they've paid in the 12 months up to today, and how far the next one is. */
export function levelOf(contact: Contact, invoices: Invoice[], credits: CreditNote[], l: Loyalty, today: string): { level?: Level; next?: Level; more: number; spent: number } {
  const from = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`, mine = invoices.filter((i) => belongsTo(i, contact as { id?: number; syncId?: string }) && String(i.issueDate || '') > from && String(i.issueDate || '') <= today);
  const spent = r2(reallyPaid(mine, credits).reduce((t, x) => t + x.net, 0)), all = [...(l.levels ?? [])].sort((a, b) => a.spend - b.spend), next = all.find((x) => x.spend > spent);
  return { level: all.filter((x) => x.spend <= spent).pop(), next, more: next ? r2(next.spend - spent) : 0, spent };
}
/** Points earned from what they've paid, less what they've spent. A refund can take it below nothing: they aren't asked for it back. */
export function pointsOf(contact: Contact, spent: number, used: PointsUsed[], l: Loyalty): { earned: number; used: number; left: number } {
  const earned = Math.floor(Math.round(spent * 100) * (l.points?.per ?? 0) / 100 + 1e-6), gone = used.filter((u) => u.contactId === contact.id && !u.undoneBy && u.at.slice(0, 10) >= l.since).reduce((t, u) => t + u.points, 0);
  return { earned, used: gone, left: earned - gone };
}

export interface Standing { contact: Contact; spent: number; /** Towards the next one. */ towards: number; earned: number; rewards: PriceRule[]; due: number }
const r2 = (n: number) => Math.round(n * 100) / 100;

export function standing(contact: Contact, invoices: Invoice[], credits: CreditNote[], rules: PriceRule[], l: Loyalty): Standing {
  const mine = invoices.filter((i) => belongsTo(i, contact as { id?: number; syncId?: string }) && String(i.issueDate || '') >= l.since);
  const spent = r2(reallyPaid(mine, credits).reduce((t, x) => t + x.net, 0)), earned = Math.floor((spent + 0.001) / l.spend);
  const rewards = rules.filter((r) => r.reward && r.codeFor === contact.id && r.createdAt.slice(0, 10) >= l.since);
  // A refund can take back one already given. Nobody's asked for it back; the next just takes longer.
  return { contact, spent, earned, rewards, due: l.points ? 0 : Math.max(0, earned - rewards.length), towards: r2(Math.max(0, spent - Math.max(earned, rewards.length) * l.spend)) };
}
export function standings(contacts: Contact[], invoices: Invoice[], credits: CreditNote[], rules: PriceRule[], l: Loyalty): Standing[] {
  return contacts.filter((c) => !c.isDeleted).map((c) => standing(c, invoices, credits, rules, l)).filter((s) => s.spent > 0 || s.rewards.length)
    .sort((a, b) => b.due - a.due || b.towards - a.towards || b.spent - a.spent);
}
