// Security regression tests: cross-site requests, headers, CSP and token cookies.
import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { contentSecurityPolicy, crossSiteRefusal, proxy } from '../proxy';
import { openToken, sealToken } from '../lib/tokenSeal';

const APP = 'https://biscuit.example';
const req = (path: string, method = 'GET', headers: Record<string, string> = {}) => new NextRequest(`${APP}${path}`, { method, headers });

describe('cross-site requests', () => {
  it('refuses a POST from another site to any API route', () => {
    for (const path of ['/api/auth/logout', '/api/stripe/payment-intent', '/api/stripe/connection', '/api/auth/hmrc/vat/returns', '/api/auth/google/refresh']) {
      expect(crossSiteRefusal(req(path, 'POST', { origin: 'https://evil.example' }))).toBe('origin');
      expect(proxy(req(path, 'POST', { origin: 'https://evil.example' })).status).toBe(403);
    }
  });
  it('refuses a hidden form from a sandboxed frame (Origin: null) and cross-site fetches without Origin', () => {
    expect(crossSiteRefusal(req('/api/auth/logout', 'POST', { origin: 'null' }))).toBe('origin');
    expect(crossSiteRefusal(req('/api/auth/logout', 'POST', { 'sec-fetch-site': 'cross-site' }))).toBe('fetch-site');
    expect(crossSiteRefusal(req('/api/auth/logout', 'POST', { 'sec-fetch-site': 'same-site' }))).toBe('fetch-site');
  });
  it("lets Biscuit's own pages through", () => {
    expect(crossSiteRefusal(req('/api/auth/logout', 'POST', { origin: APP, 'sec-fetch-site': 'same-origin' }))).toBeNull();
    expect(proxy(req('/api/auth/logout', 'POST', { origin: APP })).status).not.toBe(403);
  });
  it('leaves reads and pages alone', () => {
    expect(crossSiteRefusal(req('/api/fx', 'GET', { origin: 'https://evil.example' }))).toBeNull();
    expect(crossSiteRefusal(req('/', 'POST', { origin: 'https://evil.example' }))).toBeNull();
  });
  it('accepts the configured public address too', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://biscuit-crm-six.vercel.app/';
    expect(crossSiteRefusal(req('/api/auth/logout', 'POST', { origin: 'https://biscuit-crm-six.vercel.app' }))).toBeNull();
    delete process.env.NEXT_PUBLIC_APP_URL;
  });
});

describe('headers', () => {
  it('pages get a nonce CSP and the protective headers', () => {
    const res = proxy(req('/'));
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  });
  it('a fresh nonce for every page', () => {
    const n = (r: Response) => /nonce-([^']+)/.exec(r.headers.get('content-security-policy')!)![1];
    expect(n(proxy(req('/')))).not.toBe(n(proxy(req('/'))));
  });
  it('API responses get the headers too', () => {
    expect(proxy(req('/api/fx')).headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('only accepts https origins as extra connect sources', () => {
    process.env.NEXT_PUBLIC_CSP_CONNECT_EXTRA = "https://relay.mybiz.co.uk javascript:alert(1) 'unsafe-inline' http://plain.example";
    const csp = contentSecurityPolicy('x');
    expect(csp).toContain('https://relay.mybiz.co.uk');
    expect(csp).toContain('wss://relay.mybiz.co.uk');
    expect(csp).not.toContain('javascript:');
    expect(csp).not.toContain("'unsafe-inline' http");
    expect(csp).not.toContain('http://plain');
    delete process.env.NEXT_PUBLIC_CSP_CONNECT_EXTRA;
  });
});

describe('token cookies', () => {
  beforeEach(() => { process.env.HMRC_CLIENT_SECRET = 'hmrc-secret'; process.env.GOOGLE_CLIENT_SECRET = 'g-secret'; delete process.env.TOKEN_ENCRYPTION_KEY; });
  it('round-trips and never contains the token in clear', () => {
    const sealed = sealToken('hmrc', 'abc123-refresh');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('abc123');
    expect(openToken('hmrc', sealed)).toEqual({ token: 'abc123-refresh', legacy: false });
  });
  it('rejects tampering, the wrong provider and a changed key', () => {
    const sealed = sealToken('hmrc', 'abc123');
    // Change one character in the middle (always a real change: the old version
    // checked the last character but replaced the one before it, so 1 run in 64
    // changed nothing and the test failed).
    const at = Math.floor(sealed.length / 2);
    const flipped = sealed.slice(0, at) + (sealed[at] === 'A' ? 'B' : 'A') + sealed.slice(at + 1);
    expect(flipped).not.toBe(sealed);
    expect(openToken('hmrc', flipped)).toBeNull();
    expect(openToken('google', sealed)).toBeNull();
    process.env.HMRC_CLIENT_SECRET = 'rotated';
    expect(openToken('hmrc', sealed)).toBeNull();
  });
  it('accepts an old unencrypted cookie once, flagged so it is re-saved', () => {
    expect(openToken('google', 'plain-old-token')).toEqual({ token: 'plain-old-token', legacy: true });
  });
  it('uses TOKEN_ENCRYPTION_KEY when set', () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const sealed = sealToken('google', 't');
    process.env.GOOGLE_CLIENT_SECRET = 'changed';
    expect(openToken('google', sealed)?.token).toBe('t'); // independent of the client secret
  });
});
