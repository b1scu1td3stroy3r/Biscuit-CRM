// packages/storage/src/invoicing.ts
//
// Sales invoices: numbering, totals in any currency, due dates, payments,
// reminders (chasers) and credit holds. Pure functions, so they're testable
// and the same rules run on every device.
//
// UK VAT rules followed here:
// - invoice numbers are sequential and unique (a gap-free INV-0001 run)
// - a VAT invoice in another currency must also show the VAT in sterling,
//   so every invoice carries a GBP rate fixed when it's issued
// - the ledger is kept in GBP; differences between the rate at issue and the
//   amount that actually lands in the bank go to an exchange gains/losses account

import { ACCOUNTS, splitNet, VatCode, VatBasis, postingsForSalesInvoice, rateFor } from './vat';
import type { JournalEntry } from './db';

export const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'ZAR', 'INR', 'AED', 'SGD', 'HKD', 'CNY'] as const;
export type Currency = string;

export const FX_ACCOUNT = '7900 Exchange Rate Gains and Losses';

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number; // in the invoice currency, before VAT
  vatCode: VatCode;
}

export interface InvoicePayment {
  id: string;
  date: string;
  /** Amount received, in the invoice currency. */
  amount: number;
  /** What actually landed in the bank, in GBP (equals amount × rate for GBP invoices). */
  amountGBP: number;
  method: string;
  reference?: string;
}

export type InvoiceStatus = 'draft' | 'issued' | 'sent' | 'part_paid' | 'paid' | 'void';
export type ReminderStage = 'due_soon' | 'overdue_1' | 'overdue_2' | 'final';

export interface Invoice {
  id: string;
  number: string;
  contactId?: number;
  /** The customer's team-sync ID: local contact numbers differ between devices. */
  contactSyncId?: string;
  customerName: string;
  customerEmail: string;
  billingAddress?: string;
  issueDate?: string; // set when issued
  dueDate?: string;
  termsDays: number;
  currency: Currency;
  /** GBP per one unit of the invoice currency, fixed at issue. 1 for GBP. */
  fxRate: number;
  lines: InvoiceLine[];
  status: InvoiceStatus;
  payments: InvoicePayment[];
  reminders: { stage: ReminderStage; sentAt: string; to: string }[];
  sentAt?: string;
  sentTo?: string;
  notes?: string;
  /** Lead source carried from the deal, for campaign attribution. */
  source?: string;
  /** Moved in from another system: its sale was already in that system's books, so Biscuit doesn't post it again. */
  importedFrom?: string;
  createdAt: string;
  updatedAt: string;
}

const pence = (x: number) => Math.round(x * 100);
const money = (p: number) => p / 100;

export function lineNet(l: InvoiceLine): number {
  return money(pence((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)));
}

export interface InvoiceTotals {
  net: number;
  vat: number;
  gross: number;
  paid: number;
  balance: number;
  /** VAT and totals in GBP at the invoice rate (shown on non-GBP VAT invoices). */
  netGBP: number;
  vatGBP: number;
  grossGBP: number;
  byVat: { code: VatCode; rate: number; net: number; vat: number }[];
}

export function invoiceTotals(inv: Pick<Invoice, 'lines' | 'payments' | 'fxRate'>): InvoiceTotals {
  const groups = new Map<VatCode, number>();
  for (const l of inv.lines || []) groups.set(l.vatCode, (groups.get(l.vatCode) || 0) + pence(lineNet(l)));
  const byVat = [...groups.entries()].map(([code, p]) => {
    const s = splitNet(money(p), code);
    return { code, rate: rateFor(code), net: s.net, vat: s.vat };
  });
  const netP = byVat.reduce((a, g) => a + pence(g.net), 0);
  const vatP = byVat.reduce((a, g) => a + pence(g.vat), 0);
  const paidP = (inv.payments || []).reduce((a, p) => a + pence(Number(p.amount) || 0), 0);
  const rate = Number(inv.fxRate) || 1;
  const netGBP = byVat.reduce((a, g) => a + pence(g.net * rate), 0);
  const vatGBP = byVat.reduce((a, g) => a + pence(g.vat * rate), 0);
  return {
    net: money(netP),
    vat: money(vatP),
    gross: money(netP + vatP),
    paid: money(paidP),
    balance: money(Math.max(0, netP + vatP - paidP)),
    netGBP: money(netGBP),
    vatGBP: money(vatGBP),
    grossGBP: money(netGBP + vatGBP),
    byVat,
  };
}

/** Next number in the gap-free sequence, e.g. INV-0007. Drafts don't use up numbers. */
export function nextInvoiceNumber(existing: Pick<Invoice, 'number' | 'status'>[], prefix = 'INV'): string {
  const re = new RegExp(`^${prefix.replace(/[^A-Za-z0-9]/g, '')}-(\\d+)$`);
  let max = 0;
  for (const i of existing) {
    if (i.status === 'draft') continue;
    const m = re.exec(i.number || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export function isOpen(inv: Invoice): boolean {
  return ['issued', 'sent', 'part_paid'].includes(inv.status) && invoiceTotals(inv).balance > 0;
}

export function daysOverdue(inv: Invoice, today: string): number {
  if (!isOpen(inv) || !inv.dueDate) return 0;
  return Math.max(0, daysBetween(inv.dueDate, today));
}

/** Status for display: open invoices past their due date show as overdue. */
export function displayStatus(inv: Invoice, today: string): InvoiceStatus | 'overdue' {
  return daysOverdue(inv, today) > 0 ? 'overdue' : inv.status;
}

export function newDraft(p: { customerName: string; customerEmail: string; billingAddress?: string; contactId?: number; contactSyncId?: string; currency?: Currency; termsDays?: number; lines?: InvoiceLine[]; source?: string }, now = new Date().toISOString()): Invoice {
  return {
    id: globalThis.crypto.randomUUID(),
    number: '',
    contactId: p.contactId,
    contactSyncId: p.contactSyncId,
    customerName: p.customerName,
    customerEmail: p.customerEmail,
    billingAddress: p.billingAddress,
    termsDays: p.termsDays ?? 30,
    currency: p.currency || 'GBP',
    fxRate: 1,
    lines: p.lines?.length ? p.lines : [{ description: '', quantity: 1, unitPrice: 0, vatCode: 'standard' }],
    status: 'draft',
    payments: [],
    reminders: [],
    source: p.source,
    createdAt: now,
    updatedAt: now,
  };
}

/** A draft invoice for a won deal. */
export function draftFromDeal(contact: { id?: number; syncId?: string; name: string; company?: string; email: string; billingAddress?: string; dealValue?: number; leadSource?: string; source?: string; currency?: string }, termsDays = 30): Invoice {
  return newDraft({
    contactId: contact.id,
    contactSyncId: contact.syncId,
    customerName: contact.company || contact.name,
    customerEmail: contact.email,
    billingAddress: contact.billingAddress,
    currency: contact.currency || 'GBP',
    termsDays,
    source: contact.leadSource || contact.source,
    lines: [{ description: `Services for ${contact.company || contact.name}`, quantity: 1, unitPrice: Number(contact.dealValue) || 0, vatCode: 'standard' }],
  });
}

/** Problems that stop an invoice being issued. */
export function invoiceProblems(inv: Invoice): string[] {
  const out: string[] = [];
  if (!inv.customerName?.trim()) out.push('Add the customer name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inv.customerEmail || '')) out.push('Add a valid customer email.');
  if (!inv.lines.length || inv.lines.some(l => !l.description.trim())) out.push('Every line needs a description.');
  if (invoiceTotals(inv).gross <= 0) out.push('The invoice total must be more than zero.');
  if (inv.currency !== 'GBP' && !(inv.fxRate > 0)) out.push(`Enter the ${inv.currency} to GBP rate.`);
  return out;
}

/** Issues a draft: fixes number, dates and rate. */
export function issue(inv: Invoice, all: Invoice[], today: string, prefix = 'INV'): Invoice {
  if (inv.status !== 'draft') return inv;
  const problems = invoiceProblems(inv);
  if (problems.length) throw new Error(problems.join(' '));
  return {
    ...inv,
    number: nextInvoiceNumber(all, prefix),
    issueDate: today,
    dueDate: addDays(today, inv.termsDays),
    fxRate: inv.currency === 'GBP' ? 1 : inv.fxRate,
    status: 'issued',
    updatedAt: new Date().toISOString(),
  };
}

/** Ledger entries for issuing (invoice basis), in GBP. */
export function postingsForIssue(inv: Invoice): Omit<JournalEntry, 'id'>[] {
  const t = invoiceTotals(inv);
  return t.byVat.flatMap(g =>
    postingsForSalesInvoice({ date: inv.issueDate!, reference: inv.number, memo: `Invoice ${inv.number} to ${inv.customerName}${inv.currency !== 'GBP' ? ` (${inv.currency})` : ''}`, net: money(pence(g.net * inv.fxRate)), code: g.code })
  ) as any;
}

/**
 * Ledger entries for a payment. Invoice basis: bank against debtors, with any
 * exchange difference. Cash basis: the sale and its VAT are recognised now.
 */
export function postingsForPayment(inv: Invoice, p: InvoicePayment, basis: VatBasis): Omit<JournalEntry, 'id'>[] {
  const t = invoiceTotals(inv);
  const share = t.gross > 0 ? p.amount / t.gross : 0;
  const base = { entryDate: p.date, reference: inv.number, reconciled: false, createdAt: new Date().toISOString() };
  if (basis === 'cash') {
    // VAT when the money arrives, proportional to what was paid.
    const sale = t.byVat.flatMap(g =>
      postingsForSalesInvoice({ date: p.date, reference: inv.number, memo: `Payment for ${inv.number} from ${inv.customerName}`, net: money(pence(g.net * share * inv.fxRate)), code: g.code })
    );
    return [...sale, { ...base, memo: `Payment received for ${inv.number}`, debitAccount: ACCOUNTS.bank, creditAccount: ACCOUNTS.debtors, amount: p.amountGBP }] as any;
  }
  const atIssueRate = money(pence(p.amount * inv.fxRate));
  const out: any[] = [{ ...base, memo: `Payment received for ${inv.number}`, debitAccount: ACCOUNTS.bank, creditAccount: ACCOUNTS.debtors, amount: Math.min(p.amountGBP, atIssueRate) }];
  const diff = money(pence(p.amountGBP - atIssueRate));
  if (diff > 0) out.push({ ...base, memo: `Exchange gain on ${inv.number}`, debitAccount: ACCOUNTS.bank, creditAccount: FX_ACCOUNT, amount: diff });
  if (diff < 0) out.push({ ...base, memo: `Exchange loss on ${inv.number}`, debitAccount: FX_ACCOUNT, creditAccount: ACCOUNTS.debtors, amount: -diff });
  return out;
}

export function recordPayment(inv: Invoice, p: Omit<InvoicePayment, 'id'>): Invoice {
  if (!isOpen(inv)) throw new Error('This invoice is not open for payment.');
  const t = invoiceTotals(inv);
  if (!(p.amount > 0)) throw new Error('Enter the amount received.');
  if (pence(p.amount) > pence(t.balance)) throw new Error(`That is more than the ${inv.currency} ${t.balance.toFixed(2)} still owed.`);
  const payment = { ...p, id: globalThis.crypto.randomUUID() };
  const after = { ...inv, payments: [...inv.payments, payment] };
  const left = invoiceTotals(after).balance;
  return { ...after, status: left > 0 ? 'part_paid' : 'paid', updatedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------- reminders

export interface ReminderRule {
  stage: ReminderStage;
  /** Days relative to the due date: negative before, positive after. */
  offset: number;
  enabled: boolean;
}

export const DEFAULT_REMINDERS: ReminderRule[] = [
  { stage: 'due_soon', offset: -3, enabled: true },
  { stage: 'overdue_1', offset: 1, enabled: true },
  { stage: 'overdue_2', offset: 14, enabled: true },
  { stage: 'final', offset: 30, enabled: true },
];

export const STAGE_LABELS: Record<ReminderStage, string> = {
  due_soon: 'Due soon',
  overdue_1: 'First reminder',
  overdue_2: 'Second reminder',
  final: 'Final notice',
};

/** The latest reminder due today that hasn't been sent, or null. Never sends earlier stages after later ones. */
export function reminderDue(inv: Invoice, rules: ReminderRule[], today: string): ReminderStage | null {
  if (!isOpen(inv) || !inv.dueDate) return null;
  const sent = new Set(inv.reminders.map(r => r.stage));
  const order = rules.filter(r => r.enabled).sort((a, b) => a.offset - b.offset);
  const lastSentIdx = Math.max(-1, ...order.map((r, i) => (sent.has(r.stage) ? i : -1)));
  const age = daysBetween(inv.dueDate, today);
  let due: ReminderStage | null = null;
  order.forEach((r, i) => {
    if (i > lastSentIdx && age >= r.offset) due = r.stage;
  });
  return due;
}

function fmt(n: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export function formatMoney(n: number, currency: string): string {
  return fmt(n, currency);
}

export interface CompanyDetails {
  name: string;
  address?: string;
  email?: string;
  phone?: string;
  vatNumber?: string;
  companyNumber?: string;
  bankName?: string;
  sortCode?: string;
  accountNumber?: string;
  iban?: string;
  bic?: string;
  invoicePrefix?: string;
  footer?: string;
}

export function invoiceEmail(inv: Invoice, company: CompanyDetails): { subject: string; text: string } {
  const t = invoiceTotals(inv);
  return {
    subject: `Invoice ${inv.number} from ${company.name}`,
    text: [
      `Hello ${inv.customerName},`,
      '',
      `Please find attached invoice ${inv.number} for ${fmt(t.gross, inv.currency)}, due on ${ukDate(inv.dueDate)}.`,
      '',
      payLine(inv, company),
      '',
      'Thank you for your business.',
      '',
      company.name,
    ].join('\n'),
  };
}

export function reminderEmail(inv: Invoice, stage: ReminderStage, company: CompanyDetails, today: string): { subject: string; text: string } {
  const t = invoiceTotals(inv);
  const late = daysOverdue(inv, today);
  const amount = fmt(t.balance, inv.currency);
  const opening: Record<ReminderStage, string> = {
    due_soon: `A friendly note that invoice ${inv.number} for ${amount} is due on ${ukDate(inv.dueDate)}.`,
    overdue_1: `Invoice ${inv.number} for ${amount} was due on ${ukDate(inv.dueDate)} and we haven't received payment yet. If you've already paid, thank you, and please ignore this email.`,
    overdue_2: `Invoice ${inv.number} is now ${late} days overdue, with ${amount} outstanding. Please arrange payment, or reply to let us know when to expect it.`,
    final: `This is a final notice: invoice ${inv.number} is ${late} days overdue with ${amount} outstanding. Further orders are on hold until it's paid. Please contact us today if there's a problem.`,
  };
  const subjects: Record<ReminderStage, string> = {
    due_soon: `Invoice ${inv.number} is due on ${ukDate(inv.dueDate)}`,
    overdue_1: `Reminder: invoice ${inv.number} is overdue`,
    overdue_2: `Second reminder: invoice ${inv.number} is ${late} days overdue`,
    final: `Final notice: invoice ${inv.number}`,
  };
  return {
    subject: subjects[stage],
    text: [`Hello ${inv.customerName},`, '', opening[stage], '', payLine(inv, company), '', 'Thank you,', company.name].join('\n'),
  };
}

function payLine(inv: Invoice, c: CompanyDetails): string {
  const bits = [`Please pay by bank transfer quoting ${inv.number}`];
  if (c.sortCode && c.accountNumber && inv.currency === 'GBP') bits.push(`to sort code ${c.sortCode}, account ${c.accountNumber}${c.bankName ? ` (${c.bankName})` : ''}`);
  else if (c.iban) bits.push(`to IBAN ${c.iban}${c.bic ? `, BIC ${c.bic}` : ''}`);
  return `${bits.join(' ')}.`;
}

export function ukDate(iso?: string): string {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// ---------------------------------------------------------------- credit holds

/** Whether an invoice is for this customer (sync ID first, then the local number). */
export function belongsTo(inv: Pick<Invoice, 'contactId' | 'contactSyncId'>, contact: { id?: number; syncId?: string }): boolean {
  if (inv.contactSyncId && contact.syncId) return inv.contactSyncId === contact.syncId;
  return inv.contactId != null && inv.contactId === contact.id;
}

export interface CreditPolicy {
  /** Put a customer on hold once any invoice is this many days overdue (0 = off). */
  holdAfterDaysOverdue: number;
}

export const DEFAULT_CREDIT_POLICY: CreditPolicy = { holdAfterDaysOverdue: 30 };

export interface CreditContact {
  id?: number;
  syncId?: string;
  creditLimit?: number; // GBP; 0 or empty = no limit
  creditHold?: boolean; // put on hold by hand
  creditHoldReason?: string;
  creditReleaseUntil?: string; // a manager released the hold until this date
}

export interface CreditStatus {
  onHold: boolean;
  reasons: string[];
  outstandingGBP: number;
  oldestDaysOverdue: number;
  released: boolean;
}

export function creditStatus(contact: CreditContact, invoices: Invoice[], policy: CreditPolicy, today: string): CreditStatus {
  const mine = invoices.filter(i => belongsTo(i, contact) && isOpen(i));
  const outstandingGBP = money(mine.reduce((a, i) => a + pence(invoiceTotals(i).balance * i.fxRate), 0));
  const oldest = Math.max(0, ...mine.map(i => daysOverdue(i, today)));
  const reasons: string[] = [];
  if (contact.creditHold) reasons.push(contact.creditHoldReason ? `On hold: ${contact.creditHoldReason}` : 'Put on hold by hand');
  if (policy.holdAfterDaysOverdue > 0 && oldest >= policy.holdAfterDaysOverdue) reasons.push(`An invoice is ${oldest} days overdue`);
  if (contact.creditLimit && contact.creditLimit > 0 && outstandingGBP > contact.creditLimit) reasons.push(`Owes ${fmt(outstandingGBP, 'GBP')}, over the ${fmt(contact.creditLimit, 'GBP')} limit`);
  const released = !!contact.creditReleaseUntil && contact.creditReleaseUntil >= today && !contact.creditHold;
  return { onHold: reasons.length > 0 && !released, reasons, outstandingGBP, oldestDaysOverdue: oldest, released };
}

/** Whether a new order or invoice of this GBP value can go ahead. */
export function canTakeOrder(contact: CreditContact, invoices: Invoice[], policy: CreditPolicy, today: string, orderGBP = 0): { ok: boolean; reasons: string[] } {
  const s = creditStatus(contact, invoices, policy, today);
  if (s.onHold) return { ok: false, reasons: s.reasons };
  if (!s.released && contact.creditLimit && contact.creditLimit > 0 && s.outstandingGBP + orderGBP > contact.creditLimit) {
    return { ok: false, reasons: [`This order would take them to ${fmt(s.outstandingGBP + orderGBP, 'GBP')}, over their ${fmt(contact.creditLimit, 'GBP')} limit`] };
  }
  return { ok: true, reasons: [] };
}

/** Aged debtors in GBP buckets. */
export function agedDebtors(invoices: Invoice[], today: string) {
  const b = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
  for (const i of invoices) {
    if (!isOpen(i)) continue;
    const gbp = pence(invoiceTotals(i).balance * i.fxRate);
    const d = daysOverdue(i, today);
    const key = d === 0 ? 'current' : d <= 30 ? 'd1_30' : d <= 60 ? 'd31_60' : d <= 90 ? 'd61_90' : 'd90plus';
    (b as any)[key] += gbp;
    b.total += gbp;
  }
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, money(v)])) as typeof b;
}
