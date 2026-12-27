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
import { Contact, db } from './db';
import { sha256Hex } from './driveBackup';
import { loadInvoiceSettings } from './invoiceSettings';
import { isEmail } from './mailer';
import { loadStructure } from './approvals';
import { buildCopy } from './portalCopy';
import { ordersFor, shopFor } from './portalShop';
import { loadPriceBook } from './pricingStore';
import { toPortal } from './portalContracts';
import { contractRef, itemId, itemRef, linkAddress, lockCopy, newAccessLink, newPortalId, newReplyKeys, PORTAL_ID, quoteRef } from './portalKeys';
import { canAnswer, canSign, londonDay, type PortalCopy } from './portalPage';
import type { AccessInfo } from './portalStore';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import { isSample, workspaceIsCurrent } from './workspace';

export type Ended = 'email' | 'gone' | 'over';
/** One link, and then the device it was used on. */
export interface PortalAccess {
  id: string;
  contactId?: number;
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
    res = await fetchImpl(`${s.url}/api/${path}`, { method, redirect: 'error', credentials: 'omit', headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new PortalError('Biscuit couldn’t reach your portal. Check its address and that you’re online, then try again.'); }
  const told = await res.json().catch(() => null);
  if (res.ok && told) return told;
  if (res.status === 401) throw new PortalError('Your portal refused the token. If it was changed, connect again with the new one.');
  throw new PortalError(told?.error || `Your portal returned ${res.status}.`, res.status === 404 && !!told?.error);
}

/** Checks the address and token, then keeps them in this browser. */
export async function connectPortal(url: string, token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let at: URL;
  try { at = new URL(url.trim()); } catch { throw new Error('That address isn’t right. It looks like https://biscuit-customer-portal.yourname.workers.dev'); }
  if (at.protocol !== 'https:' && at.hostname !== 'localhost') throw new Error('The address must start with https://');
  const s = { url: at.origin, token: token.trim() };
  const told = await askPortal(s, 'GET', `customers/${newPortalId()}`, undefined, fetchImpl);
  if (!Array.isArray(told?.access)) throw new Error('That address answered, but it isn’t a Biscuit portal.');
  savePortal(s);
}

export const settings = () => { const s = loadPortal(); if (!s) throw new Error('Connect your portal first.'); return s; };
/** An old copy of the books mustn't replace a colleague's newer one. */
const caughtUp = () => { const s = loadTeamSyncSettings(), t = teamSyncStatus(); return !s?.enabled || (!!t.lastRunAt && !t.error); };
const BEHIND = 'Team sync hasn’t caught up yet, so what’s here may be out of date. Try again once it has.';
export const sameEmail = (a: unknown, b: unknown) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const stamp = () => new Date().toISOString();

/** Exactly what this customer would see now. */
export async function copyFor(contactId: number, now = Date.now()): Promise<PortalCopy> {
  const [contact, s, invoices, quotes, jobs, mine] = await Promise.all([db.contacts.get(contactId), loadInvoiceSettings(), db.invoices.toArray(), db.quotes.where('contactId').equals(contactId).toArray(), db.jobs.where('contactId').equals(contactId).toArray(), db.contracts.where('contactId').equals(contactId).toArray()]);
  if (!contact || contact.isDeleted) throw new Error('That customer isn’t here any more.');
  const contracts = (await Promise.all(mine.flatMap((c) => cleanContract(c) ?? []).map((c) => toPortal(c, now)))).flatMap((c) => c ?? []);
  const [asked, orders] = await Promise.all([db.portalOrders.where('contactId').equals(contactId).toArray(), db.table('dispatchOrders').toArray()]);
  // Nothing about ordering is worked out for someone who's never been able to.
  const orderer = contact.ordering || asked.length ? { book: await loadPriceBook(), delivery: (await loadStructure()).deliveryNote ?? '' } : null;
  return buildCopy({ contact, company: s.company, invoices, quotes, jobs, contracts, ...(orderer ? { shop: shopFor(contact, orderer.book, s.company, orderer.delivery, now), orders: ordersFor(contact, orders, asked, orderer.book.items, now) } : {}) }, now);
}
const stockOf = (c: PortalCopy) => (c.shop ? c.shop.items.map((i) => i.stock).join() : '');
const printOf = ({ updated: _, ...rest }: PortalCopy) => sha256Hex(JSON.stringify({ ...rest, shop: rest.shop && { ...rest.shop, items: rest.shop.items.map(({ stock: __, ...i }) => i) } }));

/** The copy as one link gets it, with quotes that can be answered and a way to answer. */
export async function withActs(copy: PortalCopy, portalId: string, replyTo?: string): Promise<PortalCopy> {
  // Biscuit's own keys for items never leave: each customer gets names of their own.
  const orders = await Promise.all(copy.orders.map(async (o) => ({ ...o, lines: await Promise.all(o.lines.map(async (l) => ({ ...l, id: l.id && (await itemId(portalId, l.id)) }))) })));
  if (!replyTo) return { ...copy, shop: null, orders };
  const today = londonDay(copy.updated);
  return { ...copy, orders, reply: replyTo, quotes: await Promise.all(copy.quotes.map(async (q) => (canAnswer({ ...q, ref: 'x' }, today) ? { ...q, ref: await quoteRef(portalId, q) } : q))),
    contracts: await Promise.all(copy.contracts.map(async (c) => (canSign({ ...c, ref: 'x' }, today) ? { ...c, ref: await contractRef(portalId, c) } : c))),
    shop: copy.shop && { ...copy.shop, items: await Promise.all(copy.shop.items.map(async (i) => { const mine = { ...i, id: await itemId(portalId, i.id) }; return { ...mine, ref: await itemRef(portalId, mine) }; })) } };
}

async function publish(s: PortalSettings, a: PortalAccess, copy: PortalCopy, print: string, fetchImpl: typeof fetch): Promise<void> {
  await askPortal(s, 'PUT', `customers/${a.portalId}/access/${a.id}/copy`, await lockCopy(a.portalId, a.id, a.publicKey, await withActs(copy, a.portalId, a.replyTo)), fetchImpl);
  await db.portalAccess.update(a.id, { published: { print, at: copy.updated, stock: stockOf(copy) } });
}

export interface AccessEmail { to: string; subject: string; text: string; undo: () => Promise<void> }
/**
 * Makes a link for a customer and returns the email to send, to the address on
 * their record. `undo` takes it back if the email doesn't go. The link's secret
 * is in the email and nowhere else.
 */
export async function giveAccess(contactId: number, by?: string, fetchImpl: typeof fetch = fetch): Promise<AccessEmail> {
  const s = settings();
  if (isSample()) throw new Error('This is the sample business, so nobody is given access from here.');
  if (!caughtUp()) throw new Error(BEHIND);
  const contact = await db.contacts.get(contactId), email = String(contact?.email || '').trim();
  if (!contact || contact.isDeleted) throw new Error('That customer isn’t here any more.');
  if (!isEmail(email)) throw new Error('Add their email address first.');
  const copy = await copyFor(contactId);
  if (!copy.business.name) throw new Error('Add your business name first, in Finance → Invoices → Settings.');
  // A changed email ends everything before a new link goes out.
  for (const a of await db.portalAccess.where('contactId').equals(contactId).toArray()) if (!a.ended && !sameEmail(a.email, email)) await end(a, 'email');
  await clearEnded(s, fetchImpl);
  const had = (await db.portalAccess.where('contactId').equals(contactId).toArray()).find((a) => !a.ended);
  const portalId = had?.portalId ?? newPortalId(), link = await newAccessLink(portalId), reply = await newReplyKeys(), now = stamp();
  const row: PortalAccess = { id: link.id, contactId, portalId, publicKey: link.publicKey, replyTo: reply.publicKey, replyKey: reply.privateKey, email, madeAt: now, by, updatedAt: now };
  // Kept first, so a link that reached the portal is always listed here.
  await db.portalAccess.add(row);
  const undo = () => removeAccess(row.id, fetchImpl);
  try {
    await askPortal(s, 'PUT', `customers/${portalId}/access/${link.id}`, link.forPortal, fetchImpl);
    await publish(s, row, copy, await printOf(copy), fetchImpl);
  } catch (e) { await undo().catch(() => {}); throw e; }
  // What they said about the last time has been read by now.
  await db.portalAccess.where('contactId').equals(contactId).filter((a) => !!a.ended && !!a.cleared).delete();
  const first = (contact.name || contact.company || '').trim().split(/\s+/)[0] || 'there', business = copy.business.name;
  return {
    to: email, undo, subject: `Your page with ${business}`,
    text: `Hello ${first},\n\nYou can now see your quotes, invoices and visits with ${business} online. This link signs you in on the device you open it on:\n\n${linkAddress(s.url, portalId, link.secret)}\n\nIt works once, within 7 days. Please don’t forward it: whoever uses it first can see your page.\n\nWe’ll never use this page, or an email about it, to tell you our bank details have changed. If you get a message like that, ring us on a number you already have.\n\nThank you,\n${business}`,
  };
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
export async function removeCustomer(contactId: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  const rows = await db.portalAccess.where('contactId').equals(contactId).toArray();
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
    const contacts = new Map<number, Contact | undefined>();
    for (const a of await db.portalAccess.filter((x) => !x.ended && x.contactId != null).toArray()) {
      if (!contacts.has(a.contactId!)) contacts.set(a.contactId!, await db.contacts.get(a.contactId!));
      const c = contacts.get(a.contactId!);
      if (!c || c.isDeleted) await end(a, 'gone');
      else if (!sameEmail(c.email, a.email)) await end(a, 'email');
    }
    await clearEnded(s, fetchImpl);
    // A shared record waits here without its customer until that customer arrives.
    const live = await db.portalAccess.filter((x) => !x.ended && x.contactId != null).toArray();
    if (force || Date.now() - checked > HOUR) { for (const id of new Set(live.map((a) => a.portalId))) await checkCustomer(id, fetchImpl); checked = Date.now(); }
    if (!caughtUp()) throw new Error(BEHIND);
    const copies = new Map<number, { copy: PortalCopy; print: string }>();
    for (const { id } of live) {
      const a = await db.portalAccess.get(id);
      if (!a || a.ended) continue;
      if (!copies.has(a.contactId!)) { const copy = await copyFor(a.contactId!); copies.set(a.contactId!, { copy, print: await printOf(copy) }); }
      const { copy, print } = copies.get(a.contactId!)!;
      if (!force && a.published?.print === print && copy.updated - a.published.at < ((a.published.stock ?? '') === stockOf(copy) ? REFRESH_MS : STOCK_MS)) continue;
      try { await publish(s, a, copy, print, fetchImpl); sent++; } catch (e) { if (e instanceof PortalError && e.gone) await end(a, 'over'); else throw e; }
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
