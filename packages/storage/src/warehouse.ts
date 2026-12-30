// packages/storage/src/warehouse.ts
//
// Where stock is, and which batch or serial number it is. Rules only; saving is
// in warehouseStore.ts.
//
// There's still one count per item (stock.ts). Each movement can also say which
// places and batches it touched, and what's where is added up from those. So
// nobody's count overwrites anybody else's, even when two people work apart, and
// a batch can be followed from the delivery it came in on to who it went to.
// Whatever the movements don't account for is "not put away".

import { normaliseSku, StockMovement } from './stock';

/** Part of a movement: so many into (or, below zero, out of) a place or batch. */
export interface StockPart { place?: string; batch?: string; expires?: string; qty: number }
/** Batches share a number; a serial number is one single item. */
export type Tracks = 'batch' | 'serial';
export interface StockPlace {
  id: string;
  /** The building, van or shop. */
  site: string;
  /** The shelf or bay in it. */
  name: string;
  /** What's on its label. */
  barcode: string;
  retired?: boolean;
  updatedAt: string;
}
export interface Held { place?: string; batch?: string; expires?: string; qty: number }
type Item = { sku: string; syncId?: string; name?: string; barcode?: string; tracks?: Tracks; onHand?: number };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const tidy = (n: number) => Math.round(n * 1000) / 1000;
const isDay = (v: unknown): v is string => typeof v === 'string' && DATE.test(v) && Number.isFinite(Date.parse(v));
export const batchKey = (s: string) => s.trim().toUpperCase();
export const placeName = (p?: Pick<StockPlace, 'site' | 'name'>) => (p ? [p.site, p.name].filter(Boolean).join(', ') : 'A place that isn’t here yet');

/** A movement from a colleague's computer can hold anything. */
export function partsOf(m: Pick<StockMovement, 'parts'>): StockPart[] {
  return (Array.isArray(m.parts) ? m.parts : []).flatMap((p: any) => (p && typeof p === 'object' && Number.isFinite(p.qty) && p.qty !== 0
    ? [{ qty: p.qty, place: typeof p.place === 'string' && p.place ? p.place : undefined, batch: typeof p.batch === 'string' && p.batch.trim() ? batchKey(p.batch) : undefined, expires: isDay(p.expires) ? p.expires : undefined }] : []));
}
/** An item's own movements, also after its SKU has been changed. */
export const movesOf = (i: Item, moves: StockMovement[]) => moves.filter((m) => (i.syncId && m.itemSyncId ? m.itemSyncId === i.syncId : normaliseSku(m.sku) === normaliseSku(i.sku)));

/** What's in each place, by batch. Below zero means more was taken than was there: count it. */
export function holdings(own: StockMovement[]): Held[] {
  const by = new Map<string, Held>(), dates = new Map<string, string>();
  for (const m of [...own].sort((a, b) => String(a.at).localeCompare(String(b.at)))) for (const p of partsOf(m)) {
    if (!p.place && !p.batch) continue;
    if (p.batch && p.expires) dates.set(p.batch, p.expires);
    const k = JSON.stringify([p.place ?? '', p.batch ?? '']), h = by.get(k) ?? { place: p.place, batch: p.batch, qty: 0 };
    h.qty = tidy(h.qty + p.qty);
    by.set(k, h);
  }
  return [...by.values()].filter((h) => h.qty !== 0).map((h) => ({ ...h, expires: h.batch ? dates.get(h.batch) : undefined }));
}
/** How many aren't recorded as being anywhere. */
export const loose = (onHand: number, held: Held[]) => tidy((Number(onHand) || 0) - held.reduce((t, h) => t + h.qty, 0));

const sameSpot = (a: Pick<Held, 'place' | 'batch'>, b: Pick<Held, 'place' | 'batch'>) => (a.place ?? '') === (b.place ?? '') && (a.batch ?? '') === (b.batch ?? '');
export const heldAt = (held: Held[], at: Pick<Held, 'place' | 'batch'>) => held.find((h) => sameSpot(h, at))?.qty ?? 0;
/** What's left once other orders have what's been picked for them. */
export const lessPicks = (held: Held[], picks: StockPart[]) => held.map((h) => ({ ...h, qty: tidy(h.qty - picks.filter((p) => sameSpot(p, h)).reduce((t, p) => t + p.qty, 0)) })).filter((h) => h.qty > 0);

/** What to take: soonest to expire first, never anything that already has. Things without a batch come from what isn't put away first. */
export function suggest(held: Held[], notPutAway: number, need: number, today: string, tracks?: Tracks, /** The shelf to pick from first, if the dates are the same. */ first?: string): { parts: StockPart[]; fromLoose: number; short: number } {
  let left = need;
  const parts: StockPart[] = [];
  const take = (n: number) => { const q = Math.max(0, Math.min(left, n)); left = tidy(left - q); return q; };
  let fromLoose = tracks ? 0 : take(notPutAway);
  for (const h of held.filter((x) => x.qty > 0 && !(x.expires && x.expires < today)).sort((a, b) => (a.expires ?? '9').localeCompare(b.expires ?? '9') || Number(!!first && b.place === first) - Number(!!first && a.place === first) || a.qty - b.qty || (a.batch ?? '').localeCompare(b.batch ?? ''))) {
    const q = take(h.qty);
    if (q) parts.push({ place: h.place, batch: h.batch, expires: h.expires, qty: q });
  }
  if (tracks) fromLoose = take(notPutAway);
  return { parts, fromLoose, short: left };
}

/** Why a movement's places and batches don't fit it. */
export function partsProblem(parts: StockPart[], delta: number, item: Item, held: Held[]): string | null {
  const total = tidy(parts.reduce((t, p) => t + p.qty, 0)), name = item.name || item.sku;
  if (parts.some((p) => !Number.isFinite(p.qty) || p.qty === 0)) return 'Say how many for each one.';
  if (delta && (Math.sign(total) !== Math.sign(delta) && total !== 0 || Math.abs(total) > Math.abs(delta))) return `The batches and places for ${name} come to ${Math.abs(total)}, not ${Math.abs(delta)}.`;
  if (item.tracks === 'serial') {
    const inn = parts.filter((p) => p.qty > 0 && p.batch);
    if (inn.some((p) => p.qty !== 1)) return 'Each serial number is for one item.';
    const names = inn.map((p) => batchKey(p.batch!));
    const twice = names.find((n, i) => names.indexOf(n) !== i);
    if (twice) return `Serial number ${twice} is there twice.`;
    // A move takes it out of one place in the same movement.
    const already = names.find((n) => tidy(held.filter((h) => h.batch === n).reduce((t, h) => t + h.qty, 0) + parts.filter((p) => p.batch && batchKey(p.batch) === n).reduce((t, p) => t + p.qty, 0)) > 1);
    if (already) return `Serial number ${already} is already in stock.`;
  }
  return null;
}

// -------------------------------------------------------- expiry and recalls

export interface Expiring { sku: string; name: string; batch: string; expires: string; qty: number; expired: boolean }
/** Batches still in stock that have expired, or will within so many days. */
export function expiring(items: Item[], moves: StockMovement[], today: string, by: string): Expiring[] {
  return items.flatMap((i) => {
    const all = new Map<string, Expiring>();
    for (const h of holdings(movesOf(i, moves))) {
      if (!h.batch || !h.expires || h.expires > by) continue;
      const e = all.get(h.batch) ?? { sku: i.sku, name: i.name || i.sku, batch: h.batch, expires: h.expires, qty: 0, expired: h.expires < today };
      e.qty = tidy(e.qty + h.qty);
      all.set(h.batch, e);
    }
    return [...all.values()].filter((e) => e.qty > 0);
  }).sort((a, b) => a.expires.localeCompare(b.expires));
}

export interface Step { at: string; what: 'in' | 'out' | 'back' | 'adjusted'; qty: number; ref?: string; note?: string; by?: string }
/** Everything that's happened to a batch or serial number, leaving out moves from shelf to shelf. */
export function trace(own: StockMovement[], batch: string): Step[] {
  const b = batchKey(batch);
  return own.flatMap((m) => {
    const qty = tidy(partsOf(m).filter((p) => p.batch === b).reduce((t, p) => t + p.qty, 0));
    return qty ? [{ at: m.at, qty, ref: m.ref, note: m.note, by: m.by, what: m.type === 'dispatch' || m.type === 'used' ? ('out' as const) : m.type === 'return' ? ('back' as const) : m.type === 'goods_in' || m.type === 'opening' || m.type === 'made' ? ('in' as const) : ('adjusted' as const) }] : [];
  }).sort((a, z) => String(a.at).localeCompare(String(z.at)));
}

// ---------------------------------------------------------- reading barcodes

export interface Scan { text: string; gtin?: string; batch?: string; serial?: string; expires?: string; /** The batch may have run into the next number. */ unsure?: boolean }

/** Product barcodes come in 8, 12, 13 and 14 digits. All the same product once padded, if the last digit checks out. */
export function gtin14(s: string): string | undefined {
  const d = s.trim();
  if (!/^(\d{8}|\d{12,14})$/.test(d)) return undefined;
  const p = d.padStart(14, '0'), sum = [...p.slice(0, 13)].reduce((t, c, i) => t + Number(c) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(p[13]) ? p : undefined;
}

function gs1Date(v: string): string | undefined {
  const y = 2000 + Number(v.slice(0, 2)), m = Number(v.slice(2, 4)), d = Number(v.slice(4, 6));
  // A day of 00 means the end of the month.
  const iso = m >= 1 && m <= 12 ? `${y}-${v.slice(2, 4)}-${d ? v.slice(4, 6) : String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` : '';
  return isDay(iso) && new Date(iso).toISOString().slice(0, 10) === iso ? iso : undefined;
}

const FIXED: Record<string, number> = { '00': 18, '01': 14, '02': 14, 11: 6, 12: 6, 13: 6, 15: 6, 16: 6, 17: 6, 20: 2 };
/**
 * What a barcode says. Suppliers' boxes often carry the product, batch and expiry
 * date in one (GS1), read here from a camera, a USB scanner or typed in.
 */
export function readScan(raw: string): Scan {
  const text = raw.replace(/^\][A-Za-z]\d/, '').trim(), plain: Scan = { text: text.replace(/\x1d/g, '') };
  const whole = gtin14(text);
  if (whole) return { ...plain, gtin: whole };
  const out: Scan = { ...plain }, set = (ai: string, v: string) => {
    if (ai === '01' || ai === '02') out.gtin = gtin14(v);
    else if (ai === '10') out.batch = batchKey(v);
    else if (ai === '21') out.serial = batchKey(v);
    else if (ai === '17' || (ai === '15' && !out.expires)) out.expires = gs1Date(v);
  };
  if (/^\(\d{2,4}\)/.test(text)) {
    for (const m of text.matchAll(/\((\d{2,4})\)([^(]*)/g)) set(m[1], m[2].trim());
    return out.gtin || out.batch || out.serial ? out : plain;
  }
  if (!/^01\d{14}/.test(text) || !gtin14(text.slice(2, 16))) return plain;
  for (let i = 0; i < text.length;) {
    if (text[i] === '\x1d') { i++; continue; }
    const ai = text.slice(i, i + 2), n = FIXED[ai];
    if (n) { const v = text.slice(i + 2, i + 2 + n); if (v.length < n) return plain; set(ai, v); i += 2 + n; continue; }
    if (ai !== '10' && ai !== '21') break; // Weights and the like: nothing here uses them.
    const end = text.indexOf('\x1d', i), v = text.slice(i + 2, end < 0 ? undefined : end);
    // Without its separator, a batch can swallow the date after it.
    if (v.length > 20 || (end < 0 && /(1[1-7]\d{6}|21.+)$/.test(v) && v.length > 8)) out.unsure = true;
    set(ai, v);
    i = end < 0 ? text.length : end + 1;
  }
  return out;
}

/** What was scanned: a product, by its barcode or SKU, or a shelf. */
export function findScan<I extends Item, P extends StockPlace>(s: Scan, items: I[], places: P[]): { item?: I; place?: P } {
  const t = s.text.toUpperCase();
  const place = places.find((p) => !p.retired && p.barcode.toUpperCase() === t);
  if (place) return { place };
  const item = items.find((i) => i.barcode && (s.gtin ? gtin14(i.barcode) === s.gtin : i.barcode.trim().toUpperCase() === t)) ?? items.find((i) => normaliseSku(i.sku) === normaliseSku(s.text));
  if (item) return { item };
  // A shelf's name, typed. Two buildings can each have an A-01, so it only counts if there's one.
  const named = places.filter((p) => !p.retired && [p.name, placeName(p)].some((n) => n.trim().toUpperCase() === t.trim()));
  return { place: named.length === 1 ? named[0] : undefined };
}

// --------------------------------------------------------- printing barcodes

/** Widths of the bars and spaces for each Code 128 symbol. */
const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');

/** Code 128 as widths, bar first. Null if it has letters the barcode can't hold. */
export function code128(text: string): number[] | null {
  if (!text || !/^[\x20-\x7e]{1,40}$/.test(text)) return null;
  const v = [104, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  v.push(v.reduce((t, x, i) => t + x * (i || 1), 0) % 103, 106);
  return v.flatMap((x) => [...C128[x]].map(Number));
}
export function barcodeSvg(text: string, height = 50): string {
  const w = code128(text);
  if (!w) return '';
  let x = 10, out = '';
  w.forEach((n, i) => { if (i % 2 === 0) out += `<rect x="${x}" y="0" width="${n}" height="${height}"/>`; x += n; });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 10} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges">${out}</svg>`;
}
