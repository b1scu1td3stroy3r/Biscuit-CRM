import { createHash } from 'crypto';
import { openSession } from '../lib/signedOut';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as start } from '../app/api/auth/google/start/route';
import { GET as callback } from '../app/api/auth/google/callback/route';
import { GOOGLE_OAUTH_COOKIE, GOOGLE_SCOPE } from '../lib/googleAuth';

const APP = 'https://biscuit.test';
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'g-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'shh');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Google scopes', () => {
  it('uses drive.file and drops the broad spreadsheets scope', () => {
    expect(GOOGLE_SCOPE).toContain('https://www.googleapis.com/auth/drive.file');
    expect(GOOGLE_SCOPE).not.toContain('/auth/spreadsheets');
    expect(GOOGLE_SCOPE).not.toMatch(/auth\/calendar(\.events)?(\s|$)/);
    expect(GOOGLE_SCOPE).not.toMatch(/\/auth\/drive(\s|$)/);
  });
});

describe('/api/auth/google/start', () => {
  it('redirects to Google with state, PKCE and offline access, keeping them in an HttpOnly cookie', async () => {
    const res = await start(new NextRequest(`${APP}/api/auth/google/start`));
    const url = new URL(res.headers.get('location')!);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(`${APP}/api/auth/google/callback`);
    const cookie = res.cookies.get(GOOGLE_OAUTH_COOKIE)!;
    expect(cookie.httpOnly).toBe(true);
    const saved = JSON.parse(cookie.value);
    expect(url.searchParams.get('state')).toBe(saved.state);
    expect(url.searchParams.get('code_challenge')).toBe(b64url(createHash('sha256').update(saved.verifier).digest()));
  });
});

const req = (query: string, saved?: object) => {
  const r = new NextRequest(`${APP}/api/auth/google/callback?${query}`);
  if (saved) r.cookies.set(GOOGLE_OAUTH_COOKIE, JSON.stringify(saved));
  return r;
};

describe('/api/auth/google/callback', () => {
  const saved = { state: 'good', verifier: 'v'.repeat(43) };

  it('exchanges the code with the verifier and stores only the refresh token, in an HttpOnly cookie', async () => {
    // A long, distinctive token: a two-letter one turns up by chance inside the
    // random encrypted text about 1 run in 70.
    const RT = 'plain-refresh-token-for-the-test';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'at', refresh_token: RT, expires_in: 3600 })));
    vi.stubGlobal('fetch', fetchMock);
    const res = await callback(req('code=c&state=good', saved));
    const body = new URLSearchParams((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.get('code_verifier')).toBe(saved.verifier);
    expect(res.headers.get('location')).toBe(`${APP}/?google=connected`);
    expect(res.cookies.get('biscuit_rt_google')).toMatchObject({ httpOnly: true });
    // Stored encrypted, never as the raw token.
    expect(res.cookies.get('biscuit_rt_google')!.value).not.toContain(RT);
    expect(openSession('google', res.cookies.get('biscuit_rt_google')!.value)?.token).toBe(RT);
    expect(res.cookies.get(GOOGLE_OAUTH_COOKIE)!.value).toBe('');
  });

  it.each([
    ['a forged state', 'code=c&state=evil', saved],
    ['no state cookie', 'code=c&state=good', undefined],
  ])('rejects %s without calling Google', async (_l, q, c) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await callback(req(q, c));
    expect(res.headers.get('location')).toBe(`${APP}/?google=invalid_state`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to connect without a refresh token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'at' }))));
    const res = await callback(req('code=c&state=good', saved));
    expect(res.headers.get('location')).toBe(`${APP}/?google=error`);
    expect(res.cookies.get('biscuit_rt_google')).toBeUndefined();
  });
});

describe('browser Google session', () => {
  it('keeps the token in memory and deletes tokens older versions left in localStorage', async () => {
    const store = new Map<string, string>([['biscuit_crm_google_token', 'old'], ['biscuit_crm_google_token_exp', '1']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'fresh', expires_in: 3600 }))));
    vi.resetModules();
    const g = await import('../packages/storage/src/googleSession');
    expect(await g.getGoogleAccessToken()).toBe('fresh');
    expect(store.has('biscuit_crm_google_token')).toBe(false);
    expect([...store.values()].join()).not.toContain('fresh');
  });

  it('says when Google has ended the sign-in, and stops saying it once back', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    let status = 502;
    vi.stubGlobal('fetch', vi.fn(async () => { if (!status) throw new Error('offline'); return new Response(JSON.stringify({ access_token: 'fresh', expires_in: 3600 }), { status }); }));
    vi.resetModules();
    const g = await import('../packages/storage/src/googleSession');
    const after = async (s: number) => { status = s; await g.ensureGoogleSession(); return g.googleIsLost(); };
    expect(await after(502)).toBe(false); // Google is having trouble
    expect(await after(0)).toBe(false); // no internet
    expect(await after(401)).toBe(true);
    expect(await after(502)).toBe(true);
    expect(await after(200)).toBe(false);
  });
});
