// lib/extraScopes.ts
//
// Permissions beyond first sign-in, each asked for only when the person turns
// the feature on:
// - mail: send invoices, reminders and campaigns as the person
// - inbox: read the person's email, for conversations with customers (Microsoft only)
// - team: team sync through shared folders (Google) or a SharePoint site (Microsoft)
// A small HttpOnly flag per permission remembers it was granted, and each new
// sign-in asks again for the flagged ones. Google isn't asked to add back older
// grants (include_granted_scopes is false), so one Biscuit has dropped stays dropped.
// Microsoft only returns the scopes a request asks for, so its refreshes ask again too.

import { refreshCookieOptions } from './authCookies';
import { googleTeamSyncOn } from '../packages/storage/src/googleTeamSync';

export type Provider = 'google' | 'microsoft';
export type Extra = 'mail' | 'inbox' | 'team';
export const EXTRAS: Extra[] = ['mail', 'inbox', 'team'];

export const EXTRA_SCOPES: Record<Extra, Record<Provider, string>> = {
  mail: { google: 'https://www.googleapis.com/auth/gmail.send', microsoft: 'Mail.Send' },
  // Microsoft has nothing narrower that includes what an email says. Google counts reading a
  // mailbox as restricted, so Biscuit doesn't ask for it.
  inbox: { google: '', microsoft: 'Mail.Read' },
  // Google: drive.file can't see files a colleague's Biscuit wrote (access is per
  // person, per file), so team sync needs the full Drive scope. Microsoft: the
  // site an admin has granted Biscuit, intersected with the person's own access.
  team: { google: 'https://www.googleapis.com/auth/drive', microsoft: 'Sites.Selected' },
};

/** Whether this copy of Biscuit asks for, and uses, a permission at all. */
const offered = (e: Extra, provider: Provider) => (provider === 'microsoft' || e === 'mail' || (e === 'team' && googleTeamSyncOn()));

const COOKIE_SUFFIX: Record<Provider, string> = { google: 'google', microsoft: 'ms' };
export function extraCookie(extra: Extra, provider: Provider): string {
  return `biscuit_${extra}_${COOKIE_SUFFIX[provider]}`;
}
export function extraCookieOptions(maxAge: number) {
  return refreshCookieOptions(maxAge);
}

/** Which extras a token response says are granted. */
export function grantedExtras(provider: Provider, scope: string | undefined): Record<Extra, boolean> {
  const granted = String(scope || '').toLowerCase().split(/\s+/);
  const has = (s: string) => {
    const want = s.toLowerCase();
    return granted.some(g => g === want || (provider === 'microsoft' && g.endsWith('/' + want)));
  };
  return { mail: has(EXTRA_SCOPES.mail[provider]), inbox: offered('inbox', provider) && has(EXTRA_SCOPES.inbox[provider]), team: offered('team', provider) && has(EXTRA_SCOPES.team[provider]) };
}

/** Extras to ask for: those in the query (?mail=1&team=1) plus any already granted (flag cookies). */
export function wantedExtras(provider: Provider, query: URLSearchParams | null, cookie: (name: string) => string | undefined): Extra[] {
  return EXTRAS.filter(e => offered(e, provider)).filter(e => query?.get(e) === '1' || cookie(extraCookie(e, provider)) === '1');
}

export function scopeWith(base: string, provider: Provider, extras: Extra[]): string {
  return [base, ...extras.map(e => EXTRA_SCOPES[e][provider])].join(' ');
}
