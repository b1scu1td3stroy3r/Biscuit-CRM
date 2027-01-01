import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { appFor, credentialProblem, describeApp, HMRC_APP_COOKIE, readOwnApp, saveOwnApp, sharedApp, apiBase } from '../lib/hmrcApp';
import { GET as appGet, POST as appPost, DELETE as appDelete } from '../app/api/auth/hmrc/app/route';
import { GET as start } from '../app/api/auth/hmrc/start/route';

const ID = 'AbCdEfGhIjKlMnOpQrStUvWx12';
const SECRET = '1a2b3c4d-5e6f-7a8b-9c0d-ef1234567890';
const env0 = { ...process.env };

function cookieFrom(res: NextResponse, name: string) {
  return res.cookies.get(name)?.value || '';
}
const req = (url: string, init: { method?: string; cookie?: string; body?: unknown; origin?: string } = {}) =>
  new NextRequest(url, {
    method: init.method || 'GET',
    headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.origin ? { origin: init.origin } : {}), 'content-type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

describe('a business’s own HMRC application', () => {
  beforeEach(() => {
    process.env.HMRC_CLIENT_ID = 'BiscuitSharedClientId0001';
    process.env.HMRC_FILING = 'on';
    process.env.HMRC_CLIENT_SECRET = 'shared-secret-0000-0000-0000-000000000000';
    process.env.HMRC_API_BASE = 'https://test-api.service.hmrc.gov.uk';
    process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.NEXT_PUBLIC_APP_URL = 'https://biscuitcrm.app';
  });
  afterEach(() => { process.env = { ...env0 }; vi.restoreAllMocks(); });

  it('checks credentials before asking HMRC', () => {
    expect(credentialProblem(ID, SECRET, 'sandbox')).toBeNull();
    expect(credentialProblem(ID, SECRET, 'live')).toMatch(/sandbox or production/);
    expect(credentialProblem('short', SECRET, 'sandbox')).toMatch(/client ID/);
    expect(credentialProblem(ID, 'x', 'production')).toMatch(/client secret/);
    expect(credentialProblem('BiscuitSharedClientId0001', SECRET, 'sandbox')).toMatch(/Biscuit CRM’s own/);
  });

  it('uses Biscuit’s application until the business saves its own, and never shows the secret', () => {
    expect(sharedApp()).toMatchObject({ env: 'sandbox', own: false });
    const res = NextResponse.json({});
    expect(saveOwnApp(res, { clientId: ID, clientSecret: SECRET, env: 'production' })).toBe(true);
    const sealed = cookieFrom(res, HMRC_APP_COOKIE);
    expect(sealed).not.toContain(SECRET);
    const r = req('https://biscuitcrm.app/api/auth/hmrc/status', { cookie: `${HMRC_APP_COOKIE}=${sealed}` });
    expect(appFor(r)).toMatchObject({ clientId: ID, env: 'production', own: true });
    expect(JSON.stringify(describeApp(appFor(r)))).not.toContain(SECRET);
    expect(apiBase('production')).toBe('https://api.service.hmrc.gov.uk');
  });

  it('ignores a cookie written by hand', () => {
    const forged = req('https://biscuitcrm.app/x', { cookie: `${HMRC_APP_COOKIE}=${encodeURIComponent(JSON.stringify({ clientId: ID, clientSecret: SECRET, env: 'production' }))}` });
    expect(readOwnApp(forged)).toBeNull();
    expect(appFor(forged)?.own).toBe(false);
  });

  it('saves only after HMRC accepts the credentials, and forgets old HMRC tokens', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{"error":"invalid_client"}', { status: 401 }));
    const bad = await appPost(req('https://biscuitcrm.app/api/auth/hmrc/app', { method: 'POST', origin: 'https://biscuitcrm.app', body: { clientId: ID, clientSecret: SECRET, env: 'sandbox' } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/didn’t accept/);
    fetchMock.mockResolvedValueOnce(new Response('{"access_token":"x"}', { status: 200 }));
    const good = await appPost(req('https://biscuitcrm.app/api/auth/hmrc/app', { method: 'POST', origin: 'https://biscuitcrm.app', body: { clientId: ID, clientSecret: SECRET, env: 'sandbox' } }));
    expect(good.status).toBe(200);
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://test-api.service.hmrc.gov.uk/oauth/token');
    expect(cookieFrom(good, HMRC_APP_COOKIE)).toMatch(/^v1\./);
    expect(good.cookies.get('biscuit_rt_hmrc')?.value).toBe('');
  });

  it('refuses another site, and DELETE goes back to Biscuit’s', async () => {
    const other = await appPost(req('https://biscuitcrm.app/api/auth/hmrc/app', { method: 'POST', origin: 'https://evil.example', body: { clientId: ID, clientSecret: SECRET, env: 'sandbox' } }));
    expect(other.status).toBe(403);
    const del = await appDelete(req('https://biscuitcrm.app/api/auth/hmrc/app', { method: 'DELETE', origin: 'https://biscuitcrm.app' }));
    expect((await del.json()).app).toMatchObject({ own: false });
    const info = await (await appGet(req('https://biscuitcrm.app/api/auth/hmrc/app'))).json();
    expect(info.redirectUri).toBe('https://biscuitcrm.app/api/auth/hmrc/callback');
  });

  it('sign-in goes to the right HMRC service with the business’s client ID', async () => {
    const res = NextResponse.json({});
    saveOwnApp(res, { clientId: ID, clientSecret: SECRET, env: 'production' });
    const go = await start(req('https://biscuitcrm.app/api/auth/hmrc/start', { cookie: `${HMRC_APP_COOKIE}=${cookieFrom(res, HMRC_APP_COOKIE)}` }));
    const to = new URL(go.headers.get('location')!);
    expect(to.origin).toBe('https://www.tax.service.gov.uk');
    expect(to.searchParams.get('client_id')).toBe(ID);
    const shared = await start(req('https://biscuitcrm.app/api/auth/hmrc/start'));
    expect(new URL(shared.headers.get('location')!).origin).toBe('https://test-www.tax.service.gov.uk');
  });

  it('with no application at all, sign-in says so', async () => {
    delete process.env.HMRC_CLIENT_ID; delete process.env.HMRC_CLIENT_SECRET;
    const go = await start(req('https://biscuitcrm.app/api/auth/hmrc/start'));
    expect(go.headers.get('location')).toContain('hmrc=not_configured');
  });
});
