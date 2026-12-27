// packages/storage/src/cis.ts
//
// The Construction Industry Scheme, both ways round: tax a contractor holds
// back from subcontractors and pays to HMRC, and tax held back from this
// business by its own customers.
//
// Biscuit works out the deductions, keeps the records and makes the
// statements. It doesn't verify subcontractors or send returns: both are done
// on HMRC's own service, with the figures from here.

import { db, JournalEntry } from './db';
import { liveEntries, posting } from './postings';
import { validDate } from './leave';
import { toIsoDate } from './dates';
import { accountCode, ACCOUNTS } from './vat';

export const CIS_KEY = 'biscuit_cis';
/** Money held back from a customer's payment. It settles the invoice, but doesn't reach the bank. */
export const CIS_METHOD = 'CIS tax deducted';
export const CIS_ACCOUNTS = { owed: '2210 CIS Tax Owed to HMRC', suffered: '1150 CIS Tax Deducted by Customers' } as const;

export type CisRate = 0 | 20 | 30;
export const CIS_RATES: { rate: CisRate; label: string }[] = [
  { rate: 20, label: '20%: registered, and HMRC has verified them' },
  { rate: 30, label: '30%: not registered, or HMRC couldn’t verify them' },
  { rate: 0, label: 'None: HMRC says they have gross payment status' },
];
export interface Subcontractor { name: string; rate: CisRate; utr?: string; verification?: string }
export interface CisSettings { subs: Record<string, Subcontractor> }
export const subKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export async function loadCis(): Promise<CisSettings> {
  const v = (await db.settings.get(CIS_KEY))?.value as CisSettings | undefined;
  return { subs: v?.subs && typeof v.subs === 'object' ? v.subs : {} };
}
export async function saveSubcontractor(s: Subcontractor): Promise<void> {
  if (!s.name.trim()) throw new Error('Add the subcontractor’s name.');
  if (s.utr && !/^\d{10}$/.test(s.utr.replace(/\s/g, ''))) throw new Error('A tax reference (UTR) is 10 digits.');
  await db.transaction('rw', db.settings, async () => {
    const all = await loadCis();
    await db.settings.put({ key: CIS_KEY, value: { subs: { ...all.subs, [subKey(s.name)]: { ...s, name: s.name.trim(), utr: s.utr?.replace(/\s/g, '') || undefined } } }, updatedAt: new Date().toISOString() });
  });
}

/** What's held back on a bill, kept with it. Amounts are in pounds. */
export interface BillCis { rate: CisRate; /** Materials and hired plant the subcontractor paid for, before VAT. */ materials: number; deducted: number; /** What the bill came to before the deduction, VAT included. */ billed: number }

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);

/** Tax is held back on the labour: the bill before VAT, less materials. */
export function cisOn(net: number, gross: number, materials: number, rate: CisRate): BillCis {
  if (!(materials >= 0) || pence(materials) > pence(net)) throw new Error('Materials can’t be more than the bill before VAT.');
  return { rate, materials: pence(materials) / 100, deducted: Math.round(((pence(net) - pence(materials)) * rate) / 100) / 100, billed: pence(gross) / 100 };
}

/** The part of paying a bill that goes to HMRC instead of the subcontractor. */
export function cisPosting(cis: BillCis | undefined, date: string, reference: string, who: string): JournalEntry[] {
  if (!cis || !(cis.deducted > 0)) return [];
  return [{ entryDate: date, reference, memo: `CIS tax held back from ${who}`, debitAccount: ACCOUNTS.creditors, creditAccount: CIS_ACCOUNTS.owed, amount: cis.deducted, reconciled: true, createdAt: new Date().toISOString() }];
}

// ---- tax months ----

/** Tax months run from the 6th to the 5th. Named by the month they end in, as HMRC does: "2027-01" is 6 December to 5 January. */
export function taxMonth(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const n = y * 12 + (m - 1) + (d >= 6 ? 1 : 0);
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}
export function monthDates(tm: string): { from: string; to: string; returnBy: string; payBy: string } {
  const [y, m] = tm.split('-').map(Number);
  const before = new Date(Date.UTC(y, m - 2, 6)).toISOString().slice(0, 10);
  return { from: before, to: `${tm}-05`, returnBy: `${tm}-19`, payBy: `${tm}-22` };
}

export interface CisRow { name: string; rate: CisRate; utr?: string; verification?: string; paid: number; materials: number; deducted: number; bills: { reference: string; date: string; paid: number; materials: number; deducted: number }[] }
interface PaidBill { cis?: BillCis; status?: string; settledAt?: string; counterparty?: string; netAmount?: number; invoiceNumber?: string; reference?: string }

/** What was paid to each subcontractor in a tax month. "Paid" is before VAT and before the deduction, as the return asks. */
export function monthRows(bills: PaidBill[], tm: string, settings: CisSettings): CisRow[] {
  const by = new Map<string, CisRow>();
  for (const b of bills) {
    if (!b.cis || b.status !== 'Settled' || !validDate(b.settledAt) || taxMonth(b.settledAt!) !== tm) continue;
    const name = b.counterparty || 'Unnamed';
    const known = settings.subs[subKey(name)];
    // A rate can change part-way through a month, and each needs its own statement.
    const key = `${subKey(name)}|${b.cis.rate}`;
    const r = by.get(key) ?? { name: known?.name ?? name, rate: b.cis.rate, utr: known?.utr, verification: known?.verification, paid: 0, materials: 0, deducted: 0, bills: [] };
    const paid = pence(b.netAmount) / 100;
    r.bills.push({ reference: b.invoiceNumber || b.reference || '', date: b.settledAt!, paid, materials: b.cis.materials, deducted: b.cis.deducted });
    r.paid = (pence(r.paid) + pence(paid)) / 100;
    r.materials = (pence(r.materials) + pence(b.cis.materials)) / 100;
    r.deducted = (pence(r.deducted) + pence(b.cis.deducted)) / 100;
    by.set(key, r);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const SOURCE = (tm: string) => `cispaid:${tm}`;
export const paidToHmrc = (ledger: JournalEntry[], tm: string) => liveEntries(ledger).find((e) => e.source === SOURCE(tm));

/** Records a month's payment to HMRC. The bank line that follows ticks it off. */
export async function recordHmrcPayment(tm: string, date: string): Promise<number> {
  return db.transaction('rw', db.journalEntries, db.table('financialTransactions'), db.settings, async () => {
    if (!validDate(date)) throw new Error('Choose the date it was paid.');
    if (paidToHmrc(await db.journalEntries.toArray(), tm)) throw new Error('That month is already marked as paid.');
    const total = monthRows((await db.table('financialTransactions').toArray()) as PaidBill[], tm, await loadCis()).reduce((t, r) => t + pence(r.deducted), 0) / 100;
    if (!(total > 0)) throw new Error('Nothing was held back that month.');
    await db.journalEntries.bulkAdd(posting([{ entryDate: date, reference: `CIS-${tm}`, memo: `CIS tax paid to HMRC for the month to ${tm}-05`, debitAccount: CIS_ACCOUNTS.owed, creditAccount: ACCOUNTS.bank, amount: total, reconciled: false, createdAt: new Date().toISOString() } as JournalEntry], SOURCE(tm)));
    return total;
  });
}

/** Tax held back and not yet paid to HMRC, by tax month. A payment recorded for a month clears that month. Any other clears the oldest first. */
export function cisOwed(ledger: JournalEntry[]): { due: string; amount: number }[] {
  const code = accountCode(CIS_ACCOUNTS.owed), by = new Map<string, number>();
  let other = 0;
  const add = (tm: string, n: number) => by.set(tm, (by.get(tm) ?? 0) + n);
  for (const e of liveEntries(ledger)) {
    const side = Number(accountCode(e.creditAccount) === code) - Number(accountCode(e.debitAccount) === code), date = toIsoDate(e.entryDate);
    if (!side || !date) continue;
    const month = /^cispaid:(\d{4}-\d{2})$/.exec(e.source ?? '')?.[1];
    if (side === 1) add(taxMonth(date), pence(e.amount)); else if (month) add(month, -pence(e.amount)); else other += pence(e.amount);
  }
  for (const [tm, n] of by) if (n < 0) { other -= n; by.delete(tm); }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).flatMap(([tm, n]) => {
    const clears = Math.min(other, n);
    other -= clears;
    return n > clears ? [{ due: monthDates(tm).payBy, amount: (n - clears) / 100 }] : [];
  });
}

/** Tax customers have held back from this business in a tax year. */
export function sufferedIn(ledger: JournalEntry[], from: string, to: string): number {
  return liveEntries(ledger).reduce((t, e) => t + (e.debitAccount === CIS_ACCOUNTS.suffered && e.entryDate >= from && e.entryDate <= to ? pence(e.amount) : 0), 0) / 100;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });

/** The payment and deduction statement a contractor must give a subcontractor. */
export function statementHtml(r: CisRow, tm: string, contractor: { name?: string; address?: string }, employerRef: string): string {
  const row = (a: string, b: string) => `<tr><th>${a}</th><td>${b}</td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>CIS statement ${esc(r.name)} ${esc(tm)}</title><style>body{font:14px system-ui,sans-serif;margin:40px;color:#111}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{text-align:left;padding:8px;border-bottom:1px solid #ccc}td{text-align:right}h1{font-size:20px}</style></head><body>
<h1>Construction Industry Scheme: payment and deduction statement</h1>
<p><b>${esc(contractor.name || 'Contractor')}</b><br>${esc(contractor.address || '').replace(/\n/g, '<br>')}</p>
<table>${row('Contractor’s employer’s reference', esc(employerRef) || '')}${row('Payment made in the tax month ended', esc(`5 ${new Date(`${tm}-05T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`))}${row('Subcontractor', esc(r.name))}${row('Subcontractor’s unique taxpayer reference (UTR)', esc(r.utr || ''))}${r.rate === 30 ? row('Verification number', esc(r.verification || '')) : ''}${row('Gross amount paid, without VAT (A)', gbp(r.paid))}${row('Less cost of materials (B)', gbp(r.materials))}${row('Amount liable to deduction', gbp((pence(r.paid) - pence(r.materials)) / 100))}${row(`Amount deducted, at ${r.rate}% (C)`, gbp(r.deducted))}${row('Amount payable, without VAT (A less C)', gbp((pence(r.paid) - pence(r.deducted)) / 100))}</table>
<p>Keep this safe. You’ll need it to claim the deduction against your tax.</p></body></html>`;
}

export const returnCsv = (rows: CisRow[], tm: string): unknown[][] => [
  ['CIS monthly return figures', `Tax month ended ${tm}-05`], [],
  ['Subcontractor', 'UTR', 'Verification number', 'Rate %', 'Total payments, without VAT', 'Cost of materials', 'Total deducted'],
  ...rows.map((r) => [r.name, r.utr ?? '', r.verification ?? '', r.rate, r.paid.toFixed(2), r.materials.toFixed(2), r.deducted.toFixed(2)]),
];
