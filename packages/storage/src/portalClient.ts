// packages/storage/src/portalClient.ts
//
// Biscuit's side of the customer portal: who has access, and keeping their
// copies up to date. What customers send back is in portalReplies.ts. The portal's address and publishing token stay in this
// browser. Who has access is shared with the team, so a colleague's Biscuit can
// keep the copies fresh and see who's been let in.
//
// Copies are only ever locked for the public keys in db.portalAccess. The
// portal is never asked for one: see lockCopy.

import { cleanContract } from './contracts';
import { db } from './db';
import { sha256Hex } from './driveBackup';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail } from './mailer';
import { loadStructure } from './approvals';
import { fetchFile } from './chatFiles';
import { costsHidden } from './costs';
import { partyFor, Party, purchasesFor, talkWith, Who } from './outsideChat';
import { buildCopy, buildSupplierCopy, Named } from './portalCopy';
import { ordersFor, shopFor } from './portalShop';
import { loadPriceBook } from './pricingStore';
import { toPortal } from './portalContracts';
import { chatFileId, contractRef, itemId, itemRef, linkAddress, lockCopy, lockFile, newAccessLink, newPortalId, newReplyKeys, PORTAL_ID, quoteRef } from './portalKeys';
import { canAnswer, canSign, type PortalCopy } from './portalPage';
import type { AccessInfo } from './portalStore';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import { isSample, usedByAnotherCompany, workspaceIsCurrent } from './workspace';
import { placeHere, sayer } from './portalHtml';

export type Ended = 'email' | 'gone' | 'over';
/** One link, and then the device it was used on. */
export interface PortalAccess {
  id: string;
  contactId?: number;
  /** A supplier instead of a customer. */
  vendorId?: string;
  /** The customer's random ID in the portal. */
  portalId: string;
  publicKey: string;
  /** For what they send back: the page has the first, and only Biscuit has the second. */
  replyTo?: string;
  replyKey?: string;
  /** Where the link was sent. If the customer's email changes, access ends. */
  email: string;
  madeAt: string;
  by?: string;
  ended?: Ended;
  updatedAt: string;
  // The rest is this computer's own. What a team shares is listed in SYNCED_TABLES.
  entered?: number;
  seen?: number;
  published?: { print: string; at: number; /** The words for stock, which change more often than anything else. */ stock?: string };
  /** The portal has been told that this one ended. */
  cleared?: boolean;
}

export interface PortalSettings { url: string; token: string }
const KEY = 'biscuit_portal_settings';
const HOUR = 3_600_000;
/** Refreshed this often even if nothing changed, so it doesn't run out and "last updated" stays true. */
export const REFRESH_MS = 6 * HOUR;
/** Stock words alone are sent at most this often, or a busy shop would use up the free plan. */
export const STOCK_MS = HOUR / 4;

export function loadPortal(): PortalSettings | null {
  try { const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'); return s?.url && s?.token ? { url: String(s.url), token: String(s.token) } : null; } catch { return null; }
}
const savePortal = (s: PortalSettings | null) => { if (s) globalThis.localStorage?.setItem(KEY, JSON.stringify(s)); else globalThis.localStorage?.removeItem(KEY); };

/** `gone` when the portal doesn't have what was asked about. */
export class PortalError extends Error { constructor(message: string, readonly gone = false) { super(message); } }
/** `path` is under /api/. */
export async function askPortal(s: PortalSettings, method: string, path: string, body: unknown, fetchImpl: typeof fetch): Promise<any> {
  if (isSample()) throw new Error('This is the sample business, so nothing goes to the portal from here.');
  if (!workspaceIsCurrent()) throw new Error('This browser has switched account. Reload the page.');
  let res: Response;
  try {
    res = await fetchImpl(`${s.url}/api/${path}`, { method, redirect: 'error', credentials: 'omit', headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' }, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
  } catch { throw new PortalError('Biscuit CRM couldn’t reach your portal. Check its address and that you’re online, then try again.'); }
  if (res.ok && res.headers.get('content-type') === 'application/octet-stream') return new Uint8Array(await res.arrayBuffer());
  const told = await res.json().catch(() => null);
  if (res.ok && told) return told;
  if (res.status === 401) throw new PortalError('Your portal refused the token. If it was changed, connect again with the new one.');
  throw new PortalError(told?.error || `Your portal returned ${res.status}.`, res.status === 404 && !!told?.error);
}

/** A portal from before it knew about other countries would show everyone's money as pounds, so nothing goes to one from a business outside the UK. */
const showsPounds = (told: any) => Object.keys(placeHere()).length > 0 && !(Array.isArray(told?.can) && told.can.includes('place'));
const TOO_OLD = 'Your portal is an older version that only knows pounds and UK time, so your customers would see the wrong ones. Deploy it again first.';
async function knowsUs(s: PortalSettings, portalId: string, fetchImpl: typeof fetch) { if (Object.keys(placeHere()).length && showsPounds(await askPortal(s, 'GET', `customers/${portalId}`, undefined, fetchImpl))) throw new Error(TOO_OLD); }

/** Checks the address and token, then keeps them in this browser. */
export async function connectPortal(url: string, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let at: URL;
  try { at = new URL(url.trim()); } catch { throw new Error('That address isn’t right. It looks like https://biscuit-customer-portal.yourname.workers.dev'); }
  if (at.protocol !== 'https:' && at.hostname !== 'localhost') throw new Error('The address must start with https://');
  const s = { url: at.origin, token: token.trim() };
  const other = usedByAnotherCompany(KEY, (v) => v.url === s.url);
  if (other) throw new Error(`${other} already uses that portal. Each company needs its own, so its customers see the right name and only their own records.`);
  const told = await askPortal(s, 'GET', `customers/${newPortalId()}`, undefined, fetchImpl);
  if (!Array.isArray(told?.access)) throw new Error('That address answered, but it isn’t a Biscuit CRM portal.');
  if (showsPounds(told)) throw new Error(TOO_OLD);
  savePortal(s);
}

export const settings = () => { const s = loadPortal(); if (!s) throw new Error('Connect your portal first.'); return s; };
/** An old copy of the books mustn't replace a colleague's newer one. */
export const caughtUp = () => { const s = loadTeamSyncSettings(), t = teamSyncStatus(); return !s?.enabled || (!!t.lastRunAt && !t.error); };
export const BEHIND = 'Team sync hasn’t caught up yet, so what’s here may be out of date. Try again once it has.';
export const sameEmail = (a: unknown, b: unknown) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
export const stamp = () => new Date().toISOString();

/** Whose access this is. */
export const whoseAccess = (a: Pick<PortalAccess, 'contactId' | 'vendorId'>): Who | undefined => a.vendorId ?? a.contactId;
export const accessFor = (who: Who): Promise<PortalAccess[]> => (typeof who === 'number' ? db.portalAccess.where('contactId').equals(who).toArray() : db.portalAccess.filter((a) => a.vendorId === who).toArray());

/** What linked records are called, for the few that could be on the page. */
async function namesFor(who: Who): Promise<Named> {
  const [invoices, quotes, jobs, orders] = await Promise.all([db.invoices.toArray(), typeof who === 'number' ? db.quotes.where('contactId').equals(who).toArray() : [], typeof who === 'number' ? db.jobs.where('contactId').equals(who).toArray() : [], typeof who === 'string' ? db.table('purchaseOrders').toArray() : []]);
  const out: Named = new Map(), add = (kind: string, rows: any[], number: (r: any) => string) => { for (const r of rows) for (const id of [r.syncId, ...(Array.isArray(r.syncAliases) ? r.syncAliases : [])]) if (id) out.set(`${kind} ${id}`, { kind, number: number(r) }); };
  if (typeof who === 'number') { add('invoice', invoices, (r) => r.number); add('quote', quotes, (r) => r.number); add('job', jobs, (r) => r.title); } else add('purchase', orders, (r) => r.poNumber);
  return out;
}
/** Exactly what this customer or supplier would see now. */
export async function copyFor(who: Who, now = Date.now()): Promise<PortalCopy> {
  const [p, s] = await Promise.all([partyFor(who), loadInvoiceSettings()]);
  if (!p) throw new Error(typeof who === 'string' ? 'That supplier isn’t here any more.' : 'That customer isn’t here any more.');
  const talk = await talkWith(p), named: Named = talk?.some((m) => m.links.length) ? await namesFor(who) : new Map();
  if (typeof who === 'string') return buildSupplierCopy(p, s.company, talk, await purchasesFor(p), named, now);
  const [contact, invoices, quotes, jobs, mine] = await Promise.all([db.contacts.get(who), db.invoices.toArray(), db.quotes.where('contactId').equals(who).toArray(), db.jobs.where('contactId').equals(who).toArray(), db.contracts.where('contactId').equals(who).toArray()]);
  const contracts = (await Promise.all(mine.flatMap((c) => cleanContract(c) ?? []).map((c) => toPortal(c, now)))).flatMap((c) => c ?? []);
  const [asked, orders] = await Promise.all([db.portalOrders.where('contactId').equals(contact!.id!).toArray(), db.table('dispatchOrders').toArray()]);
  // Nothing about ordering is worked out for someone who's never been able to.
  const orderer = contact!.ordering || asked.length ? { book: await loadPriceBook(), delivery: (await loadStructure()).deliveryNote ?? '' } : null;
  return buildCopy({ contact: contact!, company: s.company, invoices, quotes, jobs, contracts, talk, named, ...(orderer ? { shop: shopFor(contact!, orderer.book, s.company, orderer.delivery, now), orders: ordersFor(contact!, orders, asked, orderer.book.items, now) } : {}) }, now);
}
const stockOf = (c: PortalCopy) => (c.shop ? c.shop.items.map((i) => i.stock).join() : '');
const printOf = ({ updated: _, ...rest }: PortalCopy) => sha256Hex(JSON.stringify({ ...rest, shop: rest.shop && { ...rest.shop, items: rest.shop.items.map(({ stock: __, ...i }) => i) } }));

/** The copy as one link gets it, with quotes that can be answered and a way to answer. */
export async function withActs(copy: PortalCopy, portalId: string, replyTo?: string): Promise<PortalCopy> {
  // Biscuit's own keys for items never leave: each customer gets names of their own.
  const orders = await Promise.all(copy.orders.map(async (o) => ({ ...o, lines: await Promise.all(o.lines.map(async (l) => ({ ...l, id: l.id && (await itemId(portalId, l.id)) }))) })));
  if (!replyTo) return { ...copy, shop: null, orders };
  const today = sayer(copy.place).day(copy.updated);
  return { ...copy, orders, reply: replyTo, quotes: await Promise.all(copy.quotes.map(async (q) => (canAnswer({ ...q, ref: 'x' }, today) ? { ...q, ref: await quoteRef(portalId, q) } : q))),
    contracts: await Promise.all(copy.contracts.map(async (c) => (canSign({ ...c, ref: 'x' }, today) ? { ...c, ref: await contractRef(portalId, c) } : c))),
    shop: copy.shop && { ...copy.shop, items: await Promise.all(copy.shop.items.map(async (i) => { const mine = { ...i, id: await itemId(portalId, i.id) }; return { ...mine, ref: await itemRef(portalId, mine) }; })) } };
}

/** Puts the conversation's files where the page can reach them, and takes away ones it no longer has. True if any is still on its way here. */
async function sendTalkFiles(s: PortalSettings, portalId: string, copy: PortalCopy, fetchImpl: typeof fetch): Promise<boolean> {
  if (!copy.talk) return false;
  const want = copy.talk.flatMap((m) => m.files).filter((f) => f.key);
  let told: any;
  try { told = await askPortal(s, 'GET', `customers/${portalId}/files`, undefined, fetchImpl); } catch (e) {
    if (e instanceof PortalError && e.gone) throw new Error('Your portal is an older version that can’t show conversations. Deploy it again.');
    throw e;
  }
  const there = new Set<string>(Array.isArray(told?.files) ? told.files : []);
  for (const id of there) if (!want.some((f) => f.id === id)) await askPortal(s, 'DELETE', `customers/${portalId}/files/${id}`, undefined, fetchImpl);
  let late = false;
  for (const f of want) {
    if (there.has(f.id)) continue;
    let bytes: ArrayBuffer;
    try { bytes = await fetchFile({ id: chatFileId(f.id), key: f.key, name: f.name, type: f.type, size: f.size, kind: 'file' }); } catch { late = true; continue; } // a colleague's, still on its way
    await askPortal(s, 'PUT', `customers/${portalId}/files/${f.id}`, await lockFile(portalId, f.id, f.key, bytes), fetchImpl);
  }
  return late;
}
async function publish(s: PortalSettings, a: PortalAccess, copy: PortalCopy, print: string, late: boolean, fetchImpl: typeof fetch): Promise<void> {
  await askPortal(s, 'PUT', `customers/${a.portalId}/access/${a.id}/copy`, await lockCopy(a.portalId, a.id, a.publicKey, await withActs(copy, a.portalId, a.replyTo)), fetchImpl);
  // One that's missing a file is sent again next time.
  await db.portalAccess.update(a.id, { published: { print: late ? `${print} late` : print, at: copy.updated, stock: stockOf(copy) } });
}

export interface AccessEmail { to: string; subject: string; text: string; undo: () => Promise<void> }
/**
 * Makes a link for a customer and returns the email to send, to the address on
 * their record. `undo` takes it back if the email doesn't go. The link's secret
 * is in the email and nowhere else.
 */
export async function giveAccess(who: Who, by?: string, fetchImpl: typeof fetch = fetch): Promise<AccessEmail> {
  const s = settings();
  if (isSample()) throw new Error('This is the sample business, so nobody is given access from here.');
  if (!caughtUp()) throw new Error(BEHIND);
  if (typeof who === 'string' && (await costsHidden())) throw new Error('A supplier’s page shows what their orders come to, so this needs someone who can see what things cost.');
  const p = await partyFor(who);
  if (!p) throw new Error(typeof who === 'string' ? 'That supplier isn’t here any more.' : 'That customer isn’t here any more.');
  const { email } = p;
  if (!isEmail(email)) throw new Error('Add their email address first.');
  const copy = await copyFor(who);
  if (!copy.business.name) throw new Error('Add your business name first, in Finance → Invoices → Settings.');
  await knowsUs(s, newPortalId(), fetchImpl);
  // A changed email ends everything before a new link goes out.
  for (const a of await accessFor(who)) if (!a.ended && !sameEmail(a.email, email)) await end(a, 'email');
  await clearEnded(s, fetchImpl);
  const had = (await accessFor(who)).find((a) => !a.ended);
  const portalId = had?.portalId ?? newPortalId(), link = await newAccessLink(portalId), reply = await newReplyKeys(), now = stamp();
  const row: PortalAccess = { id: link.id, ...(typeof who === 'number' ? { contactId: who } : { vendorId: who }), portalId, publicKey: link.publicKey, replyTo: reply.publicKey, replyKey: reply.privateKey, email, madeAt: now, by, updatedAt: now };
  // Kept first, so a link that reached the portal is always listed here.
  await db.portalAccess.add(row);
  const undo = () => removeAccess(row.id, fetchImpl);
  try {
    await askPortal(s, 'PUT', `customers/${portalId}/access/${link.id}`, link.forPortal, fetchImpl);
    await publish(s, row, copy, await printOf(copy), await sendTalkFiles(s, portalId, copy, fetchImpl), fetchImpl);
  } catch (e) { await undo().catch(() => {}); throw e; }
  // What they said about the last time has been read by now.
  await db.portalAccess.bulkDelete((await accessFor(who)).filter((a) => !!a.ended && !!a.cleared).map((a) => a.id));
  const first = (p.person || p.name).trim().split(/\s+/)[0] || 'there', business = copy.business.name;
  const what = [...(p.kind === 'supplier' ? ['your orders'] : ['your quotes, invoices and visits']), ...(copy.talk ? ['our messages'] : [])].join(', and ');
  return {
    to: email, undo, subject: `Your page with ${business}`,
    text: `Hello ${first},\n\nYou can now see ${what} with ${business} online. This link signs you in on the device you open it on:\n\n${linkAddress(s.url, portalId, link.secret)}\n\nIt works once, within 7 days. Please don’t forward it: whoever uses it first can see your page.\n\nWe’ll never use this page, or an email about it, to tell you our bank details have changed. If you get a message like that, ring us on a number you already have.\n\nThank you,\n${business}`,
  };
}
/** An email to say something's waiting. It never says what, and has no sign-in link in it. */
export async function nudgeFor(who: Who): Promise<{ to: string; subject: string; text: string }> {
  const s = settings(), p = await partyFor(who), { company } = await loadInvoiceSettings();
  if (!p || !isEmail(p.email)) throw new Error('Add their email address first.');
  if (!(await accessFor(who)).some((a) => !a.ended && sameEmail(a.email, p.email))) throw new Error('Give them access first.');
  return { to: p.email, subject: `You have a message from ${company.name}`, text: `Hello ${(p.person || p.name).trim().split(/\s+/)[0] || 'there'},\n\nThere’s a new message for you on your page with ${company.name}. Open it on the device you signed in on:\n\n${s.url}/\n\nIf it says you’re not signed in, you can ask for a new link there.\n\nThank you,\n${company.name}` };
}

async function end(a: PortalAccess, why: Ended): Promise<void> {
  // Run out or signed out: the portal has already let go of it.
  await db.portalAccess.update(a.id, { ended: why, cleared: why === 'over', updatedAt: stamp() });
}
/** Tells the portal about access that ended here. Tried again until it hears. */
async function clearEnded(s: PortalSettings, fetchImpl: typeof fetch): Promise<void> {
  for (const a of await db.portalAccess.filter((x) => !!x.ended && !x.cleared).toArray()) {
    await askPortal(s, 'DELETE', `customers/${a.portalId}/access/${a.id}`, undefined, fetchImpl);
    await db.portalAccess.update(a.id, { cleared: true });
  }
}

/** Removes one link or device. It's only forgotten here once the portal has let go of it. */
export async function removeAccess(id: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const a = await db.portalAccess.get(id);
  if (!a) return;
  if (!a.cleared) await askPortal(settings(), 'DELETE', `customers/${a.portalId}/access/${a.id}`, undefined, fetchImpl);
  await db.portalAccess.delete(id);
}
/** Everything one customer has in the portal, including anything there that Biscuit doesn't know about. */
export async function removeCustomer(who: Who, fetchImpl: typeof fetch = fetch): Promise<void> {
  const rows = await accessFor(who);
  for (const portalId of new Set(rows.map((a) => a.portalId))) await askPortal(settings(), 'DELETE', `customers/${portalId}`, undefined, fetchImpl);
  await db.portalAccess.bulkDelete(rows.map((a) => a.id));
}
/** Empties the portal, then forgets it. */
export async function switchOffPortal(fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = settings(), rows = await db.portalAccess.toArray();
  for (const portalId of new Set(rows.map((a) => a.portalId))) await askPortal(s, 'DELETE', `customers/${portalId}`, undefined, fetchImpl);
  await db.portalAccess.bulkDelete(rows.map((a) => a.id));
  savePortal(null);
}
/** Forgets the token on this computer only. Customers keep their access. */
export const disconnectPortal = () => savePortal(null);

/** Asks the portal about one customer. Returns anything there that has no record here. */
export async function checkCustomer(portalId: string, fetchImpl: typeof fetch = fetch): Promise<AccessInfo[]> {
  const told = await askPortal(settings(), 'GET', `customers/${portalId}`, undefined, fetchImpl);
  const there: AccessInfo[] = (Array.isArray(told?.access) ? told.access : []).filter((x: any) => PORTAL_ID.test(String(x?.id)));
  const mine = await db.portalAccess.where('portalId').equals(portalId).toArray();
  for (const a of mine) {
    const x = there.find((t) => t.id === a.id);
    if (x) { const entered = Number(x.entered) || undefined, seen = Number(x.seen) || undefined; if (entered !== a.entered || seen !== a.seen) await db.portalAccess.update(a.id, { entered, seen }); }
    // One added this minute may still be on its way there.
    else if (!a.ended && Date.now() - Date.parse(a.madeAt) > 60_000) await end(a, 'over');
  }
  return there.filter((t) => !mine.some((a) => a.id === t.id));
}
/** Removes something in the portal that isn't in Biscuit's records. */
export const removeStranger = (portalId: string, id: string, fetchImpl: typeof fetch = fetch) => askPortal(settings(), 'DELETE', `customers/${portalId}/access/${id}`, undefined, fetchImpl);

export interface PortalRun { at: string; sent: number; error: string | null }
let last: PortalRun | null = null, busy = false, checked = 0;
export const portalRun = () => last;

/** Ends access that should end, then sends fresh copies where something changed. */
export async function keepPortal(force = false, fetchImpl: typeof fetch = fetch): Promise<number> {
  const s = loadPortal();
  if (!s || busy || isSample() || !workspaceIsCurrent()) return 0;
  busy = true;
  let sent = 0, problem: string | null = null;
  try {
    const people = new Map<Who, Party | null>();
    for (const a of await db.portalAccess.filter((x) => !x.ended && whoseAccess(x) != null).toArray()) {
      const who = whoseAccess(a)!;
      if (!people.has(who)) people.set(who, await partyFor(who));
      const p = people.get(who);
      if (!p) { if (typeof who === 'number' || caughtUp()) await end(a, 'gone'); } // a supplier may still be on its way through team sync
      else if (!sameEmail(p.email, a.email)) await end(a, 'email');
    }
    await clearEnded(s, fetchImpl);
    // A shared record waits here without its customer until that customer arrives.
    const live = await db.portalAccess.filter((x) => !x.ended && whoseAccess(x) != null).toArray();
    if (force || Date.now() - checked > HOUR) { for (const id of new Set(live.map((a) => a.portalId))) await checkCustomer(id, fetchImpl); checked = Date.now(); }
    if (!caughtUp()) throw new Error(BEHIND);
    const copies = new Map<Who, { copy: PortalCopy; print: string; late?: boolean }>(), blind = await costsHidden();
    for (const { id } of live) {
      const a = await db.portalAccess.get(id);
      if (!a || a.ended) continue;
      const who = whoseAccess(a)!;
      // From here a supplier's orders would all come to nothing. A colleague who can see prices keeps their page.
      if (blind && typeof who === 'string') continue;
      if (!copies.has(who)) { const copy = await copyFor(who); copies.set(who, { copy, print: await printOf(copy) }); }
      const c = copies.get(who)!, { copy, print } = c;
      const fresh = !!a.published && copy.updated - a.published.at < ((a.published.stock ?? '') === stockOf(copy) ? REFRESH_MS : STOCK_MS);
      if (!force && a.published?.print === print && fresh) continue;
      if (!sent) await knowsUs(s, a.portalId, fetchImpl);
      try {
        c.late ??= await sendTalkFiles(s, a.portalId, copy, fetchImpl);
        // Still waiting for the same file: nothing new to say.
        if (c.late && !force && a.published?.print === `${print} late` && fresh) continue;
        await publish(s, a, copy, print, c.late, fetchImpl); sent++;
      } catch (e) { if (e instanceof PortalError && e.gone) await end(a, 'over'); else throw e; }
    }
  } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  last = { at: stamp(), sent, error: problem };
  globalThis.dispatchEvent?.(new Event('biscuit-portal'));
  if (problem && force) throw new Error(problem);
  return sent;
}

/** Every minute while Biscuit is open and a portal is connected. Returns a function that stops it. */
export function startPortal(everyMs = 60_000): () => void {
  const go = async () => {
    await keepPortal().catch(() => {});
    if (!loadPortal()) return;
    try { await (await import('./portalReplies')).collectReplies(); } catch (e) { if (last && !last.error) { last = { ...last, error: e instanceof Error ? e.message : String(e) }; globalThis.dispatchEvent?.(new Event('biscuit-portal')); } }
  };
  const first = setTimeout(go, 8_000), timer = setInterval(go, everyMs);
  return () => { clearTimeout(first); clearInterval(timer); };
}
