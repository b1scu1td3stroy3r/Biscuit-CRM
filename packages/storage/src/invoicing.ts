// packages/storage/src/invoicing.ts
//
// Sales invoices: numbering, totals in any currency, due dates, payments,
// reminders (chasers) and credit holds. Pure functions, so they're testable
// and the same rules run on every device.
//
// UK VAT rules followed here:
// - invoice numbers are sequential and unique (a gap-free INV-0001 run)
// - a VAT invoice in another currency must also show the VAT in sterling,
//   so every invoice carries a rate fixed when it's issued
// - the ledger is kept in the home currency, pounds unless the company chose
//   another (homeCurrency.ts). Fields named GBP hold that; differences between the rate at issue and the
//   amount that actually lands in the bank go to an exchange gains/losses account

import { country, here, locale, taxWord } from './country';
import { ownTax } from './taxRates';
import { ACCOUNTS, splitNet, VatCode, VatBasis, postingsForSale, rateFor, taxLabel, usualCode, VAT_CODES } from './vat';
import { CIS_ACCOUNTS, CIS_METHOD } from './cis';
import { heldIn } from './cardPayouts';
import type { JournalEntry } from './db';
import { home, isHome, ukTax } from './homeCurrency';

export const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'ZAR', 'INR', 'AED', 'SGD', 'HKD', 'CNY'] as const;
export type Currency = string;

export const FX_ACCOUNT = '7900 Exchange Rate Gains and Losses';

/** A credit note taken off an invoice: it lowers what is owed, but no money moved. */
export const CREDIT_METHOD = 'Credit note';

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
  /** What actually landed in the bank, in the home currency (equals amount × rate for an invoice in it). */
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
  /** When the work was done or the goods delivered, which UK invoices must show. The invoice date if left empty. */
  supplyDate?: string;
  termsDays: number;
  currency: Currency;
  /** Home currency for one unit of the invoice currency, fixed at issue. 1 if they're the same. */
  fxRate: number;
  lines: InvoiceLine[];
  status: InvoiceStatus;
  payments: InvoicePayment[];
  reminders: { stage: ReminderStage; sentAt: string; to: string }[];
  sentAt?: string;
  sentTo?: string;
  notes?: string;
  /** Where the customer can pay by card (payLinks.ts). */
  payLink?: import('./payLinks').PayLink;
  /** Where the customer can pay with PayPal (paypalLinks.ts). */
  paypalLink?: import('./paypalLinks').PayPalLink;
  /** Lead source carried from the deal, for campaign attribution. */
  source?: string;
  /** The day it was voided, which is when that counts in the books. */
  voidedAt?: string;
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
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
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

export function newDraft(p: { customerName: string; customerEmail: string; billingAddress?: string; contactId?: number; contactSyncId?: string; currency?: Currency; termsDays?: number; lines?: InvoiceLine[]; source?: string; vatCode?: VatCode }, now = new Date().toISOString()): Invoice {
  return {
    id: globalThis.crypto.randomUUID(),
    number: '',
    contactId: p.contactId,
    contactSyncId: p.contactSyncId,
    customerName: p.customerName,
    customerEmail: p.customerEmail,
    billingAddress: p.billingAddress,
    termsDays: p.termsDays ?? 30,
    currency: p.currency || home(),
    fxRate: 1,
    lines: p.lines?.length ? p.lines : [{ description: '', quantity: 1, unitPrice: 0, vatCode: p.vatCode ?? usualCode() }],
    status: 'draft',
    payments: [],
    reminders: [],
    source: p.source,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * What a new line starts on. Only a VAT-registered business may charge VAT, so
 * without a VAT number it starts with none.
 */
export const startingVat = (company?: Pick<CompanyDetails, 'vatNumber'>, customer?: { taxCode?: string }): VatCode => (!ukTax() ? customerTax(customer) ?? usualCode() : !company || company.vatNumber?.trim() ? 'standard' : 'outside_scope');
/** What a stock item is sold with. Its own rate only counts for a business that charges VAT. */
export const stockVat = (item?: { vatCode?: VatCode }, company?: Pick<CompanyDetails, 'vatNumber'>, customer?: { taxCode?: string }): VatCode => { const always = customerTax(customer); if (always) return always; const usual = startingVat(company); return (usual === 'standard' || (!ukTax() && VAT_CODES.some((c) => c.code === item?.vatCode))) && item?.vatCode ? item.vatCode : usual; };
/** What a customer is always charged, such as another state's rate or none. Only while it's one of the business's rates. */
export const customerTax = (c?: { taxCode?: string }): VatCode | undefined => (!ukTax() ? VAT_CODES.find((x) => x.code === c?.taxCode)?.code : undefined);
/** Says so if VAT is about to be charged with no VAT number saved, or left off by a business that has one. */
export function vatProblem(lines: Pick<InvoiceLine, 'vatCode' | 'quantity' | 'unitPrice'>[], company?: Pick<CompanyDetails, 'vatNumber'>): string | null {
  if (!company) return null;
  if (!ukTax()) {
    const old = lines.find((l) => ownTax(l.vatCode) && !VAT_CODES.some((c) => c.code === l.vatCode));
    if (old) return `“${taxLabel(old.vatCode)}” isn’t one of your rates any more. Choose another, unless this was agreed before it changed.`;
    const { taxNumber } = here();
    return country() !== 'XX' && taxNumber && !company.vatNumber?.trim() && lines.some((l) => rateFor(l.vatCode) > 0) ? `This adds ${taxWord()}, but there’s no ${taxNumber} in your invoice settings. Invoices there usually have to show it.` : null;
  }
  if (company.vatNumber?.trim()) {
    return lines.some((l) => l.vatCode === 'outside_scope' && l.quantity * l.unitPrice !== 0) ? 'Your business has a VAT number, but this has a line with no VAT on it. Choose the line’s VAT rate, unless it really is outside the scope of VAT.' : null;
  }
  return lines.some((l) => rateFor(l.vatCode) > 0) ? 'This adds VAT, but your business details have no VAT number. You can only charge VAT if you’re registered. If you are, add the number; if not, choose “Outside the scope of VAT”.' : null;
}

/** A draft invoice for a won deal. */
export function draftFromDeal(contact: { id?: number; syncId?: string; name: string; company?: string; email: string; billingAddress?: string; dealValue?: number; leadSource?: string; source?: string; currency?: string }, termsDays = 30, vatCode: VatCode = usualCode()): Invoice {
  return newDraft({
    contactId: contact.id,
    contactSyncId: contact.syncId,
    customerName: contact.company || contact.name,
    customerEmail: contact.email,
    billingAddress: contact.billingAddress,
    currency: contact.currency || home(),
    termsDays,
    source: contact.leadSource || contact.source,
    lines: [{ description: `Services for ${contact.company || contact.name}`, quantity: 1, unitPrice: Number(contact.dealValue) || 0, vatCode }],
  });
}

/**
 * Whether a customer's deal already has an invoice, counting ones issued before
 * invoices had their own records (only the customer's status shows those).
 */
export function isAlreadyInvoiced(contact: { id?: number; syncId?: string; invoiceStatus?: string; invoiceNumber?: string }, invoices: Invoice[]): boolean {
  const mine = invoices.filter(i => belongsTo(i, contact));
  if (mine.some(i => i.status !== 'void')) return true;
  if (mine.some(i => i.number === contact.invoiceNumber)) return false; // the one it points at was voided
  return ['Issued', 'Sent', 'Overdue', 'Paid'].includes(contact.invoiceStatus || '');
}

/** One thing a customer can pay: an unpaid invoice, a draft, or a deal that hasn't been invoiced. */
export interface AmountDue<C> {
  key: string;
  contact?: C;
  invoice?: Invoice;
  customer: string;
  number: string;
  currency: Currency;
  owed: number;
  status: InvoiceStatus | 'overdue' | 'not_invoiced';
}

/**
 * What customers owe, one row for each invoice, longest overdue first. A deal's
 * value only counts while it has no invoice: after that the invoice says what's owed.
 */
export function amountsDue<C extends { id?: number; syncId?: string; name: string; company?: string; dealValue?: number; currency?: string; invoiceStatus?: string; invoiceNumber?: string }>(contacts: C[], invoices: Invoice[], today: string, dealVat: VatCode = usualCode()): AmountDue<C>[] {
  const rank = (i: Invoice) => (isOpen(i) ? 0 : 1);
  const rows: AmountDue<C>[] = invoices
    .filter((i) => (isOpen(i) || i.status === 'draft') && invoiceTotals(i).balance > 0)
    .sort((a, b) => rank(a) - rank(b) || (a.dueDate || '').localeCompare(b.dueDate || '') || (a.number || '').localeCompare(b.number || ''))
    .map((i) => ({ key: i.id, contact: contacts.find((c) => belongsTo(i, c)), invoice: i, customer: i.customerName, number: i.number || '', currency: i.currency, owed: invoiceTotals(i).balance, status: displayStatus(i, today) }));
  for (const c of contacts) {
    const net = Number(c.dealValue) || 0;
    if (net <= 0 || c.invoiceStatus === 'Paid' || invoices.some((i) => i.status !== 'void' && belongsTo(i, c))) continue;
    // Invoiced before invoices had their own records: still owed, but there's nothing to issue.
    const old = isAlreadyInvoiced(c, invoices);
    rows.push({ key: `deal-${c.id}`, contact: c, customer: c.company || c.name, number: (old && c.invoiceNumber) || '', currency: (c.currency || home()) as Currency, owed: splitNet(net, old ? 'standard' : dealVat).gross, status: old ? 'issued' : 'not_invoiced' });
  }
  return rows;
}

/** A payment in pounds, split the way its invoice is: a zero-rated sale has no VAT in it. */
export function paymentSplit(inv: Invoice, amount: number): { gross: number; vat: number; net: number } {
  const t = invoiceTotals(inv);
  const gross = pence(amount * (Number(inv.fxRate) || 1));
  const whole = pence(t.netGBP) + pence(t.vatGBP);
  const vat = whole ? Math.round((gross * pence(t.vatGBP)) / whole) : 0;
  return { gross: money(gross), vat: money(vat), net: money(gross - vat) };
}

/** The VAT code a credit note to this customer should carry, when all their invoices agree. Open ones count first. */
export function creditVatCode(contact: { id?: number; syncId?: string; invoiceNumber?: string }, invoices: Invoice[]): VatCode | undefined {
  const mine = invoices.filter(i => belongsTo(i, contact) && i.status !== 'void' && i.status !== 'draft');
  const open = mine.filter(isOpen);
  const codes = new Set((open.length ? open : mine).flatMap(i => i.lines.map(l => l.vatCode)));
  return codes.size === 1 ? [...codes][0] : undefined;
}

/** Numbers used by more than one invoice, which HMRC doesn't allow. */
export function duplicateNumbers(invoices: Pick<Invoice, 'number' | 'status'>[]): string[] {
  const seen = new Set<string>(), twice = new Set<string>();
  for (const i of invoices) {
    if (i.status === 'draft' || !i.number) continue;
    if (seen.has(i.number)) twice.add(i.number);
    seen.add(i.number);
  }
  return [...twice].sort();
}

/** Problems that stop an invoice being issued. */
export function invoiceProblems(inv: Invoice, opts: { emailOptional?: boolean } = {}): string[] {
  const out: string[] = [];
  if (!inv.customerName?.trim()) out.push('Add the customer name.');
  if (!(opts.emailOptional && !inv.customerEmail) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inv.customerEmail || '')) out.push('Add a valid customer email.');
  if (!inv.lines.length || inv.lines.some(l => !l.description.trim())) out.push('Every line needs a description.');
  if (invoiceTotals(inv).gross <= 0) out.push('The invoice total must be more than zero.');
  if (!isHome(inv.currency) && !(inv.fxRate > 0)) out.push(`Enter the ${inv.currency} to ${home()} rate.`);
  return out;
}

/** What a UK invoice must show that this one hasn't got yet. Worth fixing before it goes out, but it doesn't stop it. */
export function invoiceGaps(inv: Pick<Invoice, 'billingAddress'>, company: CompanyDetails): string[] {
  const out: string[] = [];
  if (!company.name?.trim()) out.push('your business name');
  if (!company.address?.trim()) out.push('your address');
  if (!company.email?.trim() && !company.phone?.trim()) out.push('your email or phone number');
  if (!inv.billingAddress?.trim()) out.push('the customer’s address');
  return out;
}

/**
 * VAT normally belongs to the day of supply unless the invoice follows within
 * 14 days (VAT Notice 700, tax points). Biscuit records it on the invoice date,
 * so say so when that could be the wrong VAT period.
 */
export function lateInvoiceNote(inv: Pick<Invoice, 'supplyDate' | 'lines'>, company: Pick<CompanyDetails, 'vatNumber'>, today: string): string | null {
  if (!ukTax() || !company.vatNumber?.trim() || !inv.supplyDate || !inv.lines.some((l) => rateFor(l.vatCode) > 0) || daysBetween(inv.supplyDate, today) <= 14) return null;
  return 'You supplied this more than 14 days ago, so its VAT normally belongs to the supply date. Biscuit CRM records it on the invoice date: if that’s in a different VAT period, check with your accountant.';
}

/** Issues a draft: fixes number, dates and rate. */
export function issue(inv: Invoice, all: Pick<Invoice, 'number' | 'status'>[], today: string, prefix = 'INV', opts: { emailOptional?: boolean } = {}): Invoice {
  if (inv.status !== 'draft') return inv;
  const problems = invoiceProblems(inv, opts);
  if (problems.length) throw new Error(problems.join(' '));
  return {
    ...inv,
    number: nextInvoiceNumber(all, prefix),
    issueDate: today,
    dueDate: addDays(today, inv.termsDays),
    supplyDate: inv.supplyDate || today,
    fxRate: isHome(inv.currency) ? 1 : inv.fxRate,
    status: 'issued',
    updatedAt: new Date().toISOString(),
  };
}

/** Ledger entries for issuing (invoice basis), in GBP. They add up to the invoice's own sterling totals. */
export function postingsForIssue(inv: Invoice): Omit<JournalEntry, 'id'>[] {
  return invoiceTotals(inv).byVat.flatMap(g =>
    postingsForSale({ date: inv.issueDate!, reference: inv.number, memo: `Invoice ${inv.number} to ${inv.customerName}${!isHome(inv.currency) ? ` (${inv.currency})` : ''}`, net: money(pence(g.net * inv.fxRate)), vat: money(pence(g.vat * inv.fxRate)), code: g.code })
  );
}

/**
 * Ledger entries for a payment. Invoice basis: bank against debtors. Cash
 * basis: the sale and its VAT are recognised now, in proportion to what was
 * paid. On both, the debt cleared is worth its sterling value at the invoice
 * rate, and any difference from what reached the bank is an exchange gain or loss.
 *
 * Each share is worked out from the running total paid, so pennies lost to
 * rounding on one part payment are made up on the next and the last one leaves nothing over.
 */
export function postingsForPayment(inv: Invoice, p: InvoicePayment, basis: VatBasis): Omit<JournalEntry, 'id'>[] {
  if (p.method === CREDIT_METHOD) return [];
  const t = invoiceTotals(inv);
  const gross = pence(t.gross);
  if (gross <= 0) return [];
  const at = inv.payments.findIndex(x => x.id === p.id);
  const earlier = (at === -1 ? inv.payments : inv.payments.slice(0, at)).filter(x => x.method !== CREDIT_METHOD);
  const before = earlier.reduce((a, x) => a + pence(x.amount), 0);
  const after = before + pence(p.amount);
  const share = (total: number) => Math.round((total * after) / gross) - Math.round((total * before) / gross);

  const groups = t.byVat.map(g => ({ code: g.code, net: pence(g.net * inv.fxRate), vat: pence(g.vat * inv.fxRate) }));
  const cleared = share(groups.reduce((a, g) => a + g.net + g.vat, 0));
  const received = isHome(inv.currency) ? cleared : pence(p.amountGBP);
  const createdAt = new Date().toISOString();
  const base = { entryDate: p.date, reference: inv.number, reconciled: false, createdAt };
  const out: Omit<JournalEntry, 'id'>[] = [];

  if (basis === 'cash') {
    const parts = groups.map(g => ({ code: g.code, net: share(g.net), vat: share(g.vat) }));
    // Give any odd penny to the largest line, so the sale equals the debt cleared.
    const odd = cleared - parts.reduce((a, g) => a + g.net + g.vat, 0);
    if (odd) parts.reduce((a, b) => (b.net > a.net ? b : a)).net += odd;
    for (const g of parts) out.push(...postingsForSale({ date: p.date, reference: inv.number, memo: `Payment for ${inv.number} from ${inv.customerName}`, net: money(g.net), vat: money(g.vat), code: g.code, createdAt }));
  }

  const memo = `Payment received for ${inv.number}`;
  const settled = Math.min(received, cleared);
  // Tax a customer holds back settles the invoice, but HMRC has it, not the bank.
  if (p.method === CIS_METHOD) return [...out, { ...base, memo: `CIS tax held back by ${inv.customerName} from ${inv.number}`, reconciled: true, debitAccount: CIS_ACCOUNTS.suffered, creditAccount: ACCOUNTS.debtors, amount: money(cleared) }];
  // Stripe and PayPal hold money until it's paid out (cardPayouts.ts).
  if (settled > 0) out.push({ ...base, memo, debitAccount: heldIn(p.method) ?? ACCOUNTS.bank, creditAccount: ACCOUNTS.debtors, amount: money(settled) });
  // Exchange differences are outside the scope of VAT, so they stay out of the return.
  const fx = { ...base, vatCode: 'outside_scope' as const, vatRate: 0 };
  if (received > cleared) out.push({ ...fx, memo: `Exchange gain on ${inv.number}`, debitAccount: ACCOUNTS.bank, creditAccount: FX_ACCOUNT, amount: money(received - cleared) });
  if (received < cleared) out.push({ ...fx, memo: `Exchange loss on ${inv.number}`, debitAccount: FX_ACCOUNT, creditAccount: ACCOUNTS.debtors, amount: money(cleared - received) });
  return out;
}

/**
 * What a cash-basis invoice still has to count when the business leaves the
 * cash accounting scheme: the sale and VAT on whatever hasn't been paid or
 * credited. Uses the same running shares as payments, so nothing is lost or
 * counted twice between the two.
 */
export function postingsForOutstanding(inv: Invoice, date: string): Omit<JournalEntry, 'id'>[] {
  const t = invoiceTotals(inv);
  const gross = pence(t.gross);
  if (gross <= 0 || !isOpen(inv)) return [];
  const sum = (credits: boolean) => inv.payments.filter(p => (p.method === CREDIT_METHOD) === credits).reduce((a, p) => a + pence(p.amount), 0);
  const paid = sum(false), upTo = gross - sum(true);
  const share = (total: number) => Math.round((total * upTo) / gross) - Math.round((total * paid) / gross);
  return t.byVat.flatMap(g => postingsForSale({
    date, reference: inv.number, memo: `Invoice ${inv.number} to ${inv.customerName} (unpaid when leaving cash accounting)`,
    net: money(share(pence(g.net * inv.fxRate))), vat: money(share(pence(g.vat * inv.fxRate))), code: g.code,
  }));
}

/** `id` is given when the payment comes from a bank line, so two people matching the same line record one payment. */
export function recordPayment(inv: Invoice, p: Omit<InvoicePayment, 'id'> & { id?: string }): Invoice {
  if (!isOpen(inv)) throw new Error('This invoice is not open for payment.');
  const t = invoiceTotals(inv);
  if (!(p.amount > 0)) throw new Error('Enter the amount received.');
  if (pence(p.amount) > pence(t.balance)) throw new Error(`That is more than the ${inv.currency} ${t.balance.toFixed(2)} still owed.`);
  const payment = { ...p, id: p.id ?? globalThis.crypto.randomUUID() };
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
    return new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export function formatMoney(n: number, currency: string): string {
  return fmt(n, currency);
}

/** A price each, which can be a fraction of a penny after a discount. */
export function formatUnitPrice(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat(locale(), { style: 'currency', currency, maximumFractionDigits: 4 }).format(n);
  } catch {
    return `${currency} ${n}`;
  }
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

/** "Sort code 12-34-56   Account 12345678", in the words used where the company is. Empty if it's not all there. */
export function localAccount(c: Pick<CompanyDetails, 'sortCode' | 'accountNumber'>, gap = '   '): string {
  const { bankCode, ibanOnly } = here();
  if (!c.accountNumber || ibanOnly || (bankCode && !c.sortCode)) return '';
  const digits = String(c.sortCode ?? '').replace(/[\s-]/g, '');
  const code = bankCode === 'Sort code' && /^\d{6}$/.test(digits) ? digits.replace(/(\d\d)(?=\d)/g, '$1-') : c.sortCode;
  return `${bankCode ? `${bankCode} ${code}${gap}` : ''}Account ${c.accountNumber}`;
}

function payLine(inv: Invoice, c: CompanyDetails): string {
  const bits = [`Please pay by bank transfer quoting ${inv.number}`];
  // Another currency usually has to go to the IBAN.
  const local = inv.currency === here().currency ? localAccount(c, ', ') : '';
  if (local) bits.push(`to ${/^[A-Z]{2}/.test(local) ? local : local[0].toLowerCase() + local.slice(1)}${c.bankName ? ` (${c.bankName})` : ''}`.replace(', Account', ', account'));
  else if (c.iban) bits.push(`to IBAN ${c.iban}${c.bic ? `, BIC ${c.bic}` : ''}`);
  const card = inv.payLink && !inv.payLink.closed && inv.payLink.amount === invoiceTotals(inv).balance ? `\n\nOr pay by card: ${inv.payLink.url}` : '';
  const paypal = inv.paypalLink && !inv.paypalLink.closed && inv.paypalLink.amount === invoiceTotals(inv).balance ? `\n\nOr pay with PayPal: ${inv.paypalLink.url}` : '';
  return `${bits.join(' ')}.${card}${paypal}`;
}

export function ukDate(iso?: string): string {
  if (!iso) return '';
  const day = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  // Something that isn't a date is shown as it was typed.
  return isNaN(day.getTime()) ? iso : day.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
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
  if (contact.creditLimit && contact.creditLimit > 0 && outstandingGBP > contact.creditLimit) reasons.push(`Owes ${fmt(outstandingGBP, home())}, over the ${fmt(contact.creditLimit, home())} limit`);
  const released = !!contact.creditReleaseUntil && contact.creditReleaseUntil >= today && !contact.creditHold;
  return { onHold: reasons.length > 0 && !released, reasons, outstandingGBP, oldestDaysOverdue: oldest, released };
}

/** Whether a new order or invoice of this GBP value can go ahead. */
export function canTakeOrder(contact: CreditContact, invoices: Invoice[], policy: CreditPolicy, today: string, orderGBP = 0): { ok: boolean; reasons: string[] } {
  const s = creditStatus(contact, invoices, policy, today);
  if (s.onHold) return { ok: false, reasons: s.reasons };
  if (!s.released && contact.creditLimit && contact.creditLimit > 0 && s.outstandingGBP + orderGBP > contact.creditLimit) {
    return { ok: false, reasons: [`This order would take them to ${fmt(s.outstandingGBP + orderGBP, home())}, over their ${fmt(contact.creditLimit, home())} limit`] };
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
