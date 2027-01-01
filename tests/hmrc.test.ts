import { createHash } from 'crypto';
import { openToken } from '../lib/tokenSeal';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as start } from '../app/api/auth/hmrc/start/route';
import { GET as callback } from '../app/api/auth/hmrc/callback/route';
import { POST as obligations } from '../app/api/auth/hmrc/vat/obligations/route';
import { POST as viewReturnRoute } from '../app/api/auth/hmrc/vat/returns/[periodKey]/route';
import { POST as liabilitiesRoute } from '../app/api/auth/hmrc/vat/liabilities/route';
import { POST as paymentsRoute } from '../app/api/auth/hmrc/vat/payments/route';
import { POST as submit } from '../app/api/auth/hmrc/vat/returns/route';
import { POST as testUser } from '../app/api/auth/hmrc/test-user/route';
import { checkDateRange, HMRC_AT_COOKIE, HMRC_OAUTH_COOKIE, HMRC_RT_COOKIE, HMRC_SCOPE, hmrcAuthorizeUrl, isPeriodKey, normaliseVrn } from '../lib/hmrcAuth';
import { lastYearRange } from '../packages/storage/src/hmrcClient';
import { buildFraudHeaders, clientPublicIp, resetVendorIpCache } from '../lib/hmrcFraud';
import { checkHmrcReturnBody, toHmrcReturnBody } from '../packages/storage/src/hmrcVat';
import { utcOffset } from '../packages/storage/src/hmrcClient';
import type { VatReturn } from '../packages/storage/src/vat';

const APP = 'https://biscuit.test';
const SANDBOX = 'https://test-api.service.hmrc.gov.uk';
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

beforeEach(() => {
  vi.stubEnv('HMRC_CLIENT_ID', 'hmrc-client');
  vi.stubEnv('HMRC_FILING', 'on');
  vi.stubEnv('HMRC_CLIENT_SECRET', 'hmrc-secret');
  vi.stubEnv('HMRC_API_BASE', SANDBOX);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP);
  resetVendorIpCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function req(url: string, init: { method?: string; headers?: Record<string, string>; cookies?: Record<string, string>; body?: unknown } = {}) {
  const headers = new Headers(init.headers || {});
  if (init.cookies) headers.set('cookie', Object.entries(init.cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '));
  return new NextRequest(url, { method: init.method || 'GET', headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
}

/** A VAT lookup, with what it asks for in the body. */
const ask = (path: string, what: string, init: { headers?: Record<string, string>; cookies?: Record<string, string> } = {}) => {
  const r = req(`${APP}${path}`, { ...init, method: 'POST' });
  return new NextRequest(r.url, { method: 'POST', headers: r.headers, body: what });
};

/** A fake HMRC: token endpoint, ipify, and whatever API routes a test adds. */
function fakeHmrc(routes: Record<string, (init: RequestInit) => Response> = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    if (url === 'https://api.ipify.org') return new Response('203.0.113.9');
    for (const [prefix, handler] of Object.entries(routes)) if (url.startsWith(prefix)) return handler(init);
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const sampleReturn = (over: Partial<VatReturn> = {}): VatReturn =>
  ({ box1: 1000.456, box2: 0, box3: 1000.46, box4: 250.1, box5: 750.36, box6: 5002.4, box7: 1250.6, box8: 0, box9: 0, payable: true, warnings: [], ...over }) as VatReturn;

describe('HMRC settings', () => {
  it('uses the sandbox sign-in page unless production is configured', () => {
    expect(hmrcAuthorizeUrl()).toBe('https://test-www.tax.service.gov.uk/oauth/authorize');
    vi.stubEnv('HMRC_API_BASE', 'https://api.service.hmrc.gov.uk');
    expect(hmrcAuthorizeUrl()).toBe('https://www.tax.service.gov.uk/oauth/authorize');
    vi.stubEnv('HMRC_API_BASE', 'https://evil.test');
    expect(hmrcAuthorizeUrl()).toContain('test-www');
  });

  it('accepts nine-digit VRNs, with or without GB and spaces', () => {
    expect(normaliseVrn('GB 123 4567 89')).toBe('123456789');
    expect(normaliseVrn('12345678')).toBeNull();
    expect(normaliseVrn('123456789/../x')).toBeNull();
    expect(isPeriodKey('18A1')).toBe(true);
    expect(isPeriodKey('#001')).toBe(true);
    expect(isPeriodKey('../x')).toBe(false);
  });

  it('asks only for VAT scopes', () => {
    expect(HMRC_SCOPE).toBe('read:vat write:vat');
  });
});

describe('/api/auth/hmrc/start and callback', () => {
  it('sends the browser to HMRC with state, PKCE and the configured redirect URI', async () => {
    const res = await start(req('https://evil.test/api/auth/hmrc/start'));
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://test-www.tax.service.gov.uk/oauth/authorize');
    expect(loc.searchParams.get('redirect_uri')).toBe(`${APP}/api/auth/hmrc/callback`);
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    const saved = JSON.parse(decodeURIComponent(res.cookies.get(HMRC_OAUTH_COOKIE)!.value));
    expect(loc.searchParams.get('state')).toBe(saved.state);
    expect(loc.searchParams.get('code_challenge')).toBe(b64url(createHash('sha256').update(saved.verifier).digest()));
    expect(res.cookies.get(HMRC_OAUTH_COOKIE)!.httpOnly).toBe(true);
  });

  it('refuses a callback whose state does not match', async () => {
    const res = await callback(req(`${APP}/api/auth/hmrc/callback?code=c&state=wrong`, { cookies: { [HMRC_OAUTH_COOKIE]: JSON.stringify({ state: 'right', verifier: 'v' }) } }));
    expect(res.headers.get('location')).toBe(`${APP}/?hmrc=invalid_state`);
    expect(res.cookies.get(HMRC_RT_COOKIE)).toBeUndefined();
  });

  it('exchanges the code with the verifier and keeps both tokens in HttpOnly cookies', async () => {
    const calls = fakeHmrc({
      [`${SANDBOX}/oauth/token`]: () => Response.json({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 14400 }),
    });
    const res = await callback(req(`${APP}/api/auth/hmrc/callback?code=the-code&state=s1`, { cookies: { [HMRC_OAUTH_COOKIE]: JSON.stringify({ state: 's1', verifier: 'ver' }) } }));
    expect(res.headers.get('location')).toBe(`${APP}/?hmrc=connected`);
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBe('ver');
    expect(body.get('client_secret')).toBe('hmrc-secret');
    expect(openToken('hmrc', res.cookies.get(HMRC_RT_COOKIE)!.value)?.token).toBe('rt-1');
    expect(res.cookies.get(HMRC_RT_COOKIE)!.value).not.toContain('rt-1');
    expect(res.cookies.get(HMRC_RT_COOKIE)!.httpOnly).toBe(true);
    expect(openToken('hmrc', res.cookies.get(HMRC_AT_COOKIE)!.value)?.token).toBe('at-1');
    expect(res.cookies.get(HMRC_AT_COOKIE)!.value).not.toContain('at-1');
    expect(res.headers.get('location')).not.toContain('at-1');
  });
});

describe('fraud prevention headers', () => {
  const browser: Record<string, string> = {
    'gov-client-browser-js-user-agent': 'Mozilla/5.0 (Windows NT 10.0)',
    'gov-client-device-id': '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
    'gov-client-screens': 'width=1920&height=1080&scaling-factor=1.25&colour-depth=24',
    'gov-client-window-size': 'width=1280&height=800',
    'gov-client-timezone': 'UTC+00:00',
    'gov-client-user-ids': 'biscuit=Alex',
    'gov-client-public-ip-timestamp': '2026-12-23T10:40:00.000Z',
    'x-forwarded-for': '198.51.100.7, 10.0.0.1',
    'gov-client-connection-method': 'BATCH_PROCESS_DIRECT',
    'gov-client-screens-evil': 'x',
  };
  const get = (n: string) => browser[n.toLowerCase()] ?? null;

  it('passes on valid browser headers, adds the server ones, and fixes the connection method', () => {
    const h = buildFraudHeaders({ get, version: '1.0.0', vendorPublicIp: '203.0.113.9' });
    expect(h['Gov-Client-Connection-Method']).toBe('WEB_APP_VIA_SERVER');
    expect(h['Gov-Client-Public-IP']).toBe('198.51.100.7');
    expect(h['Gov-Client-Device-ID']).toBe(browser['gov-client-device-id']);
    expect(h['Gov-Client-Browser-JS-User-Agent']).toBe(browser['gov-client-browser-js-user-agent']);
    expect(h['Gov-Client-User-IDs']).toBe('biscuit=Alex');
    expect(h['Gov-Client-Public-IP-Timestamp']).toBe('2026-12-23T10:40:00.000Z');
    expect(h['Gov-Vendor-Public-IP']).toBe('203.0.113.9');
    expect(h['Gov-Vendor-Forwarded']).toBe('by=203.0.113.9&for=198.51.100.7');
    expect(h['Gov-Vendor-Version']).toBe('biscuit-crm=1.0.0');
    expect(h['Gov-Vendor-Product-Name']).toBe('Biscuit%20CRM');
    expect(Object.keys(h).some((k) => k.toLowerCase().includes('evil'))).toBe(false);
  });

  it('drops malformed values instead of forwarding them', () => {
    const bad: Record<string, string> = { 'gov-client-screens': 'width=0&height=0&scaling-factor=1&colour-depth=24', 'gov-client-timezone': 'GMT', 'gov-client-device-id': 'not-a-uuid', 'gov-client-window-size': 'width=1\r\nX: y' };
    const h = buildFraudHeaders({ get: (n) => bad[n] ?? null, version: '1.0.0' });
    expect(h['Gov-Client-Screens']).toBeUndefined();
    expect(h['Gov-Client-Timezone']).toBeUndefined();
    expect(h['Gov-Client-Device-ID']).toBeUndefined();
    expect(h['Gov-Client-Window-Size']).toBeUndefined();
    expect(h['Gov-Vendor-Forwarded']).toBeUndefined();
  });

  it('reads the client IP from the platform headers only', () => {
    expect(clientPublicIp((n) => (n === 'x-real-ip' ? '2001:db8::1' : null))).toBe('2001:db8::1');
    expect(clientPublicIp((n) => (n === 'x-forwarded-for' ? 'not an ip' : null))).toBeNull();
  });

  it('formats the browser time zone as HMRC asks', () => {
    expect(utcOffset(0)).toBe('UTC+00:00');
    expect(utcOffset(-60)).toBe('UTC+01:00');
    expect(utcOffset(330)).toBe('UTC-05:30');
  });
});

describe('9-box return body', () => {
  it('rounds money to pence and boxes 6 to 9 to whole pounds, with Box 5 never negative', () => {
    const body = toHmrcReturnBody(sampleReturn({ box1: 100, box4: 400.5, payable: false }), '18A1', true);
    expect(body).toMatchObject({ periodKey: '18A1', vatDueSales: 100, totalVatDue: 100, vatReclaimedCurrPeriod: 400.5, netVatDue: 300.5, totalValueSalesExVAT: 5002, totalValuePurchasesExVAT: 1251, finalised: true });
    expect(checkHmrcReturnBody(body)).toEqual([]);
  });

  it('catches bodies HMRC would reject', () => {
    const good = toHmrcReturnBody(sampleReturn(), '18A1', true);
    expect(checkHmrcReturnBody({ ...good, netVatDue: -5 })).toContain('Box 5 must be a positive amount in pounds and pence.');
    expect(checkHmrcReturnBody({ ...good, totalValueSalesExVAT: 10.5 })).toContain('Box 6 must be whole pounds.');
    expect(checkHmrcReturnBody({ ...good, totalVatDue: 1 })).toContain('Box 3 must equal Box 1 plus Box 2.');
    expect(checkHmrcReturnBody({ ...good, vatDueSales: 1.234, totalVatDue: 1.234 }).join(' ')).toContain('Box 1');
    expect(checkHmrcReturnBody({ ...good, periodKey: '../../x' })).toContain('The period key must be four characters.');
    expect(checkHmrcReturnBody(null)).toEqual(['No return was given.']);
  });
});

describe('VAT routes', () => {
  it('refreshes an expired access token before fetching obligations, and sends fraud headers', async () => {
    const calls = fakeHmrc({
      [`${SANDBOX}/oauth/token`]: () => Response.json({ access_token: 'at-2', refresh_token: 'rt-2', expires_in: 14400 }),
      [`${SANDBOX}/organisations/vat/123456789/obligations`]: () => Response.json({ obligations: [{ periodKey: '18A1', start: '2026-01-01', end: '2026-03-31', due: '2026-05-07', status: 'O' }] }),
    });
    const res = await obligations(ask(`/api/auth/hmrc/vat/obligations`, `vrn=GB123456789`, { cookies: { [HMRC_RT_COOKIE]: 'rt-1' }, headers: { 'x-forwarded-for': '198.51.100.7' } }));
    expect(res.status).toBe(200);
    expect((await res.json()).obligations[0].periodKey).toBe('18A1');
    const api = calls.find((c) => c.url.includes('/obligations'))!;
    expect(api.url).toContain('status=O');
    const h = api.init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer at-2');
    expect(h.Accept).toBe('application/vnd.hmrc.1.0+json');
    expect(h['Gov-Client-Connection-Method']).toBe('WEB_APP_VIA_SERVER');
    expect(h['Gov-Client-Public-IP']).toBe('198.51.100.7');
    expect(openToken('hmrc', res.cookies.get(HMRC_RT_COOKIE)!.value)?.token).toBe('rt-2');
    expect(res.cookies.get(HMRC_RT_COOKIE)!.value).not.toContain('rt-2');
    expect(openToken('hmrc', res.cookies.get(HMRC_AT_COOKIE)!.value)?.token).toBe('at-2');
    expect(res.cookies.get(HMRC_AT_COOKIE)!.value).not.toContain('at-2');
  });

  it('asks for sign-in when there is no HMRC authority, and drops a token HMRC rejects', async () => {
    let res = await obligations(ask(`/api/auth/hmrc/vat/obligations`, `vrn=123456789`));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('HMRC_SIGN_IN_REQUIRED');

    fakeHmrc({ [`${SANDBOX}/organisations/vat/`]: () => Response.json({ code: 'INVALID_CREDENTIALS' }, { status: 401 }) });
    res = await obligations(ask(`/api/auth/hmrc/vat/obligations`, `vrn=123456789`, { cookies: { [HMRC_AT_COOKIE]: 'stale' } }));
    expect(res.status).toBe(401);
    expect(res.cookies.get(HMRC_AT_COOKIE)!.value).toBe('');
  });

  it('rejects a bad VRN before calling HMRC', async () => {
    const calls = fakeHmrc();
    const res = await obligations(ask(`/api/auth/hmrc/vat/obligations`, `vrn=../../hello`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('submits a declared return and refuses cross-site, undeclared or malformed ones', async () => {
    const calls = fakeHmrc({
      [`${SANDBOX}/organisations/vat/123456789/returns`]: () => Response.json({ processingDate: '2026-12-23T10:45:00.000Z', formBundleNumber: '256660290587', chargeRefNumber: 'aCxFaNx0FZsCvyWF' }, { status: 201 }),
    });
    const good = toHmrcReturnBody(sampleReturn(), '18A1', true);
    const post = (body: unknown, origin = APP) => submit(req(`${APP}/api/auth/hmrc/vat/returns`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, cookies: { [HMRC_AT_COOKIE]: 'at' }, body }));

    expect((await post({ vrn: '123456789', return: good }, 'https://evil.test')).status).toBe(403);
    expect((await post({ vrn: '123456789', return: { ...good, finalised: false } })).status).toBe(400);
    expect((await post({ vrn: '123456789', return: { ...good, netVatDue: -1 } })).status).toBe(400);
    expect(calls.filter((c) => c.url.includes('/returns'))).toHaveLength(0);

    const res = await post({ vrn: '123456789', return: good });
    expect(res.status).toBe(201);
    expect((await res.json()).formBundleNumber).toBe('256660290587');
    const sent = calls.find((c) => c.url.includes('/returns'))!;
    expect(JSON.parse(String(sent.init.body))).toEqual(good);
    expect(sent.init.method).toBe('POST');
  });

  it('only creates test businesses in the sandbox', async () => {
    vi.stubEnv('HMRC_API_BASE', 'https://api.service.hmrc.gov.uk');
    const res = await testUser(req(`${APP}/api/auth/hmrc/test-user`, { method: 'POST', headers: { origin: APP } }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('SANDBOX_ONLY');
  });

  it('creates a sandbox test business with an application token', async () => {
    const calls = fakeHmrc({
      [`${SANDBOX}/oauth/token`]: () => Response.json({ access_token: 'app-token', expires_in: 14400 }),
      [`${SANDBOX}/create-test-user/organisations`]: () => Response.json({ userId: '945350439195', password: 'bLohysg8utsa', vrn: '666119668', organisationDetails: { name: 'Company ABF Ltd' } }, { status: 201 }),
    });
    const res = await testUser(req(`${APP}/api/auth/hmrc/test-user`, { method: 'POST', headers: { origin: APP } }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ userId: '945350439195', password: 'bLohysg8utsa', vrn: '666119668', organisationName: 'Company ABF Ltd' });
    expect(new URLSearchParams(String(calls.find((c) => c.url.endsWith('/oauth/token'))!.init.body)).get('grant_type')).toBe('client_credentials');
    expect(JSON.parse(String(calls.find((c) => c.url.includes('create-test-user'))!.init.body))).toEqual({ serviceNames: ['mtd-vat'] });
  });
});

describe('HMRC history', () => {
  it('checks date ranges the way HMRC does', () => {
    const today = new Date('2026-12-23T12:00:00Z');
    expect(checkDateRange('2026-01-01', '2026-12-23', today)).toBeNull();
    expect(checkDateRange('2026-01-01', '2026-12-24', today)).toMatch(/future/);
    expect(checkDateRange('2025-01-01', '2026-06-01', today)).toMatch(/a year/);
    expect(checkDateRange('2026-06-01', '2026-01-01', today)).toMatch(/on or before/);
    expect(checkDateRange('2026-1-1', '2026-12-01', today)).toMatch(/YYYY-MM-DD/);
    expect(checkDateRange(null, '2026-12-01', today)).toMatch(/YYYY-MM-DD/);
    expect(lastYearRange(today)).toEqual({ from: '2025-12-24', to: '2026-12-23' });
  });

  it('views a submitted return, refusing bad period keys before calling HMRC', async () => {
    const calls = fakeHmrc({ [`${SANDBOX}/organisations/vat/123456789/returns/18A1`]: () => Response.json({ periodKey: '18A1', netVatDue: 750.36 }) });
    const bad = await viewReturnRoute(ask(`/api/auth/hmrc/vat/returns/x`, `vrn=123456789`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }), { params: Promise.resolve({ periodKey: '../x' }) });
    expect(bad.status).toBe(400);
    expect(calls).toHaveLength(0);
    const res = await viewReturnRoute(ask(`/api/auth/hmrc/vat/returns/18A1`, `vrn=123456789`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }), { params: Promise.resolve({ periodKey: '18A1' }) });
    expect(res.status).toBe(200);
    expect((await res.json()).netVatDue).toBe(750.36);
    expect((calls.find((c) => c.url.includes('/returns/'))!.init.headers as Record<string, string>)['Gov-Client-Connection-Method']).toBe('WEB_APP_VIA_SERVER');
  });

  it('lists liabilities and payments, treating "none found" as an empty list', async () => {
    const today = new Date().toISOString().slice(0, 10);
    fakeHmrc({
      [`${SANDBOX}/organisations/vat/123456789/liabilities`]: () => Response.json({ liabilities: [{ type: 'VAT Return Debit Charge', originalAmount: 463872, outstandingAmount: 463872, due: '2026-05-07' }] }),
      [`${SANDBOX}/organisations/vat/123456789/payments`]: () => Response.json({ code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'No data found' }, { status: 404 }),
    });
    const l = await liabilitiesRoute(ask(`/api/auth/hmrc/vat/liabilities`, `vrn=123456789&from=2026-01-01&to=${today}`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
    expect((await l.json()).liabilities[0].originalAmount).toBe(463872);
    const p = await paymentsRoute(ask(`/api/auth/hmrc/vat/payments`, `vrn=123456789&from=2026-01-01&to=${today}`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
    expect(p.status).toBe(200);
    expect(await p.json()).toEqual({ payments: [] });
    const bad = await paymentsRoute(ask(`/api/auth/hmrc/vat/payments`, `vrn=123456789&from=2020-01-01&to=${today}`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
    expect(bad.status).toBe(400);
  });

  it('shows none, not an error, for the answer HMRC\u2019s test service gives when nothing is found', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const none = () => Response.json({ code: 'NOT_FOUND', message: 'The remote endpoint has indicated that no data can be found' }, { status: 404 });
    fakeHmrc({ [`${SANDBOX}/organisations/vat/123456789/liabilities`]: none, [`${SANDBOX}/organisations/vat/123456789/payments`]: none });
    for (const [route, name] of [[liabilitiesRoute, 'liabilities'], [paymentsRoute, 'payments']] as const) {
      const res = await route(ask(`/api/auth/hmrc/vat/${name}`, `vrn=123456789&from=${today}&to=${today}`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ [name]: [] });
    }
    fakeHmrc({ [`${SANDBOX}/organisations/vat/123456789/payments`]: () => Response.json({ code: 'SOMETHING_ELSE' }, { status: 404 }) });
    const other = await paymentsRoute(ask(`/api/auth/hmrc/vat/payments`, `vrn=123456789&from=${today}&to=${today}`, { cookies: { [HMRC_AT_COOKIE]: 'at' } }));
    expect(other.status).toBe(404);
  });
});
