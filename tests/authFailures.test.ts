import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const APP = 'https://biscuit.test';
const providers = [
  { name: 'google', label: 'Google', oauthCookie: 'biscuit_google_oauth', rtCookie: 'biscuit_rt_google' },
  { name: 'microsoft', label: 'Microsoft', oauthCookie: 'biscuit_ms_oauth', rtCookie: 'biscuit_rt_ms' },
] as const;

let log: ReturnType<typeof vi.spyOn>;
const logged = () => log.mock.calls.flat().join('\n');
const reply = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })));

beforeEach(() => {
  for (const p of ['GOOGLE', 'MICROSOFT']) {
    vi.stubEnv(`NEXT_PUBLIC_${p}_CLIENT_ID`, 'client');
    vi.stubEnv(`${p}_CLIENT_SECRET`, 'top-secret');
  }
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
  vi.doMock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'secret-rt' }) }) }));
  vi.resetModules();
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock('next/headers');
  log.mockRestore();
});

describe.each(providers)('$name token failures', ({ name, label, oauthCookie, rtCookie }) => {
  const callback = async () => {
    const { GET } = await import(`../app/api/auth/${name}/callback/route.ts`);
    const req = new NextRequest(`${APP}/api/auth/${name}/callback?code=secret-code&state=s`);
    req.cookies.set(oauthCookie, JSON.stringify({ state: 's', verifier: 'secret-verifier' }));
    return GET(req);
  };
  const refresh = async () => (await import(`../app/api/auth/${name}/refresh/route.ts`)).POST();

  it('logs the provider error code on sign-in, and nothing secret', async () => {
    reply(401, { error: 'invalid_client', error_description: 'secret-description', error_codes: [7000215] });
    const res = await callback();
    expect(res.headers.get('location')).toBe(`${APP}/?${name}=error`);
    expect(logged()).toBe(`[auth] ${name} sign-in failed: 401 invalid_client AADSTS7000215`);
    expect(logged()).not.toContain('secret');
  });

  it('says why when no refresh token comes back, without logging the access token', async () => {
    reply(200, { access_token: 'secret-at' });
    await callback();
    expect(logged()).toBe(`[auth] ${name} sign-in failed: 200 no_refresh_token`);
  });

  it('does not copy an unexpected error value into the log', async () => {
    reply(400, { error: 'secret\nforged log line' });
    await callback();
    expect(logged()).toBe(`[auth] ${name} sign-in failed: 400 unknown`);
  });

  it('reports a wrong client secret as a server set-up problem and keeps the session', async () => {
    reply(401, { error: 'invalid_client' });
    const res = await refresh();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe(`${label} sign-in is not set up correctly on this server.`);
    expect(res.cookies.get(rtCookie)).toBeUndefined();
    expect(logged()).toBe(`[auth] ${name} refresh failed: 401 invalid_client`);
  });

  it('treats a non-JSON outage page as an outage', async () => {
    reply(503, '<html>down</html>');
    const res = await refresh();
    expect(res.status).toBe(502);
    expect(res.cookies.get(rtCookie)).toBeUndefined();
  });

  it('does not log an ordinary expired session', async () => {
    reply(400, { error: 'invalid_grant' });
    expect((await refresh()).status).toBe(401);
    expect(log).not.toHaveBeenCalled();
  });
});
