// packages/storage/src/warehouseRounds.ts
//
// The day's work in a warehouse: what to count next, one walk round for several
// orders, where to put things, topping up the shelves people pick from, and what
// will run out. Rules first, then saving. Stock still only changes through moveStock.

import type { Table } from 'dexie';
import { db, InventoryItem } from './db';
import { daysBetween } from './invoicing';
import { available, normaliseSku, OrderLine, POLike, poLines, StockMovement } from './stock';
import { findItem, moveStock } from './stockStore';
import { batchKey, Held, heldAt, holdings, lessPicks, loose, movesOf, placeName, StockPart, StockPlace, suggest } from './warehouse';

const tidy = (n: number) => Math.round(n * 1000) / 1000;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export interface RoundOrder { id: string; orderNumber: string; customer: string; status: string; recordedAt?: string; items: OrderLine[] }
const isOpen = (o: Pick<RoundOrder, 'status'>) => o.status !== 'Dispatched' && o.status !== 'Cancelled';
/** What's been picked for orders that haven't gone yet. It's still counted as on the shelf until they do. */
export const pickedAlready = (orders: RoundOrder[], sku: string): StockPart[] => orders.filter(isOpen).flatMap((o) => (o.items || []).filter((l) => normaliseSku(l.sku || '') === normaliseSku(sku)).flatMap((l) => l.picks || []));

// ---------------------------------------------------------------- counting

export interface ToCount { item: InventoryItem; last: string | null; why: string; urgent: boolean }
const COUNT_NOTE = /^(Stock count|Counted)/;
export const lastCounted = (own: StockMovement[]): string | null => own.filter((m) => m.type === 'adjust' && COUNT_NOTE.test(m.note || '')).reduce<string | null>((t, m) => (!t || m.at > t ? m.at : t), null);

/** What to count next: whatever can't be right, then what's gone longest without, dearest first. */
export function whatToCount(items: InventoryItem[], moves: StockMovement[], today: string, every = 90): ToCount[] {
  return items.flatMap((item): (ToCount & { worth: number })[] => {
    const own = movesOf(item, moves), last = lastCounted(own), held = holdings(own), worth = (Number(item.onHand) || 0) * (Number(item.unitCost) || 0);
    const wrong = held.some((h) => h.qty < 0) || loose(item.onHand, held) < 0 || item.onHand < 0;
    if (wrong) return [{ item, last, urgent: true, worth, why: 'The shelves don’t add up to what’s in stock' }];
    // Nothing there and nothing has ever happened to it: there's nothing to count.
    if (!item.onHand && !own.length) return [];
    if (!last) return [{ item, last, urgent: false, worth, why: 'Never counted' }];
    const days = daysBetween(last.slice(0, 10), today);
    return days >= every ? [{ item, last, urgent: false, worth, why: `Not counted for ${plural(days, 'day')}` }] : [];
  }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.last ?? '').localeCompare(b.last ?? '') || b.worth - a.worth || a.item.name.localeCompare(b.item.name)).map(({ worth: _w, ...c }) => c);
}

export interface CountedSpot { at: Pick<Held, 'place' | 'batch'> | 'loose'; counted: number }
/** Changes whenever anything happens to an item, so a count of what used to be there can't be saved over it. */
export const stockMark = (own: StockMovement[]) => `${own.length}:${own.reduce((t, m) => (m.at > t ? m.at : t), '')}`;

/**
 * Saves a count of everywhere one item is kept, all of it or none. Says what changed.
 * A count that matches is noted too, or it would be asked for again tomorrow.
 */
export async function saveCount(p: { sku: string; spots: CountedSpot[]; mark: string; by?: string }): Promise<number> {
  if (!p.spots.length || p.spots.some((s) => !(Number.isFinite(s.counted) && s.counted >= 0))) throw new Error('Say how many there are in each place, even if it’s 0.');
  return db.transaction('rw', db.inventory, db.stockMovements, async () => {
    const item = await findItem(p.sku);
    if (!item) throw new Error('That item no longer exists.');
    const own = movesOf(item, await db.stockMovements.toArray());
    if (stockMark(own) !== p.mark) throw new Error(`Some ${item.name} has moved since you started. Count it again.`);
    const held = holdings(own), spare = loose(item.onHand, held);
    const changes = p.spots.map((s) => ({ s, by: tidy(s.counted - (s.at === 'loose' ? spare : heldAt(held, s.at))) })).filter((c) => c.by !== 0);
    const net = tidy(changes.reduce((t, c) => t + c.by, 0));
    if (item.onHand + net < item.reserved) throw new Error(`${item.reserved} are reserved for orders, and this would leave ${tidy(item.onHand + net)}. Release some first, or count again.`);
    // One each: a shelf that's up and another that's down can't share a movement.
    for (const c of changes.sort((a, b) => b.by - a.by)) await moveStock({ sku: item.sku, type: 'adjust', onHandDelta: c.by, reservedDelta: 0, parts: c.s.at === 'loose' ? [] : [{ place: c.s.at.place, batch: c.s.at.batch, qty: c.by }], note: 'Stock count', by: p.by });
    if (!changes.length) await moveStock({ sku: item.sku, type: 'adjust', onHandDelta: 0, reservedDelta: 0, parts: [], note: 'Counted, and it matched', by: p.by });
    return net;
  });
}

// ------------------------------------------------- one round for several orders

export interface RoundLine { orderId: string; orderNumber: string; customer: string; lineId: string; qty: number }
export interface Stop { key: string; sku?: string; name: string; place?: string; batch?: string; expires?: string; qty: number; lines: RoundLine[] }
export interface Round { stops: Stop[]; left: { orderNumber: string; name: string; why: string }[] }

/**
 * One walk round the warehouse for several orders: every stop once, in shelf
 * order, with how many go to each. Oldest order first, if there isn't enough in
 * the best place for all of them.
 */
export function planRound(ids: string[], orders: RoundOrder[], items: InventoryItem[], moves: StockMovement[], places: StockPlace[], today: string): Round {
  const stops = new Map<string, Stop>(), left: Round['left'] = [], room = new Map<string, { held: Held[]; spare: number }>();
  const add = (at: Omit<Stop, 'key' | 'qty' | 'lines'>, line: RoundLine) => {
    const key = JSON.stringify([at.place ?? '', at.sku ?? at.name, at.batch ?? '']), s = stops.get(key) ?? { ...at, key, qty: 0, lines: [] };
    s.qty = tidy(s.qty + line.qty); s.lines.push(line); stops.set(key, s);
  };
  const chosen = orders.filter((o) => ids.includes(o.id) && (o.status === 'Ready for Picking' || o.status === 'Picked')).sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')) || a.id.localeCompare(b.id));
  for (const o of chosen) for (const l of o.items) {
    if (l.status !== 'Reserved' && l.status !== 'Backordered') continue;
    const no = (why: string) => left.push({ orderNumber: o.orderNumber, name: l.name, why }), line = (qty: number): RoundLine => ({ orderId: o.id, orderNumber: o.orderNumber, customer: o.customer, lineId: l.id, qty });
    if (l.status === 'Backordered') { no('waiting for stock'); continue; }
    const item = l.sku ? items.find((i) => normaliseSku(i.sku) === normaliseSku(l.sku!)) : undefined;
    if (!item || !(l.reservedQty! > 0)) { add({ name: l.name, sku: l.sku }, line(l.quantity)); continue; }
    if (item.tracks === 'serial') { no('choose its serial number on the order'); continue; }
    let r = room.get(item.sku);
    if (!r) { const all = holdings(movesOf(item, moves)); r = { held: lessPicks(all, pickedAlready(orders, item.sku)), spare: Math.max(0, loose(item.onHand, all)) }; room.set(item.sku, r); }
    const s = suggest(r.held, r.spare, l.reservedQty!, today, item.tracks, item.pickPlace);
    // Batches are never guessed, so it can't come from stock that has none.
    if (s.short || (item.tracks && s.fromLoose)) { no(item.tracks && s.fromLoose ? 'some has no batch recorded' : 'not enough in date on the shelves'); continue; }
    r.held = lessPicks(r.held, s.parts); r.spare = tidy(r.spare - s.fromLoose);
    for (const p of s.parts) add({ sku: item.sku, name: item.name, place: p.place, batch: p.batch, expires: p.expires }, line(p.qty));
    if (s.fromLoose) add({ sku: item.sku, name: item.name }, line(s.fromLoose));
  }
  const name = (s: Stop) => (s.place ? placeName(places.find((p) => p.id === s.place)) : '\uffff');
  return { stops: [...stops.values()].sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }) || a.name.localeCompare(b.name)), left };
}

/** The order lines that are finished once these stops are done. */
export function finishedLines(round: Round, done: ReadonlySet<string>): { orderId: string; lineId: string; parts: StockPart[]; qty: number }[] {
  const by = new Map<string, { orderId: string; lineId: string; parts: StockPart[]; qty: number; all: boolean }>();
  for (const s of round.stops) for (const l of s.lines) {
    const k = `${l.orderId}|${l.lineId}`, r = by.get(k) ?? { orderId: l.orderId, lineId: l.lineId, parts: [], qty: 0, all: true };
    r.all &&= done.has(s.key); r.qty = tidy(r.qty + l.qty);
    if (s.place || s.batch) r.parts.push({ place: s.place, batch: s.batch, expires: s.expires, qty: l.qty });
    by.set(k, r);
  }
  return [...by.values()].filter((r) => r.all).map(({ all: _a, ...r }) => r);
}

/** What's been got on this round for orders cancelled since. It's on the trolley, so somebody has to be told to put it back. */
export const cancelledSince = (round: Round, saved: ReadonlySet<string>, orders: RoundOrder[]): string[] => {
  const got = new Map<string, number>();
  for (const s of round.stops) for (const l of s.lines) if (saved.has(`${l.orderId}|${l.lineId}`)) got.set(`${l.orderId}|${l.lineId}`, tidy((got.get(`${l.orderId}|${l.lineId}`) ?? 0) + l.qty));
  return [...got].flatMap(([k, qty]) => {
    const [orderId, lineId] = k.split('|'), o = orders.find((x) => x.id === orderId), line = o?.items.find((x) => x.id === lineId);
    return o?.status === 'Cancelled' && line && (line.status === 'Picked' || line.status === 'Packaged') ? [`${o.orderNumber} has been cancelled. Put its ${qty} × ${line.name} back.`] : [];
  });
};

/** Marks lines as picked, on the orders as they are now. Returns why any couldn't be. */
export async function saveRound(lines: ReturnType<typeof finishedLines>): Promise<string[]> {
  const orders = db.table('dispatchOrders') as Table<RoundOrder, string>, trouble: string[] = [];
  await db.transaction('rw', orders, db.inventory, db.stockMovements, async () => {
    for (const l of lines) {
      const o = await orders.get(l.orderId), line = o?.items.find((x) => x.id === l.lineId);
      if (!o || !line || !isOpen(o)) { trouble.push(`${o?.orderNumber ?? 'An order'} has gone or been cancelled. Put its ${line?.name ?? 'goods'} back.`); continue; }
      if (line.status === 'Picked' || line.status === 'Packaged') { trouble.push(`${line.name} for ${o.orderNumber} has already been picked. Put these back.`); continue; }
      const need = line.reservedQty! > 0 ? line.reservedQty! : line.quantity;
      if (line.status !== 'Reserved' || need !== l.qty) { trouble.push(`${o.orderNumber} now needs ${need} × ${line.name}, not ${l.qty}. Pick it on the order.`); continue; }
      const item = l.parts.length && line.sku ? await findItem(line.sku) : undefined;
      if (l.parts.length) {
        const free = item ? lessPicks(holdings(movesOf(item, await db.stockMovements.toArray())), pickedAlready(await orders.toArray(), item.sku)) : [];
        if (l.parts.some((p) => heldAt(free, p) < p.qty)) { trouble.push(`Somebody else has taken ${line.name} from there. Pick it for ${o.orderNumber} on the order.`); continue; }
      }
      const items = o.items.map((x) => (x.id === l.lineId ? { ...x, picks: l.parts.length ? l.parts : undefined, status: 'Picked' as const } : x));
      await orders.put({ ...o, items, status: items.every((x) => x.status === 'Picked') ? 'Picked' : 'Ready for Picking' });
    }
  });
  return trouble;
}

// ------------------------------------------------------------- where to put it

/** Shelves to suggest for an item: where the same batch is, then where the rest is, then where it was last, then its picking shelf, then an empty one. */
export function whereToPut(item: InventoryItem, items: InventoryItem[], moves: StockMovement[], places: StockPlace[], batch?: string): { place: StockPlace; why: string }[] {
  const own = movesOf(item, moves), held = holdings(own).filter((h) => h.place && h.qty > 0), out: { place: StockPlace; why: string }[] = [];
  const add = (id: string | undefined, why: string) => { const place = places.find((p) => p.id === id && !p.retired); if (place && !out.some((o) => o.place.id === place.id)) out.push({ place, why }); };
  if (batch?.trim()) for (const h of held) if (h.batch === batchKey(batch)) add(h.place, 'the same batch is there');
  for (const h of [...held].sort((a, b) => b.qty - a.qty)) add(h.place, 'more of it is there');
  add(item.pickPlace, 'its picking shelf');
  for (const m of [...own].sort((a, b) => b.at.localeCompare(a.at))) { const p = (m.parts || []).find((x) => x?.place && x.qty > 0); if (p) { add(p.place, 'where it was last'); break; } }
  if (out.length < 3) {
    const used = new Set(items.flatMap((i) => holdings(movesOf(i, moves)).filter((h) => h.qty > 0).map((h) => h.place))), site = out[0]?.place.site;
    const empty = places.filter((p) => !p.retired && !used.has(p.id) && !items.some((i) => i.pickPlace === p.id));
    add((empty.find((p) => p.site === site) ?? empty[0])?.id, 'it’s empty');
  }
  return out.slice(0, 3);
}

// ----------------------------------------------------- shelves people pick from

export interface TopUp { item: InventoryItem; to: string; have: number; moves: { from: Pick<Held, 'place' | 'batch'> | 'loose'; qty: number; expires?: string }[]; short: number }
/** Picking shelves that are low, and where to fill them from: soonest to expire first. */
export function topUps(items: InventoryItem[], moves: StockMovement[], places: StockPlace[], today: string): TopUp[] {
  return items.flatMap((item): TopUp[] => {
    if (!item.pickPlace || !(item.pickMin! > 0) || !places.some((p) => p.id === item.pickPlace && !p.retired) || item.tracks === 'serial') return [];
    const held = holdings(movesOf(item, moves)), have = tidy(held.filter((h) => h.place === item.pickPlace).reduce((t, h) => t + h.qty, 0));
    if (have >= item.pickMin!) return [];
    const want = tidy(Math.max(item.pickFill || 0, item.pickMin!) - Math.max(0, have));
    // What isn't put away can only be moved here if there's no batch to say.
    const s = suggest(held.filter((h) => h.place !== item.pickPlace), item.tracks ? 0 : Math.max(0, loose(item.onHand, held)), want, today, item.tracks);
    const from = [...(s.fromLoose ? [{ from: 'loose' as const, qty: s.fromLoose }] : []), ...s.parts.map((p) => ({ from: { place: p.place, batch: p.batch }, qty: p.qty, expires: p.expires }))];
    return from.length ? [{ item, to: item.pickPlace, have, moves: from, short: s.short }] : [];
  }).sort((a, b) => a.have / a.item.pickMin! - b.have / b.item.pickMin! || a.item.name.localeCompare(b.item.name));
}

export async function setPickShelf(id: number, p: { place: string; min: number; fill: number } | null): Promise<void> {
  if (p && !p.place) throw new Error('Choose the shelf.');
  if (p && !(p.min > 0 && p.fill >= p.min && Number.isFinite(p.fill))) throw new Error('Say how low it can get, and a number at least as big to fill it to.');
  await db.inventory.update(id, { pickPlace: p?.place, pickMin: p?.min, pickFill: p?.fill, updatedAt: new Date().toISOString() });
}

// ------------------------------------------------------------- what's running out

export const RATE_DAYS = 90, DEFAULT_LEAD = 14;
/** How many go out in a day, on average. Null until there's a fortnight and three separate times to go on. */
export function perDay(own: StockMovement[], today: string): number | null {
  const start = own.reduce((t, m) => (m.at && m.at < t ? m.at : t), `${today}T99`).slice(0, 10), days = Math.min(RATE_DAYS, daysBetween(start, today));
  if (days < 14) return null;
  const recent = own.filter((m) => m.at && daysBetween(m.at.slice(0, 10), today) < days + 1);
  const out = recent.filter((m) => m.type === 'dispatch' || m.type === 'used'), sent = out.reduce((t, m) => t - m.onHandDelta, 0), back = recent.filter((m) => m.type === 'return').reduce((t, m) => t + m.onHandDelta, 0);
  return out.length < 3 || sent - back <= 0 ? null : (sent - back) / days;
}

type PO = POLike & { vendorName?: string; status: string; createdAt?: string; receivedAt?: string };
/** Days a supplier usually takes: the middle one of their finished orders. */
export function leadDays(vendor: string | undefined, pos: PO[]): number | null {
  const took = vendor ? pos.filter((p) => p.vendorName === vendor && p.status === 'Received' && p.createdAt && p.receivedAt).map((p) => daysBetween(p.createdAt!.slice(0, 10), p.receivedAt!.slice(0, 10))).filter((n) => n >= 0).sort((a, b) => a - b) : [];
  return took.length ? took[Math.floor(took.length / 2)] : null;
}

export interface RunsOut { item: InventoryItem; weekly: number; days: number; lead: number; guessedLead: boolean; onOrder: number; order: number }
/** What will be gone before more could arrive. A plain average: it doesn't know about Christmas. */
export function runningOut(items: InventoryItem[], moves: StockMovement[], pos: PO[], today: string): RunsOut[] {
  return items.flatMap((item): RunsOut[] => {
    const rate = perDay(movesOf(item, moves), today);
    if (!rate) return [];
    const known = leadDays(item.preferredVendor, pos), lead = known ?? DEFAULT_LEAD, free = available(item), days = Math.floor(free / rate);
    const onOrder = tidy(pos.filter((p) => !['Received', 'Cancelled', 'Draft'].includes(p.status)).flatMap((p) => poLines(p)).filter((l) => normaliseSku(l.sku || '') === normaliseSku(item.sku)).reduce((t, l) => t + Math.max(0, l.quantity - l.receivedQty), 0));
    if ((free + onOrder) / rate > lead + 7) return [];
    return [{ item, weekly: Math.round(rate * 70) / 10, days, lead, guessedLead: known === null, onOrder, order: Math.max(1, Math.ceil(rate * (lead + 30) - free - onOrder)) }];
  }).sort((a, b) => a.days - b.days || a.item.name.localeCompare(b.item.name));
}
