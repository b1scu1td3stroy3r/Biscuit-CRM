// packages/storage/src/googleSession.ts
//
// The browser side of Google sign-in. The access token lives in memory only;
// the refresh token stays in an HttpOnly cookie that only /api/auth can read,
// so after a reload the page asks the server for a fresh access token.

export interface GoogleSession {
  accessToken: string;
  expiresAt: number;
  /** Gmail send permission granted. */
  mail?: boolean;
  /** Team sync permission granted (full Drive / Sites.Selected). */
  team?: boolean;
}

export const GOOGLE_CONNECTED_FLAG = 'biscuit_google_connected';
const LEGACY_KEYS = ['biscuit_crm_google_token', 'biscuit_crm_google_token_exp', 'biscuit_crm_google_refresh_token'];

/** Fired when Google stops, or starts again, accepting this browser's sign-in. */
export const GOOGLE_LOST_EVENT = 'biscuit:google-lost';
let lost = false;
/** Google ended the sign-in: it was revoked or ran out, and only signing in again brings it back. */
export const googleIsLost = () => lost;
function setLost(v: boolean) {
  if (lost === v) return;
  lost = v;
  globalThis.dispatchEvent?.(new Event(GOOGLE_LOST_EVENT));
}

let session: GoogleSession | null = null;
let pending: Promise<GoogleSession | null> | null = null;

/** Remove tokens that older versions kept in localStorage. */
export function purgeLegacyGoogleTokens() {
  try {
    for (const k of LEGACY_KEYS) globalThis.localStorage?.removeItem(k);
  } catch {}
}

export function getGoogleSession(): GoogleSession | null {
  return session && Date.now() < session.expiresAt - 60_000 ? session : null;
}

/** A valid session, refreshed through the server when needed, or null if Google is not connected. */
export async function ensureGoogleSession(): Promise<GoogleSession | null> {
  purgeLegacyGoogleTokens();
  const current = getGoogleSession();
  if (current) return current;
  if (pending) return pending;
  pending = (async () => {
    try {
      const res = await fetch('/api/auth/google/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) {
        session = null;
        if (res.status === 401) {
          globalThis.localStorage?.removeItem(GOOGLE_CONNECTED_FLAG);
          setLost(true);
        }
        return null;
      }
      const { access_token, expires_in, mail, team } = await res.json();
      if (!access_token) return null;
      session = { accessToken: access_token, expiresAt: Date.now() + Number(expires_in || 3600) * 1000, mail: !!mail, team: !!team };
      globalThis.localStorage?.setItem(GOOGLE_CONNECTED_FLAG, '1');
      setLost(false);
      return session;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export async function getGoogleAccessToken(): Promise<string> {
  const s = await ensureGoogleSession();
  if (!s) throw new Error('Google is not connected. Sign in with Google first.');
  return s.accessToken;
}

/** Thrown when the browser is on its way to Google sign-in, so callers do not report a failure. */
export class GoogleSignInRedirect extends Error {
  constructor() {
    super('Redirecting to Google sign-in.');
    this.name = 'GoogleSignInRedirect';
  }
}

/** Sends the browser to Google sign-in (PKCE and state are handled by the server). */
export function connectGoogle() {
  window.location.href = '/api/auth/google/start';
}

/** Signs in again, this time also allowing Biscuit to send email as the person. */
export function connectGoogleMail() {
  window.location.href = '/api/auth/google/start?mail=1';
}

/** Signs in again, also allowing team sync to read colleagues' files in shared folders. */
export function connectGoogleTeam() {
  window.location.href = '/api/auth/google/start?team=1';
}

/** Whether the current Google session can do team sync. */
export async function googleHasTeamAccess(): Promise<boolean> {
  return !!(await ensureGoogleSession())?.team;
}

export async function disconnectGoogle() {
  session = null;
  purgeLegacyGoogleTokens();
  globalThis.localStorage?.removeItem(GOOGLE_CONNECTED_FLAG);
  await fetch('/api/auth/logout?provider=google', { method: 'POST' }).catch(() => {});
}
