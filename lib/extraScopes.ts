// lib/extraScopes.ts
//
// Permissions beyond first sign-in, each asked for only when the person turns
// the feature on:
// - mail: send invoices, reminders and campaigns as the person
// - team: team sync through shared folders (Google) or a SharePoint site (Microsoft)
// A small HttpOnly flag per permission remembers it was granted. Microsoft
// only returns the scopes a request asks for, so its refreshes ask again for
// every flagged permission; Google keeps earlier grants (include_granted_scopes).

import { refreshCookieOptions } from './authCookies';
import { googleTeamSyncOn } from '../packages/storage/src/googleTeamSync';

export type Provider = 'google' | 'microsoft';
export type Extra = 'mail' | 'team';
export const EXTRAS: Extra[] = ['mail', 'team'];

export const EXTRA_SCOPES: Record<Extra, Record<Provider, string>> = {
  mail: { google: 'https://www.googleapis.com/auth/gmail.send', microsoft: 'Mail.Send' },
  // Google: drive.file can't see files a colleague's Biscuit wrote (access is per
  // person, per file), so team sync needs the full Drive scope. Microsoft: the
  // site an admin has granted Biscuit, intersected with the person's own access.
  team: { google: 'https://www.googleapis.com/auth/drive', microsoft: 'Sites.Selected' },
};

/** Whether this copy of Biscuit asks for, and uses, a permission at all. */
const offered = (e: Extra, provider: Provider) => !(e === 'team' && provider === 'google') || googleTeamSyncOn();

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
  return { mail: has(EXTRA_SCOPES.mail[provider]), team: offered('team', provider) && has(EXTRA_SCOPES.team[provider]) };
}

/** Extras to ask for: those in the query (?mail=1&team=1) plus any already granted (flag cookies). */
export function wantedExtras(provider: Provider, query: URLSearchParams | null, cookie: (name: string) => string | undefined): Extra[] {
  return EXTRAS.filter(e => offered(e, provider)).filter(e => query?.get(e) === '1' || cookie(extraCookie(e, provider)) === '1');
}

export function scopeWith(base: string, provider: Provider, extras: Extra[]): string {
  return [base, ...extras.map(e => EXTRA_SCOPES[e][provider])].join(' ');
}
