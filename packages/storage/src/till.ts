// packages/storage/src/till.ts
//
// Selling over the counter. Each sale is kept by itself, with the VAT inside
// its price. The books get one summary for each till when it's closed, so a
// busy shop doesn't put thousands of entries in the ledger. Money is counted in
// pence. Pure functions; saving is in tillStore.ts.
//
// VAT is worked out as HMRC's Point of Sale scheme does: each thing's rate is
// known when it's sold (VAT Notice 727).

import { country, here, locale, taxWord, TaxWord } from './country';
import type { InventoryItem, JournalEntry } from './db';
import { costAccount, onAccount } from './costKinds';
import type { CompanyDetails } from './invoicing';
import { ukDate } from './invoicing';
import { priceFor, PriceRule } from './pricing';
import { available } from './stock';
import { bought, chargesTax, ACCOUNTS, PURCHASE_VAT_CODES, rateFor, splitGross, splitNet, VAT_CODES, VatCode, taxLabel } from './vat';
import { homeSign, ukTax } from './homeCurrency';

export const TILL_CASH = '1230 Cash in Tills';
export const CARD_MACHINE = '1220 Card Machine Takings';
export const TILL_DIFFERENCES = '7902 Till Differences';
const OPENING = '3999 Opening Balance Adjustments', OWN_MONEY = '3000 Capital Introduced';
/** What can be sold at a till. Services abroad can't. */
export const tillVat = () => VAT_CODES.filter((c) => c.code !== 'overseas');

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100 + 1e-7 * Math.sign(Number(n) || 0));
const pounds = (p: number) => p / 100 || 0;
const add = (ns: number[]) => pounds(ns.reduce((t, n) => t + pence(n), 0));
export const gbp = (n: number) => `${n < 0 ? '−' : ''}${homeSign()}${Math.abs(n).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type PaidBy = 'cash' | 'card';
export interface TillLine {
  id: string;
  sku?: string;
  name: string;
  quantity: number;
  /** What they paid each, VAT included. */
  each: number;
  /** What it usually costs, if they paid something else. */
  usual?: number;
  /** Why: a price rule's name, or that someone changed it. */
  why?: string;
  code: VatCode;
  /** One batch or serial number to a line. */
  batch?: string;
  expires?: string;
  /** On a refund: the line it's for, and whether it went back on the shelf. */
  of?: string;
  restock?: boolean;
}
export interface TillSale {
  id: string;
  number: string;
  shiftId: string;
  till: string;
  at: string;
  /** The date here when it was sold: its tax point. */
  day: string;
  by: string;
  lines: TillLine[];
  /** Below zero on a refund, like every amount here. */
  total: number;
  vat: { code: VatCode; gross: number; vat: number }[];
  paid: { how: PaidBy; amount: number }[];
  /** Cash handed over, when it was more than the price. */
  given?: number;
  contactId?: number;
  customerName?: string;
  /** The sale this refunds, and why. */
  refundOf?: string;
  reason?: string;
  /** Who put right how it was paid. */
  paidFixedBy?: string;
  updatedAt: string;
}

export type CashKind = 'to_bank' | 'from_bank' | 'spent';
export const CASH_KINDS: Record<CashKind, string> = { from_bank: 'Change brought from the bank', to_bank: 'Taken out for the bank', spent: 'Spent on something for the business' };
export type FloatFrom = 'bank' | 'own' | 'before';
export const FLOAT_FROM: Record<FloatFrom, string> = { bank: 'The business’s bank account', own: 'The owner’s own money', before: 'It was already there before we used Biscuit CRM' };
export interface TillShift {
  id: string;
  till: string;
  /** The browser it's open on. Only that one can sell on it. */
  device: string;
  openedAt: string;
  /** The date here when it was opened. */
  day: string;
  openedBy: string;
  /** Cash in it at the start, and how much was left in it last time. */
  float: number;
  carried: number;
  /** Where any extra came from. */
  from?: FloatFrom;
  cash: { id: string; at: string; day: string; kind: CashKind; amount: number; note: string; by: string; /** What was bought: its kind of cost, and the VAT on its receipt. */ account?: string; code?: VatCode }[];
  closed?: { at: string; day: string; by: string; counted: number; expected: number; banked: number; left: number; note: string };
  updatedAt: string;
}

// ---------------------------------------------------------------- prices

/** What it costs in the shop, VAT included. Null until it has a price and, if you charge VAT, a rate. */
export function shopPrice(i: Pick<InventoryItem, 'tillPrice' | 'unitPrice' | 'vatCode'>, registered: boolean): number | null {
  if (registered && !i.vatCode) return null;
  if (i.tillPrice != null) return i.tillPrice;
  return i.unitPrice == null ? null : registered ? splitNet(i.unitPrice, i.vatCode!).gross : pounds(pence(i.unitPrice));
}

/** The price for this many, with price rules. Rules give prices before VAT; percentages come off the shop price. */
export function tillPrice(i: InventoryItem, quantity: number, rules: PriceRule[], day: string, registered: boolean, contactId?: number): { each: number; usual: number; why?: string; next?: { more: number; each: number } } | null {
  const usual = shopPrice(i, registered);
  if (usual == null) return null;
  const withVat = (n: number) => (registered ? splitNet(n, i.vatCode!).gross : n);
  const mine = rules.filter((r) => !r.code).map((r) => ({ ...r, breaks: r.breaks.map((b) => (b.kind === 'price' ? { ...b, amount: withVat(b.amount) } : b)) }));
  const p = priceFor({ sku: i.sku, category: i.category, usual, quantity, contactId, day }, mine);
  const each = pounds(pence(p.each));
  return { each, usual, ...(p.rule && each < usual ? { why: p.rule.name } : {}), ...(p.next ? { next: { more: p.next.more, each: pounds(pence(p.next.each)) } } : {}) };
}

export const lineTotal = (l: Pick<TillLine, 'quantity' | 'each'>) => pounds(pence(Math.round(l.quantity * pence(l.each)) / 100));
export const basketTotal = (lines: TillLine[]) => add(lines.map(lineTotal));

/** The VAT inside a basket, worked out once for each rate. */
export function vatInside(lines: TillLine[]): TillSale['vat'] {
  const by = new Map<VatCode, number>();
  for (const l of lines) by.set(l.code, (by.get(l.code) ?? 0) + pence(lineTotal(l)));
  return [...by].map(([code, g]) => ({ code, gross: pounds(g), vat: splitGross(pounds(g), code).vat }));
}

export function lineProblem(l: TillLine, registered: boolean): string | null {
  if (!l.name.trim()) return 'Say what it is.';
  if (!(l.quantity > 0 && l.quantity <= 9999) || Math.abs(l.quantity * 1000 - Math.round(l.quantity * 1000)) > 1e-6) return `Enter how many of ${l.name}, up to 9,999.`;
  if (!(l.each >= 0 && l.each <= 100_000) || Math.abs(l.each * 100 - Math.round(l.each * 100)) > 1e-6) return `Enter a price for ${l.name}, in pounds and pence.`;
  if (!tillVat().some((c) => c.code === l.code) || (!registered && l.code !== 'outside_scope')) return `Choose the ${taxWord()} on ${l.name}.`;
  return null;
}

/** Cash and card must come to the price. More cash than needed is change. */
export function settle(total: number, card: number, given: number): { paid: TillSale['paid']; change: number } | { problem: string } {
  const t = pence(total), c = pence(card), g = pence(given);
  if (c < 0 || g < 0) return { problem: 'Amounts can’t be below zero.' };
  if (c > t) return { problem: 'That’s more on card than it costs.' };
  if (c + g < t) return { problem: `${gbp(pounds(t - c - g))} still to pay.` };
  const cash = t - c;
  return { paid: [...(cash || !c ? [{ how: 'cash' as const, amount: pounds(cash) }] : []), ...(c ? [{ how: 'card' as const, amount: pounds(c) }] : [])], change: pounds(g - cash) };
}

// ---------------------------------------------------------------- refunds

const refundsOf = (sale: Pick<TillSale, 'id'>, all: TillSale[]) => all.filter((s) => s.refundOf === sale.id);
const backAlready = (l: TillLine, refunds: TillSale[]) => Math.round(refunds.flatMap((r) => r.lines).filter((x) => x.of === l.id).reduce((t, x) => t + x.quantity, 0) * 1000) / 1000;

/** How many of each could still come back. */
export const leftToReturn = (sale: TillSale, all: TillSale[]) => { const r = refundsOf(sale, all); return new Map(sale.lines.map((l) => [l.id, Math.round((l.quantity - backAlready(l, r)) * 1000) / 1000])); };

/**
 * Pounds given back beyond what was paid. A refund can't be made twice on one
 * computer, but two that can't reach each other can both do it.
 */
export const tooMuchBack = (sale: TillSale, all: TillSale[]) => (sale.refundOf ? 0 : Math.max(0, -add([sale.total, ...refundsOf(sale, all).map((r) => r.total)])));

/**
 * What a refund comes to. Each share is worked out from the running total, so
 * returning things one at a time gives back exactly what was paid, and exactly
 * the VAT that was in it.
 */
export function refundFor(sale: TillSale, all: TillSale[], back: { lineId: string; quantity: number; restock: boolean }[]): Pick<TillSale, 'lines' | 'total' | 'vat'> | { problem: string } {
  if (sale.refundOf) return { problem: 'That’s a refund already.' };
  const before = refundsOf(sale, all), left = leftToReturn(sale, all), picked = back.filter((b) => b.quantity > 0);
  if (!picked.length) return { problem: 'Choose what’s coming back.' };
  const money = new Map<VatCode, number>(), lines: TillLine[] = [];
  let total = 0;
  for (const b of picked) {
    const l = sale.lines.find((x) => x.id === b.lineId);
    if (!l || lines.some((x) => x.of === b.lineId) || !(b.quantity <= left.get(l.id)!)) return { problem: l ? `Only ${left.get(l.id)} of ${l.name} can still come back.` : 'That isn’t on this receipt.' };
    const whole = pence(lineTotal(l)), was = backAlready(l, before), share = (q: number) => Math.round((whole * q) / l.quantity);
    const p = share(Math.round((was + b.quantity) * 1000) / 1000) - share(was);
    total += p;
    money.set(l.code, (money.get(l.code) ?? 0) + p);
    lines.push({ ...l, id: `${l.id}-r`, of: l.id, quantity: b.quantity, restock: b.restock && !!l.sku });
  }
  const vat = [...money].map(([code, p]) => {
    const v = sale.vat.find((x) => x.code === code)!, g = pence(v.gross), was = before.flatMap((r) => r.vat).filter((x) => x.code === code).reduce((t, x) => t - pence(x.gross), 0);
    const share = (upTo: number) => (g ? Math.round((pence(v.vat) * upTo) / g) : 0);
    return { code, gross: pounds(-p), vat: pounds(share(was) - share(was + p)) };
  });
  return { lines, total: pounds(-total), vat };
}
const cardOf = (s: Pick<TillSale, 'paid'>) => add(s.paid.filter((p) => p.how === 'card').map((p) => p.amount));
/** What can still go back to their card. More than was paid on it is how refund fraud works. */
export const cardLeft = (sale: TillSale, all: TillSale[]) => Math.max(0, add([cardOf(sale), ...refundsOf(sale, all).map(cardOf)]));
/** A refund's payments, below zero. Asked for a card, as much as can go to it does, and the rest is cash. */
export function giveBack(total: number, how: PaidBy, left: number): TillSale['paid'] {
  const all = pence(-total), card = how === 'card' ? Math.min(all, pence(left)) : 0;
  return [...(all - card || !all ? [{ how: 'cash' as const, amount: pounds(card - all) }] : []), ...(card ? [{ how: 'card' as const, amount: pounds(-card) }] : [])];
}
/** Rung up as cash when it was card, or the other way round. `card` is how much really was. */
export function fixProblem(s: TillSale, card: number, sale: TillSale | undefined, all: TillSale[]): string | null {
  const size = Math.abs(pence(s.total)), c = pence(card);
  if (!Number.isFinite(card) || c < 0 || c > size) return `The card part goes from ${homeSign()}0 to ${gbp(pounds(size))}.`;
  if (s.refundOf) return !sale || c > pence(cardLeft(sale, all.filter((x) => x.id !== s.id))) ? 'That’s more than they paid by card.' : null;
  return c < pence(cardOf(s)) - pence(cardLeft(s, all)) ? 'Some of this has already been refunded to their card.' : null;
}
export function fixedPaid(s: TillSale, card: number): TillSale['paid'] {
  const sign = s.refundOf ? -1 : 1, c = pence(card), cash = Math.abs(pence(s.total)) - c;
  return [...(cash || !c ? [{ how: 'cash' as const, amount: pounds(sign * cash) }] : []), ...(c ? [{ how: 'card' as const, amount: pounds(sign * c) }] : [])];
}
/** What a refund's line came to: its price each can hide a penny, so the total is what counts. */
export const isRefund = (s: Pick<TillSale, 'refundOf'>) => !!s.refundOf;

// ---------------------------------------------------------------- the day

export interface TillReport { sales: number; refunds: number; takings: number; refunded: number; cash: number; card: number; vat: { code: VatCode; gross: number; vat: number }[]; off: number; changed: TillLine[]; top: { name: string; quantity: number; total: number }[] }
export function report(sales: TillSale[]): TillReport {
  const sold = sales.filter((s) => !s.refundOf), back = sales.filter((s) => s.refundOf);
  const vat = new Map<VatCode, { gross: number; vat: number }>(), top = new Map<string, { name: string; quantity: number; total: number }>();
  for (const v of sales.flatMap((s) => s.vat)) { const x = vat.get(v.code) ?? { gross: 0, vat: 0 }; vat.set(v.code, { gross: x.gross + pence(v.gross), vat: x.vat + pence(v.vat) }); }
  for (const l of sold.flatMap((s) => s.lines)) { const k = l.sku || l.name, x = top.get(k) ?? { name: l.name, quantity: 0, total: 0 }; top.set(k, { ...x, quantity: Math.round((x.quantity + l.quantity) * 1000) / 1000, total: x.total + pence(lineTotal(l)) }); }
  const how = (h: PaidBy) => add(sales.flatMap((s) => s.paid).filter((p) => p.how === h).map((p) => p.amount));
  const cut = sold.flatMap((s) => s.lines).filter((l) => l.usual != null && l.usual > l.each);
  return {
    sales: sold.length, refunds: back.length, takings: add(sales.map((s) => s.total)), refunded: add(back.map((s) => -s.total)), cash: how('cash'), card: how('card'),
    vat: [...vat].map(([code, x]) => ({ code, gross: pounds(x.gross), vat: pounds(x.vat) })).sort((a, b) => rateFor(b.code) - rateFor(a.code)),
    off: add(cut.map((l) => lineTotal({ ...l, each: l.usual! }) - lineTotal(l))),
    changed: sold.flatMap((s) => s.lines).filter((l) => l.why === CHANGED),
    top: [...top.values()].map((t) => ({ ...t, total: pounds(t.total) })).sort((a, b) => b.total - a.total).slice(0, 10),
  };
}
export const CHANGED = 'Price changed at the till';

/** What should be in the drawer. */
export const expectedCash = (shift: TillShift, sales: TillSale[]) => add([shift.float, report(sales).cash, ...shift.cash.map((c) => (c.kind === 'from_bank' ? c.amount : -c.amount))]);

/** Something bought with cash from the drawer. */
export function spentProblem(m: { note: string; account?: string; code?: VatCode }, registered: boolean): string | null {
  if (!m.note.trim()) return 'Say what it was spent on.';
  if (m.account && !costAccount(m.account)) return 'Choose what kind of cost it was.';
  if (m.code && !PURCHASE_VAT_CODES.some((c) => c.code === m.code)) return `Choose the ${taxWord()} on the receipt.`;
  return ukTax() && !registered && m.code && m.code !== 'outside_scope' ? 'You can only claim VAT back if you’re registered for it.' : null;
}

export function openProblem(o: { till: string; float: number; carried: number; from?: FloatFrom }): string | null {
  if (!codeOf(o.till)) return 'Give the till a name, such as Till 1.';
  if (!(o.float >= 0 && o.float <= 100_000)) return 'Count the cash in it. 0 is fine.';
  if (pence(o.float) > pence(o.carried) && !o.from) return 'Say where the extra cash came from.';
  return null;
}
/** "Till 1" is TILL1 on its receipts. */
export const codeOf = (till: string) => till.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const nextNumber = (till: string, taken: string[]) => { const c = codeOf(till); return `${c}-${String(taken.reduce((m, n) => (n.startsWith(`${c}-`) ? Math.max(m, Number(n.slice(c.length + 1)) || 0) : m), 0) + 1).padStart(5, '0')}`; };

type Entry = Omit<JournalEntry, 'id'>;
/**
 * What closing a till puts in the books, as separate postings. Every sale goes
 * to the drawer first, then what was paid by card moves to the card machine's
 * account, where it waits for the payout. Afterwards the drawer's account
 * holds exactly what was left in it.
 */
export function closingPostings(shift: TillShift, sales: TillSale[], now = new Date().toISOString()): { key: string; entries: Entry[] }[] {
  const c = shift.closed!, out: { key: string; entries: Entry[] }[] = [], openDay = shift.day;
  const base = (day: string, memo: string) => ({ entryDate: day, reference: `${codeOf(shift.till)}-${day.replace(/-/g, '')}`, memo: `${shift.till}: ${memo}`, reconciled: false, createdAt: now });
  // An entry can't be below zero, so more refunds than sales turns it round.
  const move = (day: string, memo: string, dr: string, cr: string, amount: number, extra: Partial<Entry> = {}): Entry[] => { const p = pence(amount); return !p ? [] : [{ ...base(day, memo), debitAccount: p > 0 ? dr : cr, creditAccount: p > 0 ? cr : dr, amount: pounds(Math.abs(p)), ...extra }]; };
  const put = (key: string, entries: Entry[]) => { if (entries.length) out.push({ key, entries }); };
  // The drawer isn't a bank account, so its own movements never wait for a bank line.
  const inside = { reconciled: true, vatCode: 'outside_scope' as const, vatRate: 0 };

  const extra = pence(shift.float) - pence(shift.carried);
  if (extra > 0) put('float', move(openDay, 'cash put in to start', TILL_CASH, shift.from === 'own' ? OWN_MONEY : shift.from === 'before' ? OPENING : ACCOUNTS.bank, pounds(extra), shift.from === 'bank' ? { vatCode: 'outside_scope', vatRate: 0 } : inside));
  if (extra < 0) put('float', move(openDay, 'less in it than when it was last closed', TILL_DIFFERENCES, TILL_CASH, pounds(-extra), inside));

  for (const day of [...new Set(sales.map((s) => s.day))].sort()) {
    const r = report(sales.filter((s) => s.day === day));
    put(`sales:${day}`, r.vat.flatMap((v) => {
      const tax = { vatCode: v.code, vatRate: rateFor(v.code), grossAmount: Math.abs(v.gross), reconciled: true };
      return [...move(day, 'sales', TILL_CASH, ACCOUNTS.sales, pounds(pence(v.gross) - pence(v.vat)), tax), ...move(day, `${TaxWord()} in sales`, TILL_CASH, ACCOUNTS.outputVat, v.vat, tax)];
    }));
    put(`card:${day}`, move(day, `card takings, ${ukDate(day)}`, CARD_MACHINE, TILL_CASH, r.card, inside));
  }
  for (const m of shift.cash) {
    if (m.kind === 'spent') {
      const code = m.code ?? 'outside_scope', all = splitGross(m.amount, code), { net, vat } = bought(all.net, all.vat, code), tax = { reconciled: true, vatCode: code, vatRate: rateFor(code), grossAmount: m.amount };
      put(`cash:${m.id}`, onAccount([...move(m.day, `spent on ${m.note}`, code === 'outside_scope' ? ACCOUNTS.nonVatCosts : ACCOUNTS.purchases, TILL_CASH, net, tax), ...move(m.day, `${TaxWord()} on ${m.note}`, ACCOUNTS.inputVat, TILL_CASH, vat, tax)], m.account));
    }
    else put(`cash:${m.id}`, move(m.day, CASH_KINDS[m.kind].toLowerCase(), m.kind === 'to_bank' ? ACCOUNTS.bank : TILL_CASH, m.kind === 'to_bank' ? TILL_CASH : ACCOUNTS.bank, m.amount, { vatCode: 'outside_scope', vatRate: 0 }));
  }
  put('difference', move(c.day, pence(c.counted) < pence(c.expected) ? 'short when counted' : 'over when counted', TILL_DIFFERENCES, TILL_CASH, pounds(pence(c.expected) - pence(c.counted)), inside));
  put('banked', move(c.day, 'cash for the bank', ACCOUNTS.bank, TILL_CASH, c.banked, { vatCode: 'outside_scope', vatRate: 0 }));
  return out;
}

export function closeProblem(c: { counted: number; banked: number; expected: number; note: string }): string | null {
  if (!(c.counted >= 0 && c.counted <= 1_000_000)) return 'Count the cash in the drawer.';
  if (!(c.banked >= 0 && pence(c.banked) <= pence(c.counted))) return 'You can’t bank more than you counted.';
  if (pence(c.counted) !== pence(c.expected) && !c.note.trim()) return 'It doesn’t match. Count again, or say what happened if you know.';
  return null;
}

// ---------------------------------------------------------------- stock

/** Something to say about the stock, without stopping the sale: it's in the customer's hand. */
export function stockNote(i: Pick<InventoryItem, 'name' | 'onHand' | 'reserved'>, quantity: number): string | null {
  const on = Number(i.onHand) || 0;
  if (quantity > on) return `Biscuit CRM thinks there ${on === 1 ? 'is' : 'are'} ${Math.max(0, on)} ${i.name} in stock. Count ${on === 1 ? 'it' : 'them'} when you can.`;
  if (quantity > available(i)) return `${i.reserved} of the ${i.name} in stock ${Number(i.reserved) === 1 ? 'is' : 'are'} kept for customers’ orders.`;
  return null;
}

// ---------------------------------------------------------------- receipts

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LETTER: Record<string, string> = { standard: 'A', reduced: 'B', zero: 'Z', exempt: 'E', outside_scope: 'N' };
const time = (at: string) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
/** Above this a business customer needs a full VAT invoice, not a till receipt (VAT Notice 700, section 16.6). */
export const SIMPLE_LIMIT = 250;

function rows(s: TillSale) {
  const sign = s.refundOf ? -1 : 1;
  const list = s.lines.map((l) => ({ l, total: sign * lineTotal(l) }));
  // Sharing out a price can move a penny between returns, so the last line makes the refund add up.
  if (s.refundOf && list.length) list[list.length - 1].total = pounds(pence(list[list.length - 1].total) + pence(s.total) - list.reduce((t, r) => t + pence(r.total), 0));
  return list;
}
const PAID: Record<PaidBy, string> = { cash: 'Cash', card: 'Card' };

/** For a receipt printer or ordinary paper. With `to`, it's a full VAT invoice. */
export function receiptHtml(s: TillSale, company: Pick<CompanyDetails, 'name' | 'address' | 'phone' | 'vatNumber' | 'companyNumber'>, original?: TillSale, to?: string): string {
  const vat = chargesTax(company), number = here().taxNumber ?? 'Tax number', mark = (code: VatCode) => LETTER[code] ?? String.fromCharCode(65 + Math.max(0, s.vat.findIndex((x) => x.code === code))), cell = (a: string, b: string, big = '') => `<tr${big}><td>${a}</td><td>${b}</td></tr>`;
  const title = s.refundOf ? 'Refund' : to ? (ukTax() ? 'VAT invoice' : country() === 'AU' ? 'Tax invoice' : 'Invoice') : 'Receipt';
  const net = (code: VatCode, gross: number) => { const v = s.vat.find((x) => x.code === code)!; return pounds(pence(gross) - (pence(v.gross) ? Math.round((pence(v.vat) * pence(gross)) / pence(v.gross)) : 0)); };
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>${title} ${esc(s.number)}</title><style>@page{margin:4mm}body{font:12px/1.4 Arial,sans-serif;color:#000;width:${to ? '170mm' : '72mm'};max-width:100%;margin:0 auto}h1{font-size:15px;margin:0;text-align:center}p{margin:4px 0;text-align:center;white-space:pre-line}.to{text-align:left}table{width:100%;border-collapse:collapse;margin:6px 0;border-top:1px dashed #000}td{padding:2px 0;vertical-align:top}td:last-child{text-align:right;white-space:nowrap;padding-left:6px}.t td{font-size:15px;font-weight:bold}small{display:block}</style></head><body>
<h1>${esc(company.name)}</h1><p>${esc([company.address, company.phone].filter((x) => x?.trim()).join('\n'))}${company.vatNumber?.trim() ? `\n${number} ${esc(company.vatNumber)}` : ''}${company.companyNumber ? `\n${here().companyNumber} ${esc(company.companyNumber)}` : ''}</p>
<p><b>${title}</b> ${esc(s.number)}\n${esc(ukDate(s.day))} ${esc(time(s.at))}, ${esc(s.till)}${s.by ? `, ${esc(s.by)}` : ''}${original ? `\nFor ${esc(original.number)}, ${esc(ukDate(original.day))}` : ''}</p>${to ? `<p class="to"><b>To</b>\n${esc(to)}</p>` : ''}
<table>${rows(s).map(({ l, total }) => cell(`${esc(l.name)}${vat ? ` <span>${mark(l.code)}</span>` : ''}<small>${l.quantity} × ${gbp(l.each)}${l.usual != null && l.usual > l.each ? `, was ${gbp(l.usual)}` : ''}${l.batch ? `, ${esc(l.batch)}` : ''}${to ? `. Before ${taxWord()}: ${gbp(net(l.code, total))}` : ''}</small>`, gbp(total))).join('')}</table>
<table>${cell(s.refundOf ? 'Refunded' : 'Total', gbp(Math.abs(s.total)), ' class="t"')}${s.paid.map((p) => cell(PAID[p.how], gbp(Math.abs(p.how === 'cash' && s.given ? s.given : p.amount)))).join('')}${s.given ? cell('Change', gbp(changeOf(s))) : ''}</table>
${vat ? `<table>${s.vat.map((v) => cell(`${mark(v.code)}: ${esc(taxLabel(v.code))}<small>${gbp(v.gross)} with ${taxWord()}</small>`, `${TaxWord()} ${gbp(v.vat)}`)).join('')}${to ? cell(`Total before ${taxWord()}`, gbp(pounds(pence(s.total) - s.vat.reduce((t, v) => t + pence(v.vat), 0)))) : ''}</table>` : ''}
<p>${s.refundOf ? '' : 'Thank you'}</p></body></html>`;
}
export const changeOf = (s: Pick<TillSale, 'given' | 'paid'>) => (s.given == null ? 0 : pounds(pence(s.given) - pence(s.paid.find((p) => p.how === 'cash')?.amount)));

export function receiptEmail(s: TillSale, company: Pick<CompanyDetails, 'name' | 'address' | 'vatNumber'>, original?: TillSale): { subject: string; text: string } {
  const vat = chargesTax(company), what = s.refundOf ? 'refund' : 'receipt';
  return { subject: `Your ${what} from ${company.name}: ${s.number}`, text: [
    `${company.name}`, company.address, company.vatNumber?.trim() ? `${here().taxNumber ?? 'Tax number'} ${company.vatNumber}` : '', '',
    `${s.refundOf ? 'Refund' : 'Receipt'} ${s.number}, ${ukDate(s.day)}${original ? `, for ${original.number}` : ''}`, '',
    ...rows(s).map(({ l, total }) => `${l.quantity} × ${l.name}: ${gbp(total)}`), '',
    `${s.refundOf ? 'Refunded' : 'Total'}: ${gbp(Math.abs(s.total))} (${s.paid.map((p) => p.how).join(' and ')})`,
    ...(vat ? s.vat.filter((v) => rateFor(v.code)).map((v) => ukTax() ? `Includes ${gbp(v.vat)} VAT at ${rateFor(v.code)}%` : `Includes ${gbp(v.vat)}: ${taxLabel(v.code)}`) : []),
  ].filter((x) => x != null).join('\n').replace(/\n{3,}/g, '\n\n') };
}
