// packages/storage/src/creditNotes.ts
//
// Credit notes and refunds. A credit note comes off what the customer owes
// first. Anything left over is money to pay back: it waits as a refund until
// it's marked as paid or matched to the bank line, so nobody forgets it and its
// VAT is counted once. Returned goods can go back into stock with it.

import { notCredited } from './goodsBack';
import { here, taxWord, TaxWord } from './country';
import { dayHere } from './country';
import { liveEntries } from './postings';
import { Contact, db, JournalEntry } from './db';
import { newRecordId } from './contract/ids';
import { belongsTo, CompanyDetails, CREDIT_METHOD, formatMoney, Invoice, invoiceTotals, isOpen, ukDate } from './invoicing';
import { creditInvoices, currentVatBasis } from './invoiceStore';
import { addBill, addEntries } from './addToBooks';
import { addRecord } from './recordTables';
import { posting, SOURCE } from './postings';
import { randomRef } from './refs';
import { OrderLine } from './stock';
import { fillBackorders, findItem, moveStock } from './stockStore';
import { ACCOUNTS, postingsForCreditNote, rateFor, splitNet, VatCode, splitGross, taxLabel, usualCode } from './vat';
import { home, isHome, ukTax } from './homeCurrency';

export const REFUND_CATEGORY = 'Customer Refund';

export interface CreditPart { net: number; vat: number; code: VatCode }
export interface ReturnedItem { orderId: string; lineId: string; sku?: string; name: string; qty: number; restock: boolean }

export interface CreditNote {
  id: string;
  creditNoteNumber: string;
  contactId: number;
  customerName: string;
  accountNumber: string;
  /** Before VAT. */
  amount: number;
  reason: string;
  issuedAt: string;
  /** The day it counts from in the books. Missing on older ones: then it's the day it was issued. */
  date?: string;
  issuedBy: string;
  // Missing on credit notes from older versions.
  parts?: CreditPart[];
  grossAmount?: number;
  /** The invoice it corrects, for the printed copy. */
  invoiceNumber?: string;
  /** How much has to be paid back, because it's more than they owed. */
  refundDue?: number;
  returned?: ReturnedItem[];
  /** When Biscuit last emailed it to the customer. */
  emailedAt?: string;
}

/** Enough of a refund to know whose it is and how much. */
export type KnownRefund = Pick<Refund, 'counterparty' | 'grossAmount'> & { contactSyncId?: string; contactId?: number; status?: Refund['status'] };

export interface Refund {
  id: string;
  syncId?: string;
  type: 'outgoing';
  category: typeof REFUND_CATEGORY;
  /** The credit note's number. */
  reference: string;
  counterparty: string;
  contactSyncId?: string;
  grossAmount: number;
  vatAmount: number;
  netAmount: number;
  refundParts: CreditPart[];
  status: 'Pending' | 'Settled';
  paymentMethod: string;
  timestamp: string;
}

const p = (n: number) => Math.round((Number(n) || 0) * 100);
const sum = (parts: CreditPart[]) => parts.reduce((a, x) => a + p(x.net) + p(x.vat), 0);

export const creditPart = (net: number, code: VatCode): CreditPart => { const s = splitNet(net, code); return { net: s.net, vat: s.vat, code }; };

/** The share of a credit note that is being paid back, to the penny. */
export function shareOf(parts: CreditPart[], gross: number): CreditPart[] {
  const total = sum(parts), want = p(gross);
  if (want >= total) return parts;
  let left = want;
  return parts.map((x, i) => {
    const g = i === parts.length - 1 ? left : Math.min(left, Math.round(((p(x.net) + p(x.vat)) * want) / total));
    left -= g;
    const vat = Math.round(splitGross(g / 100, x.code).vat * 100);
    return { net: (g - vat) / 100, vat: vat / 100, code: x.code };
  });
}

/** Whether a refund is for this customer: by sync ID, or by name when it was made without one. */
export const isRefundTo = (r: Omit<KnownRefund, 'grossAmount'>, c: { id?: number; syncId?: string; company?: string; name?: string }): boolean =>
  r.contactId != null && c.id != null ? r.contactId === c.id : r.contactSyncId && c.syncId ? r.contactSyncId === c.syncId : r.counterparty === (c.company || c.name);

/** What a credit would do: how much comes off their invoices, how much is owed back, and whether that's more than they've paid. */
export function creditEffect(contact: { id?: number; syncId?: string; company?: string; name?: string }, invoices: Invoice[], refunds: KnownRefund[], gross: number) {
  const mine = invoices.filter((i) => belongsTo(i, contact) && i.status !== 'void');
  const owed = mine.filter((i) => isHome(i.currency) && isOpen(i)).reduce((a, i) => a + p(invoiceTotals(i).balance), 0);
  const received = mine.flatMap((i) => i.payments || []).filter((x) => x.method !== CREDIT_METHOD).reduce((a, x) => a + p(x.amountGBP ?? x.amount), 0);
  const refunded = refunds.filter((r) => isRefundTo(r, contact)).reduce((a, r) => a + p(r.grossAmount), 0);
  const applied = Math.min(p(gross), owed);
  const refund = p(gross) - applied;
  return { applied: applied / 100, refund: refund / 100, tooMuch: Math.max(0, refund - (received - refunded)) / 100 };
}

/** VAT rounded on several part refunds can come to a few pence more than VAT on the whole invoice. */
const ROUNDING = 0.05;

/** Why a credit can't be given, or null. Nobody gets back more than they've paid. */
export function creditProblem(e: { refund: number; tooMuch: number }): string | null {
  if (e.refund <= 0 || e.tooMuch <= ROUNDING) return null;
  const left = Math.max(0, p(e.refund) - p(e.tooMuch)) / 100;
  return `${left > 0 ? `Only ${formatMoney(left, home())} of what they’ve paid is left to refund` : 'There’s nothing left to refund'}, so this is ${formatMoney(e.tooMuch, home())} too much. If they paid more than Biscuit CRM shows, record that payment on the invoice first.`;
}

/** Lines from a customer's dispatched orders that could still come back, with what they were charged. */
export function returnable(contactId: number | undefined, orders: any[]): (Omit<ReturnedItem, 'qty' | 'restock'> & { orderNumber: string; invoiceId?: string; max: number; unitPrice: number; code: VatCode; /** Looked at in the warehouse already, which put any good ones back. */ checked?: number })[] {
  return orders.filter((o) => o.status === 'Dispatched' && contactId != null && o.contactId === contactId).flatMap((o) =>
    ((o.items || []) as (OrderLine & { returnedQty?: number; paidEach?: number; vatCode?: VatCode; bundle?: string })[]).flatMap((l, i) => {
      const max = (Number(l.quantity) || 0) - (Number(l.returnedQty) || 0);
      const v = o.lineValues?.length === o.items.length ? o.lineValues[i] : o.lineValues?.find((x: any) => x.name === l.name);
      // Part of a bundle: its own share of what the bundle cost, never the bundle's price.
      if (max > 0 && Number.isFinite(l.paidEach)) return [{ orderId: o.id, orderNumber: o.orderNumber, invoiceId: o.invoiceId, lineId: l.id, sku: l.sku, checked: notCredited(l) || undefined, name: l.bundle ? `${l.name}, from ${l.bundle}` : l.name, max, unitPrice: l.paidEach!, code: l.vatCode ?? usualCode() }];
      return max > 0 && v ? [{ orderId: o.id, orderNumber: o.orderNumber, invoiceId: o.invoiceId, lineId: l.id, sku: l.sku, checked: notCredited(l) || undefined, name: l.name, max, unitPrice: Number(v.unitPrice) || 0, code: (v.vatCode ?? usualCode()) as VatCode }] : [];
    }));
}

/** The credit for returned goods, one part for each VAT rate. */
export function creditForReturns(items: { qty: number; unitPrice: number; code: VatCode }[]): CreditPart[] {
  const by = new Map<VatCode, number>();
  for (const i of items) if (i.qty > 0) by.set(i.code, (by.get(i.code) || 0) + p(i.qty * i.unitPrice));
  return [...by].map(([code, n]) => creditPart(n / 100, code));
}

/** Ledger entries for a credit note. */
export const creditNotePostings = (n: Pick<CreditNote, 'creditNoteNumber' | 'reason' | 'parts'>, date: string): JournalEntry[] =>
  (n.parts || []).flatMap((x) => postingsForCreditNote({ date, reference: n.creditNoteNumber, memo: `Credit note: ${n.reason}`, ...x }));

/** The refund a credit note leaves to pay. Named after it, so two computers that both make it have made one. */
export function refundFor(n: CreditNote, contact: { syncId?: string } | undefined): Refund {
  const refundParts = shareOf(n.parts || [], n.refundDue!), id = `refund-${n.id}`;
  return {
    id, syncId: id, type: 'outgoing', category: REFUND_CATEGORY, reference: n.creditNoteNumber, counterparty: n.customerName, contactSyncId: contact?.syncId, grossAmount: n.refundDue!,
    vatAmount: refundParts.reduce((a, x) => a + p(x.vat), 0) / 100, netAmount: refundParts.reduce((a, x) => a + p(x.net), 0) / 100, refundParts, status: 'Pending', paymentMethod: 'Bank Transfer', timestamp: n.issuedAt,
  };
}

/**
 * Every refund owed or paid. A credit note says so itself, so one still counts if
 * its refund isn't among the bills on this computer.
 */
export function refundsKnown(notes: CreditNote[], refunds: Refund[]): KnownRefund[] {
  const have = new Set(refunds.map((r) => r.reference));
  return [...refunds, ...notes.filter((n) => (n.refundDue || 0) > 0 && !have.has(n.creditNoteNumber)).map((n) => ({ contactId: n.contactId, counterparty: n.customerName, grossAmount: n.refundDue! }))];
}

/** Issues a credit note: ledger, invoices, returned stock and any refund owed all change together, or not at all. */
export async function raiseCreditNote(d: { contact: Contact; parts: CreditPart[]; reason: string; by: string; invoiceNumber?: string; returned?: ReturnedItem[]; date?: string }): Promise<{ note: CreditNote; changed: Invoice[] }> {
  const parts = d.parts.filter((x) => p(x.net) > 0);
  if (!parts.length) throw new Error('Enter an amount to credit.');
  if (d.contact.id == null) throw new Error('Save the customer first.');
  const returned = (d.returned || []).filter((r) => r.qty > 0);
  const basis = await currentVatBasis();
  const contact = d.contact as Contact & { syncId?: string };
  const customer = contact.company || contact.name;
  const at = new Date().toISOString(), date = d.date || dayHere(at);
  const creditNoteNumber = randomRef('CRN');
  const orders = db.table('dispatchOrders'), notes = db.table('creditNotes'), money = db.table('financialTransactions');
  return db.transaction('rw', [notes, money, orders, db.invoices, db.journalEntries, db.inventory, db.stockMovements], async () => {
    const refunds = refundsKnown(await notes.toArray(), (await money.toArray()).filter((t: any) => t.category === REFUND_CATEGORY));
    const problem = creditProblem(creditEffect(contact, await db.invoices.toArray(), refunds, sum(parts) / 100));
    if (problem) throw new Error(problem);
    const { changed, left } = await creditInvoices(contact, sum(parts) / 100, creditNoteNumber, date);
    for (const r of returned) {
      const o: any = await orders.get(r.orderId);
      const line = o?.items?.find((l: any) => l.id === r.lineId);
      if (!line) throw new Error(`${r.name} isn’t on that order any more.`);
      const back = (Number(line.returnedQty) || 0) + r.qty;
      if (back > line.quantity) throw new Error(`Only ${line.quantity - (Number(line.returnedQty) || 0)} × ${r.name} can still come back.`);
      // The warehouse may have looked at these already, and put the good ones back itself.
      const seen = Math.min(r.qty, notCredited(line)), fresh = r.qty - seen;
      await orders.put({ ...o, items: o.items.map((l: any) => (l.id === r.lineId ? { ...l, returnedQty: back, ...(seen ? { creditedBack: (Number(l.creditedBack) || 0) + seen } : {}) } : l)) });
      if (r.restock && fresh && r.sku && (await findItem(r.sku))) {
        await moveStock({ sku: r.sku, type: 'return', onHandDelta: fresh, reservedDelta: 0, ref: o.orderNumber, note: `Returned, credit note ${creditNoteNumber}`, by: d.by });
        await fillBackorders(r.sku, d.by);
      }
    }
    const note: CreditNote = {
      id: newRecordId(), creditNoteNumber, contactId: contact.id!, customerName: customer, accountNumber: contact.accountNumber, amount: parts.reduce((a, x) => a + p(x.net), 0) / 100,
      reason: d.reason, issuedAt: at, date, issuedBy: d.by, parts, grossAmount: sum(parts) / 100, invoiceNumber: d.invoiceNumber || changed[0]?.number || undefined, refundDue: left || undefined, returned: returned.length ? returned : undefined,
    };
    // Cash basis: only money that moves counts, so a refund is posted when it's paid.
    if (basis === 'invoice') await addEntries(posting(creditNotePostings(note, date), SOURCE.credit(note.id)));
    await addRecord('creditNotes', note as any);
    if (left > 0) await addBill(refundFor(note, contact) as any);
    return { note, changed };
  });
}

/** Ledger entries for paying a refund. The credit itself is posted too if it hasn't been, as on cash basis. */
export async function refundPostings(r: Refund, date: string, reconciled: boolean): Promise<JournalEntry[]> {
  const memo = `Refund to ${r.counterparty}`;
  const posted = liveEntries(await db.journalEntries.where('reference').equals(r.reference).toArray()).some((e) => e.creditAccount === ACCOUNTS.debtors);
  const credit = posted ? [] : (r.refundParts || []).flatMap((x) => postingsForCreditNote({ date, reference: r.reference, memo, ...x }));
  return [...credit, { entryDate: date, reference: r.reference, memo, reconciled, createdAt: new Date().toISOString(), debitAccount: ACCOUNTS.debtors, creditAccount: ACCOUNTS.bank, amount: r.grossAmount } as JournalEntry];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A copy for the customer, with what a UK VAT credit note must show. */
export function creditNoteHtml(n: CreditNote, company: CompanyDetails, address?: string): string {
  const gbp = (x: number) => esc(formatMoney(x, home()));
  const parts = n.parts || [];
  const vat = parts.reduce((a, x) => a + p(x.vat), 0) / 100;
  const about = n.returned?.length ? `${n.reason}: ${n.returned.map((r) => `${r.qty} × ${r.name}`).join(', ')}` : n.reason;
  const lines = (s?: string) => esc(s || '').replace(/\r?\n/g, '<br>');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Credit note ${esc(n.creditNoteNumber)}</title><style>body{font-family:system-ui;padding:32px;color:#111}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}.n{text-align:right}</style></head><body>
    <h1>Credit note ${esc(n.creditNoteNumber)}</h1>
    <p><strong>${esc(company.name || 'Your business')}</strong><br>${lines(company.address)}${company.vatNumber ? `<br>${esc(here().taxNumber ?? 'Tax number')}: ${esc(company.vatNumber)}` : ''}</p>
    <p>To: <strong>${esc(n.customerName)}</strong><br>${lines(address)}</p>
    <p>Date: ${esc(ukDate(n.issuedAt.slice(0, 10)))}${n.invoiceNumber ? `<br>For invoice: ${esc(n.invoiceNumber)}` : ''}<br>Reason: ${esc(about)}</p>
    <table><thead><tr><th>${TaxWord()} rate</th><th class="n">Credit before ${taxWord()}</th><th class="n">${TaxWord()}</th></tr></thead><tbody>${parts.map((x) => `<tr><td>${!ukTax() ? esc(taxLabel(x.code)) : x.code === 'exempt' ? 'Exempt' : `${rateFor(x.code)}%`}</td><td class="n">${gbp(x.net)}</td><td class="n">${gbp(x.vat)}</td></tr>`).join('')}</tbody></table>
    <p class="n">Before ${taxWord()} ${gbp(n.amount)}<br>${TaxWord()} ${gbp(vat)}<br><strong>Total credit ${gbp(n.grossAmount ?? n.amount + vat)}</strong>${n.refundDue ? `<br>To be refunded ${gbp(n.refundDue)}` : ''}</p></body></html>`;
}

/** The email a credit note goes out with. */
export function creditNoteEmail(n: CreditNote, company: Pick<CompanyDetails, 'name'>): { subject: string; text: string } {
  const total = formatMoney(n.grossAmount ?? n.amount, home());
  const off = (p(n.grossAmount ?? n.amount) - p(n.refundDue ?? 0)) / 100;
  const us = company.name.trim();
  return {
    subject: `Credit note ${n.creditNoteNumber}${us ? ` from ${us}` : ''}`,
    text: [
      `Hello ${n.customerName},`, '',
      `Credit note ${n.creditNoteNumber} is attached. It’s for ${total} including any ${taxWord()}${n.invoiceNumber ? `, against invoice ${n.invoiceNumber}` : ''}.`,
      ...(off > 0 ? [`${formatMoney(off, home())} has come off what you owe.`] : []),
      ...(n.refundDue ? [`${formatMoney(n.refundDue, home())} is to be refunded to you.`] : []),
      '', 'Kind regards,', ...(us ? [us] : []),
    ].join('\n'),
  };
}
