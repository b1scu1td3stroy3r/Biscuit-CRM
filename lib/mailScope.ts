// lib/mailScope.ts
//
// Sending email (invoices, reminders, campaigns) needs one extra permission on
// each cloud. It is asked for only when the person turns on email sending, never
// at first sign-in. A small HttpOnly flag remembers it was granted, so Microsoft
// token refreshes keep asking for it (Microsoft only returns the scopes requested).

import { refreshCookieOptions } from './authCookies';

export const GOOGLE_MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const MS_MAIL_SCOPE = 'Mail.Send';

export const MAIL_COOKIES = {
  google: 'biscuit_mail_google',
  microsoft: 'biscuit_mail_ms',
} as const;

export function mailCookieOptions(maxAge: number) {
  return refreshCookieOptions(maxAge);
}

/** Whether Google's token response says gmail.send is granted. */
export function googleHasMail(scope: string | undefined): boolean {
  return String(scope || '').split(/\s+/).includes(GOOGLE_MAIL_SCOPE);
}

/** Whether Microsoft's token response says Mail.Send is granted. */
export function microsoftHasMail(scope: string | undefined): boolean {
  return String(scope || '').toLowerCase().split(/\s+/).some(s => s === 'mail.send' || s.endsWith('/mail.send'));
}
