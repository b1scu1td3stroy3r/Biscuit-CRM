// packages/storage/src/cardCurrencies.ts
//
// What card payments can be taken in. It's always the currency a company keeps its
// books in, so what's charged, what's owed and what's in the ledger are one number.
// The server uses this too (app/api/stripe). No database here.
//
// The least Stripe takes, in cents, from docs.stripe.com/currencies on 28 December
// 2026. Every one has hundredths. It gives none for the Chinese yuan, so that's out.

const LEAST = { gbp: 30, eur: 50, usd: 50, cad: 50, aud: 50, nzd: 50, chf: 50, sek: 300, nok: 300, dkk: 250, pln: 200, czk: 1500, zar: 50, inr: 50, aed: 200, sgd: 50, hkd: 400 } as const;
export type CardCurrency = keyof typeof LEAST;

/** As Stripe writes it, or null if cards can't be taken in it. Nothing said is pounds, as it always was. */
export function cardCurrency(v: unknown): CardCurrency | null {
  if (v === undefined || v === null) return 'gbp';
  const c = String(v).toLowerCase();
  return Object.hasOwn(LEAST, c) ? (c as CardCurrency) : null;
}
export const leastCents = (c: CardCurrency): number => LEAST[c];
/** "£0.30" or "USD 0.50" */
export const leastWords = (c: CardCurrency): string => `${c === 'gbp' ? '£' : `${c.toUpperCase()} `}${(LEAST[c] / 100).toFixed(2)}`;
/** The most the fixed part of a card fee could be on one payment: 50p, or more in a currency worth less. */
export const mostFixedFee = (c: string): number => Math.max(50, leastCents(cardCurrency(c) ?? 'gbp'));

/** What a place at an event can cost, in cents: about £1 to £1,000, or as near as a round number gets. */
const MOST: Partial<Record<CardCurrency, number>> = { sek: 1_000_000, nok: 1_000_000, dkk: 1_000_000, pln: 500_000, aed: 500_000, hkd: 1_000_000, zar: 2_000_000, czk: 3_000_000, inr: 5_000_000 };
export const ticketRange = (c: CardCurrency): [number, number] => [Math.max(100, leastCents(c)), MOST[c] ?? 100_000];
