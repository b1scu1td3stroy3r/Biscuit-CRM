// packages/storage/src/portalOrderStore.ts
//
// Ordering in the customer portal, on Biscuit's side: choosing what's offered
// and to whom, collecting what customers send, and a person saying yes or no.
// The design is in docs/online-ordering.md.
//
// Nothing a customer sends sets a price. It's worked out again here, and what
// they were shown is only used if the person confirming chooses it.

import { locale } from './country';
import { loadStructure } from './approvals';
import { approversFor } from './businessStructure';
import { advanceCustomer } from './customerStage';
import { Contact, db, EmployeeProfile } from './db';
import { loadInvoiceSettings } from './invoiceSettings';
import { addDays, canTakeOrder, stockVat } from './invoicing';
import { raiseOrder, Raised } from './orderStore';
import { askPortal, PortalError, PortalSettings, sameEmail, settings } from './portalClient';
import { itemId, itemRef, newPortalId, openReply, PORTAL_ID, type Locked } from './portalKeys';
import { londonDay } from './portalHtml';
import { eachFor, MAX_CHOSEN, MAX_EACH, MAX_ITEMS, MAX_NOTE, MAX_PO, orderReference } from './portalOrder';
import { isOffered, NEW_ADDRESS_DAYS, offerProblem, OrderRequest, pricesFor } from './portalShop';
import { discountBeyondRules } from './pricing';
import { loadPriceBook } from './pricingStore';
import { approvalFor, Quote, QuoteLine } from './quoting';
import { available } from './stock';
import { loadTeamSyncSettings } from './sync/teamSync';
import { orderTotals, VAT_CODES, VatCode } from './vat';
import { line, long } from './webForms';
import { isSample } from './workspace';
import { home } from './homeCurrency';

export type { OrderRequest };
const stamp = () => new Date().toISOString();
const DAY = 86_400_000;

// ---- choosing ----

/** Puts an item on the list customers can order from, or takes it off. */
export async function setOffered(itemId: number, on: boolean): Promise<void> {
  const { company } = await loadInvoiceSettings();
  await db.transaction('rw', db.inventory, async () => {
    const all = await db.inventory.toArray(), i = all.find((x) => x.id === itemId);
    if (!i) throw new Error('That item isn’t here any more.');
    if (on) {
      const problem = offerProblem(i, company);
      if (problem) throw new Error(`${i.name} can’t be ordered yet. ${problem}`);
      if (all.filter((x) => x.id !== itemId && isOffered(x)).length >= MAX_ITEMS) throw new Error(`That’s ${MAX_ITEMS} items, which is the most the portal can list. Take one off first.`);
    }
    // Kept when it's taken off, so a past order can still be repeated if it comes back.
    await db.inventory.update(itemId, { offered: on, orderKey: i.orderKey ?? newPortalId(), updatedAt: stamp() });
  });
}

/** Lets a business customer order. `business` is someone here saying that's what they are. */
export async function setOrdering(contactId: number, on: boolean, by: string, business = false, fetchImpl: typeof fetch = fetch): Promise<void> {
  const c = await db.contacts.get(contactId);
  if (!c || c.isDeleted) throw new Error('That customer isn’t here any more.');
  if (on) {
    if (isSample()) throw new Error('This is the sample business, so nobody can order from here.');
    if (!business) throw new Error('Only customers who buy as a business can order here. Selling to people at home has more rules, which this doesn’t meet yet.');
    if (!String(c.shippingAddress || '').trim()) throw new Error('Add their delivery address first. Orders only go there.');
    const access = (await db.portalAccess.where('contactId').equals(contactId).toArray()).find((a) => !a.ended && a.replyTo);
    if (!access) throw new Error('Give them access to the portal first.');
    const told = await askPortal(settings(), 'GET', `customers/${access.portalId}`, undefined, fetchImpl);
    if (!Array.isArray(told?.can) || !told.can.includes('order')) throw new Error('Your portal is an older version that can’t take orders. Deploy it again first.');
  }
  await db.contacts.update(contactId, { ordering: on ? { by, at: stamp() } : undefined, updatedAt: stamp() });
}

// ---- collecting ----

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Checks everything again, as the portal is on the internet. Null if it isn't an order. */
export function readRequest(body: Record<string, any>): Pick<OrderRequest, 'lines' | 'shown' | 'po' | 'note'> | null {
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > MAX_CHOSEN) return null;
  const lines = body.lines.map(obj);
  if (!lines.every((l) => PORTAL_ID.test(String(l.id)) && PORTAL_ID.test(String(l.ref)) && Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= MAX_EACH && typeof l.name === 'string' && VAT_CODES.some((c) => c.code === l.vat))) return null;
  if (new Set(lines.map((l) => l.id)).size !== lines.length) return null;
  const s = obj(body.shown);
  return {
    lines: lines.map((l) => ({ id: l.id, ref: l.ref, name: line(l.name, 200), qty: l.qty, each: amount(l.each), vat: l.vat as VatCode })),
    shown: { net: amount(s.net), vat: amount(s.vat), total: amount(s.total) },
    po: typeof body.po === 'string' ? line(body.po, MAX_PO) : '', note: typeof body.note === 'string' ? long(body.note, MAX_NOTE) : '',
  };
}

/** Saves one. False if it has to wait: for the customer's record, or for a version of Biscuit that knows what it is. */
async function takeOrder(portalId: string, send: Record<string, any>): Promise<boolean> {
  const a = await db.portalAccess.get(String(send.access)), waiting = !!loadTeamSyncSettings()?.enabled;
  if (!a) return !waiting;
  if (a.portalId !== portalId || !a.replyKey || a.ended === 'email' || a.ended === 'gone') return true;
  if (a.contactId == null) return !waiting;
  const contact = await db.contacts.get(a.contactId);
  if (!contact || contact.isDeleted) return true;
  let body: Record<string, any>;
  try { body = obj(await openReply(portalId, a.id, String(send.id), a.replyKey, send.body as Locked)); } catch { return true; } // not from their device
  if (body.kind !== 'order') return typeof body.kind !== 'string';
  const read = readRequest(body);
  if (!read) return true;
  const t = Number(body.at), at = new Date(t > 0 && t < Date.now() + 3_600_000 ? t : Date.now()).toISOString();
  await db.transaction('rw', db.portalOrders, async () => {
    if (!(await db.portalOrders.get(String(send.id)))) await db.portalOrders.add({ id: String(send.id), contactId: contact.id, portalId, access: a.id, email: a.email, at, ...read, state: 'new', updatedAt: stamp() });
  });
  return true;
}
/** Everything one customer has ordered. It's only let go of there once it's saved here. */
export async function collectOrders(s: PortalSettings, portalId: string, fetchImpl: typeof fetch): Promise<boolean> {
  let all = true, told: any;
  // A portal from before ordering has no such list.
  try { told = await askPortal(s, 'GET', `customers/${portalId}/orders`, undefined, fetchImpl); } catch (e) { if (e instanceof PortalError && e.gone) return true; throw e; }
  for (const send of (Array.isArray(told?.orders) ? told.orders : []).map(obj)) {
    if (!PORTAL_ID.test(String(send.id))) continue;
    if (await takeOrder(portalId, send)) await askPortal(s, 'DELETE', `customers/${portalId}/orders/${send.id}`, undefined, fetchImpl);
    else all = false;
  }
  return all;
}

// ---- confirming ----

export type PriceChoice = 'today' | 'shown';
export interface LookedAt {
  contact: Contact;
  lines: { sku: string; name: string; was?: string; qty: number; shown: number; today: number; vat: VatCode; /** How many there aren't enough of. */ short: number; location?: string; unitCost?: number }[];
  today: { net: number; total: number };
  shown: { net: number; total: number };
  /** The price or VAT isn't what they were shown. */
  differs: boolean;
  /** Why it can't go on account. */
  hold: string | null;
  /** Things to check first. */
  warn: string[];
}

/** What an order comes to by Biscuit's own records now, or why it can't be confirmed. */
export async function lookAt(r: OrderRequest): Promise<LookedAt | { problem: string }> {
  const contact = r.contactId != null ? await db.contacts.get(r.contactId) : undefined;
  if (!contact || contact.isDeleted) return { problem: 'That customer isn’t here any more.' };
  if (!String(contact.shippingAddress || '').trim()) return { problem: 'They have no delivery address now. Add one first, and ring them to check it.' };
  const now = Date.now(), day = londonDay(now);
  const [book, s, invoices, all, access] = await Promise.all([loadPriceBook(), loadInvoiceSettings(), db.invoices.toArray(), db.portalOrders.toArray(), db.portalAccess.get(r.access)]);
  const byId = new Map(await Promise.all(book.items.filter((i) => i.orderKey).map(async (i) => [await itemId(r.portalId, i.orderKey!), i] as const)));
  const lines: LookedAt['lines'] = [], warn: string[] = [];
  let differs = false;
  for (const l of r.lines) {
    const i = byId.get(l.id), prices = i && pricesFor(i.sku, book, contact.id, day);
    if (!i || !prices) return { problem: `${l.name} ${i ? 'has no price now' : 'isn’t in your stock any more'}, so this can’t be confirmed as it is. Ring them, then say no to this and raise what you agree by hand.` };
    const today = eachFor({ prices }, l.qty), vat = stockVat(i, s.company), same = (await itemRef(r.portalId, { id: l.id, name: i.name.trim(), prices, vat })) === l.ref;
    if (!same && (today !== l.each || vat !== l.vat)) differs = true;
    if (!isOffered(i)) warn.push(`${i.name} isn’t on the list customers can order from now.`);
    lines.push({ sku: i.sku, name: i.name, ...(i.name.trim() !== l.name.trim() ? { was: l.name } : {}), qty: l.qty, shown: l.each, today, vat, short: Math.max(0, l.qty - Math.max(0, available(i))), location: i.binLocation, unitCost: i.unitCost });
  }
  const total = (k: PriceChoice) => orderTotals(lines.map((l) => ({ quantity: l.qty, unitPrice: l[k], vatCode: l.vat }))), today = total('today');
  if (contact.addressChangedOn && contact.addressChangedOn >= addDays(day, -NEW_ADDRESS_DAYS)) warn.unshift('Their delivery address was changed in the last 14 days. Before you send anything, ring them on a number you had before then.');
  if (!sameEmail(contact.email, r.email) || access?.ended === 'email') warn.unshift('Their email address has changed since they were given access. Ring them on a number you already had, to check this order is theirs.');
  if (!contact.ordering) warn.push('Ordering has been switched off for them since.');
  const what = (x: OrderRequest) => x.lines.map((l) => `${l.id} ${l.qty}`).sort().join();
  if (all.some((x) => x.id !== r.id && x.contactId === r.contactId && x.state !== 'declined' && Math.abs(Date.parse(x.at) - Date.parse(r.at)) < DAY && what(x) === what(r))) warn.push('They sent exactly the same order within a day of this one. Check they want both.');
  const credit = canTakeOrder(contact as any, invoices, s.credit, new Date(now).toISOString().slice(0, 10), today.total);
  return { contact, lines, today, shown: total('shown'), differs, hold: credit.ok ? null : credit.reasons.join('; '), warn };
}

export interface Confirming { price: PriceChoice; route: 'Invoice Terms' | 'Immediate Card'; /** What the person was looking at, with VAT. */ total: number }
/** A person agrees to it. Only then is there an order, and only ever one. */
export async function confirmOrder(id: string, c: Confirming, me: EmployeeProfile | null | undefined, by: string): Promise<Raised> {
  const r = await db.portalOrders.get(id);
  if (!r || r.state !== 'new') throw new Error('Somebody has already dealt with this.');
  const seen = await lookAt(r);
  if ('problem' in seen) throw new Error(seen.problem);
  if (seen[c.price].total !== c.total) throw new Error('A price has just changed. Look at it again first.');
  const { contact } = seen, day = londonDay(Date.now());
  // The same limits as a quote or an order typed by hand.
  const lines: QuoteLine[] = seen.lines.map((l) => ({ sku: l.sku, description: l.name, quantity: l.qty, unitPrice: l[c.price], discountPct: 0, vatCode: l.vat, unitCost: l.unitCost }));
  const need = approvalFor({ lines, depositPct: 0 } as unknown as Quote, (await loadStructure()).rules, discountBeyondRules(lines, await loadPriceBook(), contact.id, day));
  if (need.rank && !(me && approversFor(need.rank, me, await db.employees.toArray()).selfApproves)) throw new Error(`This needs someone senior to confirm it: ${need.reasons.join('; ')}. Pass it to them with “With”, above.`);
  const done = await raiseOrder({
    contactId: contact.id, customer: contact.company || contact.name, paymentRoute: c.route,
    lines: lines.map((l) => ({ name: l.description, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode })),
    goods: seen.lines.map((l, n) => ({ id: `line-${n + 1}`, sku: l.sku, name: l.name, quantity: l.qty, location: l.location })),
    from: { id: r.id, number: `ORD-${orderReference(r.id).replace('-', '')}`, po: r.po }, // Not their note: a picker might act on "send it somewhere else".
  }, by, async (orderNumber) => {
    // Looked at again here, so two people pressing at once can't make two orders.
    if ((await db.portalOrders.get(id))?.state !== 'new') throw new Error('Somebody has already dealt with this.');
    await db.portalOrders.update(id, { state: 'done', orderNumber, by, updatedAt: stamp() });
  });
  await advanceCustomer(contact.id, 'bought');
  return done;
}
/** Says no. The customer sees why on their page. */
export async function declineOrder(id: string, why: string, by: string): Promise<void> {
  const said = long(why, 1000);
  if (!said) throw new Error('Say why. They’ll see it on their page.');
  await db.transaction('rw', db.portalOrders, async () => {
    if ((await db.portalOrders.get(id))?.state !== 'new') throw new Error('Somebody has already dealt with this.');
    await db.portalOrders.update(id, { state: 'declined', why: said, by, updatedAt: stamp() });
  });
}

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 4 });
/** To say what happened. It goes to the address on their record, so a customer whose page was used by someone else hears about it. */
export async function orderEmail(id: string): Promise<{ to: string; subject: string; text: string } | null> {
  const r = await db.portalOrders.get(id), contact = r?.contactId != null ? await db.contacts.get(r.contactId) : undefined, to = String(contact?.email || '').trim();
  if (!r || !contact || !to || r.state === 'new') return null;
  const business = (await loadInvoiceSettings()).company.name, first = (contact.name || contact.company || '').trim().split(/\s+/)[0] || 'there', ref = orderReference(r.id);
  const order = r.orderNumber ? ((await db.table('dispatchOrders').toArray()) as any[]).find((o) => o.portalOrderId === r.id) : undefined;
  const lines: { name: string; quantity: number; unitPrice: number; vatCode: VatCode }[] = order?.lineValues ?? [], t = orderTotals(lines);
  const body = r.state === 'declined' ? [`We’re sorry, but we can’t take your order ${ref}.`, '', r.why ?? '', '', 'Nothing will be sent, and there’s nothing to pay.']
    : [`Thank you. We’ve confirmed your order. Your reference is ${ref}, and our order number is ${r.orderNumber}.${r.po ? ` Your order number is ${r.po}.` : ''}`, '', ...lines.map((l) => `${l.quantity} × ${l.name}, ${gbp(l.unitPrice)} each`), '', `${gbp(t.net)} before VAT, ${gbp(t.total)} with VAT.${Math.abs(t.total - r.shown.total) >= 0.005 ? ` That’s different from the ${gbp(r.shown.total)} you were shown. If you don’t want it at this price, tell us before we send it.` : ''}`, '', 'It’s going to the delivery address we have for you. You can follow it on your page with us.'];
  return { to, subject: r.state === 'declined' ? `About your order ${ref}` : `Your order ${ref} is confirmed`, text: [`Hello ${first},`, '', ...body, '', 'If you didn’t order this, ring us on a number you already have.', '', 'Thank you,', business].join('\n') };
}
