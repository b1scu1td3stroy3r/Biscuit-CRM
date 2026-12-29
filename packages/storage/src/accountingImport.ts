// packages/storage/src/accountingImport.ts
//
// One-off move from Xero or QuickBooks: reads the CSV exports a business can
// download from its current subscription and turns them into Biscuit records.
// No connection to either service. Recognises:
//   contacts / customers, sales invoices, products and stock, and opening
//   balances (a trial balance, or an account list with balances).
// Pure functions: parsing, detection and mapping. Saving lives in the screen.

import { monthFirst, taxWord } from './country';
import { OwnField, OwnValue, readOwn } from './ownFields';
import { toIsoDate } from './dates';
import { Invoice, InvoiceLine, newDraft, invoiceTotals } from './invoicing';
import { ACCOUNTS, type VatCode } from './vat';
import { normaliseSku, skuFromName } from './stock';
import { home, homeSign, ukTax } from './homeCurrency';
import { codeForPercent } from './taxRates';

export type ImportKind = 'contacts' | 'invoices' | 'items' | 'balances' | 'unknown';
export type ImportSource = 'xero' | 'quickbooks' | 'spreadsheet';

/** CSV with quotes, commas and line breaks inside quotes, and a byte-order mark. */
export function parseCsv(text: string): string[][] {
  const s = String(text || '').replace(/^\uFEFF/, '');
  // Some banks and European Excel use semicolons or tabs between columns.
  const start = s.slice(0, 2000).replace(/"[^"]*"/g, '');
  const count = (d: string) => start.split(d).length;
  const comma = [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === comma) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows.map(r => r.map(x => x.trim()));
}

/** Header names compared without case, spaces, punctuation or Xero's required-field asterisks. */
export const norm = (h: string) => String(h || '').toLowerCase().replace(/^\*/, '').replace(/[^a-z0-9#]/g, '');

const KNOWN = new Set([
  'contactname', 'emailaddress', 'invoicenumber', 'invoicedate', 'duedate', 'unitamount', 'itemcode', 'itemname', 'customer', 'customerfullname',
  'companyname', 'email', 'phone', 'billstreet', 'billingstreet', 'productservice', 'name', 'sku', 'qtyonhand', 'quantityonhand', 'salesprice',
  'account', 'accounttype', 'debit', 'credit', 'balance', 'totalbalance', 'no', 'num', 'transactiontype', 'amount', 'openbalance', 'code', 'type',
  'taxnumber', 'firstname', 'lastname', 'description', 'quantity', 'date',
]);

/** Finds the header row: QuickBooks reports put a company name and title above it. */
export function findHeader(rows: string[][]): number {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const score = rows[i].filter(h => KNOWN.has(norm(h)) || /^(debit|credit)/.test(norm(h))).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

export interface Table {
  headers: string[];
  rows: Record<string, string>[];
}

export function toTable(text: string): Table {
  const all = parseCsv(text);
  if (!all.length) return { headers: [], rows: [] };
  const h = findHeader(all);
  const headers = all[h].map(norm);
  const rows = all.slice(h + 1)
    .filter(r => !/^(total|totals)\b/i.test(r[0] || '') && r.some(x => x))
    .map(r => Object.fromEntries(headers.map((k, i) => [k, r[i] ?? ''])));
  return { headers, rows };
}

const has = (t: Table, ...names: string[]) => names.every(n => t.headers.includes(n));
const any = (t: Table, ...names: string[]) => names.some(n => t.headers.includes(n));

export function detect(t: Table): { kind: ImportKind; source: ImportSource } {
  if (has(t, 'invoicenumber', 'invoicedate')) return { kind: 'invoices', source: 'xero' };
  if (any(t, 'no', 'num') && any(t, 'customer', 'name') && any(t, 'amount', 'total') && any(t, 'date', 'transactiondate')) return { kind: 'invoices', source: 'quickbooks' };
  if (has(t, 'contactname')) return { kind: 'contacts', source: 'xero' };
  if (has(t, 'customer') && any(t, 'email', 'phone', 'billstreet', 'billingstreet', 'customerfullname', 'companyname')) return { kind: 'contacts', source: 'quickbooks' };
  if (has(t, 'itemcode') || (has(t, 'itemname') && any(t, 'salesunitprice', 'purchasesunitprice'))) return { kind: 'items', source: 'xero' };
  if (any(t, 'productservice', 'productservicename') || (any(t, 'name', 'sku') && any(t, 'qtyonhand', 'quantityonhand', 'salesprice'))) return { kind: 'items', source: 'quickbooks' };
  if (has(t, 'account') && t.headers.some(h => /^debit/.test(h)) && t.headers.some(h => /^credit/.test(h))) return { kind: 'balances', source: 'xero' };
  if (any(t, 'account', 'account#', 'accountname') && any(t, 'balance', 'totalbalance') && any(t, 'accounttype', 'type', 'detailtype')) return { kind: 'balances', source: 'quickbooks' };
  if (any(t, 'email', 'emailaddress') && any(t, 'name', 'company', 'companyname')) return { kind: 'contacts', source: 'spreadsheet' };
  return { kind: 'unknown', source: 'spreadsheet' };
}

const pick = (r: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (r[k]?.trim()) return r[k].trim();
  return '';
};

/** Money like "£1,234.56", "(12.00)" or "-12" → number. */
export function money(s: string): number {
  const t = String(s || '').trim();
  if (!t) return 0;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t);
  const n = Number(t.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}

const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,].*)?$/;
/**
 * Whether a file's dates are month first. One day after the 12th settles it for all
 * of them, and otherwise it's `usual`. 'both' if they can't all be the same way round.
 */
export function monthsFirst(dates: string[], usual = monthFirst()): boolean | 'both' {
  let day = false, month = false;
  for (const s of dates) {
    const m = SLASHED.exec(String(s || '').trim());
    if (m && Number(m[1]) > 12) day = true; else if (m && Number(m[2]) > 12) month = true;
  }
  return day && month ? 'both' : day || month ? month : usual;
}
export const BOTH_WAYS = 'The dates in that file are written both ways, some day first and some month first, so Biscuit CRM can’t tell which is which. Download it again, or put them all the same way round.';

/** Dates as Xero and QuickBooks UK/US export them → YYYY-MM-DD. Day first, or month first in the US and Canada, unless it can't be. For a whole file, ask monthsFirst which way round it is first. */
export function isoDate(s: string, preferUS = monthFirst()): string {
  const t = String(s || '').trim();
  if (!t) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = SLASHED.exec(t);
  if (m) {
    let [a, b] = [Number(m[1]), Number(m[2])];
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    let day = a, month = b;
    if ((preferUS && a <= 12) || b > 12) { day = b; month = a; }
    if (month > 12 || day > 31) return '';
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  // "23 Jun 2026" and the like. Never through new Date(): in British Summer Time that comes out a day early.
  return toIsoDate(t);
}

/** Xero/QuickBooks tax names → Biscuit VAT codes. */
export function vatCodeFrom(taxType: string, net?: number, tax?: number): VatCode {
  const t = String(taxType || '').toLowerCase();
  if (!ukTax()) {
    if (/no tax|outside|not reportable|out of scope/.test(t)) return 'exempt';
    const said = /(\d{1,2}(?:\.\d{1,4})?)\s*%/.exec(t);
    // What was charged counts for more than what it's called.
    return codeForPercent(net && tax != null ? Math.round((tax / net) * 10_000) / 100 : said ? Number(said[1]) : 0, taxType.replace(/\s*\(?\d+(\.\d+)?\s*%\)?/g, '') || 'Imported');
  }
  if (/exempt/.test(t)) return 'exempt';
  if (/no vat|outside|not reportable|out of scope/.test(t)) return 'outside_scope';
  if (/(^|[^0-9.])20(\.0+)?%|standard/.test(t)) return 'standard';
  if (/(^|[^0-9.])5(\.0+)?%|reduced/.test(t)) return 'reduced';
  if (/zero|(^|[^0-9.])0(\.0+)?%/.test(t)) return 'zero';
  if (net && tax != null && net !== 0) {
    const r = Math.round((tax / net) * 100);
    if (r === 20) return 'standard';
    if (r === 5) return 'reduced';
    if (r === 0) return 'zero';
  }
  return 'standard';
}

// ---------------------------------------------------------------- contacts

export interface ImportedContact {
  name: string;
  company?: string;
  email: string;
  phone?: string;
  billingAddress?: string;
  accountNumber?: string;
  vatNumber?: string;
  /** The business's own fields (ownFields.ts), from columns with their names. */
  customFields?: Record<string, OwnValue>;
}

/** Adds the business's own fields to what was read. `bad` counts cells that didn't fit, which are left empty. */
export function withOwnFields(t: Table, source: ImportSource, own: OwnField[], preferUS = monthFirst()): { list: ImportedContact[]; found: string[]; bad: number } {
  const cols = own.filter(f => { const h = norm(f.label); return h && t.headers.includes(h) && !KNOWN.has(h); });
  const ways = new Map(cols.filter(f => f.type === 'date').map(f => [f.id, monthsFirst(t.rows.map(r => r[norm(f.label)] || ''), preferUS)]));
  let bad = 0;
  const list = t.rows.flatMap(r => mapContacts({ headers: t.headers, rows: [r] }, source).map(c => {
    const customFields: Record<string, OwnValue> = {};
    for (const f of cols) {
      const cell = r[norm(f.label)] || '', way = ways.get(f.id), v = way !== undefined && cell ? (way === 'both' ? null : readOwn(f, isoDate(cell, way) || cell)) : readOwn(f, cell);
      if (v === null) bad++; else if (v !== undefined) customFields[f.id] = v;
    }
    return Object.keys(customFields).length ? { ...c, customFields } : c;
  }));
  return { list, found: cols.map(f => f.label), bad };
}

export function mapContacts(t: Table, source: ImportSource): ImportedContact[] {
  return t.rows.map(r => {
    if (source === 'xero') {
      const person = [pick(r, 'firstname'), pick(r, 'lastname')].filter(Boolean).join(' ');
      const addr = ['poaddressline1', 'poaddressline2', 'poaddressline3', 'poaddressline4', 'pocity', 'poregion', 'popostalcode', 'pocountry'].map(k => pick(r, k)).filter(Boolean).join(', ');
      return { name: person || pick(r, 'contactname'), company: pick(r, 'contactname'), email: pick(r, 'emailaddress'), phone: pick(r, 'phonenumber', 'mobilenumber', 'ddinumber'), billingAddress: addr, accountNumber: pick(r, 'accountnumber'), vatNumber: pick(r, 'taxnumber') };
    }
    const company = pick(r, 'companyname', 'company', 'customer');
    const person = pick(r, 'customerfullname', 'fullname', 'name') || [pick(r, 'firstname'), pick(r, 'lastname')].filter(Boolean).join(' ');
    const addr = [pick(r, 'billstreet', 'billingstreet', 'billingaddress', 'street'), pick(r, 'billcity', 'billingcity', 'city'), pick(r, 'billstate', 'billingstate', 'state', 'county'), pick(r, 'billzip', 'billingzip', 'billingpostalcode', 'postcode', 'zip'), pick(r, 'billcountry', 'billingcountry', 'country')].filter(Boolean).join(', ');
    return { name: person || company, company, email: pick(r, 'email', 'emailaddress'), phone: pick(r, 'phone', 'telephone', 'mobile'), billingAddress: addr, accountNumber: pick(r, 'accountnumber', 'account#') };
  }).filter(c => c.name || c.company);
}

// ---------------------------------------------------------------- invoices

export function mapInvoices(t: Table, source: ImportSource, opts: { preferUS?: boolean; prefix?: string } = {}): { invoices: Invoice[]; problems: string[] } {
  const problems: string[] = [];
  const groups = new Map<string, Record<string, string>[]>();
  for (const r of t.rows) {
    const type = pick(r, 'transactiontype', 'type').toLowerCase();
    if (source === 'quickbooks' && type && !/invoice/.test(type)) continue;
    const num = pick(r, 'invoicenumber', 'no', 'num', 'number');
    if (!num) { problems.push('A row has no invoice number and was skipped.'); continue; }
    groups.set(num, [...(groups.get(num) || []), r]);
  }
  const issued = (r: Record<string, string>) => pick(r, 'invoicedate', 'date', 'transactiondate');
  const way = monthsFirst([...groups.values()].flat().flatMap(r => [issued(r), pick(r, 'duedate')]), opts.preferUS);
  if (way === 'both') return { invoices: [], problems: [...problems, BOTH_WAYS] };
  const invoices: Invoice[] = [];
  for (const [number, rows] of groups) {
    const first = rows[0];
    const status = pick(first, 'status').toLowerCase();
    if (/void|deleted|draft/.test(status)) continue;
    const issueDate = isoDate(issued(first), way);
    const dueDate = isoDate(pick(first, 'duedate'), way) || issueDate;
    let lines: InvoiceLine[];
    let total: number;
    let paid: number;
    if (source === 'xero') {
      lines = rows.map(r => {
        const qty = money(pick(r, 'quantity')) || 1;
        const unit = money(pick(r, 'unitamount'));
        const disc = money(pick(r, 'discount'));
        const lineNet = money(pick(r, 'lineamount')) || qty * unit * (1 - disc / 100);
        return { description: pick(r, 'description', 'inventoryitemcode') || 'Imported line', quantity: qty, unitPrice: qty ? Math.round((lineNet / qty) * 10000) / 10000 : lineNet, vatCode: vatCodeFrom(pick(r, 'taxtype'), lineNet, money(pick(r, 'taxamount'))) };
      });
      total = money(pick(first, 'total'));
      paid = money(pick(first, 'invoiceamountpaid'));
      const due = pick(first, 'invoiceamountdue');
      if (!paid && due !== '' && total) paid = Math.max(0, total - money(due));
    } else {
      total = money(pick(first, 'amount', 'total'));
      const open = pick(first, 'openbalance', 'balance');
      paid = open !== '' ? Math.max(0, total - money(open)) : 0;
      lines = [{ description: `Imported invoice ${number} (the export has no ${taxWord()} breakdown)`, quantity: 1, unitPrice: total, vatCode: 'outside_scope' }];
    }
    const contactName = pick(first, 'contactname', 'customer', 'name');
    const inv: Invoice = {
      ...newDraft({ customerName: contactName, customerEmail: pick(first, 'emailaddress', 'email'), lines }),
      number,
      issueDate,
      dueDate,
      currency: (pick(first, 'currency') || home()).toUpperCase().slice(0, 3),
      status: 'issued',
      notes: `Imported from ${source === 'xero' ? 'Xero' : 'QuickBooks'}${pick(first, 'reference') ? ` · ${pick(first, 'reference')}` : ''}`,
      importedFrom: source,
    } as Invoice;
    const gross = invoiceTotals(inv).gross;
    if (source === 'xero' && total && Math.abs(gross - total) > 0.05) problems.push(`${number}: lines add up to ${gross.toFixed(2)} but the export says ${total.toFixed(2)}.`);
    const owed = total || gross;
    if (paid > 0) {
      inv.payments = [{ id: globalThis.crypto.randomUUID(), date: dueDate || issueDate, amount: Math.min(paid, owed), amountGBP: Math.min(paid, owed), method: `Paid before moving to Biscuit CRM` }];
      inv.status = paid + 0.005 >= owed ? 'paid' : 'part_paid';
    }
    invoices.push(inv);
  }
  return { invoices, problems };
}

// ---------------------------------------------------------------- products and stock

export interface ImportedItem {
  sku: string;
  name: string;
  onHand: number;
  unitPrice?: number;
  unitCost?: number;
  category?: string;
  stocked: boolean;
}

export function mapItems(t: Table, source: ImportSource): ImportedItem[] {
  return t.rows.map(r => {
    const name = source === 'xero' ? pick(r, 'itemname', 'salesdescription', 'itemcode') : pick(r, 'productservice', 'productservicename', 'name');
    const sku = normaliseSku(pick(r, 'itemcode', 'sku') || skuFromName(name));
    const type = pick(r, 'type', 'productservicetype').toLowerCase();
    const qtyRaw = pick(r, 'quantityonhand', 'qtyonhand', 'quantity');
    return {
      sku,
      name,
      onHand: Math.max(0, Math.round(money(qtyRaw))),
      unitPrice: money(pick(r, 'salesunitprice', 'salesprice', 'price', 'salesprice/rate')) || undefined,
      unitCost: money(pick(r, 'purchasesunitprice', 'purchaseprice', 'cost')) || undefined,
      category: pick(r, 'category', 'type') || undefined,
      // Services and non-stock items aren't counted.
      stocked: qtyRaw !== '' || /inventory|stock/.test(type),
    };
  }).filter(i => i.name);
}

// ---------------------------------------------------------------- opening balances

export interface OpeningBalance {
  account: string;
  /** Positive = debit, negative = credit. */
  amount: number;
}

/** "Sales (200)", "200 - Sales", "Sales" → "200 Sales" (or the name alone). */
export function accountLabel(raw: string, code?: string): string {
  const t = String(raw || '').trim();
  let m = /^(.*?)\s*\((\d{2,6})\)$/.exec(t);
  if (m) return `${m[2]} ${m[1]}`;
  m = /^(\d{2,6})\s*[-–:]\s*(.*)$/.exec(t);
  if (m) return `${m[1]} ${m[2]}`;
  return code ? `${code} ${t}` : t;
}

const DEBIT_TYPES = /asset|bank|receivable|debtor|expense|cost of (goods|sales)|fixed|current asset|inventory|stock|direct cost|overhead|depreciation/i;

export function mapBalances(t: Table, source: ImportSource): { balances: OpeningBalance[]; problems: string[] } {
  const problems: string[] = [];
  const debitKey = t.headers.find(h => /^debit/.test(h));
  const creditKey = t.headers.find(h => /^credit/.test(h));
  const balances: OpeningBalance[] = [];
  for (const r of t.rows) {
    const rawName = pick(r, 'account', 'accountname', 'fullname', 'name');
    if (!rawName) continue;
    const label = accountLabel(rawName, pick(r, 'account#', 'code', 'accountcode'));
    let amount: number;
    if (debitKey && creditKey) amount = money(r[debitKey]) - money(r[creditKey]);
    else {
      const bal = money(pick(r, 'balance', 'totalbalance'));
      const type = pick(r, 'accounttype', 'type', 'detailtype');
      amount = DEBIT_TYPES.test(type) ? bal : -bal;
    }
    if (Math.abs(amount) >= 0.005) balances.push({ account: label, amount: Math.round(amount * 100) / 100 });
  }
  const sum = Math.round(balances.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  if (Math.abs(sum) >= 0.01) problems.push(`Debits and credits differ by ${homeSign()}${Math.abs(sum).toFixed(2)}. The difference will go to an opening balance adjustment account: check it with your accountant.`);
  return { balances, problems };
}

export const OPENING_ACCOUNT = '3999 Opening Balance Adjustments';

/**
 * Control accounts Biscuit posts to itself (debtors, creditors, bank, VAT) are
 * mapped onto Biscuit's own, so new invoices and payments land in the same
 * accounts as the opening balances. Everything else keeps its old name.
 */
export function biscuitAccount(label: string): string {
  const t = label.toLowerCase();
  if (/receivable|debtors/.test(t)) return ACCOUNTS.debtors;
  if (/payable|creditors/.test(t) && !/vat|tax|paye|payroll|pension/.test(t)) return ACCOUNTS.creditors;
  if (/\bvat\b/.test(t) && !/ input/.test(t)) return ACCOUNTS.outputVat;
  if (/business (current|bank)|current account|\bbank\b/.test(t) && !/loan|charges|interest|fees/.test(t)) return ACCOUNTS.bank;
  return label;
}

/** Journal entries for opening balances on the conversion date, each against the opening balance account. */
export function openingEntries(balances: OpeningBalance[], date: string) {
  const createdAt = new Date().toISOString();
  return balances.map(b => ({
    entryDate: date,
    reference: 'OPENING',
    memo: `Opening balance: ${b.account}`,
    reconciled: true,
    createdAt,
    amount: Math.abs(b.amount),
    debitAccount: b.amount > 0 ? biscuitAccount(b.account) : OPENING_ACCOUNT,
    creditAccount: b.amount > 0 ? OPENING_ACCOUNT : biscuitAccount(b.account),
  }));
}
