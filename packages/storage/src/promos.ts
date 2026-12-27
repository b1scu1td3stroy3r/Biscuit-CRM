// packages/storage/src/promos.ts
//
// Promo codes. A code is a price rule (pricing.ts) that counts only on a quote
// with the code on it, so it never adds to another rule: the customer gets
// whichever is lower. Pure rules.

import { linePrice, money, PriceBook, PriceRule, typedOff } from './pricing';
import { isExpired, Quote, quoteTotals } from './quoting';

export const tidyCode = (s: unknown): string => (typeof s === 'string' ? s.toUpperCase().replace(/\s+/g, '').slice(0, 20) : '');

const WON = ['accepted', 'converted'], OUT = ['awaiting_approval', 'approved', 'sent'];
/** Quotes a code is used up by: accepted ones, and ones still waiting for an answer. A quote's versions count once. */
export function usedBy(rule: Pick<PriceRule, 'id'>, quotes: Quote[], today: string, except?: string): { won: Quote[]; out: Quote[] } {
  const mine = quotes.filter((q) => q.promo?.id === rule.id && (!except || q.number !== except));
  return { won: mine.filter((q) => WON.includes(q.status)), out: mine.filter((q) => OUT.includes(q.status) && !isExpired(q, today)) };
}

type Draft = Pick<Quote, 'lines' | 'contactId' | 'number'>;
/** What the quote comes to at usual prices, which is what a least spend is measured on. */
const usualTotal = (q: Draft, book: PriceBook, day: string) =>
  Math.round(q.lines.reduce((t, l) => t + l.quantity * (linePrice(l, book, q.contactId, day)?.usual ?? l.unitPrice), 0) * 100) / 100;

/** Whether a code works on this quote today, and if not, why not. */
export function checkCode(text: string, q: Draft, book: PriceBook, quotes: Quote[], day: string): { rule: PriceRule } | { problem: string } {
  const code = tidyCode(text), rule = code ? book.rules.find((r) => r.code === code) : undefined;
  if (!rule) return { problem: code ? `${code} isn’t one of your codes.` : 'Type a code.' };
  if (rule.off) return { problem: `${code} has been switched off.` };
  if (rule.starts && day < rule.starts) return { problem: `${code} hasn’t started yet.` };
  if (rule.ends && day > rule.ends) return { problem: `${code} has ended.` };
  if (rule.codeFor !== undefined && rule.codeFor !== q.contactId) return { problem: `${code} belongs to another customer.` };
  const { won, out } = usedBy(rule, quotes, day, q.number || undefined), all = [...won, ...out];
  if (rule.limit && all.length >= rule.limit) return { problem: rule.limit === 1 ? `${code} is on quote ${all[0].number} already.` : `${code} has been used ${rule.limit} times, which is as many as it allows.` };
  const theirs = rule.onceEach && q.contactId != null && all.find((x) => x.contactId === q.contactId);
  if (theirs) return { problem: `This customer already has ${code} on quote ${theirs.number}.` };
  const short = (rule.minSpend ?? 0) - usualTotal(q, book, day);
  return short > 0 ? { problem: `${code} needs ${money(short)} more on the quote.` } : { rule };
}

/** What a code takes off this quote, before VAT. Nothing if other prices are already as low. */
export function codeSaves(q: Draft, book: PriceBook, day: string, codeId: string): number {
  return Math.round(q.lines.reduce((t, l) => {
    const now = linePrice(l, book, q.contactId, day, codeId);
    if (!now) return t + (l.promo ? (l.quantity * l.unitPrice * typedOff(l, book, q.contactId, day, codeId)) / 100 : 0);
    return l.priced === undefined ? t : t + l.quantity * (linePrice(l, book, q.contactId, day)!.each - now.each);
  }, 0) * 100) / 100;
}

export const saysLimits = (r: PriceRule): string => [
  r.minSpend ? `on ${money(r.minSpend)} or more` : '', r.limit ? (r.limit === 1 ? 'once' : `${r.limit} times in all`) : '', r.onceEach ? 'once for each customer' : '',
].filter(Boolean).join(', ');

export function codeResult(rule: PriceRule, quotes: Quote[], today: string): { won: number; out: number; sales: number } {
  const u = usedBy(rule, quotes, today);
  return { won: u.won.length, out: u.out.length, sales: Math.round(u.won.reduce((t, q) => t + quoteTotals(q).net, 0) * 100) / 100 };
}
