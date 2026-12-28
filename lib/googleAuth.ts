// lib/googleAuth.ts
//
// Server-side Google sign-in: authorisation code flow with PKCE and state,
// the same as Microsoft (lib/microsoftAuth.ts). The refresh token stays in an
// HttpOnly cookie; the page only ever holds a short-lived access token in memory.

import { appBaseUrl, oauthCookieOptions as sharedCookieOptions } from './oauthPkce';

export { newPkce, safeEqual } from './oauthPkce';

export const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

/**
 * Least privilege for what the code does:
 * - drive.file: only files Biscuit created or the user chose (this also covers
 *   the Sheets Biscuit creates, so the broad spreadsheets scope is dropped)
 * - calendar.events.owned: leave, bookings and project milestones in the person's own calendar
 * - openid, email, profile: who signed in
 */
export const GOOGLE_SCOPE = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events.owned',
].join(' ');

export const GOOGLE_OAUTH_COOKIE = 'biscuit_google_oauth';
export const GOOGLE_OAUTH_MAX_AGE = 10 * 60;

export function googleRedirectUri(requestOrigin: string): string {
  return `${appBaseUrl(requestOrigin)}/api/auth/google/callback`;
}

export function googleOauthCookieOptions(maxAge: number) {
  return sharedCookieOptions('/api/auth/google', maxAge);
}
