// lib/mailScope.ts
// Kept for existing imports; see lib/extraScopes.ts.

import { EXTRA_SCOPES, extraCookie, extraCookieOptions, grantedExtras } from './extraScopes';

export const GOOGLE_MAIL_SCOPE = EXTRA_SCOPES.mail.google;
export const MS_MAIL_SCOPE = EXTRA_SCOPES.mail.microsoft;

export const MAIL_COOKIES = {
  google: extraCookie('mail', 'google'),
  microsoft: extraCookie('mail', 'microsoft'),
} as const;

export const mailCookieOptions = extraCookieOptions;

export function googleHasMail(scope: string | undefined): boolean {
  return grantedExtras('google', scope).mail;
}
export function microsoftHasMail(scope: string | undefined): boolean {
  return grantedExtras('microsoft', scope).mail;
}
