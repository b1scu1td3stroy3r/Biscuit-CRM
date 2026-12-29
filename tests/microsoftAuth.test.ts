import { createHash } from 'crypto';
import { openSession } from '../lib/signedOut';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as start } from '../app/api/auth/microsoft/start/route';
import { GET as callback } from '../app/api/auth/microsoft/callback/route';
import { MS_OAUTH_COOKIE, MS_SCOPE, newPkce, redirectUri } from '../lib/microsoftAuth';

const APP = 'https://biscuit.test';
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_MICROSOFT_CLIENT_ID', 'client-123');
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'shh');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('PKCE helpers', () => {
  it('makes an S256 challenge from a high-entropy verifier and a random state', () => {
    const a = newPkce();
    const b = newPkce();
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
    expect(a.challenge).toBe(b64url(createHash('sha256').update(a.verifier).digest()));
    expect(a.state).not.toBe(b.state);
  });

  it('builds the redirect URI from the configured app URL, not the request host', () => {
    expect(redirectUri('https://evil.test')).toBe(`${APP}/api/auth/microsoft/callback`);
  });

  it('asks for the app folder only, and no longer for Mail.Send', () => {
    expect(MS_SCOPE).toContain('Files.ReadWrite.AppFolder');
    expect(MS_SCOPE).not.toMatch(/Files\.ReadWrite(\s|$)|Files\.ReadWrite\.All|Mail\.Send/);
  });
});

describe('/api/auth/microsoft/start', () => {
  it('redirects to Microsoft with state and PKCE, and keeps them in an HttpOnly cookie', async () => {
    const res = await start(new NextRequest(`${APP}/api/auth/microsoft/start`));
    const url = new URL(res.headers.get('location')!);
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(`${APP}/api/auth/microsoft/callback`);

    const cookie = res.cookies.get(MS_OAUTH_COOKIE)!;
    expect(cookie.httpOnly).toBe(true);
    const saved = JSON.parse(cookie.value);
    expect(url.searchParams.get('state')).toBe(saved.state);
    expect(url.searchParams.get('code_challenge')).toBe(b64url(createHash('sha256').update(saved.verifier).digest()));
    expect(url.toString()).not.toContain(saved.verifier);
  });

  it('says so when Microsoft is not configured', async () => {
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', '');
    const res = await start(new NextRequest(`${APP}/api/auth/microsoft/start`));
    expect(res.headers.get('location')).toContain('microsoft=not_configured');
  });
});

function callbackRequest(query: string, saved?: { state: string; verifier: string }) {
  const req = new NextRequest(`${APP}/api/auth/microsoft/callback?${query}`);
  if (saved) req.cookies.set(MS_OAUTH_COOKIE, JSON.stringify(saved));
  return req;
}

describe('/api/auth/microsoft/callback', () => {
  const saved = { state: 'expected-state', verifier: 'v'.repeat(43) };

  it('exchanges the code with the verifier and keeps the refresh token in an HttpOnly cookie only', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt-secret', expires_in: 3600 })));
    vi.stubGlobal('fetch', fetchMock);
    const res = await callback(callbackRequest('code=abc&state=expected-state', saved));

    const body = new URLSearchParams((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.get('code_verifier')).toBe(saved.verifier);
    expect(body.get('grant_type')).toBe('authorization_code');

    const location = res.headers.get('location')!;
    expect(location).toBe(`${APP}/?microsoft=connected`);
    expect(location).not.toContain('at');
    const rt = res.cookies.get('biscuit_rt_ms')!;
    expect(rt.value).not.toContain('rt-secret');
    expect(openSession('microsoft', rt.value)?.token).toBe('rt-secret');
    expect(rt.httpOnly).toBe(true);
    expect(res.cookies.get(MS_OAUTH_COOKIE)!.value).toBe('');
  });

  it.each([
    ['a forged state', 'code=abc&state=attacker', saved],
    ['no state cookie (login started elsewhere)', 'code=abc&state=expected-state', undefined],
    ['no code', 'state=expected-state', saved],
  ])('rejects %s without calling Microsoft', async (_label, query, cookie) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await callback(callbackRequest(query, cookie));
    expect(res.headers.get('location')).toBe(`${APP}/?microsoft=invalid_state`);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.cookies.get('biscuit_rt_ms')).toBeUndefined();
  });

  it('reports a cancelled sign-in', async () => {
    const res = await callback(callbackRequest('error=access_denied&state=expected-state', saved));
    expect(res.headers.get('location')).toBe(`${APP}/?microsoft=cancelled`);
  });

  it('treats an organisation-wide approval as approved, not as a failed sign-in', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const ok = await callback(callbackRequest('admin_consent=True&tenant=abc&state=adminconsent'));
    expect(ok.headers.get('location')).toBe(`${APP}/?microsoft=org_approved`);
    expect(ok.cookies.get('biscuit_rt_ms')).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    const declined = await callback(callbackRequest('admin_consent=False&tenant=abc'));
    expect(declined.headers.get('location')).toBe(`${APP}/?microsoft=error`);
    const refused = await callback(callbackRequest('admin_consent=True&error=access_denied'));
    expect(refused.headers.get('location')).toBe(`${APP}/?microsoft=cancelled`);
  });

  it('reports a failed token exchange without setting a cookie', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })));
    const res = await callback(callbackRequest('code=abc&state=expected-state', saved));
    expect(res.headers.get('location')).toBe(`${APP}/?microsoft=error`);
    expect(res.cookies.get('biscuit_rt_ms')).toBeUndefined();
  });
});

describe('/api/auth/microsoft/refresh', () => {
  // The route reads the cookie through next/headers, which needs a request scope.
  const withCookie = async (value: string | undefined, fn: () => Promise<Response>) => {
    vi.doMock('next/headers', () => ({ cookies: async () => ({ get: () => (value ? { value } : undefined) }) }));
    vi.resetModules();
    return fn();
  };

  it('returns only the access token and its expiry, never the refresh token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ access_token: 'at', refresh_token: 'new-rt', expires_in: 3600, id_token: 'x' }))));
    const res = await withCookie('old-rt', async () => (await import('../app/api/auth/microsoft/refresh/route')).POST());
    expect(await res.json()).toEqual({ access_token: 'at', expires_in: 3600, mail: false, inbox: false, team: false });
  });

  it('signs out only when Microsoft says the refresh token is revoked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })));
    const revoked = (await withCookie('old-rt', async () => (await import('../app/api/auth/microsoft/refresh/route')).POST())) as any;
    expect(revoked.status).toBe(401);
    expect(revoked.cookies.get('biscuit_rt_ms').value).toBe('');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 503 })));
    const outage = (await withCookie('old-rt', async () => (await import('../app/api/auth/microsoft/refresh/route')).POST())) as any;
    expect(outage.status).toBe(502);
    expect(outage.cookies.get('biscuit_rt_ms')).toBeUndefined();
  });

  it('keeps the sign-in when only the team sync permission is refused', async () => {
    vi.doMock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'biscuit_rt_ms' ? { value: 'old-rt' } : n === 'biscuit_team_ms' ? { value: '1' } : undefined) }) }));
    vi.resetModules();
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      if (_u.includes('signed-out.json')) return new Response('{}', { status: 404 });
      const scope = new URLSearchParams(init.body).get('scope') || '';
      asked.push(scope);
      return scope.includes('Sites.Selected')
        ? new Response(JSON.stringify({ error: 'invalid_grant', error_codes: [65001] }), { status: 400 })
        : new Response(JSON.stringify({ access_token: 'at', refresh_token: 'new-rt', expires_in: 3600, scope: 'User.Read' }));
    }));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = (await (await import('../app/api/auth/microsoft/refresh/route')).POST()) as any;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'at', expires_in: 300, mail: false, inbox: false, team: false });
    expect(res.cookies.get('biscuit_rt_ms').value).not.toBe('');
    expect(asked.map((s) => s.includes('Sites.Selected'))).toEqual([true, true, false]);
    expect(quiet.mock.calls[0][0]).toContain('AADSTS65001');
    quiet.mockRestore();
  });

  it('keeps sending email when an admin takes away reading it', async () => {
    vi.doMock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'biscuit_rt_ms' ? { value: 'old-rt' } : ['biscuit_mail_ms', 'biscuit_inbox_ms'].includes(n) ? { value: '1' } : undefined) }) }));
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => ((new URLSearchParams(init.body).get('scope') || '').includes('Mail.Read')
      ? new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
      : new Response(JSON.stringify({ access_token: 'at', refresh_token: 'new-rt', expires_in: 3600, scope: 'User.Read Mail.Send' })))));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = (await (await import('../app/api/auth/microsoft/refresh/route')).POST()) as any;
    expect(await res.json()).toEqual({ access_token: 'at', expires_in: 300, mail: true, inbox: false, team: false });
    quiet.mockRestore();
  });

  it('gets the permission on the second try when Microsoft has only just approved it', async () => {
    vi.doMock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'biscuit_rt_ms' ? { value: 'old-rt' } : n === 'biscuit_team_ms' ? { value: '1' } : undefined) }) }));
    vi.resetModules();
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (++n === 1
      ? new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
      : new Response(JSON.stringify({ access_token: 'at', refresh_token: 'new-rt', expires_in: 3600, scope: 'User.Read Sites.Selected' })))));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = (await (await import('../app/api/auth/microsoft/refresh/route')).POST()) as any;
    expect(await res.json()).toEqual({ access_token: 'at', expires_in: 3600, mail: false, inbox: false, team: true });
    quiet.mockRestore();
  });

});

describe('browser session', () => {
  it('keeps the access token in memory, never in localStorage, and clears the old stored session', async () => {
    const store = new Map<string, string>([['biscuit_ms_session', '{"accessToken":"old"}']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/api/auth/microsoft/refresh')
        ? new Response(JSON.stringify({ access_token: 'fresh', expires_in: 3600 }))
        : new Response(JSON.stringify({ displayName: 'Alex', mail: 't@x.test' }))
    ));
    vi.resetModules();
    const ms = await import('../packages/storage/src/microsoftSync');
    expect(await ms.getMicrosoftAccessToken()).toBe('fresh');
    expect((await ms.ensureMicrosoftSession())?.userEmail).toBe('t@x.test');
    expect(store.has('biscuit_ms_session')).toBe(false);
    expect([...store.values()].join()).not.toContain('fresh');
  });

  it('reports "not connected" when the server has no refresh token', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    vi.resetModules();
    const ms = await import('../packages/storage/src/microsoftSync');
    await expect(ms.getMicrosoftAccessToken()).rejects.toThrow(/not connected/);
  });
});
