// lib/microsoftAuth.ts
//
// Server-side Microsoft sign-in settings and PKCE helpers.
//
// Sign-in uses the authorisation code flow with PKCE and a `state` value
// (docs/architecture.md, section 7). Both are generated on the server, kept in
// a short-lived HttpOnly cookie, and checked when Microsoft redirects back.

import { appBaseUrl, oauthCookieOptions as sharedCookieOptions } from './oauthPkce';

export const MS_AUTHORIZE = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
export const MS_TOKEN = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

/**
 * Least privilege for what the code does today:
 * - Files.ReadWrite.AppFolder: only Biscuit's own folder (Apps/<app name>), not the whole OneDrive
 * - Calendars.ReadWrite: approved leave in Outlook
 * - User.Read and openid/profile/email: who signed in
 * - offline_access: a refresh token, kept in an HttpOnly cookie
 * Staff import from the directory needs User.Read.All (admin consent) and is not requested yet.
 */
export const MS_SCOPE = 'openid profile email offline_access User.Read Files.ReadWrite.AppFolder Calendars.ReadWrite';

export const MS_OAUTH_COOKIE = 'biscuit_ms_oauth';
export const MS_OAUTH_MAX_AGE = 10 * 60;

export { newPkce, safeEqual } from './oauthPkce';

/**
 * The redirect URI must exactly match one registered in Entra ID. Use the
 * configured app URL rather than the request's Host header, which a client controls.
 */
export function redirectUri(requestOrigin: string): string {
  return `${appBaseUrl(requestOrigin)}/api/auth/microsoft/callback`;
}

export function oauthCookieOptions(maxAge: number) {
  return sharedCookieOptions('/api/auth/microsoft', maxAge);
}
