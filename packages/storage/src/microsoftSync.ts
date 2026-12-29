const MS_GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export interface MicrosoftSession {
  accessToken: string;
  expiresAt: number;
  userEmail: string;
  displayName: string;
  /** Mail.Send granted. */
  mail?: boolean;
  /** Mail.Read granted. */
  inbox?: boolean;
  /** Team sync permission granted (full Drive / Sites.Selected). */
  team?: boolean;
}

// The access token lives in memory only (docs/architecture.md, section 7). The
// refresh token stays in an HttpOnly cookie that only /api/auth can read, so
// after a reload the page asks the server for a fresh access token.
let session: MicrosoftSession | null = null;

/** Fired when the person has signed out everywhere, on some other computer. */
export const ENDED_EVENT = 'biscuit:signed-out-everywhere';
/** Kept in this tab, so the sign-in page can say why they're back there. */
export const ENDED_NOTE = 'biscuit_ended_note';
let ended = false;
export const microsoftWasEnded = () => ended;

let pending: Promise<MicrosoftSession | null> | null = null;

/** Remove the access token older versions kept in localStorage. */
function purgeLegacySession() {
  try {
    globalThis.localStorage?.removeItem('biscuit_ms_session');
  } catch {}
}

export function getMicrosoftSession(): MicrosoftSession | null {
  return session && Date.now() < session.expiresAt - 60_000 ? session : null;
}

/**
 * A valid Microsoft session, refreshing through the server when needed.
 * Returns null when the user has not connected Microsoft (or it has expired).
 */
export async function ensureMicrosoftSession(): Promise<MicrosoftSession | null> {
  purgeLegacySession();
  const current = getMicrosoftSession();
  if (current) return current;
  if (pending) return pending;
  pending = (async () => {
    try {
      const res = await fetch('/api/auth/microsoft/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) {
        session = null;
        if (res.status === 401 && (await res.json().catch(() => null))?.everywhere) {
          ended = true;
          globalThis.dispatchEvent?.(new Event(ENDED_EVENT));
        }
        return null;
      }
      ended = false;
      const { access_token, expires_in, mail, inbox, team } = await res.json();
      if (!access_token) return null;
      let userEmail = '';
      let displayName = '';
      try {
        const me = await fetch(`${MS_GRAPH_BASE}/me?$select=displayName,mail,userPrincipalName`, {
          headers: { Authorization: `Bearer ${access_token}` },
        });
        if (me.ok) {
          const p = await me.json();
          userEmail = p.mail || p.userPrincipalName || '';
          displayName = p.displayName || '';
        }
      } catch {}
      session = { accessToken: access_token, expiresAt: Date.now() + Number(expires_in || 3600) * 1000, userEmail, displayName, mail: !!mail, inbox: !!inbox, team: !!team };
      return session;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** An access token for Microsoft Graph, or an error the UI can show. */
export async function getMicrosoftAccessToken(): Promise<string> {
  const s = await ensureMicrosoftSession();
  if (!s) throw new Error('Microsoft 365 is not connected. Connect it in the backup panel first.');
  return s.accessToken;
}

/** Sends the browser to Microsoft sign-in (PKCE and state are handled by the server). */
export function connectMicrosoft() {
  window.location.href = '/api/auth/microsoft/start';
}

/** Signs in again, also asking for Sites.Selected (team sync on the site an admin granted). */
export function connectMicrosoftTeam() {
  window.location.href = '/api/auth/microsoft/start?team=1';
}

/** Signs in again, also allowing Biscuit to send email as the person (Mail.Send). */
export function connectMicrosoftMail() {
  window.location.href = '/api/auth/microsoft/start?mail=1';
}

/** Signs in again, also allowing Biscuit to read email (Mail.Read) and send it. */
export function connectMicrosoftInbox() {
  window.location.href = '/api/auth/microsoft/start?inbox=1&mail=1';
}

/** Whether the current Microsoft session can do team sync. */
export async function microsoftHasTeamAccess(): Promise<boolean> {
  return !!(await ensureMicrosoftSession())?.team;
}

export async function disconnectMicrosoft() {
  session = null;
  purgeLegacySession();
  if (globalThis.localStorage?.getItem('biscuit_active_cloud_provider') === 'microsoft') {
    globalThis.localStorage.removeItem('biscuit_active_cloud_provider');
  }
  await fetch('/api/auth/logout?provider=microsoft', { method: 'POST' }).catch(() => {});
}
