// lib/signedOut.ts
//
// "Sign out everywhere", without a list of sessions: Biscuit's server keeps nothing.
//
// Google: revoking one token ends every one Biscuit has for that person.
// Microsoft: its own "end every session" needs an admin and doesn't work for personal
// accounts. So the person's own OneDrive holds a note, in Biscuit's folder, of when they
// last did this. A sign-in cookie only works through this server, which has the key to it,
// and the server reads the note before it hands out an access token. A sign-in older than
// the note is refused.
//
// The time of the sign-in is sealed in with its token. In a cookie of its own, somebody
// could pair a stolen token with the time from a sign-in of theirs. Server-only.

import { openToken, sealToken, TokenProvider } from './tokenSeal';

/** A refresh token, and when the person signed in to get it. */
export const sealSession = (provider: TokenProvider, token: string, since: number): string => sealToken(provider, `${token}\n${since}`);

/** `since` is 0 for a sign-in from before this existed, so the first note ends those too. */
export function openSession(provider: TokenProvider, value: string | undefined | null): { token: string; since: number; legacy: boolean } | null {
  const opened = openToken(provider, value);
  if (!opened) return null;
  const at = opened.token.lastIndexOf('\n');
  if (at === -1) return { ...opened, since: 0 };
  const since = Number(opened.token.slice(at + 1));
  return { token: opened.token.slice(0, at), since: Number.isFinite(since) ? since : 0, legacy: opened.legacy };
}

export const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
export const NOTE_NAME = 'signed-out.json';
const NOTE_URL = `https://graph.microsoft.com/v1.0/me/drive/special/approot:/${NOTE_NAME}:/content`;
const WAIT_MS = 5000;
/** Servers' clocks can differ a little. */
const CLOCKS_MS = 60_000;

/** Ends every Google sign-in this person has with Biscuit. A token that's dead already counts as done. */
export async function revokeGoogle(token: string): Promise<boolean> {
  try {
    const res = await fetch(GOOGLE_REVOKE, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(WAIT_MS) });
    if (res.ok) return true;
    return res.status === 400 && (await res.json().catch(() => ({}))).error === 'invalid_token';
  } catch {
    return false;
  }
}

/** Leaves the note. 'no_drive': the account has nowhere to keep one, such as a work account with no OneDrive. */
export async function writeNote(accessToken: string, now = Date.now()): Promise<'done' | 'no_drive' | 'failed'> {
  try {
    const res = await fetch(NOTE_URL, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ about: 'Biscuit CRM: sign-ins from before this time have ended. Leave this file here.', before: now }), signal: AbortSignal.timeout(WAIT_MS) });
    if (!res.ok) return res.status === 429 || res.status >= 500 ? 'failed' : 'no_drive';
    // Only counts once it can be read back.
    return (await readNote(accessToken)) === now ? 'done' : 'failed';
  } catch {
    return 'failed';
  }
}

/** When the person last signed out everywhere, 0 if never, or null if OneDrive can't say just now. */
export async function readNote(accessToken: string): Promise<number | null> {
  try {
    const res = await fetch(NOTE_URL, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) });
    if (!res.ok) return res.status === 429 || res.status >= 500 ? null : 0;
    const before = Number((await res.json().catch(() => ({})))?.before);
    // One from the future would shut them out however often they signed in, so it's ignored.
    return before > 0 && before <= Date.now() + CLOCKS_MS ? before : 0;
  } catch {
    return null;
  }
}
