// packages/storage/src/competitors.ts
//
// Who else is after the same customers. A customer's record lists who you're up
// against now, and each quote keeps its own copy once it's answered, so later
// changes to the customer don't rewrite what happened. Pure rules; how the
// sales turned out is in winLoss.ts.

import type { Contact } from './db';
import type { Quote } from './quoting';

/** One the business has written notes on, saved with the business set-up. */
export interface Competitor { id: string; name: string; notes: string }

export type LostWhy = 'price' | 'competitor' | 'timing' | 'not_needed' | 'fit' | 'no_reply' | 'other';
export const LOST_WHY: Record<LostWhy, string> = {
  price: 'Too expensive',
  competitor: 'Chose someone else',
  timing: 'Not the right time',
  not_needed: 'Don’t need it any more',
  fit: 'Not what they were after',
  no_reply: 'Never answered',
  other: 'Something else',
};

export const MAX_COMPETITORS = 50;
const MAX_ON_ONE = 10, MAX_NAME = 80, MAX_NOTES = 1000;

export const tidyName = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '');
export const nameKey = (s: string) => tidyName(s).toLowerCase();

/** The names on a customer or a quote, once each. */
export function cleanNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, string>();
  for (const n of raw) { const name = tidyName(n); if (name && !out.has(nameKey(name))) out.set(nameKey(name), name); }
  return [...out.values()].slice(0, MAX_ON_ONE);
}

export function cleanCompetitors(raw: unknown): Competitor[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Competitor[] = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    // Not trimmed: this also runs while someone is typing the set-up.
    out.push({ id: c.id.slice(0, 80), name: typeof c.name === 'string' ? c.name.slice(0, MAX_NAME) : '', notes: typeof c.notes === 'string' ? c.notes.slice(0, MAX_NOTES) : '' });
  }
  return out.slice(0, MAX_COMPETITORS);
}

export function competitorsProblem(list: Competitor[]): string | null {
  if (list.some((c) => !tidyName(c.name))) return 'Competitors: give each one a name.';
  return new Set(list.map((c) => nameKey(c.name))).size < list.length ? 'Competitors: the same name is there twice.' : null;
}

/** The business's spelling of a name, if it has one. */
export function known(name: string, list: Competitor[]): Competitor | undefined {
  return list.find((c) => nameKey(c.name) === nameKey(name));
}

/** Every name in use, for suggesting while someone types. */
export function namesInUse(list: Competitor[], contacts: Pick<Contact, 'rivals'>[], quotes: Pick<Quote, 'rivals'>[]): string[] {
  const out = new Map<string, string>();
  for (const n of [...list.map((c) => c.name), ...contacts.flatMap((c) => cleanNames(c.rivals)), ...quotes.flatMap((q) => cleanNames(q.rivals))]) if (tidyName(n) && !out.has(nameKey(n))) out.set(nameKey(n), tidyName(n));
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}
