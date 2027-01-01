// packages/storage/src/vat.ts
//
// UK VAT for the ledger: splitting gross amounts, posting journal entries, and
// the 9-box return. One calculation, used by every screen that shows VAT.
//
// Two VAT accounting bases are supported, and each event posts to the ledger once:
//   - Invoice basis (HMRC's standard): VAT is posted when a sales or supplier
//     invoice is issued or received. The bank payment that follows only clears
//     the customer's or supplier's balance, with no VAT.
//   - Cash basis (the cash accounting scheme): VAT is posted when the bank line
//     is reconciled, i.e. when money actually moves.
// Money is handled in whole pence to avoid floating-point drift.

import { inUK, taxWord } from './country';
import type { JournalEntry } from './db';
import { toIsoDate } from './dates';
import { ukTax } from './homeCurrency';
import { codeForBought, liveRates, onRates, OwnCode, ownLabel, ownTax, splitTax, taxBack, taxInGross, taxOnNet, taxRates } from './taxRates';

/** The UK's, or one of a business's own from outside it (taxRates.ts). */
export type VatCode = 'standard' | 'reduced' | 'zero' | 'exempt' | 'overseas' | 'outside_scope' | OwnCode;
export type VatBasis = 'invoice' | 'cash';

const UK_VAT_CODES: { code: VatCode; label: string; rate: number }[] = [
  { code: 'standard', label: 'Standard 20%', rate: 20 },
  { code: 'reduced', label: 'Reduced 5%', rate: 5 },
  { code: 'zero', label: 'Zero-rated 0%', rate: 0 },
  { code: 'exempt', label: 'Exempt', rate: 0 },
  // No UK VAT, but HMRC counts these in box 6 (VAT Notice 700/12, 3.7).
  { code: 'overseas', label: 'Service supplied outside the UK', rate: 0 },
  // Not a supply at all: wages, grants, dividends, insurance payouts.
  { code: 'outside_scope', label: 'Outside the scope of VAT', rate: 0 },
];

/** Outside the UK there are no rates to choose, only whether it's trade at all. "exempt" books it as a normal sale or cost, with no tax. */
const NO_TAX_CODES: typeof UK_VAT_CODES = [{ code: 'exempt', label: 'No tax', rate: 0 }, { code: 'outside_scope', label: 'Not a sale or purchase, such as wages or a grant', rate: 0 }];
const own = (code: OwnCode) => ({ code, label: ownLabel(ownTax(code)!), rate: ownTax(code)!.rate });
const codesNow = () => (ukTax() ? UK_VAT_CODES : [...liveRates().map(own), ...NO_TAX_CODES]);
/** What a sale can be. Follows the business's own rates as they change. */
export let VAT_CODES = codesNow();
/** In words, wherever it came from. */
export const taxLabel = (code: string | undefined): string => { const t = ownTax(code); return t ? ownLabel(t) : [...VAT_CODES, ...UK_VAT_CODES].find((c) => c.code === code)?.label ?? String(code ?? ''); };
/** What to offer for a line that has this one already, even if it isn't used any more. Left out, the box would show another rate and charge this one. */
export const codesFor = (code: string | undefined, all = VAT_CODES): typeof UK_VAT_CODES => (!code || all.some((c) => c.code === code) ? all : [...all, { code: code as VatCode, label: `${taxLabel(code)} (not used now)`, rate: rateFor(code as VatCode) }]);
/** What a sale starts on. */
export const usualCode = (): VatCode => (ukTax() ? 'standard' : taxRates().usual ?? 'exempt');
const canClaim = (code: string) => !!ownTax(code)?.parts.some((p) => p.back);
/** What something bought starts on: only a rate some of can be claimed back. */
export const usualBuy = (): VatCode => (ukTax() ? 'standard' : canClaim(usualCode()) ? usualCode() : 'exempt');
/** Whether tax goes on sales: with a VAT number in the UK, and with a rate anywhere else. */
export const chargesTax = (company?: { vatNumber?: string }): boolean => (ukTax() ? !!company?.vatNumber?.trim() : liveRates().length > 0);

/** What a cost can be. Services bought from abroad need the reverse charge, which Biscuit doesn't do. */
const buyingNow = () => (ukTax() ? VAT_CODES.filter((c) => c.code !== 'overseas') : VAT_CODES.filter((c) => !ownTax(c.code) || canClaim(c.code)).map((c) => (c.code === 'exempt' ? { ...c, label: 'No tax to claim back' } : c)));
export let PURCHASE_VAT_CODES = buyingNow();
onRates(() => { VAT_CODES = codesNow(); PURCHASE_VAT_CODES = buyingNow(); });

/** A business's own rate says what it is. The UK's count for nothing outside it, so no screen can work out UK VAT for a company that isn't here. */
export const rateFor = (code: VatCode): number => ownTax(code)?.rate ?? (!ukTax() ? 0 : UK_VAT_CODES.find((c) => c.code === code)?.rate ?? 0);

export const ACCOUNTS = {
  debtors: '1100 Trade Debtors',
  bank: '1200 Bank Current Account',
  creditors: '2100 Trade Creditors',
  outputVat: '2200 VAT on Sales (Output)',
  inputVat: '2201 VAT on Purchases (Input)',
  sales: '4000 Sales Revenue',
  otherIncome: '4900 Other Income (outside the scope of VAT)',
  purchases: '5000 Cost of Sales / Expense',
  nonVatCosts: '8000 Costs outside the scope of VAT',
} as const;

/** An account's name for the screen. Ones with VAT in them are kept under that name everywhere, and say GST or tax where that's the word. */
export const sayAccount = (account: string): string => (inUK() ? account : account.replace(/\bVAT\b/, taxWord() === 'GST' ? 'GST' : 'tax'));
/** The numeric account code at the start of an account name, e.g. "2200 VAT..." -> "2200". */
export function accountCode(account: string | undefined): string {
  return /^\s*(\d{3,5})/.exec(account ?? '')?.[1] ?? '';
}

const toPence = (pounds: number) => Math.round(pounds * 100);
const toPounds = (pence: number) => pence / 100;

/**
 * Split a VAT-inclusive amount into net and VAT, rounded to the nearest penny.
 * At 20% the VAT is 1/6 of the gross; at 5% it is 1/21.
 */
export function splitGross(gross: number, code: VatCode): { gross: number; net: number; vat: number } {
  const g = toPence(gross), t = ownTax(code);
  const rate = rateFor(code);
  const vat = t ? taxInGross(g, t) : rate ? Math.round((g * rate) / (100 + rate)) : 0;
  return { gross: toPounds(g), net: toPounds(g - vat), vat: toPounds(vat) };
}

/** Add VAT to a net amount, rounded to the nearest penny. */
export function splitNet(net: number, code: VatCode): { gross: number; net: number; vat: number } {
  const n = toPence(net), t = ownTax(code);
  const vat = t ? taxOnNet(n, t) : Math.round((n * rateFor(code)) / 100);
  return { gross: toPounds(n + vat), net: toPounds(n), vat: toPounds(vat) };
}

/** The rate that makes the tax typed in from a bill or receipt. Only the label: what's claimed goes by what was typed. */
export const buyCode = (net: number, vat: number): VatCode => (!ukTax() ? codeForBought(net, vat) : vat === 0 ? 'zero' : Math.abs(vat - splitNet(net, 'reduced').vat) < 0.05 ? 'reduced' : 'standard');

interface DocPosting {
  date: string;
  reference: string;
  memo: string;
  net: number;
  code: VatCode;
  createdAt?: string;
}

/** The taxes in a rate by name, for an invoice: "GST 5%" and "PST 7%". One in the UK. */
export function taxesIn(net: number, vat: number, code: VatCode): { label: string; amount: number }[] {
  const t = ownTax(code);
  if (!t) return rateFor(code) > 0 ? [{ label: `VAT at ${rateFor(code)}%`, amount: vat }] : [];
  return splitTax(toPence(net), toPence(vat), t).map((x, i) => ({ label: `${t.parts[i].name} ${t.parts[i].pct}%`, amount: toPounds(x) }));
}

/** Every tax on a sale, each named once, for under its total. */
export function taxLines(groups: { code: VatCode; net: number; vat: number }[]): [string, number][] {
  const by = new Map<string, number>();
  for (const g of groups) for (const x of taxesIn(g.net, g.vat, g.code)) by.set(x.label, (by.get(x.label) ?? 0) + toPence(x.amount));
  return [...by].map(([label, p]) => [label, toPounds(p)]);
}

/** What something bought really cost, and the tax on it that can be claimed back. In the UK that's all of it. */
export function bought(net: number, vat: number, code: VatCode): { net: number; vat: number } {
  const t = ownTax(code);
  if (!t) return { net, vat };
  const back = taxBack(toPence(net), toPence(vat), t);
  return { net: toPounds(toPence(net) + toPence(vat) - back), vat: toPounds(back) };
}

/** Tax someone typed in without saying which rate it was is part of the price, outside the UK. */
const taxIn = (net: number, vat: number, code: VatCode) => (ukTax() || ownTax(code) ? { net, vat } : { net: toPounds(toPence(net) + toPence(vat)), vat: 0 });

function docEntries(d: DocPosting & { gross?: number }, lines: { dr: string; cr: string; amount: number }[]): JournalEntry[] {
  const gross = d.gross ?? splitNet(d.net, d.code).gross;
  const base = {
    entryDate: d.date,
    reference: d.reference,
    memo: d.memo,
    reconciled: false,
    createdAt: d.createdAt ?? new Date().toISOString(),
    vatCode: d.code,
    vatRate: rateFor(d.code),
    grossAmount: gross,
  };
  return lines.filter((l) => l.amount > 0).map((l) => ({ ...base, debitAccount: l.dr, creditAccount: l.cr, amount: l.amount }));
}

// Anything invoiced is a sale, whatever its VAT code: a business that isn't VAT
// registered puts every line outside the scope, and that's still its turnover.
// The code on the entry keeps it out of the VAT return.

/** Invoice basis: a sales invoice issued. The customer owes the gross; sales and output VAT are recognised now. */
export function postingsForSalesInvoice(d: DocPosting): JournalEntry[] {
  const { net, vat } = splitNet(d.net, d.code);
  return docEntries(d, [
    { dr: ACCOUNTS.debtors, cr: ACCOUNTS.sales, amount: net },
    { dr: ACCOUNTS.debtors, cr: ACCOUNTS.outputVat, amount: vat },
  ]);
}

/** A sale where the VAT is already known, such as a share of an invoice or one in another currency. */
export function postingsForSale(given: DocPosting & { vat: number }): JournalEntry[] {
  const d = { ...given, ...taxIn(given.net, given.vat, given.code) };
  return docEntries({ ...d, gross: toPounds(toPence(d.net) + toPence(d.vat)) }, [
    { dr: ACCOUNTS.debtors, cr: ACCOUNTS.sales, amount: d.net },
    { dr: ACCOUNTS.debtors, cr: ACCOUNTS.outputVat, amount: d.vat },
  ]);
}

/** Invoice basis: a sales credit note. Reverses part of a sale, including its VAT. */
export function postingsForCreditNote(d: DocPosting & { vat?: number }): JournalEntry[] {
  const { net, vat } = taxIn(splitNet(d.net, d.code).net, d.vat ?? splitNet(d.net, d.code).vat, d.code);
  return docEntries({ ...d, gross: toPounds(toPence(net) + toPence(vat)) }, [
    { dr: ACCOUNTS.sales, cr: ACCOUNTS.debtors, amount: net },
    { dr: ACCOUNTS.outputVat, cr: ACCOUNTS.debtors, amount: vat },
  ]);
}

/** Invoice basis: a supplier invoice received. We owe the gross; the cost and input VAT are recognised now. */
export function postingsForPurchaseInvoice(d: DocPosting & { vat?: number }): JournalEntry[] {
  // Reclaim the VAT the supplier actually charged when it's known, not what the rate implies.
  const paid = taxIn(splitNet(d.net, d.code).net, d.vat ?? splitNet(d.net, d.code).vat, d.code), { net, vat } = bought(paid.net, paid.vat, d.code);
  const cost = d.code === 'outside_scope' ? ACCOUNTS.nonVatCosts : ACCOUNTS.purchases;
  return docEntries({ ...d, gross: toPounds(toPence(net) + toPence(vat)) }, [
    { dr: cost, cr: ACCOUNTS.creditors, amount: net },
    { dr: ACCOUNTS.inputVat, cr: ACCOUNTS.creditors, amount: vat },
  ]);
}

/**
 * Invoice basis: a bank line that pays an invoice already in the ledger. Only
 * clears the balance; the VAT was counted when the invoice was posted.
 */
export function postingsForSettlement(
  tx: { date: string; description: string; amount: number; type: 'DEBIT' | 'CREDIT' },
  reference: string,
  createdAt: string = new Date().toISOString()
): JournalEntry[] {
  const amount = toPounds(toPence(Math.abs(tx.amount)));
  const base = { entryDate: tx.date, reference, memo: tx.description, reconciled: true, createdAt, amount };
  return [
    tx.type === 'CREDIT'
      ? { ...base, debitAccount: ACCOUNTS.bank, creditAccount: ACCOUNTS.debtors }
      : { ...base, debitAccount: ACCOUNTS.creditors, creditAccount: ACCOUNTS.bank },
  ];
}

/**
 * The basis to use when none has been chosen: invoice basis (HMRC's default)
 * for a new ledger, cash basis if the ledger already holds cash-basis entries.
 * Money recorded from a bank line says nothing about the scheme: a business on
 * either one does that when there's no invoice to match it to.
 */
export function defaultVatBasis(entries: Partial<JournalEntry>[]): VatBasis {
  if (!ukTax()) return 'invoice'; // cash accounting is a UK scheme here
  const cashBasis = entries.some((e) => !e.source?.startsWith('bank:') && !e.undoes && e.reconciled && e.vatCode && accountCode(e.debitAccount) === '1200' && accountCode(e.creditAccount).startsWith('4'));
  return cashBasis ? 'cash' : 'invoice';
}

/**
 * Journal entries for one reconciled bank line. A receipt is a sale and a
 * payment is a purchase; the VAT part goes to the VAT accounts.
 */
export function postingsForBankLine(
  tx: { date: string; description: string; amount: number; type: 'DEBIT' | 'CREDIT' },
  code: VatCode,
  reference: string,
  createdAt: string = new Date().toISOString()
): JournalEntry[] {
  const split = splitGross(Math.abs(tx.amount), code), { gross } = split, { net, vat } = tx.type === 'CREDIT' ? split : bought(split.net, split.vat, code);
  const rate = rateFor(code);
  const base = { entryDate: tx.date, reference, memo: tx.description, reconciled: true, createdAt, vatCode: code, vatRate: rate, grossAmount: gross };
  const sale = tx.type === 'CREDIT';
  const outside = code === 'outside_scope';
  const entries: JournalEntry[] = [
    sale
      ? { ...base, debitAccount: ACCOUNTS.bank, creditAccount: outside ? ACCOUNTS.otherIncome : ACCOUNTS.sales, amount: net }
      : { ...base, debitAccount: outside ? ACCOUNTS.nonVatCosts : ACCOUNTS.purchases, creditAccount: ACCOUNTS.bank, amount: net },
  ];
  if (vat > 0) {
    entries.push(
      sale
        ? { ...base, debitAccount: ACCOUNTS.bank, creditAccount: ACCOUNTS.outputVat, amount: vat }
        : { ...base, debitAccount: ACCOUNTS.inputVat, creditAccount: ACCOUNTS.bank, amount: vat }
    );
  }
  return entries;
}

export interface VatReturn {
  box1: number; // VAT due on sales
  box2: number; // VAT due on acquisitions (Northern Ireland goods from the EU only)
  box3: number; // box1 + box2
  box4: number; // VAT reclaimed on purchases
  box5: number; // net VAT: |box3 - box4|
  box6: number; // sales excluding VAT, whole pounds
  box7: number; // purchases excluding VAT, whole pounds
  box8: number; // goods supplied to the EU (NI only), whole pounds
  box9: number; // goods acquired from the EU (NI only), whole pounds
  payable: boolean; // true if box3 >= box4 (owed to HMRC)
  entriesUsed: number;
  /** Ledger entries that touch sales or purchases but have no VAT code, e.g. posted before VAT splitting existed. */
  unclassified: number;
  warnings: string[];
}

export interface VatQuarter { id: string; label: string; from: string; to: string }
const QUARTERS = [['January to March', '01-01', '03-31'], ['April to June', '04-01', '06-30'], ['July to September', '07-01', '09-30'], ['October to December', '10-01', '12-31']] as const;
/**
 * The calendar quarters to choose from, newest first: from the one `today` is in
 * back to the oldest entry, and always the four before it. In January, the
 * quarter being filed is last year's. Ten years at most, in case a date is wrong.
 */
export function vatQuarters(entries: Partial<JournalEntry>[], today: string): VatQuarter[] {
  const place = (day: string) => Number(day.slice(0, 4)) * 4 + Math.floor((Number(day.slice(5, 7)) - 1) / 3), now = place(today);
  const oldest = entries.reduce((min, e) => { const day = toIsoDate(e.entryDate); return day ? Math.min(min, place(day)) : min; }, now - 4);
  return Array.from({ length: Math.min(now - oldest, 39) + 1 }, (_, back) => {
    const n = now - back, year = Math.floor(n / 4), [months, from, to] = QUARTERS[n % 4];
    return { id: `${year}-Q${(n % 4) + 1}`, label: `${months} ${year}`, from: `${year}-${from}`, to: `${year}-${to}` };
  });
}

const inPeriod = (date: string | undefined, from?: string, to?: string) =>
  !!date && (!from || date >= from) && (!to || date <= to);

/**
 * The 9-box return from ledger entries in a period (dates as YYYY-MM-DD, inclusive).
 * Boxes 1 to 5 are in pounds and pence; boxes 6 to 9 are whole pounds, as HMRC requires.
 */
export function computeVatReturn(entries: Partial<JournalEntry>[], period: { from?: string; to?: string } = {}): VatReturn {
  let box1 = 0, box4 = 0, box6 = 0, box7 = 0, used = 0, unclassified = 0, undated = 0;
  for (const e of entries) {
    // Bank lines saved by older versions can hold the bank's own date format, e.g. 23/12/2026.
    const entryDate = toIsoDate(e.entryDate);
    if (!entryDate && (e.debitAccount || e.creditAccount)) undated++;
    if ((period.from || period.to) && !inPeriod(entryDate, period.from, period.to)) continue;
    const amount = toPence(Number(e.amount) || 0);
    const cr = accountCode(e.creditAccount);
    const dr = accountCode(e.debitAccount);
    const isSale = cr.startsWith('4');
    const isPurchase = /^[5-8]/.test(dr);
    if ((isSale || isPurchase) && !e.vatCode) unclassified++;

    // Credits and debits net off, so credit notes and refunds reduce the boxes.
    const isSaleReversal = dr.startsWith('4');
    const isPurchaseReversal = /^[5-8]/.test(cr);
    const inScope = e.vatCode !== 'outside_scope';
    let counted = false;
    if (cr === '2200') { box1 += amount; counted = true; }
    if (dr === '2200') { box1 -= amount; counted = true; }
    if (dr === '2201') { box4 += amount; counted = true; }
    if (cr === '2201') { box4 -= amount; counted = true; }
    // Reverse charge on services from abroad. Cancelling it swaps the two sides.
    if (e.box6 && (cr === '2200' || dr === '2200')) box6 += (cr === '2200' ? 1 : -1) * toPence(Number(e.box6) || 0);
    if (isSale && inScope) { box6 += amount; counted = true; }
    if (isSaleReversal && inScope) { box6 -= amount; counted = true; }
    if (isPurchase && inScope) { box7 += amount; counted = true; }
    if (isPurchaseReversal && inScope) { box7 -= amount; counted = true; }
    if ((isSaleReversal || isPurchaseReversal) && !e.vatCode) unclassified++;
    if (counted) used++;
  }
  const box3 = box1;
  const warnings: string[] = [];
  if (unclassified) {
    warnings.push(`${unclassified} ledger ${unclassified === 1 ? 'entry has' : 'entries have'} no VAT code, so ${unclassified === 1 ? 'its' : 'their'} VAT may be missing. Check them before filing.`);
  }
  if (undated) warnings.push(`${undated} ledger ${undated === 1 ? 'entry has' : 'entries have'} a date Biscuit CRM can't read, so ${undated === 1 ? 'it is' : 'they are'} left out. Check ${undated === 1 ? 'it' : 'them'} before filing.`);
  return {
    box1: toPounds(box1),
    box2: 0,
    box3: toPounds(box3),
    box4: toPounds(box4),
    box5: toPounds(Math.abs(box3 - box4)),
    box6: Math.round(box6 / 100),
    box7: Math.round(box7 / 100),
    box8: 0,
    box9: 0,
    payable: box3 >= box4,
    entriesUsed: used,
    unclassified,
    warnings,
  };
}

/** With VAT, worked out on each rate's total as the invoice does. The customer portal uses this too. */
export function orderTotals(lines: { quantity: number; unitPrice: number; vatCode: VatCode }[]): { net: number; total: number } {
  const by = new Map<VatCode, number>();
  for (const l of lines) by.set(l.vatCode, (by.get(l.vatCode) || 0) + Math.round(l.quantity * l.unitPrice * 100) / 100);
  const all = [...by].map(([code, net]) => splitNet(net, code)), add = (k: 'net' | 'gross') => Math.round(all.reduce((t, x) => t + x[k], 0) * 100) / 100;
  return { net: add('net'), total: add('gross') };
}
