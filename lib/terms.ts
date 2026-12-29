// lib/terms.ts
//
// Who has agreed to the terms of use in this browser, and to which version.
// Biscuit has no database, so this is the only record: nothing is sent anywhere.
// Change TERMS_VERSION, and what's in TERMS_CHANGES, whenever a change to the
// terms matters to the people using Biscuit. Everyone is then asked again. A
// typo doesn't need it.

import type { Account } from '../packages/storage/src/workspace';

export const TERMS_VERSION = '2026-12-29';
/** Shown to anyone who agreed to an earlier version, or used Biscuit before it asked. */
export const TERMS_CHANGES = [
  'You confirm that you can agree for your business, or have permission from someone who can.',
  'For now, Biscuit CRM isn’t offered in the European Economic Area, which includes Ireland, or in the United States.',
  'There’s more on personal data that passes through its server: sending it abroad, the companies that handle it, and audits.',
];
/** What the tick box says. The receipt repeats it, so they always match. */
export const TERMS_TICK = 'I agree to the terms of use, including the data processing terms, for myself and any business I use Biscuit CRM for. I confirm that I have authority to agree for that business, or that a director, partner or owner has given me permission to.';
/** The most I could owe anyone, if the exclusion in the terms doesn't hold. */
export const LIABILITY_CAP = '£100';

const KEY = 'biscuit_terms_agreed';
export interface Agreed { version: string; at: string; provider: string; id?: string; label: string }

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

export function agreeToTerms(who: Account, now = new Date()): Agreed {
  const rest = read().filter((a) => !same(a, who));
  const mine: Agreed = { version: TERMS_VERSION, at: now.toISOString(), provider: who.provider, ...(who.id ? { id: who.id } : {}), label: who.label };
  globalThis.localStorage?.setItem(KEY, JSON.stringify([...rest, mine]));
  return mine;
}

/** What this person agreed to in this browser, if they have. */
export const agreedBy = (who: Account): Agreed | undefined => read().find((a) => same(a, who));

/** Something to keep, because I don't get a copy unless they send me one. */
export const termsReceipt = (a: Agreed, business: string): string => [
  'Biscuit CRM: receipt for agreeing to the terms of use',
  '',
  `Agreed by: ${a.label}`,
  `Business: ${business || 'not named'}`,
  `When: ${new Date(a.at).toUTCString()}`,
  `Version of the terms: ${a.version}`,
  '',
  'What was agreed:',
  // Only this version's wording is known. An older one is in the public history of the code.
  a.version === TERMS_VERSION ? TERMS_TICK : 'The terms of use, including the data processing terms, as they were in that version.',
  '',
  'The terms: https://biscuitcrm.app/terms',
  'Every version of them: https://github.com/b1scu1td3stroy3r/Biscuit-CRM/commits/main/app/terms/page.tsx',
  '',
].join('\n');
