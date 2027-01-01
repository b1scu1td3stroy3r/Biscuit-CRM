// packages/storage/src/portalShop.ts
//
// What one customer can order in the portal, and the orders they can see.
// Rules only; saving is in portalOrderStore.ts. The design is in
// docs/online-ordering.md.
//
// Everything is picked by name. How many there are, stock codes, costs and the
// names of price rules never go in.

import type { Contact, InventoryItem } from './db';
import { HIDDEN } from './contractWords';
import { addDays, startingVat, stockVat, type CompanyDetails } from './invoicing';
import { dayHere, taxWord } from './country';
import { MAX_EACH, MAX_ITEMS, MAX_ORDERS, type OrderState, type PortalOrder, type PortalShop, type StockWord } from './portalOrder';
import { linePrice, type PriceBook } from './pricing';
import { available, normaliseSku } from './stock';
import type { VatCode } from './vat';

/** One order a customer sent, waiting for a person or dealt with. */
export interface OrderRequest {
  /** What the portal called it. The sales order's ID is made from this, so it can only be confirmed once. */
  id: string;
  contactId?: number;
  portalId: string;
  /** Which link they were signed in with, and where it was sent. */
  access: string;
  email: string;
  at: string;
  /** What they were shown. Never used as a price without a person choosing it. */
  lines: { id: string; ref: string; name: string; qty: number; each: number; vat: VatCode }[];
  shown: { net: number; vat: number; total: number };
  po: string;
  note: string;
  state: 'new' | 'done' | 'declined';
  /** The sales order it became. */
  orderNumber?: string;
  /** Why it was turned down. The customer sees this. */
  why?: string;
  by?: string;
  assignedTo?: string;
  updatedAt: string;
}

/** "Only a few left" at or below the reorder point, or this if there isn't one. */
export const FEW = 5;
export const stockWord = (i: Pick<InventoryItem, 'onHand' | 'reserved' | 'reorderPoint' | 'sku' | 'name'>): StockWord => { const n = available(i as InventoryItem); return n <= 0 ? 'none' : n <= (i.reorderPoint ?? FEW) ? 'few' : 'in'; };

/** Why this can't be offered yet, or null. */
export function offerProblem(i: InventoryItem, company?: CompanyDetails): string | null {
  if (!(i.unitPrice! > 0)) return 'It has no selling price.';
  if (startingVat(company) === 'standard' && !i.vatCode) return `Nobody has said what ${taxWord()} it’s sold with.`;
  if (i.name.length > 200 || HIDDEN.test(i.name)) return 'Its name is too long, or has hidden letters in it. Retype it.';
  return null;
}
/** What it costs them from each quantity where that changes, or null if there's no price or too many. */
export function pricesFor(sku: string, book: PriceBook, contactId: number | undefined, day: string): [number, number][] | null {
  const from = [...new Set([1, ...book.rules.flatMap((r) => r.breaks.map((b) => b.from))])].filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_EACH).sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const n of from) {
    const p = linePrice({ sku, quantity: n }, book, contactId, day);
    if (!p || !(p.each > 0)) return null;
    if (out.at(-1)?.[1] !== p.each) out.push([n, p.each]);
  }
  return out.length <= 20 ? out : null;
}
export const isOffered = (i: InventoryItem) => i.offered === true && !!i.orderKey;

/** Null unless ordering is on for them and there's an address to send it to. IDs here are Biscuit's own; portalClient.ts makes each customer's. */
export function shopFor(contact: Contact, book: PriceBook, company: CompanyDetails | undefined, delivery: string, now: number): PortalShop | null {
  const to = String(contact.shippingAddress || '').trim(), day = dayHere(now);
  if (!contact.ordering || !to) return null;
  const items = book.items.filter((i) => isOffered(i) && !offerProblem(i, company)).sort((a, b) => a.name.localeCompare(b.name)).flatMap((i) => {
    const prices = pricesFor(i.sku, book, contact.id, day);
    return prices ? [{ id: i.orderKey!, name: i.name.trim(), prices, vat: stockVat(i, company, contact), stock: stockWord(i), ref: '' }] : [];
  }).slice(0, MAX_ITEMS);
  return { to, delivery, items };
}

interface SalesOrder { id: string; orderNumber?: string; contactId?: number; status?: string; recordedAt?: string; carrier?: string; trackingCode?: string; portalOrderId?: string; items?: { sku?: string; name?: string; quantity?: number; bundle?: string }[]; lineValues?: { name: string; quantity: number }[] }
const STATE: Record<string, OrderState> = { Dispatched: 'sent', Delivered: 'sent', Cancelled: 'cancelled' };
/** Their orders from the last 12 months, and any that were turned down. */
export function ordersFor(contact: Contact, orders: SalesOrder[], requests: OrderRequest[], items: InventoryItem[], now: number): PortalOrder[] {
  const mine = requests.filter((r) => r.contactId === contact.id);
  if (contact.id == null || (!contact.ordering && !mine.length)) return [];
  const since = addDays(dayHere(now), -365), day = (at?: string) => (at && Number.isFinite(Date.parse(at)) ? dayHere(Date.parse(at)) : ''), keys = new Map(items.filter((i) => i.orderKey).map((i) => [normaliseSku(i.sku), i.orderKey!]));
  const real = orders.filter((o) => o.contactId === contact.id).map((o): PortalOrder => {
    const goods = o.items ?? [], bundled = goods.some((g) => g.bundle);
    return {
      asked: o.portalOrderId ?? '', number: o.orderNumber ?? '', placed: day(o.recordedAt), state: STATE[o.status ?? ''] ?? 'preparing', why: '',
      // A bundle is what they bought, not the parts it's picked as.
      lines: bundled ? (o.lineValues ?? []).map((l) => ({ id: '', what: l.name, qty: l.quantity })) : goods.map((g) => ({ id: g.sku ? keys.get(normaliseSku(g.sku)) ?? '' : '', what: g.name ?? '', qty: Number(g.quantity) || 0 })),
      carrier: o.status === 'Dispatched' || o.status === 'Delivered' ? o.carrier ?? '' : '', tracking: o.status === 'Dispatched' || o.status === 'Delivered' ? o.trackingCode ?? '' : '',
    };
  });
  // If one person said no while another confirmed it, there's an order, so that's what they see.
  const no = mine.filter((r) => r.state === 'declined' && !real.some((o) => o.asked === r.id)).map((r): PortalOrder => ({ asked: r.id, number: '', placed: day(r.at), state: 'declined', why: r.why ?? '', lines: r.lines.map((l) => ({ id: '', what: l.name, qty: l.qty })), carrier: '', tracking: '' }));
  return [...real, ...no].filter((o) => o.placed >= since).sort((a, b) => b.placed.localeCompare(a.placed) || b.number.localeCompare(a.number)).slice(0, MAX_ORDERS);
}

/** How long a new delivery address is pointed out for. */
export const NEW_ADDRESS_DAYS = 14;
