// lib/terms.ts
//
// Who has agreed to the terms of use in this browser, and to which version.
// Biscuit has no database, so this is the only record: nothing is sent anywhere.
// Change TERMS_VERSION, and what's in TERMS_CHANGES, whenever a change to the
// terms matters to the people using Biscuit. Everyone is then asked again. A
// typo doesn't need it.

import type { Account } from '../packages/storage/src/workspace';

export const TERMS_VERSION = '2026-12-28';
/** Shown to anyone who agreed to an earlier version, or used Biscuit before it asked. */
export const TERMS_CHANGES = [
  'You now agree by ticking a box.',
  'If the limits on what Biscuit’s maker is responsible for don’t hold up, there’s a £100 limit instead.',
  'There’s more on calls, staff records, using Biscuit outside the UK, and personal data that passes through its server.',
];
/** The most I could owe anyone, if the exclusion in the terms doesn't hold. */
export const LIABILITY_CAP = '£100';

const KEY = 'biscuit_terms_agreed';
interface Agreed { version: string; at: string; provider: string; id?: string; label: string }

function read(): Agreed[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((a) => a && typeof a.version === 'string' && typeof a.label === 'string') : [];
  } catch { return []; }
}
const same = (a: Agreed, who: Account) => a.provider === who.provider && ((!!a.id && a.id === who.id) || a.label.toLowerCase() === who.label.toLowerCase());

/** 'agreed', 'changed' if they agreed to an earlier version, or 'never'. */
export function termsFor(who: Account): 'agreed' | 'changed' | 'never' {
  const mine = read().filter((a) => same(a, who));
  return mine.some((a) => a.version === TERMS_VERSION) ? 'agreed' : mine.length ? 'changed' : 'never';
}

export function agreeToTerms(who: Account, now = new Date()): void {
  const rest = read().filter((a) => !same(a, who));
  globalThis.localStorage?.setItem(KEY, JSON.stringify([...rest, { version: TERMS_VERSION, at: now.toISOString(), provider: who.provider, ...(who.id ? { id: who.id } : {}), label: who.label }]));
}
