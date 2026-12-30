// packages/storage/src/incomeTax.ts
//
// Making Tax Digital for Income Tax: a sole trader's income and costs under
// HMRC's headings, from the start of the tax year to the end of each quarter.
//
// Biscuit keeps the records and adds them up. It doesn't send them: HMRC isn't
// taking on new software for that, so the file goes to a product that can.
//
// Every total here is the sum of a list of records, and that list goes in the
// file too, so a figure can always be traced back to what made it.

import type { FixedAsset } from './fixedAssets';
import { db, JournalEntry } from './db';
import { toIsoDate } from './dates';
import { Invoice, invoiceTotals } from './invoicing';
import { liveEntries } from './postings';
import { OWED_KINDS, OWED, WAGES_ACCOUNT } from './payroll';
import { ACCOUNTS, accountCode } from './vat';

/** HMRC's quarterly update direction, section 1. Names are HMRC's own. */
export const HEADINGS = [
  { id: 'turnover', side: 'income', label: 'Turnover' },
  { id: 'otherIncome', side: 'income', label: 'Other business income' },
  { id: 'goods', side: 'cost', label: 'Cost of goods bought for resale or goods used' },
  { id: 'subcontractors', side: 'cost', label: 'Construction industry: payments to subcontractors' },
  { id: 'staff', side: 'cost', label: 'Wages, salaries and other staff costs' },
  { id: 'travel', side: 'cost', label: 'Car, van and travel expenses' },
  { id: 'premises', side: 'cost', label: 'Rent, rates, power and insurance costs' },
  { id: 'repairs', side: 'cost', label: 'Repairs and maintenance of property and equipment' },
  { id: 'office', side: 'cost', label: 'Phone, fax, stationery and other office costs' },
  { id: 'advertising', side: 'cost', label: 'Advertising' },
  { id: 'entertainment', side: 'cost', label: 'Business entertainment costs' },
  { id: 'interest', side: 'cost', label: 'Interest on bank and other loans' },
  { id: 'charges', side: 'cost', label: 'Bank, credit card and other financial charges' },
  { id: 'professional', side: 'cost', label: 'Accountancy, legal and other professional fees' },
  { id: 'other', side: 'cost', label: 'Other business expenses' },
] as const;
export type Heading = (typeof HEADINGS)[number]['id'];
export const headingLabel = (h: Heading) => HEADINGS.find((x) => x.id === h)!.label;

/** Below this turnover HMRC takes one total for costs. */
export const SIMPLE_LIMIT = 90_000;

const USUAL: Record<string, Heading> = {
  4900: 'otherIncome', 5000: 'goods', 5100: 'subcontractors', 7050: 'staff',
  7100: 'premises', 7200: 'premises', 7850: 'premises',
  7300: 'travel', 7400: 'travel', 7401: 'travel', 7402: 'travel', 7406: 'travel', 7403: 'entertainment',
  7502: 'office', 7504: 'office', 7506: 'office', 7600: 'professional', 7650: 'advertising',
  7051: 'staff', 7052: 'staff',
  7800: 'repairs', 7900: 'charges', 7901: 'charges', 7510: 'other', 7690: 'other', 8000: 'other', '0010': 'other', '0011': 'other',
};
/** Worked out in the tax return, not in quarterly updates. */
const YEAR_END: Record<string, string> = { 7000: 'Depreciation', 7010: 'Profit or loss on selling equipment', 8100: 'Bad debts' };

export interface Sent { year: number; quarter: number; on: string; figures: Partial<Record<Heading, number>>; simple: boolean }
export interface IncomeTaxSettings {
  /** When money counts: when it's paid (HMRC's usual way), or when it's invoiced. */
  basis: 'cash' | 'traditional';
  period: 'standard' | 'calendar';
  /** One total for all costs. */
  simple: boolean;
  /** Accounts moved to another heading, by code, or left out altogether. */
  moved: Record<string, Heading | 'none'>;
  sent: Sent[];
}
export const INCOME_TAX_KEY = 'biscuit_income_tax';
export const NO_SETTINGS: IncomeTaxSettings = { basis: 'cash', period: 'standard', simple: false, moved: {}, sent: [] };

export function readSettings(v: unknown): IncomeTaxSettings {
  const s = (v && typeof v === 'object' ? v : {}) as Partial<IncomeTaxSettings>;
  return {
    basis: s.basis === 'traditional' ? 'traditional' : 'cash', period: s.period === 'calendar' ? 'calendar' : 'standard', simple: s.simple === true,
    moved: Object.fromEntries(Object.entries(s.moved && typeof s.moved === 'object' ? s.moved : {}).filter(([c, h]) => canMove(c, h))),
    sent: Array.isArray(s.sent) ? s.sent.filter((x) => x && Number.isInteger(x.year) && x.quarter >= 1 && x.quarter <= 4 && x.figures && typeof x.figures === 'object') : [],
  };
}
export async function saveIncomeTax(change: (s: IncomeTaxSettings) => IncomeTaxSettings): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const now = readSettings((await db.settings.get(INCOME_TAX_KEY))?.value);
    await db.settings.put({ key: INCOME_TAX_KEY, value: readSettings(change(now)), updatedAt: new Date().toISOString() });
  });
}

// Vehicles are in the same account in the books, but shown on a line of their own here.
const EQUIPMENT = '0010', EQUIPMENT_NAME = '0010 Equipment bought to keep', VEHICLES = '0011', VEHICLES_NAME = '0011 Vans and other vehicles bought to keep', SOLD_NAME = '4900 Equipment sold';
const sideOf = (code: string) => (code.startsWith('4') ? 'income' : 'cost');
/** Income can't become a cost, or the other way round: that would turn the sign over. */
export const canMove = (code: string, to: unknown) => (code === EQUIPMENT || code === VEHICLES || /^[4-8]\d{2,4}$/.test(code)) && !YEAR_END[code] && (to === 'none' || HEADINGS.some((h) => h.id === to && h.side === sideOf(code)));
export const headingFor = (code: string, moved: IncomeTaxSettings['moved']): Heading | 'none' => moved[code] ?? USUAL[code] ?? (code.startsWith('4') ? 'turnover' : code.startsWith('5') ? 'goods' : 'other');

// ---- quarters ----

export interface Quarter { n: number; from: string; to: string; due: string }
/** The tax year a date is in, by the year it starts: 2026 for 2026 to 2027. */
export function taxYearOf(date: string, period: IncomeTaxSettings['period'] = 'standard'): number {
  const y = Number(date.slice(0, 4));
  return date.slice(5) >= (period === 'calendar' ? '04-01' : '04-06') ? y : y - 1;
}
/** Each update runs from the start of the tax year, not the start of the quarter. */
export function quartersOf(year: number, period: IncomeTaxSettings['period']): Quarter[] {
  const next = year + 1, cal = period === 'calendar', from = `${year}-04-${cal ? '01' : '06'}`;
  return [
    { n: 1, from, to: cal ? `${year}-06-30` : `${year}-07-05`, due: `${year}-08-07` },
    { n: 2, from, to: cal ? `${year}-09-30` : `${year}-10-05`, due: `${year}-11-07` },
    { n: 3, from, to: cal ? `${year}-12-31` : `${next}-01-05`, due: `${next}-02-07` },
    { n: 4, from, to: cal ? `${next}-03-31` : `${next}-04-05`, due: `${next}-05-07` },
  ];
}

// ---- the records ----

/** One amount that counts. `pence` adds to its side: money in for income, money out for costs. */
export interface TaxRecord { date: string; reference: string; memo: string; code: string; account: string; pence: number; opening?: boolean }
export interface Records {
  records: TaxRecord[];
  /** Money that settled something the ledger has no sale or cost for, so its heading isn't known. */
  unplaced: { date: string; reference: string; memo: string; pence: number }[];
  /** Equipment bought to keep that isn't counted, and why. */
  equipment: { date: string; pence: number; why?: NotCounted }[];
  /** Equipment that was counted as a cost has been sold, so what it fetched is income. */
  sold?: { date: string; pence: number }[];
}
export type NotCounted = 'car' | 'vehicle' | 'premises' | 'unknown';
/** What the asset register says something is. The register stays on the computer it was typed into. */
export type AssetKind = Pick<FixedAsset, 'id' | 'category' | 'car'>;

/**
 * On the cash basis, something bought to keep is a cost when it's paid for, like
 * any other. Cars aren't, and nor are buildings and leases.
 * https://www.gov.uk/simpler-income-tax-cash-basis/income-and-expenses-under-cash-basis
 */
function notCounted(id: string | undefined, assets: AssetKind[]): NotCounted | undefined {
  const a = assets.find((x) => x.id === id);
  if (!a) return 'unknown';
  if (a.category === 'Leasehold') return 'premises';
  return a.category !== 'Vehicles' || a.car === false ? undefined : a.car ? 'car' : 'vehicle';
}
const keptAs = (id: string | undefined, assets: AssetKind[]) => (assets.find((x) => x.id === id)?.category === 'Vehicles' ? { code: VEHICLES, account: VEHICLES_NAME } : { code: EQUIPMENT, account: EQUIPMENT_NAME });
const assetIn = (e: JournalEntry, prefix: string) => (e.source?.startsWith(prefix) ? e.source.slice(prefix.length) : undefined);

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const isProfit = (code: string) => /^[4-8]/.test(code);
const DEBTORS = accountCode(ACCOUNTS.debtors), CREDITORS = accountCode(ACCOUNTS.creditors), FX = '7900', BAD_DEBTS = '8100';
const PAY_OWED = new Set(OWED_KINDS.map((k) => accountCode(OWED[k].account)));
const isControl = (code: string) => code === DEBTORS || code === CREDITORS;
/** Money, or the owner's own pocket. Prepayments, accruals and depreciation aren't. */
const isMoney = (code: string) => /^(12|3)/.test(code);

function profitSides(e: JournalEntry): { code: string; account: string; pence: number; other: string }[] {
  const d = accountCode(e.debitAccount), c = accountCode(e.creditAccount), out = [];
  if (isProfit(d)) out.push({ code: d, account: e.debitAccount, pence: pence(e.amount) * (sideOf(d) === 'cost' ? 1 : -1), other: c });
  if (isProfit(c)) out.push({ code: c, account: e.creditAccount, pence: pence(e.amount) * (sideOf(c) === 'cost' ? -1 : 1), other: d });
  return out;
}
const recordOf = (e: JournalEntry, date: string, s: { code: string; account: string; pence: number }): TaxRecord => ({ date, reference: e.reference || '', memo: e.memo || '', code: s.code, account: s.account, pence: s.pence, ...(e.source === 'opening' || e.reference === 'OPENING' ? { opening: true } : {}) });

/** As the ledger has it: sales and costs when they're invoiced. */
export function invoicedRecords(entries: JournalEntry[]): Records {
  const records: TaxRecord[] = [], equipment: Records['equipment'] = [];
  for (const e of liveEntries(entries)) {
    const date = toIsoDate(e.entryDate);
    if (!date) continue;
    for (const s of profitSides(e)) if (!YEAR_END[s.code] && s.pence) records.push(recordOf(e, date, s));
    if (accountCode(e.debitAccount) === EQUIPMENT && e.source !== 'opening' && e.reference !== 'OPENING') equipment.push({ date, pence: pence(e.amount) });
  }
  return { records, unplaced: [], equipment };
}

const SUPPLIER = /^(?:Supplier invoice from|Paid|CIS tax held back from|Reverse charge VAT: Supplier invoice from|Exchange (?:gain|loss) on) (.+?)(?: for PO\S*)?$/;

interface Doc {
  reference: string;
  /** What was charged, by account, and the whole of it with VAT. */
  charged: Map<string, { account: string; pence: number; memo: string }>;
  gross: number;
  paid: { date: string; memo: string; pence: number }[];
}

/**
 * Sales and costs when the money moves, whichever way the ledger counted them.
 *
 * An invoice or bill is charged to customers or suppliers, then settled. Each
 * payment brings in its share of what was charged, worked out from the running
 * total so odd pennies aren't lost. Tax a customer holds back under CIS has
 * been received as far as HMRC is concerned, and tax held back from a
 * subcontractor has been paid.
 */
export function paidRecords(entries: JournalEntry[], invoices: Invoice[] = [], assets: AssetKind[] = []): Records {
  const records: TaxRecord[] = [], unplaced: Records['unplaced'] = [], equipment: Records['equipment'] = [], sold: Records['sold'] = [];
  const live = liveEntries(entries);
  // The cost that each piece of equipment was moved out of. It counts as equipment, on the day that was paid.
  const bought = new Map<JournalEntry, { code: string; account: string }>(), moved = new Set<JournalEntry>();
  for (const e of live) {
    const id = assetIn(e, 'asset:'), from = accountCode(e.creditAccount);
    if (accountCode(e.debitAccount) !== EQUIPMENT || !id || notCounted(id, assets) || !isProfit(from)) continue;
    const day = Date.parse(e.entryDate), away = (x: JournalEntry) => Math.abs(Date.parse(x.entryDate) - day);
    const cost = live.filter((x) => !bought.has(x) && accountCode(x.debitAccount) === from && pence(x.amount) === pence(e.amount) && away(x) <= 60 * 86_400_000).sort((a, b) => away(a) - away(b))[0];
    if (cost) { bought.set(cost, keptAs(id, assets)); moved.add(e); }
  }
  const together = (e: JournalEntry) => e.posting || `${e.reference}|${e.createdAt}`;
  // A supplier can use the same number as another, so bills go by number and name.
  // An expense claim's own lines don't say whose it is, but the repayment with them does.
  const named = (e: JournalEntry) => SUPPLIER.exec(e.memo || '')?.[1].trim().toLowerCase();
  const names = new Map<string, string>();
  for (const e of live) { const n = named(e); if (n) names.set(together(e), n); }
  const docs = new Map<string, Doc>();
  const docFor = (e: JournalEntry, side: string) => {
    const key = side === DEBTORS ? `${side}|${e.reference}` : `${side}|${e.reference}|${named(e) ?? names.get(together(e)) ?? ''}`;
    let d = docs.get(key);
    if (!d) docs.set(key, (d = { reference: e.reference || '', charged: new Map(), gross: 0, paid: [] }));
    return d;
  };

  for (const e of live) {
    const date = toIsoDate(e.entryDate), amount = pence(e.amount);
    if (!date || !amount) continue;
    const dr = accountCode(e.debitAccount), cr = accountCode(e.creditAccount);
    const opening = e.source === 'opening' || e.reference === 'OPENING';
    if (moved.has(e)) continue;
    const why = dr === EQUIPMENT && !opening ? notCounted(assetIn(e, 'asset:'), assets) : undefined, counts = dr === EQUIPMENT && !opening && !why;
    if (why) equipment.push({ date, pence: amount, why });
    const kind = bought.get(e) ?? keptAs(assetIn(e, 'asset:'), assets), asEquipment = { ...kind, pence: amount };
    // Sold: it was all counted as a cost, so all of what it fetched is income.
    const gone = assetIn(e, 'sold:');
    if (gone && dr === accountCode(ACCOUNTS.sales) && !notCounted(gone, assets)) { records.push(recordOf(e, date, { code: '4900', account: SOLD_NAME, pence: amount })); sold.push({ date, pence: amount }); }
    // Wages, PAYE and pensions recorded in Payroll count when each is paid.
    if (!opening && ((PAY_OWED.has(dr) && isMoney(cr)) || (PAY_OWED.has(cr) && isMoney(dr)))) {
      records.push(recordOf(e, date, { code: accountCode(WAGES_ACCOUNT), account: WAGES_ACCOUNT, pence: PAY_OWED.has(dr) ? amount : -amount }));
      continue;
    }
    if (opening || (!isControl(dr) && !isControl(cr))) {
      if (bought.has(e) || counts) { if (isMoney(cr) || isProfit(cr)) records.push(recordOf(e, date, asEquipment)); if (bought.has(e)) continue; }
      // Moving a cost from one account to another counts on both, and one kept as equipment comes out.
      for (const s of profitSides(e)) if (!YEAR_END[s.code] && (isMoney(s.other) || isProfit(s.other) || s.other === EQUIPMENT)) records.push(recordOf(e, date, s));
      continue;
    }
    if (isControl(dr) && isControl(cr)) continue;
    const control = isControl(dr) ? dr : cr, other = control === dr ? cr : dr;
    // Charging a customer debits them; charging the business credits the supplier.
    const charging = (control === dr) === (control === DEBTORS) ? 1 : -1;
    if (other === BAD_DEBTS) continue; // never paid, so never counted
    const doc = docFor(e, control);
    if (other === FX) {
      for (const s of profitSides(e)) records.push(recordOf(e, date, s));
      doc.paid.push({ date, memo: e.memo || '', pence: -charging * amount });
    } else if (bought.has(e) || (counts && other === EQUIPMENT)) {
      const at = doc.charged.get(kind.code) ?? { account: kind.account, pence: 0, memo: e.memo || '' };
      at.pence += charging * amount;
      doc.charged.set(kind.code, at);
      doc.gross += charging * amount;
    } else if (isProfit(other)) {
      const at = doc.charged.get(other) ?? { account: other === dr ? e.debitAccount : e.creditAccount, pence: 0, memo: e.memo || '' };
      at.pence += charging * amount;
      doc.charged.set(other, at);
      doc.gross += charging * amount;
    } else if (other === '2200' || other === '2201') doc.gross += charging * amount;
    else if (other === EQUIPMENT) { doc.gross += charging * amount; if (!doc.charged.has(EQUIPMENT)) doc.charged.set(EQUIPMENT, { account: EQUIPMENT_NAME, pence: 0, memo: '' }); }
    else doc.paid.push({ date, memo: e.memo || '', pence: -charging * amount });
  }

  for (const [key, doc] of docs) {
    if (!doc.paid.length) continue;
    let from = doc;
    if (!doc.charged.size) {
      const same = [...docs].filter(([k, d]) => k !== key && k.startsWith(key.slice(0, 5)) && d.reference === doc.reference && d.charged.size && !d.paid.length);
      if (same.length === 1) from = same[0][1];
      else if (key.startsWith(DEBTORS)) from = fromInvoice(doc, invoices) ?? doc;
    }
    const total = from.gross, sign = total < 0 ? -1 : 1;
    let paid = 0, counted = 0;
    const before = new Map<string, number>();
    for (const p of [...doc.paid].sort((a, b) => a.date.localeCompare(b.date))) {
      paid += p.pence;
      // Never more than was charged: anything over has no sale or cost behind it.
      const now = total && from.charged.size ? sign * Math.max(0, Math.min(sign * paid, sign * total)) : 0;
      for (const [code, c] of from.charged) {
        const share = total ? Math.round((c.pence * now) / total) : 0, add = share - (before.get(code) ?? 0);
        before.set(code, share);
        if (add && !YEAR_END[code]) records.push({ date: p.date, reference: doc.reference, memo: p.memo || c.memo, code, account: c.account, pence: add });
      }
      const over = p.pence - (now - counted);
      counted = now;
      if (over) unplaced.push({ date: p.date, reference: doc.reference, memo: p.memo, pence: over });
    }
  }
  return { records, unplaced, equipment, sold };
}

/** An invoice brought in from other software has no sale in the ledger, but it says what it was for. */
function fromInvoice(doc: Doc, invoices: Invoice[]): Doc | null {
  const mine = invoices.filter((i) => i.number && i.number === doc.reference && i.status !== 'draft' && i.status !== 'void');
  if (mine.length !== 1) return null;
  const rate = mine[0].fxRate || 1, groups = invoiceTotals(mine[0]).byVat.map((g) => ({ net: pence(g.net * rate), vat: pence(g.vat * rate) }));
  const net = groups.reduce((t, g) => t + g.net, 0), gross = groups.reduce((t, g) => t + g.net + g.vat, 0);
  return gross > 0 ? { ...doc, gross, charged: new Map([['4000', { account: ACCOUNTS.sales, pence: net, memo: '' }]]) } : null;
}

// ---- the figures ----

export interface Placed extends TaxRecord { heading: Heading }
export interface Update {
  quarter: Quarter;
  /** Pounds, by heading. Every heading is there, even at nothing. */
  figures: Record<Heading, number>;
  income: number;
  costs: number;
  records: Placed[];
  /** The accounts behind it, for checking which heading each is under. */
  accounts: { code: string; account: string; heading: Heading | 'none'; amount: number }[];
  /** Things to look at before relying on it. */
  checks: string[];
}

const gbp = (p: number) => (p / 100).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const total = (rows: { pence: number }[]) => rows.reduce((t, r) => t + r.pence, 0);

const LEFT_OUT: Record<NotCounted | 'invoiced', string> = {
  car: 'for a car isn’t in these figures. Cars have rules of their own, so ask an accountant.',
  vehicle: 'for a vehicle isn’t in these figures, because Biscuit CRM doesn’t know whether it’s a car. Say which under Assets: a van counts as a cost, and a car doesn’t.',
  premises: 'spent on a lease or premises isn’t in these figures. Ask an accountant where it goes.',
  unknown: 'of equipment isn’t in these figures, because the list of assets on this computer doesn’t say what it is. Open this on the computer where the asset was added.',
  invoiced: 'of equipment bought to keep isn’t in these figures. When you count money as it’s invoiced, you claim capital allowances on it in your tax return.',
};

export function quarterlyUpdate(r: Records, quarter: Quarter, s: IncomeTaxSettings): Update {
  const inside = <T extends { date: string }>(rows: T[]) => rows.filter((x) => x.date >= quarter.from && x.date <= quarter.to);
  const mine = inside(r.records), accounts = new Map<string, { code: string; account: string; heading: Heading | 'none'; pence: number }>();
  for (const x of mine) {
    const a = accounts.get(x.code) ?? { code: x.code, account: x.account, heading: headingFor(x.code, s.moved), pence: 0 };
    a.pence += x.pence;
    accounts.set(x.code, a);
  }
  const records = mine.flatMap((x): Placed[] => { const heading = headingFor(x.code, s.moved); return heading === 'none' ? [] : [{ ...x, heading }]; }).sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
  const figures = Object.fromEntries(HEADINGS.map((h) => [h.id, total(records.filter((x) => x.heading === h.id)) / 100 || 0])) as Record<Heading, number>;
  const sum = (side: string) => HEADINGS.filter((h) => h.side === side).reduce((t, h) => t + pence(figures[h.id]), 0) / 100 || 0;
  const checks: string[] = [];
  const odd = inside(r.unplaced), unsure = accounts.get('5000'), opening = mine.filter((x) => x.opening), kept = inside(r.equipment), none = [...accounts.values()].filter((a) => a.heading === 'none');
  if (odd.length) checks.push(`${odd.length === 1 ? 'One payment isn’t' : `${odd.length} payments aren’t`} counted, because Biscuit CRM can’t tell what ${odd.length === 1 ? 'it was' : 'they were'} for: ${odd.slice(0, 5).map((x) => `${x.reference || x.memo || 'no reference'} (${gbp(x.pence)})`).join(', ')}${odd.length > 5 ? ' and more' : ''}.`);
  if (opening.length) checks.push('Figures you brought in from other software are included, on the day you brought them in. Check they only cover this tax year.');
  const bigBuys = [EQUIPMENT, VEHICLES].map((c) => accounts.get(c)).filter((a) => a?.pence && a.heading !== 'none') as { code: string; heading: Heading; pence: number }[], gone = inside(r.sold ?? []);
  if (bigBuys.length) {
    const said = bigBuys.map((a) => `${gbp(a.pence)} of ${a.code === VEHICLES ? 'vans and other vehicles' : 'equipment'} under “${headingLabel(a.heading)}”`).join(', and ');
    checks.push(`Counted as a cost, because you count money when it’s paid: ${said}. If you use any of it privately, only the business share counts, and Biscuit CRM doesn’t take that off.`);
  }
  if (gone.length) checks.push(`${gbp(total(gone))} from selling equipment is counted as income. If you ever claimed capital allowances on it, ask an accountant first.`);
  for (const why of ['car', 'vehicle', 'premises', 'unknown', undefined] as const) { const k = kept.filter((x) => x.why === why); if (k.length) checks.push(`${gbp(total(k))} ${LEFT_OUT[why ?? 'invoiced']}`); }
  if (unsure?.pence && unsure.heading !== 'none' && !s.simple) checks.push(`${gbp(unsure.pence)} is under “${headingLabel(unsure.heading as Heading)}”. Costs left as “Not sure” go there too, so look down the records for anything that isn’t goods or materials.`);
  for (const h of HEADINGS) if (figures[h.id] < 0) checks.push(`“${h.label}” is below zero. That can happen after a refund, or when equipment was moved out of a bill that isn’t paid yet.`);
  if (none.length) checks.push(`You’ve left out ${none.map((a) => `${a.account.replace(/^\s*\d+\s*/, '')} (${gbp(a.pence)})`).join(', ')}.`);
  if (s.simple && pence(figures.turnover) >= SIMPLE_LIMIT * 100) checks.push('Turnover has reached £90,000, so HMRC needs costs under each heading. Untick “Send one total for costs”.');
  return { quarter, figures, income: sum('income'), costs: sum('cost'), records, accounts: [...accounts.values()].filter((a) => a.pence).sort((a, b) => a.code.localeCompare(b.code)).map(({ pence: p, ...a }) => ({ ...a, amount: p / 100 })), checks };
}

/** What has moved since an update was sent. It goes in the next one, because each covers the year so far. */
export function changedSince(sent: Sent, now: Update): { label: string; was: number; is: number }[] {
  return HEADINGS.map((h) => ({ label: h.label, was: Number(sent.figures[h.id]) || 0, is: now.figures[h.id] })).filter((x) => pence(x.was) !== pence(x.is));
}

const round = (n: number) => Math.round(n * 100) / 100;
/** The sheets for the software that sends it: the totals, and the records behind them. */
export function updateSheets(u: Update, s: IncomeTaxSettings, business: string): { name: string; rows: (string | number)[][] }[] {
  const row = (h: (typeof HEADINGS)[number]) => [h.label, round(u.figures[h.id])];
  const costs = HEADINGS.filter((h) => h.side === 'cost');
  return [
    { name: 'Quarterly update', rows: [
      ['Category', 'Amount'], ...HEADINGS.filter((h) => h.side === 'income').map(row),
      ...(s.simple ? [['Total expenses', round(u.costs)]] : [...costs.map(row), ['Total expenses', round(u.costs)]]),
      [], ['Period start date', u.quarter.from], ['Period end date', u.quarter.to], ['Business', business || 'Not set'],
      ['Counted', s.basis === 'cash' ? 'When money was received or paid (cash basis)' : 'When invoiced (traditional accounting)'],
    ] },
    { name: 'Records', rows: [['Date', 'Income or expense', 'Category', 'Amount', 'Reference', 'Details'], ...u.records.map((x) => [x.date, HEADINGS.find((h) => h.id === x.heading)!.side === 'income' ? 'Income' : 'Expense', headingLabel(x.heading), x.pence / 100, x.reference, x.memo])] },
  ];
}
