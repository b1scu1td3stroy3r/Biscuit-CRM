// packages/storage/src/vat.ts
//
// UK VAT for the ledger: splitting gross amounts, posting journal entries, and
// the 9-box return. One calculation, used by every screen that shows VAT.
//
// Basis: the ledger is filled from reconciled bank lines, so the return is on
// a cash basis (money actually received and paid). It is not an invoice-basis
// return. Money is handled in whole pence to avoid floating-point drift.

import type { JournalEntry } from './db';

export type VatCode = 'standard' | 'reduced' | 'zero' | 'exempt' | 'outside_scope';

export const VAT_CODES: { code: VatCode; label: string; rate: number }[] = [
  { code: 'standard', label: 'Standard 20%', rate: 20 },
  { code: 'reduced', label: 'Reduced 5%', rate: 5 },
  { code: 'zero', label: 'Zero-rated 0%', rate: 0 },
  { code: 'exempt', label: 'Exempt', rate: 0 },
  { code: 'outside_scope', label: 'Outside the scope of VAT', rate: 0 },
];

export const rateFor = (code: VatCode): number => VAT_CODES.find((c) => c.code === code)?.rate ?? 0;

export const ACCOUNTS = {
  bank: '1200 Bank Current Account',
  outputVat: '2200 VAT on Sales (Output)',
  inputVat: '2201 VAT on Purchases (Input)',
  sales: '4000 Sales Revenue',
  otherIncome: '4900 Other Income (outside the scope of VAT)',
  purchases: '5000 Cost of Sales / Expense',
  nonVatCosts: '8000 Costs outside the scope of VAT',
} as const;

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
  const g = toPence(gross);
  const rate = rateFor(code);
  const vat = rate ? Math.round((g * rate) / (100 + rate)) : 0;
  return { gross: toPounds(g), net: toPounds(g - vat), vat: toPounds(vat) };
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
  const { gross, net, vat } = splitGross(Math.abs(tx.amount), code);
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

const inPeriod = (date: string | undefined, from?: string, to?: string) =>
  !!date && (!from || date >= from) && (!to || date <= to);

/**
 * The 9-box return from ledger entries in a period (dates as YYYY-MM-DD, inclusive).
 * Boxes 1 to 5 are in pounds and pence; boxes 6 to 9 are whole pounds, as HMRC requires.
 */
export function computeVatReturn(entries: Partial<JournalEntry>[], period: { from?: string; to?: string } = {}): VatReturn {
  let box1 = 0, box4 = 0, box6 = 0, box7 = 0, used = 0, unclassified = 0;
  for (const e of entries) {
    if (!inPeriod(e.entryDate, period.from, period.to)) continue;
    const amount = toPence(Number(e.amount) || 0);
    const cr = accountCode(e.creditAccount);
    const dr = accountCode(e.debitAccount);
    const isSale = cr.startsWith('4');
    const isPurchase = /^[5-8]/.test(dr);
    if ((isSale || isPurchase) && !e.vatCode) unclassified++;

    let counted = false;
    if (cr === '2200') { box1 += amount; counted = true; }
    if (dr === '2201') { box4 += amount; counted = true; }
    if (isSale && e.vatCode !== 'outside_scope') { box6 += amount; counted = true; }
    if (isPurchase && e.vatCode !== 'outside_scope') { box7 += amount; counted = true; }
    if (counted) used++;
  }
  const box3 = box1;
  const warnings: string[] = [];
  if (unclassified) {
    warnings.push(`${unclassified} ledger ${unclassified === 1 ? 'entry has' : 'entries have'} no VAT code, so ${unclassified === 1 ? 'its' : 'their'} VAT may be missing. Check them before filing.`);
  }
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
