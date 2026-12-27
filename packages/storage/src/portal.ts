// packages/storage/src/portal.ts
//
// The customer portal's requests. The design is in docs/customer-portal.md.
//
// `handlePortalRequest` runs in the Worker. It works out which customer a
// request is for and passes it to that customer's own Durable Object, where
// `handleCustomerRequest` answers it from that customer's storage alone.
//
// Every address is in ROUTES, and nothing outside it is answered. The tests
// need an attack for each one, so a new route fails them until it has some.

import { CORS, json, timingSafeEqualStr } from './edgeWorkerRelay';
import { formToken, newPortalSecret, openCopy, PORTAL_ID, PORTAL_SECRET, relockForDevice, secretCheck, type Locked } from './portalKeys';
import { DEVICE_LIFE, PortalStore } from './portalStore';

export const PORTAL_COOKIE = '__Host-portal';
const MAX_FORM = 4 * 1024;
const MAX_LINK = 4 * 1024;
const MAX_COPY = 512 * 1024;

/** `biscuit` needs the publishing token, `link` an unused link, and `device` the cookie. */
export const ROUTES = {
  home: { method: 'GET', path: /^\/$/, who: 'device' },
  signOut: { method: 'POST', path: /^\/sign-out$/, who: 'device' },
  link: { method: 'GET', path: /^\/in\/([^/]+)$/, who: 'link' },
  useLink: { method: 'POST', path: /^\/in\/([^/]+)$/, who: 'link' },
  list: { method: 'GET', path: /^\/api\/customers\/([^/]+)$/, who: 'biscuit' },
  removeCustomer: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)$/, who: 'biscuit' },
  addLink: { method: 'PUT', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)$/, who: 'biscuit' },
  removeAccess: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)$/, who: 'biscuit' },
  setCopy: { method: 'PUT', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)\/copy$/, who: 'biscuit' },
} as const satisfies Record<string, { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: RegExp; who: 'device' | 'link' | 'biscuit' }>;
export type RouteName = keyof typeof ROUTES;

export interface PortalEnv {
  /** Biscuit sends this to publish and remove. It can't read a copy or open a link. */
  PUBLISH_TOKEN: string;
}

/** What a customer's page is made from. Only these fields are ever read. */
export interface PortalCopy {
  business: { name: string; phone: string; email: string };
  customer: string;
  /** When Biscuit last refreshed it, in milliseconds. */
  updated: number;
}
export function cleanCopy(raw: unknown): PortalCopy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>, b = r.business && typeof r.business === 'object' ? r.business : {};
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
  return { business: { name: text(b.name), phone: text(b.phone), email: text(b.email) }, customer: text(r.customer), updated: Number.isFinite(r.updated) && Math.abs(r.updated) < 8.64e15 ? r.updated : 0 };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const STYLE = 'body{font-family:system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#1f2937;line-height:1.5}h1{font-size:1.5rem}button{font:inherit;padding:.7rem 1.2rem;border-radius:.5rem;border:0;background:#1f2937;color:#fff;cursor:pointer}footer{margin-top:3rem;border-top:1px solid #d1d5db;padding-top:1rem;color:#4b5563}';

/** `title` is escaped here. `body` is HTML, so anything put in it must be already. */
function page(title: string, body: string, status = 200, headers: Record<string, string> = {}): Response {
  const nonce = newPortalSecret();
  return new Response(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      // Not no-referrer: with that, browsers send "Origin: null" with this page's own forms, and those are refused.
      'Referrer-Policy': 'same-origin',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Strict-Transport-Security': 'max-age=31536000',
      ...headers,
    },
  });
}

// Each of these is the same whatever the reason, so nobody learns whether a customer, link or device exists.
const signedOut = () => page('You’re not signed in here', '<p>Use the link you were emailed. If it has stopped working, ask the business for a new one.</p>', 403);
const deadLink = () => page('This link doesn’t work', '<p>Links work once, for 7 days. If you’ve used yours on this device, <a href="/">open your page</a>.</p><p>If you haven’t used it, someone else may have. Tell the business, and ask for a new one.</p>', 404);
const refused = () => page('That didn’t work', '<p>Please <a href="/">go back to your page</a> and try again.</p>', 403);
const notFound = () => page('Page not found', '<p><a href="/">Go to your page</a></p>', 404);

/** `<customer>.<secret>`, from a link or a cookie. */
function pass(value: string): { customer: string; secret: string } | null {
  const [customer, secret, extra] = value.split('.');
  return PORTAL_ID.test(customer) && PORTAL_SECRET.test(secret || '') && extra === undefined ? { customer, secret } : null;
}
function cookiePass(request: Request) {
  const mine = (request.headers.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${PORTAL_COOKIE}=`));
  return mine ? pass(mine.slice(PORTAL_COOKIE.length + 1)) : null;
}

function findRoute(request: Request): { name: RouteName; parts: string[] } | null {
  const { pathname } = new URL(request.url), method = request.method === 'HEAD' ? 'GET' : request.method;
  for (const name of Object.keys(ROUTES) as RouteName[]) {
    const m = ROUTES[name].method === method && ROUTES[name].path.exec(pathname);
    if (m) return { name, parts: m.slice(1) };
  }
  return null;
}

/** The customer comes from the cookie, the link, or (for Biscuit alone) the address. Never from anything else sent. */
function whose(request: Request, route: NonNullable<ReturnType<typeof findRoute>>): string | null {
  const who = ROUTES[route.name].who;
  if (who === 'device') return cookiePass(request)?.customer ?? null;
  if (who === 'link') return pass(route.parts[0])?.customer ?? null;
  return route.parts.every((p) => PORTAL_ID.test(p)) ? route.parts[0] : null;
}

/** The Worker. `send` passes a request to one customer's own object. */
export async function handlePortalRequest(request: Request, env: PortalEnv, send: (customer: string, request: Request) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url), api = url.pathname.startsWith('/api/');
  if ((env.PUBLISH_TOKEN || '').length < 32) return json({ error: 'The portal is not configured.' }, 503);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') return page('Use https', '<p>This page only works at an address starting with https.</p>', 400);
  // The browser's question before Biscuit sends the token. It never carries the token itself.
  if (api && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (api && !timingSafeEqualStr(request.headers.get('authorization') || '', `Bearer ${env.PUBLISH_TOKEN}`)) return json({ error: 'Unauthorised.' }, 401);

  const route = findRoute(request);
  if (!route) return api ? json({ error: 'Not found.' }, 404) : notFound();
  const who = ROUTES[route.name].who;
  // Forms must come from this exact address. A neighbour on workers.dev counts as the same site, so SameSite isn't enough.
  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return refused();
  const customer = whose(request, route);
  if (!customer) return who === 'biscuit' ? json({ error: 'Not found.' }, 404) : who === 'link' ? deadLink() : signedOut();
  return send(customer, request);
}

/** Reads a body, or gives null if it's over the limit. */
async function read(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const body = await request.arrayBuffer();
  return body.byteLength > max ? null : new TextDecoder().decode(body);
}
const isLocked = (v: any, copy: boolean): v is Locked =>
  !!v && typeof v === 'object' && /^[\w-]{16}$/.test(v.iv) && typeof v.data === 'string' && /^[\w-]{22,}$/.test(v.data) && (copy ? /^[\w-]{87}$/.test(v.from) : v.from === undefined);

/** One customer's own object. `store` holds that customer and no other. */
export async function handleCustomerRequest(request: Request, store: PortalStore): Promise<Response> {
  const route = findRoute(request), customer = route && whose(request, route);
  if (!route || !customer) return notFound();
  const [, id] = route.parts;

  switch (route.name) {
    case 'home': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      let copy: PortalCopy | null = null;
      // A copy that won't open is treated as not there. Biscuit replaces it next time it publishes.
      if (device.copy) try { copy = cleanCopy(await openCopy(customer, device.id, device.key, secret, device.copy)); } catch { /* shown as nothing yet */ }
      const out = `<form method="post" action="/sign-out"><input type="hidden" name="token" value="${await formToken(secret, 'sign-out')}"><button>Sign out on this device</button></form>`;
      if (!copy) return page('Nothing to show yet', `<p>The business hasn’t shared anything recently. Please contact them if you were expecting something.</p>${out}`);
      const when = new Date(copy.updated).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'long', timeStyle: 'short' });
      const reach = [copy.business.phone, copy.business.email].filter(Boolean).map(esc).join(' or ');
      return page(copy.business.name || 'Your page', `<p>For ${esc(copy.customer)}. Last updated ${esc(when)}.</p>${reach ? `<p>Questions? Contact ${reach}.</p>` : ''}${out}<footer>We’ll never use this page to tell you our bank details have changed.</footer>`);
    }
    case 'signOut': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      const sent = new URLSearchParams((await read(request, MAX_FORM)) || '').get('token') || '';
      if (!timingSafeEqualStr(sent, await formToken(secret, 'sign-out'))) return refused();
      await store.remove(device.id);
      return page('You’re signed out', '<p>To come back, ask the business for a new link.</p>', 200, { 'Set-Cookie': `${PORTAL_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0` });
    }
    case 'link': {
      // Opening it uses nothing up, because email scanners open links too.
      if (!store.link(await secretCheck(pass(route.parts[0])!.secret, 'link'))) return deadLink();
      return page('Open your page', '<p>This signs you in on this device. The link then stops working.</p><p>Only do this on a device that’s yours.</p><form method="post"><button>Sign in on this device</button></form>');
    }
    case 'useLink': {
      const { secret } = pass(route.parts[0])!, check = await secretCheck(secret, 'link'), link = store.link(check);
      if (!link) return deadLink();
      const mine = newPortalSecret();
      let key: Locked;
      try { key = await relockForDevice(customer, link.id, link.key, secret, mine); } catch { return deadLink(); }
      // The slow part is done. If the link was used or removed meanwhile, this is refused.
      if (!store.enter(link.id, check, await secretCheck(mine, 'device'), key)) return deadLink();
      return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'Set-Cookie': `${PORTAL_COOKIE}=${customer}.${mine}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_LIFE / 1000}` } });
    }
    case 'list': return json({ access: store.list() });
    case 'removeCustomer': await store.removeAll(); return json({ removed: true });
    case 'removeAccess': await store.remove(id); return json({ removed: true });
    case 'addLink':
    case 'setCopy': {
      const text = await read(request, route.name === 'setCopy' ? MAX_COPY : MAX_LINK);
      if (text === null) return json({ error: 'Too large.' }, 413);
      let body: any;
      try { body = JSON.parse(text); } catch { return json({ error: 'Not valid.' }, 400); }
      if (route.name === 'setCopy') {
        if (!isLocked(body, true)) return json({ error: 'Not valid.' }, 400);
        return store.setCopy(id, { iv: body.iv, data: body.data, from: body.from }) ? json({ published: true }) : json({ error: 'Not found.' }, 404);
      }
      if (!PORTAL_SECRET.test(body?.check) || !isLocked(body?.key, false)) return json({ error: 'Not valid.' }, 400);
      const added = await store.addLink(id, { check: body.check, key: { iv: body.key.iv, data: body.key.data } });
      if (added === 'added') return json({ added: true });
      return json({ error: added === 'full' ? 'This customer already has 5 links and devices. Remove one first.' : 'That link already exists.' }, 409);
    }
  }
}
