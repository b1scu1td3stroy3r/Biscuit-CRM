// packages/storage/src/invoiceStore.ts
//
// The one place invoices are issued, paid, credited, chased and voided. Every
// screen goes through here, so a sale reaches the ledger once whichever button
// was used. Each change reads the invoice again inside a database transaction:
// a screen's copy may be out of date, and writing it back would undo whatever
// happened in between (such as a payment recorded while an email was sending).

import { dayHere } from './country';
import { randomRef } from './refs';
import { recordWork } from './progressionStore';
import { supplierBillPostings } from './supplierBills';
import { Contact, db, JournalEntry } from './db';
import { localDocs } from './localDocs';
import { loadTeamSyncSettings } from './sync/teamSync';
import { contentOf, liveEntries, posting, SOURCE } from './postings';
import {
  belongsTo, CREDIT_METHOD, daysOverdue, draftFromDeal, Invoice, invoiceTotals, InvoicePayment, isAlreadyInvoiced, isOpen, issue,
  postingsForIssue, postingsForOutstanding, postingsForPayment, recordPayment, reminderDue, ReminderRule, ReminderStage, startingVat,
} from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { ACCOUNTS, accountCode, defaultVatBasis, VatBasis } from './vat';
import { isHome } from './homeCurrency';

const isoToday = () => dayHere();
const nowIso = () => new Date().toISOString();

/** The VAT scheme in use: the saved choice, or worked out from the ledger if none has been made. */
export async function currentVatBasis(): Promise<VatBasis> {
  let saved: string | undefined;
  try {
    saved = JSON.parse(localDocs.getItem('biscuit_crm_hmrc_settings') || '{}').accountingScheme;
  } catch {}
  if (saved) return saved === 'Cash Accounting' ? 'cash' : 'invoice';
  return defaultVatBasis(await db.journalEntries.toArray());
}

/**
 * The entries that recorded this invoice's sale when it was issued. Matched on
 * more than the reference, because a supplier can use the same invoice number
 * and cash-basis payments carry it too.
 */
const issueEntries = async (inv: Pick<Invoice, 'id' | 'number'>): Promise<JournalEntry[]> => issueEntriesIn(await db.journalEntries.where('reference').equals(inv.number).toArray(), inv);
/** The same, out of all the entries with the invoice's number. */
export function issueEntriesIn(all: JournalEntry[], { id }: Pick<Invoice, 'id'>): JournalEntry[] {
  // Entries that say which invoice they're for are only ever that invoice's.
  return liveEntries(all).filter((e) => (!e.source || e.source === SOURCE.issue(id)) && e.debitAccount === ACCOUNTS.debtors && /^(4|2200)/.test(accountCode(e.creditAccount)) && /^Invoice /.test(e.memo || ''));
}

const SERIES_KEY = 'biscuit_invoice_series';

/**
 * The start of this device's invoice numbers. Two people issuing at once can't
 * see each other's latest number, so with team sync on each device has its own
 * run (INV-K7Q-0001). HMRC allows several series as long as every number is unique.
 */
export function invoiceSeries(prefix: string): string {
  if (!loadTeamSyncSettings()?.enabled) return prefix;
  let code = globalThis.localStorage?.getItem(SERIES_KEY) || '';
  if (!/^[A-Z][A-Z0-9]{2}$/.test(code)) {
    // Starts with a letter, so the code can't be mistaken for part of the number.
    do code = randomRef('', 3); while (!/^[A-Z]/.test(code));
    globalThis.localStorage?.setItem(SERIES_KEY, code);
  }
  return `${prefix}-${code}`;
}

const LAST_KEY = 'biscuit_invoice_last';

/**
 * Numbers this device has already given out, even if no invoice holds them now:
 * when two people issue the same invoice, one number is dropped, and it must
 * never go on a different invoice. Kept here and found again in the ledger.
 */
async function numbersUsed(series: string): Promise<Pick<Invoice, 'number' | 'status'>[]> {
  const refs = (await db.journalEntries.where('reference').startsWith(`${series}-`).uniqueKeys()) as unknown as string[];
  let last: string | undefined;
  try { last = JSON.parse(globalThis.localStorage?.getItem(LAST_KEY) || '{}')[series]; } catch {}
  return [...refs, ...(last ? [last] : [])].map((number) => ({ number, status: 'issued' as const }));
}
function rememberNumber(series: string, number: string) {
  try { globalThis.localStorage?.setItem(LAST_KEY, JSON.stringify({ ...JSON.parse(globalThis.localStorage.getItem(LAST_KEY) || '{}'), [series]: number })); } catch {}
}

export interface LeavingCashAccounting { invoices: number; salesVat: number; bills: number; purchaseVat: number }

/**
 * Leaving the cash accounting scheme: HMRC wants the VAT on sales not yet paid
 * for (VAT Notice 731, 6.4), and lets the VAT on unpaid supplier bills be
 * claimed. Posts both, once, dated `date`. `preview` works it out and changes
 * nothing. Later payments then only clear the balance.
 */
export async function leaveCashAccounting(date = isoToday(), preview = false): Promise<LeavingCashAccounting> {
  const bills = db.table('financialTransactions');
  return db.transaction(preview ? 'r' : 'rw', db.invoices, db.journalEntries, bills, async () => {
    const out: LeavingCashAccounting = { invoices: 0, salesVat: 0, bills: 0, purchaseVat: 0 };
    const add: Omit<JournalEntry, 'id'>[] = [];
    const vatIn = (es: Omit<JournalEntry, 'id'>[], account: string, side: 'debitAccount' | 'creditAccount') => es.reduce((a, e) => a + (e[side] === account ? Math.round(e.amount * 100) : 0), 0);
    let sales = 0, purchases = 0;
    for (const inv of await db.invoices.toArray()) {
      if (!isOpen(inv) || (await issueEntries(inv)).length) continue;
      const es = postingsForOutstanding(inv, date);
      if (!es.length) continue;
      out.invoices++;
      sales += vatIn(es, ACCOUNTS.outputVat, 'creditAccount');
      add.push(...posting(es, SOURCE.issue(inv.id)));
    }
    for (const bill of (await bills.toArray()) as any[]) {
      if (bill.type !== 'outgoing' || bill.category !== 'Supplier Payable' || bill.status === 'Settled') continue;
      const es = await supplierBillPostings(bill, date);
      if (!es.length) continue;
      out.bills++;
      purchases += vatIn(es, ACCOUNTS.inputVat, 'debitAccount');
      add.push(...posting(es, SOURCE.bill(bill.id)));
    }
    if (!preview && add.length) await db.journalEntries.bulkAdd(add as JournalEntry[]);
    return { ...out, salesVat: sales / 100, purchaseVat: purchases / 100 };
  });
}

/** Issues a draft: number, dates and (on invoice basis) the ledger, all or nothing. Issuing twice does nothing the second time. */
export async function issueInvoice(draft: Invoice, opts: { prefix?: string; today?: string; emailOptional?: boolean } = {}): Promise<Invoice> {
  const basis = await currentVatBasis();
  const series = invoiceSeries(opts.prefix || 'INV');
  return db.transaction('rw', db.invoices, db.journalEntries, async () => {
    const latest = (await db.invoices.get(draft.id)) ?? draft;
    if (latest.status !== 'draft') return latest;
    const done = issue(latest, [...(await db.invoices.toArray()), ...(await numbersUsed(series))], opts.today ?? isoToday(), series, { emailOptional: opts.emailOptional });
    await db.invoices.put(done);
    rememberNumber(series, done.number);
    if (basis === 'invoice') await db.journalEntries.bulkAdd(posting(postingsForIssue(done), SOURCE.issue(done.id)) as JournalEntry[]);
    return done;
  });
}

/** Records money received. `reconciled` marks it as already ticked off against a bank statement. */
export async function payInvoice(id: string, p: Omit<InvoicePayment, 'id'> & { id?: string }, opts: { reconciled?: boolean } = {}): Promise<Invoice> {
  const after = await recordInvoicePayment(id, p, opts);
  if (after.status === 'paid') creditAccountOwner(after).catch(console.warn);
  return after;
}

/** Paid in full: XP to the customer's account owner, if one is set. Once per invoice. */
async function creditAccountOwner(inv: Invoice) {
  const contact = inv.contactId != null ? await db.contacts.get(inv.contactId) : undefined;
  if (contact?.ownerId == null) return;
  await recordWork(contact.ownerId, 'invoice_paid', inv.number || inv.id, `${inv.number} (${contact.company || contact.name})`);
}

async function recordInvoicePayment(id: string, p: Omit<InvoicePayment, 'id'> & { id?: string }, opts: { reconciled?: boolean }): Promise<Invoice> {
  const basis = await currentVatBasis();
  return db.transaction('rw', db.invoices, db.journalEntries, async () => {
    const latest = await db.invoices.get(id);
    if (!latest) throw new Error('That invoice no longer exists.');
    // Already recorded, by another window or by a check with Stripe.
    if (p.id && latest.payments.some((x) => x.id === p.id)) return latest;
    const after = recordPayment(latest, p);
    // If the sale was posted at issue, this only clears the debt, even if the VAT scheme has changed since.
    const posted = (await issueEntries(latest)).length > 0;
    const paid = after.payments[after.payments.length - 1];
    const entries = posting(postingsForPayment(after, paid, posted ? 'invoice' : basis), SOURCE.payment(id, paid.id));
    await db.journalEntries.bulkAdd(entries.map((e) => ({ ...e, reconciled: !!opts.reconciled })) as JournalEntry[]);
    await db.invoices.put(after);
    return after;
  });
}

/** Turns round what was posted when an invoice was issued. */
export const voidPostings = (inv: Pick<Invoice, 'number'>, issued: JournalEntry[], day: string, createdAt = nowIso()): Omit<JournalEntry, 'id'>[] =>
  issued.map((e) => ({ ...contentOf(e), debitAccount: e.creditAccount, creditAccount: e.debitAccount, memo: `Void ${inv.number}`, entryDate: day, createdAt }));

/** Voids an unpaid invoice. Reverses exactly what was posted for it, which is nothing for imported or cash-basis invoices. */
export async function voidInvoice(id: string, today = isoToday()): Promise<Invoice> {
  return db.transaction('rw', db.invoices, db.journalEntries, async () => {
    const latest = await db.invoices.get(id);
    if (!latest) throw new Error('That invoice no longer exists.');
    if (latest.status === 'void') return latest;
    if (latest.status === 'draft') throw new Error('A draft can be deleted instead.');
    if (invoiceTotals(latest).paid > 0) throw new Error('This invoice has payments or credits: raise a credit note instead.');
    const createdAt = nowIso();
    const reversal = posting(voidPostings(latest, await issueEntries(latest), today, createdAt), SOURCE.void(id));
    if (reversal.length) await db.journalEntries.bulkAdd(reversal as JournalEntry[]);
    const done: Invoice = { ...latest, status: 'void', voidedAt: today, updatedAt: createdAt };
    await db.invoices.put(done);
    return done;
  });
}

/**
 * Takes a credit note off what the customer owes, oldest invoice first, so they
 * aren't chased for it. The credit note's own ledger entries are posted
 * separately. Returns the invoices changed and any credit left over.
 */
export async function creditInvoices(contact: Contact, grossGBP: number, reference: string, date = isoToday()): Promise<{ changed: Invoice[]; left: number }> {
  return db.transaction('rw', db.invoices, async () => {
    let left = Math.round(grossGBP * 100);
    const changed: Invoice[] = [];
    const open = (await db.invoices.toArray())
      .filter((i) => belongsTo(i, contact as any) && isOpen(i) && isHome(i.currency))
      .sort((a, b) => (a.issueDate || '').localeCompare(b.issueDate || ''));
    for (const inv of open) {
      if (left <= 0) break;
      const take = Math.min(left, Math.round(invoiceTotals(inv).balance * 100));
      const after = recordPayment(inv, { date, amount: take / 100, amountGBP: take / 100, method: CREDIT_METHOD, reference });
      await db.invoices.put(after);
      changed.push(after);
      left -= take;
    }
    return { changed, left: left / 100 };
  });
}

/** Marks the invoice as emailed, keeping anything that changed while the email was sending. */
export async function markSent(id: string, to: string): Promise<Invoice | undefined> {
  return db.transaction('rw', db.invoices, async () => {
    const latest = await db.invoices.get(id);
    if (!latest) return undefined;
    const done: Invoice = { ...latest, status: latest.status === 'issued' ? 'sent' : latest.status, sentAt: nowIso(), sentTo: to, updatedAt: nowIso() };
    await db.invoices.put(done);
    return done;
  });
}

export interface ReminderClaim {
  invoice: Invoice;
  stage: ReminderStage;
  sentAt: string;
}

/**
 * Checks the reminder is still due and notes it as sent before the email goes,
 * so another tab can't send it too. Null if it's no longer due, for example
 * because the customer has just paid.
 */
export async function claimReminder(id: string, rules: ReminderRule[], today: string): Promise<ReminderClaim | null> {
  return db.transaction('rw', db.invoices, async () => {
    const latest = await db.invoices.get(id);
    const stage = latest && reminderDue(latest, rules, today);
    if (!latest || !stage) return null;
    const sentAt = nowIso();
    const invoice: Invoice = { ...latest, reminders: [...latest.reminders, { stage, sentAt, to: latest.customerEmail }], updatedAt: sentAt };
    await db.invoices.put(invoice);
    return { invoice, stage, sentAt };
  });
}

/** The email didn't go: take back only this reminder, so it's tried again. */
export async function releaseReminder(claim: ReminderClaim): Promise<void> {
  await db.transaction('rw', db.invoices, async () => {
    const latest = await db.invoices.get(claim.invoice.id);
    if (!latest) return;
    await db.invoices.put({ ...latest, reminders: latest.reminders.filter((r) => !(r.stage === claim.stage && r.sentAt === claim.sentAt)), updatedAt: nowIso() });
  });
}

/** Keeps the customer record's invoice fields in step, for the screens that read those. */
export async function mirrorToContact(inv: Invoice, contacts?: Contact[]): Promise<void> {
  const c = (contacts ?? (await db.contacts.toArray())).find((x) => belongsTo(inv, x as any));
  if (!c?.id) return;
  if (inv.status === 'void') {
    await db.contacts.update(c.id, { invoiceStatus: 'Draft', invoiceNumber: undefined, invoiceDate: undefined, updatedAt: nowIso() } as any);
    return;
  }
  const status = inv.status === 'paid' ? 'Paid' : daysOverdue(inv, isoToday()) > 0 ? 'Overdue' : inv.status === 'sent' ? 'Sent' : 'Issued';
  await db.contacts.update(c.id, { invoiceStatus: status, invoiceNumber: inv.number, invoiceDate: inv.issueDate, updatedAt: nowIso() } as any);
}

/**
 * The invoice for a customer's deal, issuing it if that hasn't been done. Null
 * if it was invoiced before invoices had their own records: those are already
 * in the ledger, so issuing again would count the sale twice.
 */
export async function invoiceForContact(contact: Contact, opts: { prefix?: string; termsDays?: number } = {}): Promise<Invoice | null> {
  const fresh = (contact.id && (await db.contacts.get(contact.id))) || contact;
  // Oldest first: they're stored by random ID, so with two unpaid it would otherwise be a toss-up.
  const mine = (await db.invoices.toArray()).filter((i) => belongsTo(i, fresh as any) && i.status !== 'void').sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || (a.number || '').localeCompare(b.number || ''));
  const existing = mine.find((i) => isOpen(i)) ?? mine.find((i) => i.status === 'draft') ?? mine[0];
  if (!existing && isAlreadyInvoiced(fresh, [])) return null;
  const inv = await issueInvoice(existing ?? draftFromDeal(fresh as any, opts.termsDays ?? 30, startingVat((await loadInvoiceSettings()).company, fresh as any)), { prefix: opts.prefix, emailOptional: true });
  await mirrorToContact(inv, [fresh]);
  return inv;
}
