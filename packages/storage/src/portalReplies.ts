// packages/storage/src/portalReplies.ts
//
// What customers send back from the portal: a yes or no to a quote, a message,
// or someone asking for a new link. The portal is on the internet, so all of it
// is checked here again and none of it changes anything by itself. A message
// becomes a ticket; the rest waits for a person.

import { Contact, db } from './db';
import { openTicket } from './customerTickets';
import { isEmail } from './mailer';
import { askPortal, copyFor, loadPortal, PortalError, PortalSettings, sameEmail } from './portalClient';
import { collectOrders } from './portalOrderStore';
import { openAsk, openReply, PORTAL_ID, PORTAL_SECRET, quoteRef, type Locked } from './portalKeys';
import { markAccepted, markDeclined } from './quoteStore';
import type { Quote } from './quoting';
import { loadTeamSyncSettings } from './sync/teamSync';
import { line, long } from './webForms';
import { isSample, workspaceIsCurrent } from './workspace';

export interface PortalReply {
  id: string;
  /** About a quote, someone asking for a link, or a contract (portalSigning.ts). */
  kind: 'yes' | 'no' | 'ask' | 'signed' | 'changes';
  /** Who it's from. Never set for an `ask`: anyone can type an address. */
  contactId?: number;
  portalId?: string;
  at: string;
  /** What they typed. Not proof of who they are. */
  name?: string;
  email?: string;
  quote?: { ref: string; number: string; version: number; total: number };
  contract?: { ref: string; id: string; title: string; version: number };
  /** Which link they were signed in with. */
  access?: string;
  /** The code they typed. Only Biscuit knows whether it's right. */
  code?: string;
  /** What they'd like changed. */
  text?: string;
  state: 'new' | 'done' | 'aside';
  by?: string;
  /** Who's looking after it (customerInbox.ts). */
  assignedTo?: string;
  updatedAt: string;
}

const HOUR = 3_600_000, DAY = 24 * HOUR;
const stamp = () => new Date().toISOString();
const when = (v: unknown) => { const t = Number(v); return new Date(t > 0 && t < Date.now() + HOUR ? t : Date.now()).toISOString(); };
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const list = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.map(obj).filter((x) => PORTAL_ID.test(String(x.id))) : []);

async function keep(r: PortalReply): Promise<void> {
  await db.transaction('rw', db.portalReplies, async () => { if (!(await db.portalReplies.get(r.id))) await db.portalReplies.add(r); });
}

/** Saves one thing a customer sent. False if it has to wait, for the customer's record to arrive through team sync. */
async function take(portalId: string, send: Record<string, any>): Promise<boolean> {
  const a = await db.portalAccess.get(String(send.access)), waiting = !!loadTeamSyncSettings()?.enabled;
  if (!a) return !waiting;
  // Access that ended because the email changed or the customer went isn't listened to. Running out or signing out is fine.
  if (a.portalId !== portalId || !a.replyKey || a.ended === 'email' || a.ended === 'gone') return true;
  if (a.contactId == null) return !waiting;
  const contact = await db.contacts.get(a.contactId);
  if (!contact || contact.isDeleted) return true;
  let body: Record<string, any>;
  try { body = obj(await openReply(portalId, a.id, String(send.id), a.replyKey, send.body as Locked)); } catch { return true; } // not from their device
  const at = when(body.at);
  if (body.kind === 'message') {
    const description = typeof body.text === 'string' ? long(body.text, 2000) : '';
    if (description) await openTicket({ contactId: contact.id, customerName: contact.company || contact.name, company: contact.company, accountNumber: contact.accountNumber, type: 'General', priority: 'Normal', description }, 'Customer portal', `portal-${send.id}`);
    return true;
  }
  const k = obj(body.contract);
  if (body.kind === 'signed' || body.kind === 'changes') {
    if (!PORTAL_SECRET.test(String(k.ref)) || typeof k.id !== 'string' || !k.id || k.id.length > 100) return true;
    await keep({
      id: String(send.id), kind: body.kind, contactId: contact.id, portalId, at, access: a.id, email: a.email, contract: { ref: k.ref, id: k.id, title: typeof k.title === 'string' ? line(k.title, 200) : '', version: Number(k.version) || 0 }, state: 'new', updatedAt: stamp(),
      ...(body.kind === 'signed' ? { name: typeof body.name === 'string' ? line(body.name, 80) : '', code: /^\d{7}$/.test(body.code) ? body.code : undefined } : { text: typeof body.text === 'string' ? long(body.text, 2000) : '' }),
    });
    return true;
  }
  const q = obj(body.quote);
  if (typeof body.kind !== 'string') return true;
  // From a newer portal than this Biscuit knows about. It's left for one that does, and the portal lets go of it after 30 days.
  if (body.kind !== 'yes' && body.kind !== 'no') return false;
  if (!PORTAL_ID.test(String(q.ref))) return true;
  await keep({ id: String(send.id), kind: body.kind, contactId: contact.id, portalId, at, name: typeof body.name === 'string' ? line(body.name, 80) : '', quote: { ref: q.ref, number: typeof q.number === 'string' ? line(q.number, 40) : '', version: Number(q.version) || 0, total: Number(q.total) || 0 }, state: 'new', updatedAt: stamp() });
  return true;
}

/** Everything one customer has waiting. It's only let go of there once it's saved here. */
async function collectFrom(s: PortalSettings, portalId: string, fetchImpl: typeof fetch): Promise<boolean> {
  let all = true;
  for (const send of list((await askPortal(s, 'GET', `customers/${portalId}/sends`, undefined, fetchImpl))?.sends)) {
    if (!workspaceIsCurrent()) throw new Error('This browser has switched account.');
    if (await take(portalId, send)) await askPortal(s, 'DELETE', `customers/${portalId}/sends/${send.id}`, undefined, fetchImpl);
    else all = false;
  }
  return all;
}

let busy = false, looked = 0;
/** Looks in the portal's inbox, and once an hour at every customer in case something there was missed. */
export async function collectReplies(force = false, fetchImpl: typeof fetch = fetch): Promise<void> {
  const s = loadPortal();
  if (!s || busy || isSample() || !workspaceIsCurrent()) return;
  busy = true;
  try {
    let items: Record<string, any>[];
    try { items = list((await askPortal(s, 'GET', 'inbox', undefined, fetchImpl))?.items); } catch (e) {
      if (e instanceof PortalError && e.gone) throw new Error('Your portal is an older version that can’t take replies. Deploy it again.');
      throw e;
    }
    const done = (i: Record<string, any>) => askPortal(s, 'DELETE', `inbox/${i.id}`, undefined, fetchImpl);
    const known = new Set((await db.portalAccess.toArray()).map((a) => a.portalId)), lists = { ring: collectFrom, order: collectOrders };
    for (const kind of ['ring', 'order'] as const) {
      const rings = items.filter((i) => i.kind === kind);
      for (const portalId of new Set(rings.map((i) => String(i.body)))) {
        // A colleague's customer this computer hasn't heard of yet is left for them, for a day.
        const all = known.has(portalId) && (await lists[kind](s, portalId, fetchImpl));
        for (const i of rings) if (i.body === portalId && (all || Date.now() - Number(i.at) > DAY)) await done(i);
      }
    }
    for (const i of items) {
      if (i.kind !== 'ask') continue;
      let email = '', at = 0;
      try { const a = obj(await openAsk(s.token, String(i.id), JSON.parse(String(i.body)))); email = String(a.email || '').trim(); at = a.at; } catch { /* locked with an older token, or not ours */ }
      if (isEmail(email) && email.length <= 254 && !(await db.portalReplies.filter((r) => r.kind === 'ask' && r.state === 'new' && sameEmail(r.email, email)).count())) await keep({ id: String(i.id), kind: 'ask', email, at: when(at), state: 'new', updatedAt: stamp() });
      await done(i);
    }
    if (force || Date.now() - looked > HOUR) { for (const portalId of known) { await collectFrom(s, portalId, fetchImpl); await collectOrders(s, portalId, fetchImpl); } looked = Date.now(); }
  } finally { busy = false; }
}

/** The quote an answer is about, if it's still exactly what they were shown and still open. */
export async function quoteFor(r: PortalReply): Promise<{ quote: Quote } | { problem: string }> {
  if (!r.quote || r.contactId == null || !r.portalId) return { problem: 'This answer isn’t about a quote.' };
  const same = (await db.quotes.where('contactId').equals(r.contactId).toArray()).filter((q) => q.number === r.quote!.number && q.version === r.quote!.version);
  if (same.some((q) => ['accepted', 'converted'].includes(q.status))) return { problem: 'It’s already marked as accepted.' };
  if (same.some((q) => q.status === 'declined')) return { problem: 'It’s already marked as declined.' };
  const open = same.filter((q) => q.status === 'sent');
  let shown = '';
  for (const q of (await copyFor(r.contactId)).quotes) if (q.number === r.quote.number && q.version === r.quote.version && (await quoteRef(r.portalId, q)) === r.quote.ref) shown = q.validUntil;
  // Two that look alike can't be told apart, so a person has to.
  if (open.length !== 1 || !shown) return { problem: 'The quote has changed since they answered, so this isn’t an answer to it. Send them the new one.' };
  if (shown < stamp().slice(0, 10)) return { problem: 'The quote has run out since they answered. Revise it, and ask them again.' };
  return { quote: open[0] };
}

export const settle = (id: string, state: PortalReply['state'], by?: string) => db.portalReplies.update(id, { state, by, updatedAt: stamp() });
/** A person agrees that this is the customer's answer. Only then does the quote change. */
export async function confirmReply(id: string, by?: string): Promise<Quote> {
  const r = await db.portalReplies.get(id);
  if (!r || r.state !== 'new' || (r.kind !== 'yes' && r.kind !== 'no')) throw new Error('Somebody has already dealt with this.');
  const found = await quoteFor(r);
  if ('problem' in found) throw new Error(found.problem);
  const q = await (r.kind === 'yes' ? markAccepted : markDeclined)(found.quote.id);
  await settle(id, 'done', by);
  return q;
}
/** Not acted on. For a quote, the customer can then answer again. */
export async function setAside(id: string, by?: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const r = await db.portalReplies.get(id), s = loadPortal();
  if (!r) return;
  const ref = r.quote?.ref ?? r.contract?.ref;
  if (ref && r.portalId) {
    if (!s) throw new Error('Connect your portal first.');
    await askPortal(s, 'DELETE', `customers/${r.portalId}/answers/${ref}`, undefined, fetchImpl);
  }
  await settle(id, r.kind === 'ask' ? 'done' : 'aside', by);
}
/** Customers whose record has the address someone typed. */
export const whoHas = (email: string | undefined, contacts: Contact[]) => contacts.filter((c) => !c.isDeleted && !!email && sameEmail(c.email, email));
