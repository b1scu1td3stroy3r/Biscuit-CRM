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

import { CORS, hmacHex, json, timingSafeEqualStr } from './edgeWorkerRelay';
import { formToken, lockAsk, lockFile, lockReply, openPortalFile, newPortalId, newPortalSecret, openCopy, PORTAL_ID, PORTAL_SECRET, relockForDevice, secretCheck, type Locked } from './portalKeys';
import { digitsAdd } from './signingCode';
import { canAnswer, canSign, cleanCopy, copyHtml, pageHtml, plainName, sayer, type PortalCopy } from './portalPage';
import { checkHtml, freshEnough, MAX_NOTE, MAX_PO, orderBody, readChecked, readList } from './portalOrder';
import { DEVICE_LIFE, INBOX, MAX_PORTAL_FILE, PortalStore, type InboxStore } from './portalStore';

export const PORTAL_COOKIE = '__Host-portal';
const MAX_FORM = 16 * 1024;
const MAX_LINK = 4 * 1024;
/** A locked file is 28 bytes longer. A form has its boundaries and the message too. */
const MAX_LOCKED = MAX_PORTAL_FILE + 28, MAX_TALK_FORM = MAX_PORTAL_FILE + 64 * 1024;
const MAX_COPY = 512 * 1024;

/** `biscuit` and `inbox` need the publishing token, `link` an unused link, `device` the cookie, and `anyone` nothing. */
export const ROUTES = {
  home: { method: 'GET', path: /^\/$/, who: 'device' },
  signOut: { method: 'POST', path: /^\/sign-out$/, who: 'device' },
  answer: { method: 'POST', path: /^\/answer$/, who: 'device' },
  sign: { method: 'POST', path: /^\/sign$/, who: 'device' },
  message: { method: 'POST', path: /^\/message$/, who: 'device' },
  checkOrder: { method: 'POST', path: /^\/order\/check$/, who: 'device' },
  sendOrder: { method: 'POST', path: /^\/order$/, who: 'device' },
  talk: { method: 'POST', path: /^\/talk$/, who: 'device' },
  file: { method: 'GET', path: /^\/file\/([^/]+)$/, who: 'device' },
  newLink: { method: 'GET', path: /^\/new-link$/, who: 'anyone' },
  askLink: { method: 'POST', path: /^\/new-link$/, who: 'anyone' },
  link: { method: 'GET', path: /^\/in\/([^/]+)$/, who: 'link' },
  useLink: { method: 'POST', path: /^\/in\/([^/]+)$/, who: 'link' },
  list: { method: 'GET', path: /^\/api\/customers\/([^/]+)$/, who: 'biscuit' },
  removeCustomer: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)$/, who: 'biscuit' },
  addLink: { method: 'PUT', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)$/, who: 'biscuit' },
  removeAccess: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)$/, who: 'biscuit' },
  setCopy: { method: 'PUT', path: /^\/api\/customers\/([^/]+)\/access\/([^/]+)\/copy$/, who: 'biscuit' },
  files: { method: 'GET', path: /^\/api\/customers\/([^/]+)\/files$/, who: 'biscuit' },
  getFile: { method: 'GET', path: /^\/api\/customers\/([^/]+)\/files\/([^/]+)$/, who: 'biscuit' },
  putFile: { method: 'PUT', path: /^\/api\/customers\/([^/]+)\/files\/([^/]+)$/, who: 'biscuit' },
  dropFile: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/files\/([^/]+)$/, who: 'biscuit' },
  sends: { method: 'GET', path: /^\/api\/customers\/([^/]+)\/sends$/, who: 'biscuit' },
  talks: { method: 'GET', path: /^\/api\/customers\/([^/]+)\/talks$/, who: 'biscuit' },
  doneTalk: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/talks\/([^/]+)$/, who: 'biscuit' },
  doneSend: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/sends\/([^/]+)$/, who: 'biscuit' },
  orders: { method: 'GET', path: /^\/api\/customers\/([^/]+)\/orders$/, who: 'biscuit' },
  doneOrder: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/orders\/([^/]+)$/, who: 'biscuit' },
  forgetAnswer: { method: 'DELETE', path: /^\/api\/customers\/([^/]+)\/answers\/([^/]+)$/, who: 'biscuit' },
  inbox: { method: 'GET', path: /^\/api\/inbox$/, who: 'inbox' },
  doneInbox: { method: 'DELETE', path: /^\/api\/inbox\/([^/]+)$/, who: 'inbox' },
} as const satisfies Record<string, { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: RegExp; who: 'device' | 'link' | 'biscuit' | 'inbox' | 'anyone' }>;
export type RouteName = keyof typeof ROUTES;

export interface PortalEnv {
  /** Biscuit sends this to publish and remove. It can't read a copy or open a link. */
  PUBLISH_TOKEN: string;
}

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}, lang?: string): Response {
  const nonce = newPortalSecret();
  return new Response(pageHtml(title, body, nonce, lang), {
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
const signedOut = () => page('You’re not signed in here', '<p>Use the link you were emailed. If it has stopped working, <a href="/new-link">ask for a new one</a>.</p>', 403);
const deadLink = () => page('This link doesn’t work', '<p>Links work once, for 7 days. If you’ve used yours on this device, <a href="/">open your page</a>.</p><p>If you haven’t used it, someone else may have. Tell the business, and <a href="/new-link">ask for a new one</a>.</p>', 404);
const refused = () => page('That didn’t work', '<p>Please <a href="/">go back to your page</a> and try again.</p>', 403);
const stale = () => page('That page was out of date', '<p>It may have been sent already. <a href="/">Go back to your page</a> to check.</p>', 409);
const changed = (what = 'quote') => page(`That ${what} has changed or run out`, '<p>Nothing was sent. <a href="/">Go back to your page</a> to see the latest, or contact the business.</p>', 409);
const oldPrices = () => page('You can’t order here at the moment', '<p>Nothing was sent. The prices haven’t been updated for a few days, so please ring the business.</p><p><a href="/">Go back to your page</a></p>', 409);
const tooMany = () => page('You’ve sent a lot today', '<p>That wasn’t sent. Please ring the business, or try again tomorrow.</p>', 429);
const tryAgain = (why: string) => page('That wasn’t sent', `<p>${why}</p><p><a href="/">Go back to your page</a></p>`, 400);
const askForm = (problem = '') => page('Ask for a new link', `${problem ? `<p>${problem}</p>` : ''}<p>Type the email address the business has for you. If it’s on their records, they can send a new link to it.</p><form method="post"><label>Email address<input type="email" name="email" required maxlength="254" autocomplete="email"></label><button>Ask</button></form>`, problem ? 400 : 200);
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
  if (who === 'device') return cookiePass(request)?.customer ?? null; // a file's name is only ever looked for in their own copy
  if (who === 'link') return pass(route.parts[0])?.customer ?? null;
  if (who === 'anyone' || who === 'inbox') return route.parts.every((p) => PORTAL_ID.test(p)) ? INBOX : null;
  return route.parts.every((p, n) => PORTAL_ID.test(p) || (route.name === 'forgetAnswer' && n === 1 && PORTAL_SECRET.test(p))) ? route.parts[0] : null; // a contract's name is as long as a secret
}

/** Set by a customer's object when they've sent something. It's taken off before the answer leaves. */
const RANG = 'x-biscuit-rang';
/** Only the Worker asks this. It isn't in ROUTES, so nobody outside can. */
const RING = '/~ring';

/** The Worker. `send` passes a request to one customer's own object, or to the inbox. */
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
  if (!customer) return api ? json({ error: 'Not found.' }, 404) : who === 'link' ? deadLink() : signedOut();
  const answer = await send(customer, request);
  const rang = answer.headers.get(RANG);
  if (!rang) return answer;
  // If this fails, Biscuit still finds it when it looks at every customer once an hour.
  try { await send(INBOX, new Request(`${url.origin}${RING}?${rang}`, { method: 'POST', body: customer })); } catch { /* found within the hour */ }
  const headers = new Headers(answer.headers);
  headers.delete(RANG);
  return new Response(answer.body, { status: answer.status, headers });
}

/** Reads a body, or gives null if it's over the limit. Stops there, so a length that lies can't fill the memory. */
async function readBytes(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const parts: Uint8Array[] = [], from = request.body?.getReader();
  let n = 0;
  for (;;) {
    const got = await from?.read();
    if (!got || got.done) break;
    n += got.value.length;
    if (n > max) { await from!.cancel().catch(() => {}); return null; }
    parts.push(got.value);
  }
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) { out.set(p, n); n += p.length; }
  return out;
}
async function read(request: Request, max: number): Promise<string | null> { const b = await readBytes(request, max); return b && new TextDecoder().decode(b); }
/** A name that's safe in a header. Browsers use the second one, which keeps accents. */
const download = (name: string) => `attachment; filename="${name.replace(/[^\w. -]/g, '_') || 'file'}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
const isLocked = (v: any, copy: boolean): v is Locked =>
  !!v && typeof v === 'object' && /^[\w-]{16}$/.test(v.iv) && typeof v.data === 'string' && /^[\w-]{22,}$/.test(v.data) && (copy ? /^[\w-]{87}$/.test(v.from) : v.from === undefined);

const oneLine = (s: string | null, max: number) => (s || '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);
/** Enough to recognise an address for 10 minutes, and not to learn it. IPv6 goes by network, because one person has billions. */
const addressHash = (request: Request, token: string) => { const ip = request.headers.get('cf-connecting-ip') || ''; return hmacHex(token, `ask|${ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip}`); };

/** An object holds either one customer (`store`) or the inbox, never both. `token` is the publishing token. */
export interface PortalDesk { store: PortalStore; inbox: InboxStore; token: string }

/** One customer's own object, or the inbox. */
export async function handleCustomerRequest(request: Request, { store, inbox, token }: PortalDesk): Promise<Response> {
  const asked = new URL(request.url), rang = asked.search.slice(1);
  if (asked.pathname === RING) { await inbox.ring(newPortalId(), await request.text(), rang === 'order' || rang === 'talk' ? rang : 'ring'); return json({ rang: true }); }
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
      const refs = [...copy.quotes, ...copy.contracts], answered = Object.fromEntries(refs.flatMap((q) => { const at = q.ref && store.saidAt(q.ref); return at ? [[q.ref, at] as const] : []; }));
      const answers = Object.fromEntries(refs.flatMap((q) => { const said = q.ref && store.said(q.ref); return said ? [[q.ref, said] as const] : []; }));
      const acts = copy.reply ? { token: await formToken(secret, `send|${store.turn(device.id)}`), answers, answered, messaged: store.messaged(device.id), ordered: store.ordered() } : undefined;
      return page(copy.business.name || 'Your page', copyHtml(copy, Date.now(), out, acts), 200, {}, sayer(copy.place).lang);
    }
    case 'signOut': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      const sent = new URLSearchParams((await read(request, MAX_FORM)) || '').get('token') || '';
      if (!timingSafeEqualStr(sent, await formToken(secret, 'sign-out'))) return refused();
      await store.remove(device.id, true);
      return page('You’re signed out', '<p>To come back, ask the business for a new link.</p>', 200, { 'Set-Cookie': `${PORTAL_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0` });
    }
    case 'answer':
    case 'sign':
    case 'message':
    case 'checkOrder':
    case 'sendOrder': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      const text = await read(request, MAX_FORM);
      if (text === null) return tryAgain('It was too long.');
      const sent = new URLSearchParams(text), turn = store.turn(device.id);
      if (!timingSafeEqualStr(sent.get('token') || '', await formToken(secret, `send|${turn}`))) return stale();
      let copy: PortalCopy;
      try { copy = cleanCopy(await openCopy(customer, device.id, device.key, secret, device.copy!)); } catch { return stale(); }
      if (!copy.reply) return refused();
      let body: object, answer: { ref: string; yes: boolean } | undefined;
      if (route.name === 'answer') {
        // Only what this customer's own copy holds, and only while it can be answered.
        const q = copy.quotes.find((x) => x.ref && x.ref === sent.get('quote')), say = sent.get('say'), name = oneLine(sent.get('name'), 80);
        if (!q || !canAnswer(q, sayer(copy.place).day(Date.now()))) return changed();
        if (say !== 'yes' && say !== 'no') return refused();
        if (say === 'yes' && name.length < 2) return tryAgain('Type your name to say yes.');
        answer = { ref: q.ref, yes: say === 'yes' };
        body = { kind: say, name, quote: { ref: q.ref, number: q.number, version: q.version, total: q.total } };
      } else if (route.name === 'sign') {
        const c = copy.contracts.find((x) => x.ref && x.ref === sent.get('contract')), say = sent.get('say'), name = oneLine(sent.get('name'), 80), code = (sent.get('code') || '').replace(/[\s-]/g, '');
        if (!c || !canSign(c, sayer(copy.place).day(Date.now()))) return changed('contract');
        if (say !== 'yes' && say !== 'no') return refused();
        const about = { ref: c.ref, id: c.id, title: c.title, version: c.version };
        if (say === 'yes') {
          if (sent.get('agree') !== 'on') return tryAgain('Tick the box to say you’ve read it and agree.');
          if (name.length < 2) return tryAgain('Type your full name to sign.');
          if (!plainName(name)) return tryAgain('The signed copy can’t show some of the letters in that name. Use the closest letters from A to Z.');
          // Only whether it could be a code. Whether it's the right one is never known here, so there's nothing to guess against.
          if (c.code && !(/^\d{7}$/.test(code) && digitsAdd(code))) return tryAgain('Check the digits in the code. It has 7.');
          body = { kind: 'signed', name, ...(c.code ? { code } : {}), contract: about };
        } else {
          const text = (sent.get('text') || '').replace(/\r\n/g, '\n').trim();
          if (!text) return tryAgain('Say what you’d like changed first.');
          if (text.length > 2000) return tryAgain('It was too long. Keep it to 2,000 characters.');
          body = { kind: 'changes', text, contract: about };
        }
        answer = { ref: c.ref, yes: say === 'yes' };
      } else if (route.name === 'checkOrder' || route.name === 'sendOrder') {
        // Which items, and how many. Everything else about them comes from this customer's own copy.
        const { shop } = copy, sending = route.name === 'sendOrder';
        if (!shop) return changed('list');
        if (!freshEnough(copy.updated, Date.now())) return oldPrices();
        const chose = sending ? readChecked(sent, shop) : readList(sent, shop);
        if ('problem' in chose) return tryAgain(chose.problem);
        if (!chose.chosen.length) return changed('list');
        const po = oneLine(sent.get('po'), MAX_PO), note = (sent.get('note') || '').replace(/\r\n/g, '\n').trim();
        if (note.length > MAX_NOTE) return tryAgain('The note was too long. Keep it to 1,000 characters.');
        // Only exactly what they checked is ever sent. Checking uses nothing up, so the same token does for sending.
        if (!sending || chose.gone || chose.moved || chose.edited) return page('Check your order', checkHtml(shop, chose, sent.get('token')!, copy.business.name || 'the business', sayer(copy.place), { po, note }), sending ? 409 : 200, {}, sayer(copy.place).lang);
        body = orderBody(chose.chosen, po, note);
      } else {
        // A supplier's page only has a conversation. With none open, there's nowhere for this to go.
        if (copy.supplier) return refused();
        const message = (sent.get('text') || '').replace(/\r\n/g, '\n').trim();
        if (!message) return tryAgain('Type a message first.');
        if (message.length > 2000) return tryAgain('It was too long. Keep it to 2,000 characters.');
        body = { kind: 'message', text: message };
      }
      const id = newPortalId(), locked = await lockReply(customer, device.id, id, copy.reply, { ...body, at: Date.now() });
      // The slow part is done. If this form was used, or the device removed, meanwhile, this is refused.
      const done = store.send({ id, access: device.id, turn, body: locked, answer, order: route.name === 'sendOrder' });
      if (done === 'stale') return stale();
      if (done === 'full') return tooMany();
      return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', ...(done === 'sent' ? { [RANG]: route.name === 'sendOrder' ? 'order' : 'ring' } : {}) } });
    }
    case 'talk': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      const type = request.headers.get('content-type') || '', body = type.startsWith('multipart/form-data') ? await readBytes(request, MAX_TALK_FORM) : undefined;
      if (body === undefined) return refused();
      if (body === null) return tryAgain('That was too big. A file can be up to 5 MB.');
      let form: FormData;
      try { form = await new Response(body, { headers: { 'Content-Type': type } }).formData(); } catch { return refused(); }
      const field = (k: string) => { const v = form.get(k); return typeof v === 'string' ? v : ''; }, turn = store.turn(device.id);
      if (!timingSafeEqualStr(field('token'), await formToken(secret, `send|${turn}`))) return stale();
      let copy: PortalCopy;
      try { copy = cleanCopy(await openCopy(customer, device.id, device.key, secret, device.copy!)); } catch { return stale(); }
      if (!copy.reply || !copy.talk) return refused();
      const text = field('text').replace(/\r\n/g, '\n').trim(), sent = form.get('file'), file = sent && typeof sent !== 'string' && sent.size ? sent : null;
      if (!text && !file) return tryAgain('Type a message or choose a file first.');
      if (text.length > 2000) return tryAgain('It was too long. Keep it to 2,000 characters.');
      if (file && file.size > MAX_PORTAL_FILE) return tryAgain('That file is too big. The most is 5 MB.');
      const id = newPortalId(), key = newPortalSecret(), fileId = newPortalId();
      const held = file ? { id: fileId, data: await lockFile(customer, fileId, key, await file.arrayBuffer()) } : undefined;
      const locked = await lockReply(customer, device.id, id, copy.reply, { kind: 'talk', text, at: Date.now(), ...(file ? { file: { id: fileId, key, name: oneLine(file.name, 120) || 'file', type: file.type.slice(0, 100), size: file.size } } : {}) });
      const done = store.send({ id, access: device.id, turn, body: locked, talk: true, file: held });
      if (done === 'stale') return stale();
      if (done === 'full') return tooMany();
      return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', [RANG]: 'talk' } });
    }
    case 'file': {
      const { secret } = cookiePass(request)!, device = store.device(await secretCheck(secret, 'device'));
      if (!device) return signedOut();
      const gone = () => page('That file isn’t here', '<p>It may not have arrived yet, or it’s been taken down. <a href="/">Go back to your page</a>.</p>', 404), id = route.parts[0];
      try {
        // Only one that's in this customer's own copy, which is also where its key is.
        const copy = cleanCopy(await openCopy(customer, device.id, device.key, secret, device.copy!)), f = copy.talk?.flatMap((m) => m.files).find((x) => x.id === id && x.key), held = f && store.file(id);
        if (!f || !held) return gone();
        // Never shown here, only saved: a web page somebody sent mustn't open as part of this one.
        return new Response(await openPortalFile(customer, id, f.key, held), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': download(f.name), 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'Strict-Transport-Security': 'max-age=31536000' } });
      } catch { return gone(); }
    }
    case 'files': return json({ files: store.files() });
    case 'getFile': { const f = store.file(id); return f ? new Response(f, { headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : json({ error: 'Not found.' }, 404); }
    case 'dropFile': store.dropFile(id); return json({ done: true });
    case 'putFile': {
      const body = await readBytes(request, MAX_LOCKED);
      if (!body) return json({ error: 'Too large.' }, 413);
      if (body.length <= 28) return json({ error: 'Not valid.' }, 400);
      if (!store.list().length) return json({ error: 'Not found.' }, 404);
      return store.putFile(id, body) ? json({ kept: true }) : json({ error: 'There’s no more room for files on that page.' }, 409);
    }
    case 'newLink': return askForm();
    case 'askLink': {
      const email = oneLine(new URLSearchParams((await read(request, MAX_FORM)) || '').get('email'), 255);
      if (email.length > 254 || !/^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/.test(email)) return askForm('That isn’t an email address.');
      const ask = newPortalId();
      if (!(await inbox.ask(ask, await lockAsk(token, ask, { email, at: Date.now() }), await addressHash(request, token)))) return page('Please wait', '<p>That’s a lot of requests. Try again in 10 minutes, or ring the business.</p>', 429);
      // The same whoever it is. Only a person at the business finds out whether they have that address.
      return page('Thank you', '<p>If that address is on the business’s records, they can send a new link to it. Someone has to do that by hand, so it may take a while. If it’s urgent, ring them.</p>');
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
    case 'sends': return json({ sends: store.sends() });
    case 'talks': return json({ sends: store.talks() });
    case 'doneTalk': await store.doneSend(id, 'talks'); return json({ done: true });
    case 'doneSend': await store.doneSend(id); return json({ done: true });
    case 'orders': return json({ orders: store.orders() });
    case 'doneOrder': await store.doneSend(id, 'orders'); return json({ done: true });
    case 'forgetAnswer': store.forgetAnswer(id); return json({ done: true });
    case 'inbox': return json({ items: inbox.items() });
    case 'doneInbox': inbox.done(route.parts[0]); return json({ done: true });
    case 'list': return json({ access: store.list(), can: ['sign', 'order', 'talk', 'place'] });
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
