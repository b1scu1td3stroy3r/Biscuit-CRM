// packages/storage/src/till.ts
//
// Selling over the counter: prices, VAT, change, refunds and cashing up. Rules
// only; saving is in tillStore.ts.
//
// Prices here include VAT, because that's what a shopper pays. VAT is worked
// out on what each sale comes to at each rate, as HMRC's point of sale scheme
// does. Money taken waits in accounts of its own until it reaches the bank.

import type { InventoryItem, JournalEntry } from './db';
import { CARD_FEES } from './cardPayouts';
import { CompanyDetails, formatMoney, ukDate } from './invoicing';
import { priceFor, PriceRule } from './pricing';
import { ACCOUNTS, rateFor, splitGross, splitNet, VAT_CODES, VatCode } from './vat';
import { barcodeSvg } from './warehouse';

export const TILL_ACCOUNTS = {
  cash: '1230 Cash in the Till',
  toBank: '1235 Cash Waiting to Be Banked',
  card: '1215 Card Machine Takings',
  difference: '7960 Till Differences',
  own: '3000 Capital Introduced',
} as const;

export type Method = 'cash' | 'card';
export interface TillLine {
  id: string;
  /** Left out for something typed in by hand. */
  sku?: string;
  name: string;
  qty: number;
  /** The usual price each, with VAT. */
  usual: number;
  /** What's being charged each, before anything off. */
  each: number;
  /** The price rule that gave it. */
  why?: string;
  /** Percent off, given at the till. */
  off?: number;
  code: VatCode;
  /** One batch or serial number to a line. */
  batch?: string;
  expires?: string;
}
export interface SoldLine extends TillLine { total: number }
export interface VatPart { code: VatCode; gross: number; net: number; vat: number }
export interface Payment { method: Method; amount: number; /** Notes and coins handed over. */ given?: number }
export interface RefundLine { lineId: string; name: string; sku?: string; qty: number; total: number; code: VatCode; restock: boolean }

interface Base { id: string; number: string; sessionId: string; at: string; day: string; by?: string; total: number; vat: VatPart[]; payments: Payment[]; contactId?: number; customerName?: string; /** How many times how it was paid has been put right. */ fixes?: number; updatedAt: string }
export interface Sale extends Base { kind: 'sale'; lines: SoldLine[] }
export interface TillRefund extends Base { kind: 'refund'; refundOf: string; saleNumber: string; reason: string; lines: RefundLine[] }
export type Ticket = Sale | TillRefund;

export interface TillSession {
  id: string;
  till: string;
  /** Only the device that opened it can sell on it, so a sale can't arrive after the cash was counted. */
  device: string;
  day: string;
  openedAt: string;
  openedBy?: string;
  float: number;
  /** What was left in this till last time. */
  floatExpected?: number;
  closed?: { at: string; by?: string; counted: number; expected: number; left: number; /** Everything the card machine says it took. */ machine?: number; card: number; note?: string; /** Closed from another device. */ elsewhere?: boolean; tickets: number };
  updatedAt: string;
}
export interface TillCash {
  id: string;
  kind: 'in' | 'out' | 'cost' | 'banked';
  /** Banking isn't part of a till's day. */
  sessionId?: string;
  amount: number;
  what: string;
  from?: 'bank' | 'own';
  day: string;
  at: string;
  by?: string;
}

export const p = (n: unknown) => Math.round((Number(n) || 0) * 100);
const pounds = (pence: number) => pence / 100;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
export const tidyQty = (n: number) => Math.round(n * 1000) / 1000;

// ----------------------------------------------------------------- prices

type Priced = Pick<InventoryItem, 'sku' | 'category' | 'unitPrice' | 'shopPrice' | 'vatCode'>;
const known = (c: unknown): c is VatCode => VAT_CODES.some((v) => v.code === c);
/** A business that isn't registered never charges VAT, whatever an item says. With no rate chosen, the full one: undercharging VAT is the mistake that costs money. */
export const codeFor = (i: Pick<InventoryItem, 'vatCode'> | undefined, registered: boolean): VatCode => (!registered ? 'outside_scope' : known(i?.vatCode) && i.vatCode !== 'outside_scope' ? i.vatCode : 'standard');
/** The price on the shelf: its own if it has one, or the selling price with VAT added. Null if it isn't for sale. */
export function shelfPrice(i: Priced, registered: boolean): number | null {
  if (i.shopPrice! > 0) return i.shopPrice!;
  return i.unitPrice! > 0 ? splitNet(i.unitPrice!, codeFor(i, registered)).gross : null;
}
/** The price each for this many, by the price rules. Those are kept without VAT, so a set price has it added. */
export function tillPrice(i: Priced, qty: number, rules: PriceRule[], day: string, registered: boolean, contactId?: number): { usual: number; each: number; why?: string } | null {
  const usual = shelfPrice(i, registered);
  if (usual === null) return null;
  const code = codeFor(i, registered), withVat = rules.map((r) => ({ ...r, breaks: r.breaks.map((b) => (b.kind === 'price' ? { ...b, amount: splitNet(b.amount, code).gross } : b)) }));
  const best = priceFor({ sku: i.sku, category: i.category, usual, quantity: qty, contactId, day }, withVat);
  return { usual, each: best.each, ...(best.rule ? { why: best.rule.name } : {}) };
}

export const lineTotal = (l: Pick<TillLine, 'qty' | 'each' | 'off'>) => pounds(Math.round(l.qty * l.each * (1 - (l.off || 0) / 100) * 100 + 1e-7));
export const basketTotal = (lines: TillLine[]) => pounds(sum(lines.map((l) => p(lineTotal(l)))));
/** Everything off the shelf price, by rule or at the till. */
export const savedOn = (lines: TillLine[]) => pounds(Math.max(0, sum(lines.map((l) => Math.round(l.qty * l.usual * 100 + 1e-7) - p(lineTotal(l))))));

export function lineProblem(l: TillLine): string | null {
  if (!l.name.trim()) return 'Say what it is.';
  if (!(l.qty > 0) || !Number.isFinite(l.qty) || tidyQty(l.qty) !== l.qty) return `Check how many ${l.name}.`;
  if (!(l.each >= 0) || !Number.isFinite(l.each)) return `Check the price of ${l.name}.`;
  if (l.off !== undefined && !(l.off >= 0 && l.off <= 100)) return 'A percentage off goes from 0 to 100.';
  return known(l.code) ? null : `Choose the VAT rate for ${l.name}.`;
}

/** What's owed at each VAT rate, on the total at that rate. */
export function vatParts(lines: { code: VatCode; total: number }[]): VatPart[] {
  return VAT_CODES.map(({ code }) => ({ code, gross: sum(lines.filter((l) => l.code === code).map((l) => p(l.total))) })).filter((g) => g.gross > 0).map((g) => ({ code: g.code, ...splitGross(pounds(g.gross), g.code) }));
}

// --------------------------------------------------------------- payments

export const paidBy = (payments: Payment[], m: Method) => pounds(sum(payments.filter((x) => x.method === m).map((x) => p(x.amount))));
export const changeDue = (payments: Payment[]) => pounds(sum(payments.map((x) => (x.given === undefined ? 0 : p(x.given) - p(x.amount)))));
export function paymentProblem(payments: Payment[], total: number): string | null {
  if (payments.some((x) => (x.method !== 'cash' && x.method !== 'card') || !(x.amount > 0) || p(x.amount) / 100 !== x.amount)) return 'Check the amounts paid.';
  const out = p(total) - sum(payments.map((x) => p(x.amount)));
  if (out > 0) return `${formatMoney(pounds(out), 'GBP')} still to pay.`;
  if (out < 0) return `That’s ${formatMoney(pounds(-out), 'GBP')} too much.`;
  return payments.some((x) => x.given !== undefined && !(p(x.given) >= p(x.amount))) ? 'That isn’t enough cash.' : null;
}
/** Quick amounts to tap: the exact money, then the notes someone would hand over. */
export function likelyCash(due: number): number[] {
  const d = p(due), up = [500, 1000, 2000, 5000].map((n) => Math.ceil(d / n) * n);
  return d > 0 ? [...new Set([d, ...up])].sort((a, b) => a - b).slice(0, 5).map(pounds) : [];
}

// ---------------------------------------------------------------- refunds

const refundsOf = (saleId: string, all: Ticket[]) => all.filter((t): t is TillRefund => t.kind === 'refund' && t.refundOf === saleId);
export interface CanReturn { line: SoldLine; back: number; left: number }
export function canReturn(sale: Sale, all: Ticket[]): CanReturn[] {
  const done = refundsOf(sale.id, all).flatMap((r) => r.lines);
  return sale.lines.map((line) => { const back = tidyQty(sum(done.filter((d) => d.lineId === line.id).map((d) => d.qty))); return { line, back, left: Math.max(0, tidyQty(line.qty - back)) }; });
}
/**
 * What goes back for each thing, and its VAT. Both are worked out on everything
 * returned so far, less what's been given back already, so returning a sale a
 * bit at a time comes to exactly what was paid and not a penny more.
 */
export function refundFor(sale: Sale, all: Ticket[], want: { lineId: string; qty: number; restock: boolean }[]): { lines: RefundLine[]; total: number; vat: VatPart[] } {
  const before = refundsOf(sale.id, all).flatMap((r) => r.lines), can = canReturn(sale, all);
  const lines = want.filter((w) => w.qty > 0).map((w) => {
    const c = can.find((x) => x.line.id === w.lineId);
    if (!c) throw new Error('That wasn’t on this receipt.');
    if (tidyQty(w.qty) > c.left) throw new Error(c.left ? `Only ${c.left} ${c.line.name} can still come back.` : `${c.line.name} has already been refunded.`);
    const had = sum(before.filter((d) => d.lineId === w.lineId).map((d) => p(d.total)));
    const total = Math.round((p(c.line.total) * tidyQty(c.back + w.qty)) / c.line.qty) - had;
    return { lineId: w.lineId, name: c.line.name, sku: c.line.sku, qty: tidyQty(w.qty), total: pounds(Math.max(0, total)), code: c.line.code, restock: w.restock && !!c.line.sku };
  });
  if (new Set(lines.map((l) => l.lineId)).size !== lines.length) throw new Error('The same thing is there twice.');
  const vat = vatParts(lines).map((g) => {
    const had = sum(before.filter((d) => d.code === g.code).map((d) => p(d.total)));
    const v = p(splitGross(pounds(had + p(g.gross)), g.code).vat) - p(splitGross(pounds(had), g.code).vat);
    return { code: g.code, gross: g.gross, net: pounds(p(g.gross) - v), vat: pounds(v) };
  });
  return { lines, total: pounds(sum(lines.map((l) => p(l.total)))), vat };
}
/** How much can still go back to the card. More than was paid on it is how refund fraud works. */
export const cardLeft = (sale: Sale, all: Ticket[]) => Math.max(0, pounds(p(paidBy(sale.payments, 'card')) - sum(refundsOf(sale.id, all).map((r) => p(paidBy(r.payments, 'card'))))));
/** Two devices that couldn't see each other can both refund the same thing. */
export const refundedTooMuch = (sale: Sale, all: Ticket[]) => pounds(Math.max(0, sum(refundsOf(sale.id, all).map((r) => p(r.total))) - p(sale.total)));

// ------------------------------------------------------------- the ledger

type Entry = Omit<JournalEntry, 'id'>;
const accountOf = (m: Method) => (m === 'cash' ? TILL_ACCOUNTS.cash : TILL_ACCOUNTS.card);
export function ticketPostings(t: Ticket): Entry[] {
  const back = t.kind === 'refund', tenders = t.payments.map((x) => ({ account: accountOf(x.method), left: p(x.amount) }));
  const memo = back ? `Till refund on ${t.saleNumber}` : 'Till sale', out: Entry[] = [];
  for (const g of t.vat) for (const [account, amount] of [[ACCOUNTS.sales, g.net], [ACCOUNTS.outputVat, g.vat]] as [string, number][]) {
    let need = p(amount);
    for (const x of tenders) {
      const take = Math.min(need, x.left);
      if (take <= 0) continue;
      x.left -= take; need -= take;
      out.push({ entryDate: t.day, reference: t.number, memo, debitAccount: back ? account : x.account, creditAccount: back ? x.account : account, amount: pounds(take), reconciled: false, createdAt: t.at, vatCode: g.code, vatRate: rateFor(g.code), grossAmount: g.gross });
    }
  }
  return out;
}
/** Moves money between cash and card when a sale was rung up the wrong way. */
export function fixPostings(t: Ticket, to: Payment[], at: string): Entry[] {
  const more = (p(paidBy(to, 'cash')) - p(paidBy(t.payments, 'cash'))) * (t.kind === 'refund' ? -1 : 1);
  return more ? [{ entryDate: t.day, reference: t.number, memo: 'How it was paid, put right', debitAccount: more > 0 ? TILL_ACCOUNTS.cash : TILL_ACCOUNTS.card, creditAccount: more > 0 ? TILL_ACCOUNTS.card : TILL_ACCOUNTS.cash, amount: pounds(Math.abs(more)), reconciled: false, createdAt: at }] : [];
}
/** Money that's short is a cost, and money over takes it back off. Neither is a sale, so VAT isn't touched. */
export function differencePosting(d: { day: string; reference: string; memo: string; difference: number; at: string }): Entry[] {
  const x = p(d.difference);
  return x ? [{ entryDate: d.day, reference: d.reference, memo: `${d.memo}: ${x < 0 ? 'short' : 'over'}`, debitAccount: x < 0 ? TILL_ACCOUNTS.difference : TILL_ACCOUNTS.cash, creditAccount: x < 0 ? TILL_ACCOUNTS.cash : TILL_ACCOUNTS.difference, amount: pounds(Math.abs(x)), reconciled: false, createdAt: d.at, vatCode: 'outside_scope', vatRate: 0 }] : [];
}

// -------------------------------------------------------------- cashing up

export interface Day { sales: number; refunds: number; taken: number; cash: number; card: number; cashIn: number; cashOut: number; expected: number; off: number; vat: VatPart[]; tickets: number; cards: number }
export function dayFigures(s: Pick<TillSession, 'id' | 'float'>, tickets: Ticket[], cash: TillCash[]): Day {
  const mine = tickets.filter((t) => t.sessionId === s.id), sign = (t: Ticket) => (t.kind === 'refund' ? -1 : 1), moves = cash.filter((c) => c.sessionId === s.id);
  const by = (m: Method) => sum(mine.map((t) => sign(t) * p(paidBy(t.payments, m))));
  const total = (k: Ticket['kind']) => sum(mine.filter((t) => t.kind === k).map((t) => p(t.total)));
  const cashIn = sum(moves.filter((c) => c.kind === 'in').map((c) => p(c.amount))), cashOut = sum(moves.filter((c) => c.kind === 'out' || c.kind === 'cost').map((c) => p(c.amount)));
  const vat = VAT_CODES.map(({ code }) => { const all = mine.flatMap((t) => t.vat.filter((g) => g.code === code).map((g) => ({ g, s: sign(t) }))); const add = (k: 'gross' | 'net' | 'vat') => pounds(sum(all.map((x) => x.s * p(x.g[k])))); return { code, gross: add('gross'), net: add('net'), vat: add('vat'), any: all.length }; }).filter((g) => g.any).map(({ any: _, ...g }) => g);
  return { sales: pounds(total('sale')), refunds: pounds(total('refund')), taken: pounds(total('sale') - total('refund')), cash: pounds(by('cash')), card: pounds(by('card')), cashIn: pounds(cashIn), cashOut: pounds(cashOut), expected: pounds(p(s.float) + by('cash') + cashIn - cashOut),
    off: pounds(sum(mine.map((t) => (t.kind === 'sale' ? p(savedOn(t.lines.map((l) => ({ ...l, usual: l.each })))) : 0)))), vat, tickets: mine.length, cards: mine.filter((t) => paidBy(t.payments, 'card') > 0).length };
}
export const NOTES_AND_COINS = [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
export const countUp = (n: Record<string, number | undefined>) => pounds(sum(NOTES_AND_COINS.map((c) => p(c) * Math.max(0, Math.floor(n[c] || 0)))));
/** What this till was left with last time. */
export const leftIn = (till: string, sessions: TillSession[]) => sessions.filter((s) => s.closed && sameTill(s.till, till)).sort((a, b) => b.closed!.at.localeCompare(a.closed!.at))[0]?.closed!.left;
export const sameTill = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Sales that reached a till after it was closed from somewhere else. */
export const lateTickets = (s: TillSession, tickets: Ticket[]) => (s.closed ? Math.max(0, tickets.filter((t) => t.sessionId === s.id).length - s.closed.tickets) : 0);

/** Cash taken out to bank that hasn't been banked yet. */
export function cashWaiting(sessions: TillSession[], cash: TillCash[]): number {
  return pounds(sum(sessions.map((s) => (s.closed ? p(s.closed.counted) - p(s.closed.left) : 0))) + sum(cash.map((c) => (c.kind === 'out' ? p(c.amount) : c.kind === 'banked' ? -p(c.amount) : 0))));
}

// ---------------------------------------------------- the card machine's payouts

export interface CardDay { id: string; day: string; till: string; amount: number; payments: number }
export const coverOf = (sessionId: string) => `till:${sessionId}`;
/** Closed days whose card money no payout has covered. */
export function cardDays(sessions: TillSession[], tickets: Ticket[], covered: Set<string>): CardDay[] {
  return sessions.filter((s) => s.closed && !covered.has(coverOf(s.id))).map((s) => { const d = dayFigures(s, tickets, []); return { id: s.id, day: s.day, till: s.till, amount: d.card, payments: d.cards }; })
    .filter((d) => p(d.amount) !== 0).sort((a, b) => a.day.localeCompare(b.day) || a.till.localeCompare(b.till));
}
export const cardFee = (picked: CardDay[], paidIn: number) => pounds(sum(picked.map((d) => p(d.amount))) - p(paidIn));
/** 5% and 50p a payment covers the dearest machines. Anything more, and the wrong days are ticked. */
export const feeFits = (picked: CardDay[], paidIn: number) => { const fee = p(cardFee(picked, paidIn)), total = sum(picked.map((d) => p(d.amount))); return picked.length > 0 && fee >= 0 && fee <= total * 0.05 + sum(picked.map((d) => d.payments)) * 50; };
/** The run of days a payout most likely covers. */
export function likelyDays(day: string, paidIn: number, waiting: CardDay[]): CardDay[] | null {
  const before = waiting.filter((d) => d.day <= day);
  for (let from = 0; from < before.length; from++) for (let to = from + 1; to <= before.length; to++) if (feeFits(before.slice(from, to), paidIn)) return before.slice(from, to);
  return null;
}
export { CARD_FEES };

// --------------------------------------------------------------- receipts

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const gbp = (n: number) => formatMoney(n, 'GBP');
const lines2 = (s?: string) => esc(s).replace(/\r?\n/g, '<br>');
const rateName = (c: VatCode) => (c === 'exempt' ? 'Exempt' : c === 'outside_scope' || c === 'overseas' ? 'No VAT' : `${rateFor(c)}%`);
/** The most a short VAT receipt can be for. HMRC, VAT Notice 700, 16.6. */
export const SHORT_RECEIPT = 250;
/** Why the ordinary receipt isn't enough to claim VAT back with, if it isn't. */
export function needsFull(t: Ticket, company: Pick<CompanyDetails, 'vatNumber'>): string | null {
  if (!company.vatNumber?.trim() || t.kind === 'refund') return null;
  if (t.total > SHORT_RECEIPT) return `Over ${gbp(SHORT_RECEIPT)}, so a business customer needs a full VAT invoice.`;
  return t.vat.some((g) => g.code === 'exempt') ? 'Something here is exempt from VAT, so a business customer needs a full VAT invoice.' : null;
}
/** Each line's price before VAT, sharing out the total at each rate so the lines always add up to it. */
export function netLines(t: Sale): number[] {
  const run = new Map<VatCode, number>();
  return t.lines.map((l) => { const was = run.get(l.code) ?? 0, now = was + p(l.total); run.set(l.code, now); return pounds(p(splitGross(pounds(now), l.code).net) - p(splitGross(pounds(was), l.code).net)); });
}
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const PAID: Record<Method, string> = { cash: 'Cash', card: 'Card' };

export function receiptHtml(t: Ticket, company: CompanyDetails, full?: { name: string; address: string }): string {
  const vat = !!company.vatNumber?.trim(), back = t.kind === 'refund', change = changeDue(t.payments);
  const head = `<p class="c"><b>${esc(company.name || 'Your business')}</b><br>${lines2(company.address)}${company.phone ? `<br>${esc(company.phone)}` : ''}${vat ? `<br>VAT number ${esc(company.vatNumber)}` : ''}${company.companyNumber ? `<br>Company number ${esc(company.companyNumber)}` : ''}</p>`;
  const when = `${ukDate(t.day)}, ${timeOf(t.at)}`;
  const rates = vat ? `<table class="s"><tr><th>VAT rate</th><th class="n">Before VAT</th><th class="n">VAT</th><th class="n">With VAT</th></tr>${t.vat.map((g) => `<tr><td>${rateName(g.code)}</td><td class="n">${gbp(g.net)}</td><td class="n">${gbp(g.vat)}</td><td class="n">${gbp(g.gross)}</td></tr>`).join('')}</table>` : '';
  const paid = `${t.payments.map((x) => `<tr><td>${back ? 'Back in ' : ''}${back ? PAID[x.method].toLowerCase() : PAID[x.method]}</td><td class="n">${gbp(x.given ?? x.amount)}</td></tr>`).join('')}${change ? `<tr><td>Change</td><td class="n">${gbp(change)}</td></tr>` : ''}`;
  if (full && t.kind === 'sale') {
    const nets = netLines(t), sumVat = pounds(sum(t.vat.map((g) => p(g.vat))));
    return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>VAT invoice ${esc(t.number)}</title><style>body{font:14px system-ui;padding:32px;color:#111}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}.n{text-align:right}</style></head><body><h1>VAT invoice ${esc(t.number)}</h1><p><b>${esc(company.name)}</b><br>${lines2(company.address)}<br>VAT number ${esc(company.vatNumber)}${company.companyNumber ? `<br>Company number ${esc(company.companyNumber)}` : ''}</p><p>To: <b>${esc(full.name)}</b><br>${lines2(full.address)}</p><p>Date and time of supply: ${when}</p>
<table><tr><th>What</th><th class="n">How many</th><th class="n">Each, before VAT</th><th class="n">VAT rate</th><th class="n">Before VAT</th></tr>${t.lines.map((l, i) => `<tr><td>${esc(l.name)}${l.off ? ` (${l.off}% off)` : ''}</td><td class="n">${l.qty}</td><td class="n">${gbp(Math.round((nets[i] / l.qty) * 100) / 100)}</td><td class="n">${rateName(l.code)}</td><td class="n">${gbp(nets[i])}</td></tr>`).join('')}</table>${rates}
<p class="n">VAT ${gbp(sumVat)}<br><b>Total ${gbp(t.total)}</b><br>Paid</p></body></html>`;
  }
  const items = t.kind === 'sale'
    ? t.lines.map((l) => `<tr><td>${esc(l.name)}${l.qty !== 1 ? `<br><small>${l.qty} × ${gbp(l.each)}</small>` : ''}${l.off ? `<br><small>${l.off}% off</small>` : ''}${l.batch ? `<br><small>${esc(l.batch)}</small>` : ''}</td><td class="n">${gbp(l.total)}</td></tr>`)
    : t.lines.map((l) => `<tr><td>${esc(l.name)}${l.qty !== 1 ? `<br><small>${l.qty} returned</small>` : ''}</td><td class="n">−${gbp(l.total)}</td></tr>`);
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${back ? 'Refund' : 'Receipt'} ${esc(t.number)}</title><style>@page{size:80mm auto;margin:3mm}body{font:12px system-ui;width:72mm;margin:0 auto;color:#000}table{width:100%;border-collapse:collapse;margin:6px 0}td,th{padding:2px 0;text-align:left;vertical-align:top}.n{text-align:right;white-space:nowrap}.c{text-align:center}.s{font-size:10px}.t td{border-top:1px solid #000;font-weight:700;font-size:15px}svg{max-width:100%}</style></head><body>${head}<p class="c">${back ? '<b>REFUND</b><br>' : ''}${esc(t.number)}<br>${when}${back ? `<br>For ${esc((t as TillRefund).saleNumber)}` : ''}</p><table>${items.join('')}<tr class="t"><td>${back ? 'Refunded' : 'Total'}</td><td class="n">${gbp(t.total)}</td></tr>${paid}</table>${rates}${back ? '' : `<div class="c">${barcodeSvg(t.number)}</div>`}</body></html>`;
}

export function receiptEmail(t: Ticket, company: CompanyDetails): { subject: string; text: string } {
  const us = company.name.trim() || 'us', back = t.kind === 'refund', vat = !!company.vatNumber?.trim();
  return { subject: `${back ? 'Refund' : 'Your receipt'} ${t.number} from ${us}`, text: [
    `${back ? 'Refund' : 'Receipt'} ${t.number}`, `${ukDate(t.day)}, ${timeOf(t.at)}`, ...(back ? [`For ${(t as TillRefund).saleNumber}`] : []), '',
    ...t.lines.map((l) => `${l.qty} × ${l.name}: ${gbp(l.total)}`), '', `${back ? 'Refunded' : 'Total'}: ${gbp(t.total)}`,
    ...t.payments.map((x) => `${back ? 'Back in ' + PAID[x.method].toLowerCase() : 'Paid by ' + PAID[x.method].toLowerCase()}: ${gbp(x.amount)}`),
    ...(vat ? ['', ...t.vat.map((g) => `${rateName(g.code)}${rateFor(g.code) ? ' VAT' : ''}: ${gbp(g.gross)}, including ${gbp(g.vat)} VAT`)] : []),
    '', company.name, ...(company.address ? [company.address] : []), ...(vat ? [`VAT number ${company.vatNumber}`] : []),
  ].join('\n') };
}

/** The sheet for the end of the day. */
export function dayHtml(s: TillSession, d: Day, company: Pick<CompanyDetails, 'name'>): string {
  const c = s.closed, row = (l: string, v: number) => `<tr><td>${esc(l)}</td><td class="n">${gbp(v)}</td></tr>`;
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(s.till)} ${s.day}</title><style>@page{size:80mm auto;margin:3mm}body{font:12px system-ui;width:72mm;margin:0 auto;color:#000}table{width:100%;border-collapse:collapse;margin:6px 0}.n{text-align:right}h1{font-size:15px;margin:0}h2{font-size:12px;margin:8px 0 0}</style></head><body><h1>${esc(company.name || '')}</h1><p>${esc(s.till)}, ${ukDate(s.day)}<br>Opened ${timeOf(s.openedAt)}${s.openedBy ? ` by ${esc(s.openedBy)}` : ''}${c ? `<br>Closed ${timeOf(c.at)}${c.by ? ` by ${esc(c.by)}` : ''}` : ''}</p>
<table>${row('Sales', d.sales)}${row('Refunds', -d.refunds)}${row('Taken', d.taken)}${row('By card', d.card)}${row('In cash', d.cash)}</table><h2>VAT</h2><table>${d.vat.map((g) => `<tr><td>${rateName(g.code)}</td><td class="n">${gbp(g.gross)}</td><td class="n">VAT ${gbp(g.vat)}</td></tr>`).join('')}</table>
<h2>Cash</h2><table>${row('To start', s.float)}${row('Put in', d.cashIn)}${row('Taken out', -d.cashOut)}${row('Should be there', c?.expected ?? d.expected)}${c ? row('Counted', c.counted) + row('Difference', pounds(p(c.counted) - p(c.expected))) + row('Left in the till', c.left) + row('To bank', pounds(p(c.counted) - p(c.left))) : ''}</table>${c?.machine !== undefined ? `<h2>Card machine</h2><table>${row('The machine says', c.machine)}${row('Difference', pounds(p(c.machine) - p(c.card)))}</table>` : ''}${c?.note ? `<p>${esc(c.note)}</p>` : ''}</body></html>`;
}
