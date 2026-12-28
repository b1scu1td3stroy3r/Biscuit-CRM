// packages/storage/src/portalOrder.ts
//
// Ordering in the customer portal: what a customer can buy, reading what they
// ask for, and the pages for it. The design is in docs/online-ordering.md.
//
// There's never a price in a form. A form says which items and how many, and
// the price comes from the customer's own locked copy. Biscuit works it out
// again before anyone agrees to it.

import { locale } from './country';
import { HIDDEN } from './contractWords';
import { esc, hidden, row, type Say } from './portalHtml';
import { ownLabel, ownTax } from './taxRates';
import { orderTotals, rateFor, VAT_CODES, type VatCode } from './vat';

export type StockWord = 'in' | 'few' | 'none';
export interface PortalItem {
  /** Stays the same when the price changes, so a past order can be repeated. */
  id: string;
  name: string;
  /** What each costs from this many, starting at 1. */
  prices: [from: number, each: number][];
  vat: VatCode;
  /** In words. How many there are is never sent. */
  stock: StockWord;
  /** Names what they're shown (itemRef), if it can be ordered. */
  ref: string;
}
export interface PortalShop { /** Where orders go. It can't be changed here. */ to: string; /** What the business says about delivery. */ delivery: string; items: PortalItem[] }
export type OrderState = 'preparing' | 'part' | 'sent' | 'cancelled' | 'declined';
export interface PortalOrder {
  /** What the customer's own request was called, if it began here. */
  asked: string;
  number: string; placed: string; state: OrderState; lines: { id: string; what: string; qty: number }[]; carrier: string; tracking: string;
  /** Why it was turned down. */
  why: string;
}

export const MAX_ITEMS = 200, MAX_CHOSEN = 50, MAX_EACH = 9_999, MAX_ORDERS = 100, MAX_NOTE = 1_000, MAX_PO = 40;
/** Prices and stock may be wrong by the time a copy is this old, so ordering stops. */
export const ORDER_FRESH = 3 * 86_400_000;

const ID = /^[\w-]{22}$/;
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const rows = (v: unknown, max: number) => (Array.isArray(v) ? v : []).slice(0, max).map(obj);

/** The UK's rates, or one of the business's own, which says what it is. A UK rate means nothing for a business outside it. */
export const isTax = (v: unknown, uk: boolean): v is VatCode => (uk ? VAT_CODES.some((c) => c.code === v) : !!ownTax(v) || v === 'exempt' || v === 'outside_scope');
/** An item is offered exactly as it was sent or not at all. Tidying up a price would change what it costs. */
function cleanItem(r: Record<string, any>, uk: boolean): PortalItem | null {
  if (!ID.test(r.id) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 200 || HIDDEN.test(r.name)) return null;
  if (!isTax(r.vat, uk) || !['in', 'few', 'none'].includes(r.stock)) return null;
  const p: unknown = r.prices;
  if (!Array.isArray(p) || !p.length || p.length > 20) return null;
  let last = 0;
  for (const x of p) {
    if (!Array.isArray(x) || x.length !== 2 || !Number.isInteger(x[0]) || x[0] <= last || x[0] > MAX_EACH || (!last && x[0] !== 1)) return null;
    if (typeof x[1] !== 'number' || !Number.isFinite(x[1]) || x[1] <= 0 || x[1] > 1_000_000) return null;
    last = x[0];
  }
  return { id: r.id, name: r.name, prices: p.map((x: [number, number]) => [x[0], x[1]]), vat: r.vat, stock: r.stock, ref: typeof r.ref === 'string' && ID.test(r.ref) ? r.ref : '' };
}
export function cleanShop(raw: unknown, uk = true): PortalShop | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = obj(raw), seen = new Set<string>();
  const items = rows(r.items, MAX_ITEMS).flatMap((x) => { const i = cleanItem(x, uk); if (!i || seen.has(i.id)) return []; seen.add(i.id); return [i]; });
  return { to: text(r.to, 500), delivery: text(r.delivery, 1000), items };
}
const STATE: Record<OrderState, string> = { preparing: 'Being prepared', part: 'Part sent', sent: 'Sent', cancelled: 'Cancelled', declined: 'Not accepted' };
export const cleanOrders = (raw: unknown): PortalOrder[] => rows(raw, MAX_ORDERS).map((o) => ({
  asked: typeof o.asked === 'string' && ID.test(o.asked) ? o.asked : '', number: text(o.number, 40), placed: typeof o.placed === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.placed) && !Number.isNaN(Date.parse(o.placed)) ? o.placed : '',
  state: Object.hasOwn(STATE, o.state) ? (o.state as OrderState) : 'preparing',
  lines: rows(o.lines, 200).map((l) => ({ id: typeof l.id === 'string' && ID.test(l.id) ? l.id : '', what: text(l.what, 500), qty: typeof l.qty === 'number' && Number.isFinite(l.qty) ? l.qty : 0 })),
  carrier: text(o.carrier, 100), tracking: text(o.tracking, 100), why: text(o.why, 1000),
}));

/** Something out of stock is a question for a person, not an order. */
export const canBuy = (i: PortalItem) => !!i.ref && i.stock !== 'none';
/** A copy dated well in the future came from a computer with the wrong date, so its age can't be known. */
export const freshEnough = (updated: number, now: number) => Math.abs(now - updated) < ORDER_FRESH;
export const eachFor = (i: Pick<PortalItem, 'prices'>, qty: number) => { let each = i.prices[0][1]; for (const [from, p] of i.prices) if (qty >= from) each = p; return each; };

export interface Chosen { item: PortalItem; qty: number }
/** What it comes to, by the same sum Biscuit uses. */
export const chosenTotals = (chosen: Chosen[]) => { const t = orderTotals(chosen.map((c) => ({ quantity: c.qty, unitPrice: eachFor(c.item, c.qty), vatCode: c.item.vat }))); return { ...t, vat: Math.round((t.total - t.net) * 100) / 100 }; };

export interface Read { chosen: Chosen[]; /** Something they chose can't be ordered now. */ gone: boolean; /** Something isn't what they were shown when they checked. */ moved: boolean; /** They changed how many after checking. */ edited?: boolean }
const HOW_MANY = `How many has to be a whole number from 1 to ${MAX_EACH.toLocaleString(locale())}.`;
const boxes = (form: URLSearchParams) => [...form].filter(([name, v]) => name.startsWith('n.') && !/^0*$/.test(v.trim())).map(([name, v]) => ({ id: name.slice(2), n: v.trim() }));
/** One box for each item, named `n.<item>`. Empty ones aren't wanted. */
export function readList(form: URLSearchParams, shop: PortalShop): Read | { problem: string } {
  const wanted = boxes(form);
  return wanted.length ? choose(wanted, shop) : { problem: 'Say how many you’d like of something first.' };
}
/** What they checked, as `<item>.<what it was shown as>.<how many>`. */
export function readChecked(form: URLSearchParams, shop: PortalShop): Read | { problem: string } {
  const sent = form.getAll('i').map((v) => v.split('.'));
  if (!sent.length || sent.some((v) => v.length !== 3)) return { problem: 'Something was missing from it.' };
  // The boxes are on the same page. If they've been changed since, what was checked isn't what they want.
  const all = (l: { id: string; n: string }[]) => l.map((x) => `${x.id}.${x.n}`).sort().join();
  if ([...form.keys()].some((k) => k.startsWith('n.')) && all(boxes(form)) !== all(sent.map(([id, , n]) => ({ id, n })))) { const now = readList(form, shop); return 'problem' in now ? now : { ...now, edited: true }; }
  return choose(sent.map(([id, ref, n]) => ({ id, ref, n })), shop);
}
function choose(wanted: { id: string; ref?: string; n: string }[], shop: PortalShop): Read | { problem: string } {
  if (wanted.length > MAX_CHOSEN) return { problem: `That’s more than ${MAX_CHOSEN} different items. Send it as two orders.` };
  if (wanted.some((w) => !/^[1-9]\d{0,3}$/.test(w.n))) return { problem: HOW_MANY };
  if (new Set(wanted.map((w) => w.id)).size !== wanted.length) return { problem: 'The same item was there twice.' };
  const out: Read = { chosen: [], gone: false, moved: false };
  for (const w of wanted) {
    const item = shop.items.find((i) => i.id === w.id);
    if (!item || !canBuy(item)) { out.gone = true; continue; }
    if (w.ref !== undefined && w.ref !== item.ref) out.moved = true;
    out.chosen.push({ item, qty: Number(w.n) });
  }
  return out;
}
/** What Biscuit is told. The prices are what they were shown, and Biscuit works them out again. */
export const orderBody = (chosen: Chosen[], po: string, note: string) => ({ kind: 'order' as const, lines: chosen.map(({ item, qty }) => ({ id: item.id, ref: item.ref, name: item.name, qty, each: eachFor(item, qty), vat: item.vat })), shown: chosenTotals(chosen), po, note });

/** Short enough to read out on the phone. No letters that look like numbers. */
export function orderReference(id: string): string {
  const bytes = Array.from(atob(id.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const s = bytes.slice(0, 8).map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

// ---- pages ----

const STOCK: Record<StockWord, string> = { in: 'In stock', few: 'Only a few left', none: 'Not in stock, ask us' };
const priceWords = (i: PortalItem, { each: eachPrice, count }: Say) => i.prices.map(([from, each]) => (from === 1 ? `${eachPrice(each)} each` : `${eachPrice(each)} each for ${count(from)} or more`)).join('<br>');
const vatWords = (i: PortalItem, s: Say) => { const r = rateFor(i.vat), own = ownTax(i.vat); return own && r ? `plus ${esc(ownLabel(own))}` : r ? `plus ${r}% VAT` : i.vat === 'outside_scope' ? '' : `no ${s.tax} to add`; };

function listTable(shop: PortalShop, boxed: boolean, s: Say, had = new Map<string, number>()): string {
  const line = (i: PortalItem) => `<tr><td>${esc(i.name)}<br>${STOCK[i.stock]}</td><td>${priceWords(i, s)}${vatWords(i, s) ? `<br>${vatWords(i, s)}` : ''}</td>${!boxed ? '' : `<td class="n">${canBuy(i) ? `<input class="many" name="n.${i.id}" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="How many: ${esc(i.name)}"${had.has(i.id) ? ` value="${had.get(i.id)}"` : ''}>` : ''}</td>`}</tr>`;
  return `<div class="wide" role="group" aria-label="Items" tabindex="0"><table><tr><th scope="col">Item</th><th scope="col">Price</th>${boxed ? '<th scope="col" class="n">How many</th>' : ''}</tr>${shop.items.map(line).join('')}</table></div>`;
}

export interface OrderActs { token: string; /** Orders sent from here in the last 30 days. */ ordered: { id: string; at: number }[] }
/** The ordering part of the customer's page. Without `acts` it only shows things. */
export function shopHtml(shop: PortalShop | null, orders: PortalOrder[], updated: number, now: number, business: string, reach: string, s: Say, acts?: OrderActs): string {
  const { clock, date } = s;
  // Once Biscuit's copy has the order in it, that's what to show.
  const waiting = (acts?.ordered ?? []).filter((o) => !orders.some((x) => x.asked === o.id));
  const sent = waiting.map((o) => `<p class="said">Your order was sent on ${clock(o.at)}. Reference <b>${orderReference(o.id)}</b>. It isn’t agreed until ${esc(business)} confirms it.</p>`).join('');
  const offered = !!shop?.items.length, open = offered && !!acts && freshEnough(updated, now) && shop!.items.some(canBuy);
  const list = !offered ? '' : `${sent}${freshEnough(updated, now) ? '' : `<p>These prices haven’t been updated for a few days, so you can’t order here at the moment. ${reach ? `Contact ${reach}.` : 'Please ring us.'}</p>`}${shop!.delivery ? `<p class="pre">${esc(shop!.delivery)}</p>` : ''}${open ? `<form method="post" action="/order/check">${hidden('token', acts!.token)}${listTable(shop!, true, s)}<button>Check your order</button></form>` : listTable(shop!, false, s)}`;
  const again = (o: PortalOrder) => {
    const can = open ? o.lines.filter((l) => Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= MAX_EACH && shop!.items.some((i) => i.id === l.id && canBuy(i))) : [], many = new Map<string, number>();
    for (const l of can) many.set(l.id, Math.min(MAX_EACH, (many.get(l.id) ?? 0) + l.qty));
    return many.size && many.size <= MAX_CHOSEN ? `<form method="post" action="/order/check">${hidden('token', acts!.token)}${[...many].map(([id, n]) => hidden(`n.${id}`, String(n))).join('')}<button class="no">Order again</button></form>${can.length < o.lines.length ? '<p>Some of these can’t be ordered here now, so they’re left out.</p>' : ''}` : '';
  };
  const past = orders.map((o) => `<details><summary><b>${esc(o.number || (o.asked ? orderReference(o.asked) : 'Order'))}</b> ${date(o.placed)} · ${STATE[o.state]}</summary><div>${o.why ? `<p class="pre">${esc(o.why)}</p>` : ''}<ul>${o.lines.map((l) => `<li>${l.qty} × ${esc(l.what)}</li>`).join('')}</ul>${o.carrier || o.tracking ? `<p>Sent with ${esc(o.carrier || 'a carrier')}${o.tracking ? `. Tracking number ${esc(o.tracking)}` : ''}.</p>` : ''}${o.asked ? `<p>Your reference ${orderReference(o.asked)}</p>` : ''}${again(o)}</div></details>`).join('');
  return `${offered ? `<section><h2>Order</h2>${list}</section>` : ''}${past || (!offered && sent) ? `<section><h2>Your orders</h2>${offered ? '' : sent}${past}</section>` : ''}`;
}

/** Everything there is to check, and a way to put it right, before anything is sent. */
export function checkHtml(shop: PortalShop, read: Read, token: string, business: string, s: Say, typed: { po: string; note: string } = { po: '', note: '' }): string {
  const { money, each: eachPrice } = s, { chosen } = read, t = chosenTotals(chosen), who = esc(business);
  const notes = [read.gone ? 'Something you chose can’t be ordered here now, so it’s been left out.' : '', read.moved ? 'A price or item has changed since you checked. Nothing was sent. This is how it is now.' : '', read.edited ? 'You changed how many. Nothing was sent. This is what it comes to now.' : ''].filter(Boolean);
  const line = ({ item, qty }: Chosen) => { const each = eachFor(item, qty); return `<tr><td>${esc(item.name)}<br>${STOCK[item.stock]}${vatWords(item, s) ? `, ${vatWords(item, s)}` : ''}</td><td class="n">${qty}</td><td class="n">${eachPrice(each)}</td><td class="n">${money(orderTotals([{ quantity: qty, unitPrice: each, vatCode: item.vat }]).net)}</td></tr>`; };
  return `${notes.map((n) => `<p class="late">${n}</p>`).join('')}<p>Nothing has been sent yet.</p>${s.whose}<div class="wide" role="group" aria-label="Items" tabindex="0"><table><tr><th scope="col">Item</th><th scope="col" class="n">Qty</th><th scope="col" class="n">Each</th><th scope="col" class="n">Net</th></tr>${chosen.map(line).join('')}</table></div>`
    + `<table>${row('Net', money(t.net))}${row(s.Tax, money(t.vat))}${row('<b>Total</b>', `<b>${money(t.total)}</b>`)}</table>`
    // The first button is the one that Enter presses, so it's the one that only checks.
    + `<form method="post" action="/order">${hidden('token', token)}${chosen.map((c) => hidden('i', `${c.item.id}.${c.item.ref}.${c.qty}`)).join('')}<details><summary>Change how many, or add something</summary><div>${listTable(shop, true, s, new Map(chosen.map((c) => [c.item.id, c.qty])))}<button class="no" formaction="/order/check">Check it again</button></div></details>`
    + `<h2>Where it’s going</h2>${shop.to ? `<p class="pre">${esc(shop.to)}</p><p>If that’s wrong, don’t order here. Ring ${who} first.</p>` : `<p>${who} will ask you.</p>`}${shop.delivery ? `<p class="pre">${esc(shop.delivery)}</p>` : ''}`
    + `<label>Your order number, if you use them<input name="po" maxlength="${MAX_PO}" autocomplete="off" value="${esc(typed.po)}"></label><label>Anything ${who} should know<textarea name="note" rows="3" maxlength="${MAX_NOTE}">${esc(typed.note)}</textarea></label><p>This asks ${who} for the order. It isn’t agreed until they confirm it. You don’t pay now.</p><button>Send order</button></form>`
    + `<p><a href="/">Leave it and go back to your page</a></p>`;
}
