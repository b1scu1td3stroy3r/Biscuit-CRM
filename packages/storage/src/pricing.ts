// packages/storage/src/pricing.ts
//
// Price rules and bundles: what a customer pays for something, and why. Rules
// only; saving is in pricingStore.ts.
//
// One idea keeps it easy to explain: a customer pays the lowest price any rule
// gives them, or the usual price. Rules never add up on top of each other.

import { locale } from './country';
import type { InventoryItem } from './db';
import { ukDate } from './invoicing';
import { normaliseSku } from './stock';
import type { QuoteLine } from './quoting';
import { home } from './homeCurrency';

export interface Break { /** From this many. */ from: number; /** A price each, or a percentage off the usual price. */ kind: 'price' | 'off'; amount: number }
export type What = { kind: 'all' } | { kind: 'item'; sku: string } | { kind: 'category'; category: string } | { kind: 'bundle'; id: string };
export interface PriceRule {
  id: string;
  name: string;
  what: What;
  /** Only these customers. Null is everyone, and an empty list is nobody. */
  contactIds: number[] | null;
  breaks: Break[];
  starts?: string;
  ends?: string;
  off?: boolean;
  /**
   * A promo code (promos.ts). The rule then counts only on a quote with the code
   * on it, and contactIds is empty, so a version of Biscuit that doesn't know
   * about codes gives the price to nobody rather than everybody.
   */
  code?: string;
  minSpend?: number;
  /** How many quotes can use it. */
  limit?: number;
  onceEach?: boolean;
  /** One customer's own code. */
  codeFor?: number;
  /** Earned by spending enough (loyalty.ts). */
  reward?: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface Bundle {
  id: string;
  name: string;
  parts: { sku: string; quantity: number }[];
  /** Its own price, or so much off what the parts come to. */
  price: { kind: 'fixed'; amount: number } | { kind: 'off'; amount: number };
  retired?: boolean;
  createdAt: string;
  updatedAt: string;
}
/** What a bundle was made of when it went on a quote. Changing the bundle later doesn't change what a customer agreed to. */
export interface BundleLine { id: string; name: string; parts: { sku: string; name: string; quantity: number; /** Of the bundle's price, for refunds. */ share: number }[] }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && Number.isFinite(Date.parse(v));
export const MAX_BREAKS = 6, MAX_PARTS = 30;
/** Whole pence, except for things that cost less than a pound, where a fraction of a penny counts. */
const tidy = (n: number) => { const f = Math.abs(n) >= 1 ? 100 : 10_000; return Math.round((n + Number.EPSILON) * f) / f; };

export interface Buying { sku?: string; category?: string; bundleId?: string; /** The usual price each. */ usual: number; quantity: number; contactId?: number; day: string; /** The rule whose code is on the quote. */ codeId?: string }
export interface Price { each: number; /** The rule that gave it, if it isn't the usual price. */ rule?: PriceRule; /** How many more would make it cheaper. */ next?: { more: number; each: number } }

const covers = (r: PriceRule, b: Buying) => !r.off && !(r.starts && b.day < r.starts) && !(r.ends && b.day > r.ends)
  && (r.code ? r.id === b.codeId && (r.codeFor === undefined || r.codeFor === b.contactId) : r.contactIds === null || (b.contactId != null && r.contactIds.includes(b.contactId)))
  && (r.what.kind === 'all' ? !b.bundleId : (r.what.kind === 'bundle' ? r.what.id === b.bundleId : r.what.kind === 'item' ? !!b.sku && normaliseSku(r.what.sku) === normaliseSku(b.sku) : !!b.category && r.what.category.trim().toLowerCase() === b.category.trim().toLowerCase()));
const at = (r: PriceRule, quantity: number, usual: number): number | null => {
  // “From 1” is everyone's price, so it's for half a kilo too.
  const hit = r.breaks.filter((x) => x.from <= 1 || quantity >= x.from).sort((a, b) => b.from - a.from)[0];
  return !hit ? null : hit.kind === 'price' ? hit.amount : tidy(usual * (1 - hit.amount / 100));
};

/** What they pay each. */
export function priceFor(b: Buying, rules: PriceRule[]): Price {
  const mine = rules.filter((r) => covers(r, b)), best = (q: number) => mine.reduce<{ each: number; rule?: PriceRule }>((won, r) => { const p = at(r, q, b.usual); return p != null && p < won.each ? { each: p, rule: r } : won; }, { each: b.usual });
  const now = best(b.quantity);
  const next = [...new Set(mine.flatMap((r) => r.breaks.map((x) => x.from)))].filter((n) => n > b.quantity).sort((x, y) => x - y).map((n) => ({ more: n - b.quantity, each: best(n).each })).find((n) => n.each < now.each);
  return { ...now, ...(next ? { next } : {}) };
}

export const money = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 4 });
export function saysBreaks(r: Pick<PriceRule, 'breaks'>): string {
  return [...r.breaks].sort((a, b) => a.from - b.from).map((b) => `${b.kind === 'price' ? `${money(b.amount)} each` : `${b.amount}% off`}${b.from > 1 ? ` from ${b.from}` : ''}`).join(', ');
}
export const saysDates = (r: Pick<PriceRule, 'starts' | 'ends'>) => (r.starts && r.ends ? `${ukDate(r.starts)} to ${ukDate(r.ends)}` : r.starts ? `from ${ukDate(r.starts)}` : r.ends ? `until ${ukDate(r.ends)}` : '');

export const CODE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;

export function ruleProblem(r: PriceRule): string | null {
  if (!r.name.trim()) return 'Give it a name, such as Trade price.';
  if ((r.what.kind === 'item' && !r.what.sku) || (r.what.kind === 'bundle' && !r.what.id) || (r.what.kind === 'category' && !r.what.category.trim())) return 'Choose what it’s for.';
  if (r.code !== undefined) {
    if (!CODE.test(r.code)) return 'A code is 3 to 20 letters, numbers and dashes, such as SPRING10.';
    if (r.minSpend !== undefined && !(Number.isFinite(r.minSpend) && r.minSpend >= 0)) return 'Check the least they have to spend.';
    if (r.limit !== undefined && !(Number.isInteger(r.limit) && r.limit >= 1)) return 'Say how many times it can be used, as a whole number.';
  } else if (r.contactIds && !r.contactIds.length) return 'Choose at least one customer, or make it for everyone.';
  if (!r.breaks.length) return 'Add a price.';
  if (r.breaks.some((b) => !Number.isInteger(b.from) || b.from < 1)) return 'Say how many it starts from, as a whole number.';
  if (r.breaks.some((b) => !Number.isFinite(b.amount) || b.amount < 0 || (b.kind === 'off' && b.amount > 100))) return 'Check the prices. A percentage goes from 0 to 100.';
  if (r.what.kind !== 'item' && r.what.kind !== 'bundle' && r.breaks.some((b) => b.kind === 'price')) return 'One price for many different things is almost always a mistake. Use a percentage off instead.';
  if (new Set(r.breaks.map((b) => b.from)).size !== r.breaks.length) return 'Two prices start from the same number.';
  if ((r.starts && !isDay(r.starts)) || (r.ends && !isDay(r.ends))) return 'Check the dates.';
  if (r.starts && r.ends && r.ends < r.starts) return 'It ends before it starts.';
  return null;
}

// ----------------------------------------------------------------- bundles

type Item = Pick<InventoryItem, 'sku' | 'name' | 'onHand' | 'reserved' | 'unitPrice' | 'unitCost'>;
const find = (items: Item[], sku: string) => items.find((i) => normaliseSku(i.sku) === normaliseSku(sku));

export function bundleProblem(b: Bundle, items: Item[]): string | null {
  if (!b.name.trim()) return 'Give the bundle a name.';
  if (!b.parts.length) return 'Add what’s in it.';
  if (b.parts.some((p) => !Number.isInteger(p.quantity) || p.quantity < 1)) return 'Say how many of each, as a whole number.';
  if (new Set(b.parts.map((p) => normaliseSku(p.sku))).size !== b.parts.length) return 'The same thing is in it twice. Change how many instead.';
  const gone = b.parts.find((p) => !find(items, p.sku));
  if (gone) return `${gone.sku} isn’t in your stock any more.`;
  if (!Number.isFinite(b.price.amount) || b.price.amount < 0 || (b.price.kind === 'off' && b.price.amount > 100)) return 'Check the price.';
  const bare = b.price.kind === 'off' && b.parts.find((p) => !(find(items, p.sku)!.unitPrice! > 0));
  return bare ? `${find(items, bare.sku)!.name} has no selling price. Add one, or give the bundle its own price.` : null;
}

/** What it sells for, what its parts would come to apart, what it costs, and how many could go out today. */
export function bundleFigures(b: Bundle, items: Item[]): { price: number; apart: number | null; cost: number | null; canMake: number } {
  const parts = b.parts.map((p) => ({ i: find(items, p.sku), q: p.quantity }));
  const sum = (get: (i: Item) => number | undefined) => (parts.every((p) => p.i && get(p.i) != null) ? tidy(parts.reduce((t, p) => t + get(p.i!)! * p.q, 0)) : null);
  const apart = sum((i) => (i.unitPrice! > 0 ? i.unitPrice : undefined));
  return {
    price: b.price.kind === 'fixed' ? b.price.amount : tidy((apart ?? 0) * (1 - b.price.amount / 100)), apart, cost: sum((i) => i.unitCost),
    canMake: Math.max(0, Math.min(...parts.map((p) => (p.i ? Math.floor(((Number(p.i.onHand) || 0) - (Number(p.i.reserved) || 0)) / p.q) : 0)))),
  };
}

/** The parts as they go on a quote, each with its share of the price: by what they sell for, or cost, or equally. */
export function bundleLine(b: Bundle, items: Item[]): BundleLine {
  const parts = b.parts.map((p) => ({ i: find(items, p.sku), sku: normaliseSku(p.sku), quantity: p.quantity }));
  const by = (get: (i: Item) => number | undefined) => (parts.every((p) => p.i && get(p.i)! > 0) ? parts.map((p) => get(p.i!)! * p.quantity) : null);
  const worth = by((i) => i.unitPrice) ?? by((i) => i.unitCost) ?? parts.map(() => 1), total = worth.reduce((a, x) => a + x, 0);
  return { id: b.id, name: b.name, parts: parts.map((p, n) => ({ sku: p.sku, name: p.i?.name ?? p.sku, quantity: p.quantity, share: worth[n] / total })) };
}

/** Splits what was charged for a line of bundles between its parts, to the penny. Gives each part's price each. */
export function sharePrice(line: BundleLine, quantity: number, net: number): number[] {
  const pence = Math.round(net * 100), exact = line.parts.map((p) => pence * p.share), whole = exact.map(Math.floor);
  let left = pence - whole.reduce((a, x) => a + x, 0);
  for (const { i } of exact.map((x, i) => ({ i, rest: x - whole[i] })).sort((a, b) => b.rest - a.rest)) { if (left <= 0) break; whole[i]++; left--; }
  return line.parts.map((p, i) => Math.round((whole[i] / 100 / (p.quantity * quantity)) * 1e8) / 1e8);
}
export const saysParts = (l: Pick<BundleLine, 'parts'>) => l.parts.map((p) => `${p.quantity} × ${p.name}`).join(', ');

// -------------------------------------------------------------- on a quote

export interface PriceBook { items: InventoryItem[]; rules: PriceRule[]; bundles: Bundle[] }

/** What a line should cost by the rules today, or null if it's something Biscuit has no price for. */
export function linePrice(l: Pick<QuoteLine, 'sku' | 'bundle' | 'quantity'>, book: PriceBook, contactId: number | undefined, day: string, codeId?: string): (Price & { usual: number }) | null {
  if (l.bundle) {
    const b = book.bundles.find((x) => x.id === l.bundle!.id);
    if (!b || bundleProblem(b, book.items)) return null;
    const usual = bundleFigures(b, book.items).price;
    // A bundle is already a deal, so a customer's own prices don't come off it as well. If they'd pay less for the parts apart, they pay that.
    const own = priceFor({ bundleId: b.id, usual, quantity: l.quantity, contactId, day, codeId }, book.rules);
    const parts = b.parts.map((p) => ({ q: p.quantity, p: linePrice({ sku: p.sku, quantity: p.quantity * l.quantity }, book, contactId, day, codeId) }));
    const apart = parts.every((x) => x.p) ? tidy(parts.reduce((t, x) => t + x.p!.each * x.q, 0)) : Infinity, rule = parts.find((x) => x.p?.rule)?.p!.rule;
    return apart < own.each && rule ? { usual, each: apart, rule } : { usual, ...own };
  }
  const i = l.sku ? book.items.find((x) => normaliseSku(x.sku) === normaliseSku(l.sku!)) : undefined;
  if (!i || !(i.unitPrice! > 0)) return null;
  return { usual: i.unitPrice!, ...priceFor({ sku: i.sku, category: i.category, usual: i.unitPrice!, quantity: l.quantity, contactId, day, codeId }, book.rules) };
}

/** What a code for everything takes off a line Biscuit has no price for, such as labour typed by hand. */
export function typedOff(l: Pick<QuoteLine, 'sku' | 'bundle' | 'quantity'>, book: PriceBook, contactId: number | undefined, day: string, codeId?: string): number {
  const r = codeId ? book.rules.find((x) => x.id === codeId) : undefined;
  if (!r || r.what.kind !== 'all' || linePrice(l, book, contactId, day, codeId)) return 0;
  return Math.max(0, 100 - priceFor({ usual: 100, quantity: l.quantity, contactId, day, codeId }, [r]).each);
}

/** A line at today's price, unless someone typed their own. */
export function reprice(l: QuoteLine, book: PriceBook, contactId: number | undefined, day: string, codeId?: string): QuoteLine {
  const p = linePrice(l, book, contactId, day, codeId);
  if (p) return l.priced === undefined ? l : { ...l, unitPrice: p.each, priced: p.rule ? (p.rule.code ? `Code ${p.rule.code}` : p.rule.name) : '' };
  const off = typedOff(l, book, contactId, day, codeId);
  if (off && (l.promo || !l.discountPct)) return { ...l, discountPct: off, promo: true };
  if (off || !l.promo) return l;
  const { promo: _, ...rest } = l;
  return { ...rest, discountPct: 0 };
}

/**
 * The discount that needs approving: everything off what the rules say, whether it
 * was typed as a discount or by lowering the price. A price a rule gives has already
 * been agreed by whoever made the rule, so it doesn't count.
 */
export function discountBeyondRules(lines: QuoteLine[], book: PriceBook, contactId: number | undefined, day: string, codeId?: string): number {
  let due = 0, charged = 0;
  for (const l of lines) {
    const p = linePrice(l, book, contactId, day, codeId), net = l.quantity * l.unitPrice * (1 - (l.discountPct || 0) / 100);
    // Charging more than usual on one line doesn't hide a discount on another.
    // A code was agreed by whoever made it, so what it takes off doesn't need approving again.
    due += Math.max(net, l.quantity * (p ? Math.max(l.unitPrice, p.each) : l.unitPrice * (1 - typedOff(l, book, contactId, day, codeId) / 100))); charged += net;
  }
  return due > 0 ? Math.round(((due - charged) / due) * 1000) / 10 : 0;
}

// -------------------------------------------- records from other computers

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
/** Null if it can't be trusted. A rule that's wrong must never make something cheaper. */
export function cleanRule(r: any): PriceRule | null {
  if (!r || typeof r !== 'object' || !str(r.id) || !str(r.name) || !r.what || typeof r.what !== 'object' || !Array.isArray(r.breaks)) return null;
  const w = r.what, what: What | null = w.kind === 'all' ? { kind: 'all' } : w.kind === 'item' && str(w.sku) ? { kind: 'item', sku: w.sku } : w.kind === 'category' && str(w.category) ? { kind: 'category', category: w.category } : w.kind === 'bundle' && str(w.id) ? { kind: 'bundle', id: w.id } : null;
  if (!what || (r.contactIds !== null && !Array.isArray(r.contactIds))) return null;
  if (r.breaks.some((b: any) => !b || !['price', 'off'].includes(b.kind) || typeof b.amount !== 'number')) return null;
  const coded = r.code !== undefined;
  if (coded && typeof r.code !== 'string') return null;
  const rule: PriceRule = {
    ...(coded ? { code: r.code, minSpend: r.minSpend ?? undefined, limit: r.limit ?? undefined, onceEach: r.onceEach === true || undefined, reward: r.reward === true || undefined,
      // A customer who hasn't arrived here yet is nobody, not everybody.
      codeFor: r.codeFor === undefined ? undefined : Number.isInteger(r.codeFor) ? r.codeFor : -1 } : {}),
    id: r.id, name: r.name, what, contactIds: coded ? [] : r.contactIds === null ? null : r.contactIds.filter((n: unknown) => Number.isInteger(n)), breaks: r.breaks.map((b: any) => ({ from: b.from, kind: b.kind, amount: b.amount })),
    starts: r.starts || undefined, ends: r.ends || undefined, off: r.off === true || undefined, createdAt: str(r.createdAt) ?? '', updatedAt: str(r.updatedAt) ?? '',
  };
  // A customer who hasn't arrived here yet can leave the list empty: that's nobody, not a reason to drop the rule.
  const wrong = ruleProblem(rule.contactIds?.length === 0 ? { ...rule, contactIds: null } : rule);
  return wrong ? null : rule;
}
export function cleanBundle(b: any): Bundle | null {
  if (!b || typeof b !== 'object' || !str(b.id) || !str(b.name) || !Array.isArray(b.parts) || !['fixed', 'off'].includes(b.price?.kind) || !Number.isFinite(b.price.amount)) return null;
  if (b.parts.some((p: any) => !p || !str(p.sku) || !Number.isInteger(p.quantity) || p.quantity < 1)) return null;
  return { id: b.id, name: b.name, parts: b.parts.map((p: any) => ({ sku: p.sku, quantity: p.quantity })), price: { kind: b.price.kind, amount: b.price.amount }, retired: b.retired === true || undefined, createdAt: str(b.createdAt) ?? '', updatedAt: str(b.updatedAt) ?? '' };
}
