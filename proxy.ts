// proxy.ts
//
// Runs before every request (Next.js 16 "proxy", formerly middleware):
//
// 1. Cross-site request check. Any request that could change something
//    (POST, PUT, PATCH, DELETE) to /api must come from Biscuit's own pages.
//    Browsers always send Origin on these; a different origin, or a fetch the
//    browser labels cross-site, is refused. Requests with neither (curl,
//    servers) carry no victim's cookies, so they gain nothing from this route.
// 2. Security headers on every response, and on pages a Content-Security-
//    Policy with a fresh nonce, so only Biscuit's own scripts run.
//
// See docs/threat-model.md.

import { NextRequest, NextResponse } from 'next/server';

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function allowedOrigins(req: NextRequest): Set<string> {
  const set = new Set([req.nextUrl.origin]);
  const app = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (app) set.add(app);
  return set;
}

/** Whether a request may change something on the server. Exported for tests. */
export function crossSiteRefusal(req: NextRequest): string | null {
  if (!req.nextUrl.pathname.startsWith('/api/') || !STATE_CHANGING.has(req.method)) return null;
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') {
    return allowedOrigins(req).has(origin.replace(/\/+$/, '')) ? null : 'origin';
  }
  if (origin === 'null') return 'origin';
  const site = req.headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return 'fetch-site';
  return null;
}

/** Content-Security-Policy for pages. Exported for tests. */
export function contentSecurityPolicy(nonce: string, dev = false): string {
  const extra = (process.env.NEXT_PUBLIC_CSP_CONNECT_EXTRA || '').split(/\s+/).filter(s => /^https:\/\/[a-z0-9.*-]+(:\d+)?$/i.test(s));
  const connect = [
    "'self'",
    // Google: Drive and Calendar, Sheets, Gmail, directory. Named one by one, because
    // *.googleapis.com includes storage buckets anyone can make and read.
    'https://www.googleapis.com', 'https://sheets.googleapis.com', 'https://gmail.googleapis.com', 'https://admin.googleapis.com',
    // Microsoft: Graph, SharePoint, and OneDrive's download servers
    'https://graph.microsoft.com', 'https://*.sharepoint.com', 'https://*.1drv.com', 'https://*.microsoftpersonalcontent.com',
    // Card payments
    'https://api.stripe.com',
    // The webhook relay (Cloudflare Workers), plus any on a custom domain
    'https://*.workers.dev', 'wss://*.workers.dev',
    ...extra, ...extra.map(s => s.replace(/^https/i, 'wss')),
  ];
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://js.stripe.com https://*.js.stripe.com${dev ? " 'unsafe-eval'" : ''}`,
    // Inline style attributes are used throughout; styles can't run code.
    "style-src 'self' 'unsafe-inline'",
    // Biscuit shows no pictures from other sites, and an image address can carry data out.
    "img-src 'self' data: blob: https://*.stripe.com",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    'frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com',
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/**
 * The receipt reader's worker follows its own policy, not the page's. It needs
 * WebAssembly, which pages aren't allowed, and can reach only Biscuit's own
 * files, so a receipt can't leave the computer.
 */
export const OCR_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'";

/** The part that opens Biscuit CRM with no connection (public/sw.js). It can only ask Biscuit CRM's own site for things. */
export const OFFLINE_POLICY = "default-src 'none'; connect-src 'self'; frame-ancestors 'none'";

function securityHeaders(res: NextResponse) {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Microphone and screen audio are for call recording; nothing else is needed.
  res.headers.set('Permissions-Policy', 'camera=(self), geolocation=(), microphone=(self), display-capture=(self), payment=(self), usb=(), interest-cohort=()');
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  return res;
}

export function proxy(req: NextRequest) {
  const refused = crossSiteRefusal(req);
  if (refused) {
    return securityHeaders(NextResponse.json({ error: 'Requests from other sites are not accepted.' }, { status: 403 }));
  }
  if (req.nextUrl.pathname.startsWith('/api/')) return securityHeaders(NextResponse.next());

  if (req.nextUrl.pathname.startsWith('/ocr/')) {
    const res = NextResponse.next();
    res.headers.set('Content-Security-Policy', OCR_POLICY);
    return securityHeaders(res);
  }

  if (req.nextUrl.pathname === '/sw.js') {
    const res = NextResponse.next();
    res.headers.set('Content-Security-Policy', OFFLINE_POLICY);
    // Always asked for afresh, so a mistake in it can be put right.
    res.headers.set('Cache-Control', 'no-cache');
    return securityHeaders(res);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set('Content-Security-Policy', csp);
  return securityHeaders(res);
}

export const config = {
  // No `missing` or `has` conditions: the caller chooses its headers, so a condition on
  // one would let any request skip the cross-site check and the security headers.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
