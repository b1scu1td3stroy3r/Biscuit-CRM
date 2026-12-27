// packages/storage/src/quoteStore.ts
// Saves quotes and moves them through draft → (approval) → sent → accepted → invoice or order.

import { advanceCustomer } from './customerStage';
import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { addDays, belongsTo, canTakeOrder, Invoice, invoiceTotals, newDraft } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { invoiceSeries } from './invoiceStore';
import type { VatCode } from './vat';
import { allowedActions, approvalFor, chargedPrice, lineText, lineTotals, nextQuoteNumber, Quote, quoteProblems, quoteTotals, toInvoiceLines } from './quoting';
import { loadStructure, requestApproval } from './approvals';
import { randomRef } from './refs';
import { reserveForOrder } from './stockStore';
import { discountBeyondRules, sharePrice } from './pricing';
import { loadPriceBook } from './pricingStore';
import { checkCode } from './promos';
import { addRecord } from './recordTables';
import { rivalsNow, setRivals } from './competitorStore';

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

export async function newQuote(by: EmployeeProfile, customer: { contactId?: number; name: string; email: string }): Promise<Quote> {
  const s = await loadStructure();
  return {
    id: newRecordId(), number: '', version: 1, contactId: customer.contactId, customerName: customer.name, customerEmail: customer.email,
    lines: [], validUntil: addDays(today(), s.quotes.validityDays), depositPct: s.quotes.depositPct, orderType: s.orders.types[0],
    terms: s.quotes.terms || undefined, status: 'draft', createdBy: by.name, createdById: by.id, createdAt: now(), updatedAt: now(),
  };
}

export async function saveDraft(q: Quote): Promise<Quote> {
  if (q.status !== 'draft') throw new Error('Only drafts can be edited. Revise it to make changes.');
  const s = await loadStructure();
  const number = q.number || nextQuoteNumber(await db.quotes.toArray(), invoiceSeries(s.quotes.prefix || 'Q'));
  const saved = { ...q, number, updatedAt: now() };
  await db.quotes.put(saved);
  return saved;
}

/** Checks the rules: approved straight away if no approval is needed (or you're senior enough), otherwise waits for an approver. */
export async function submitQuote(q: Quote, by: EmployeeProfile): Promise<{ quote: Quote; waitingFor: string[] }> {
  const errs = quoteProblems(q);
  if (errs.length) throw new Error(errs.join(' '));
  const saved = await saveDraft(q);
  const s = await loadStructure();
  const book = await loadPriceBook();
  if (saved.promo) {
    const c = checkCode(saved.promo.code, saved, book, await db.quotes.toArray(), today());
    if ('problem' in c) throw new Error(`${c.problem} Take the code off, or change the quote.`);
  }
  const need = approvalFor(saved, s.rules, discountBeyondRules(saved.lines, book, saved.contactId, today(), saved.promo?.id));
  const req = need.rank ? await requestApproval('quote', saved.id, `${saved.number} v${saved.version} · ${saved.customerName}`, quoteTotals(saved).net, need, by) : null;
  const next: Quote = req
    ? { ...saved, status: 'awaiting_approval', approval: { rank: need.rank, reasons: need.reasons, requestedAt: now() }, updatedAt: now() }
    : { ...saved, status: 'approved', approval: need.rank ? { rank: need.rank, reasons: need.reasons, requestedAt: now(), decidedBy: by.name, decidedAt: now(), approved: true, note: 'Within your own approval limit' } : undefined, updatedAt: now() };
  await db.quotes.put(next);
  const approvers = req ? (await db.employees.bulkGet(req.approverIds)).filter(Boolean).map((p) => p!.name) : [];
  return { quote: next, waitingFor: approvers };
}

async function move(id: string, action: ReturnType<typeof allowedActions>[number], patch: Partial<Quote>): Promise<Quote> {
  const q = await db.quotes.get(id);
  if (!q) throw new Error('That quote no longer exists.');
  if (!allowedActions(q, today()).includes(action)) throw new Error(`This quote can't be ${action === 'send' ? 'sent' : action + 'ed'} now.`);
  const next = { ...q, ...patch, updatedAt: now() };
  await db.quotes.put(next);
  return next;
}

export const markSent = (id: string) => move(id, 'send', { status: 'sent', sentAt: now() });
/** The customer's answer. Who you were up against is kept with it (competitors.ts). */
async function answered(id: string, action: 'accept' | 'decline', status: 'accepted' | 'declined'): Promise<Quote> {
  const q = await move(id, action, { status, decidedOn: today(), rivals: await rivalsNow((await db.quotes.get(id))?.contactId) });
  // Answered, so nobody is competing for it now. Another quote still out keeps them listed.
  if (q.rivals && !(await db.quotes.where('contactId').equals(q.contactId!).toArray()).some((x) => x.status === 'sent')) await setRivals(q.contactId!, []);
  return q;
}
export const markAccepted = (id: string) => answered(id, 'accept', 'accepted');
export const markDeclined = (id: string) => answered(id, 'decline', 'declined');

/** A new version as a draft; the old one is kept as superseded. */
export async function revise(id: string, by: EmployeeProfile): Promise<Quote> {
  const q = await db.quotes.get(id);
  if (!q) throw new Error('That quote no longer exists.');
  if (!allowedActions(q, today()).includes('revise')) throw new Error("This quote can't be revised.");
  const s = await loadStructure();
  await db.quotes.put({ ...q, status: 'superseded', updatedAt: now() });
  const next: Quote = {
    ...q, id: newRecordId(), version: q.version + 1, status: 'draft', approval: undefined, sentAt: undefined, decidedOn: undefined, rivals: undefined, lostWhy: undefined, lostTo: undefined,
    validUntil: addDays(today(), s.quotes.validityDays), createdBy: by.name, createdById: by.id, createdAt: now(), updatedAt: now(),
  };
  await db.quotes.put(next);
  // Trying again after a no: the same competitors are back in it.
  if (q.status === 'declined' && q.rivals && q.contactId != null && !(await rivalsNow(q.contactId))) await setRivals(q.contactId, q.rivals);
  return next;
}

/** Accepted quote → a draft invoice in Finance, ready to check and issue. */
export async function convertToInvoice(id: string): Promise<string> {
  const q = await db.quotes.get(id);
  if (!q || !allowedActions(q, today()).includes('convert')) throw new Error('Only accepted quotes can be invoiced.');
  const contact = q.contactId != null ? await db.contacts.get(q.contactId) : undefined;
  const inv = newDraft({
    customerName: q.customerName, customerEmail: q.customerEmail, contactId: q.contactId, contactSyncId: (contact as any)?.syncId,
    billingAddress: (contact as any)?.billingAddress, lines: toInvoiceLines(q),
  });
  inv.notes = [`From quote ${q.number} v${q.version}.`, q.depositPct ? `Deposit due: ${q.depositPct}%.` : ''].filter(Boolean).join(' ');
  await db.invoices.put(inv);
  await db.quotes.put({ ...q, status: 'converted', convertedTo: { kind: 'invoice', ref: inv.id }, updatedAt: now() });
  await advanceCustomer(q.contactId, 'bought');
  return inv.id;
}

/** Accepted quote → a sales order for Operations, with stock reserved (anything short goes on back order). */
export async function convertToOrder(id: string, by: string): Promise<{ orderNumber: string; shortfalls: { name: string; short: number }[] }> {
  const q = await db.quotes.get(id);
  if (!q || !allowedActions(q, today()).includes('convert')) throw new Error('Only accepted quotes can become orders.');
  const contact: any = q.contactId != null ? await db.contacts.get(q.contactId) : undefined;
  if (q.orderType === 'on_account' && contact) {
    // The same credit check as an order raised any other way.
    const [invoices, settings] = await Promise.all([db.invoices.toArray(), loadInvoiceSettings()]);
    const check = canTakeOrder(contact, invoices, settings.credit, today(), quoteTotals(q).total);
    if (!check.ok) throw new Error(`${q.customerName} is on credit hold, so this can't go on account: ${check.reasons.join('; ')}. Take payment up front, or ask Finance to release the hold.`);
  }
  const orderNumber = randomRef('ORD');
  // A bundle is billed as one line, but each part of it is reserved, picked and returned as itself.
  const goods = q.lines.flatMap((l, i): { id: string; sku?: string; name: string; quantity: number; paidEach?: number; vatCode?: VatCode; bundle?: string }[] => {
    if (!l.bundle?.parts.length) return [{ id: `line-${i + 1}`, sku: l.sku, name: l.description, quantity: l.quantity }];
    const each = sharePrice(l.bundle, l.quantity, lineTotals(l).net);
    return l.bundle.parts.map((p, n) => ({ id: `line-${i + 1}-${n + 1}`, sku: p.sku, name: p.name, quantity: p.quantity * l.quantity, paidEach: each[n], vatCode: l.vatCode, bundle: l.description }));
  });
  const plan = await reserveForOrder(orderNumber, goods, by);
  await addRecord('dispatchOrders', {
    id: `DSP-${Date.now()}`, orderNumber, customer: q.customerName, contactId: q.contactId,
    destination: contact?.shippingAddress || contact?.billingAddress || '', carrier: '', trackingCode: '',
    status: 'Ready for Picking', paymentRoute: q.orderType === 'on_account' ? 'Invoice Terms' : q.orderType, orderType: q.orderType, fromQuote: `${q.number} v${q.version}`,
    lineValues: q.lines.map((l) => ({ name: lineText(l), quantity: l.quantity, unitPrice: chargedPrice(l), vatCode: l.vatCode })),
    items: plan.lines.map((l) => ({ ...l, location: l.location || '' })),
  });
  await db.quotes.put({ ...q, status: 'converted', convertedTo: { kind: 'order', ref: orderNumber }, updatedAt: now() });
  await advanceCustomer(q.contactId, 'bought');
  return { orderNumber, shortfalls: plan.shortfalls };
}

export interface OrderToInvoice {
  id: string;
  orderNumber: string;
  customer: string;
  contactId?: number;
  status: string;
  paymentRoute?: string;
  invoiceId?: string;
  recordedAt?: string;
  lineValues?: { name: string; quantity: number; unitPrice: number; vatCode?: VatCode }[];
}

/** Orders sent out on account that nobody has invoiced yet. */
export function ordersToInvoice(orders: OrderToInvoice[], invoices: Pick<Invoice, 'id' | 'status'>[]): OrderToInvoice[] {
  const live = new Set(invoices.filter((i) => i.status !== 'void').map((i) => i.id)); // a deleted or voided invoice frees the order
  return orders.filter((o) => o.status === 'Dispatched' && o.paymentRoute === 'Invoice Terms' && !(o.invoiceId && live.has(o.invoiceId)) && !!o.lineValues?.length);
}

/** What an order comes to before VAT. */
export const orderNet = (o: Pick<OrderToInvoice, 'lineValues'>): number =>
  Math.round((o.lineValues || []).reduce((a, l) => a + Math.round(l.quantity * l.unitPrice * 100), 0)) / 100;

/**
 * Invoices that may already bill this order, though nothing says so: typed by
 * hand, or made from a deal or by an older version. They're this customer's, no
 * other order has them, and they either come to the same amount or were made
 * after the order was. The same amount comes first.
 */
export function mayAlreadyBill(order: OrderToInvoice, orders: OrderToInvoice[], invoices: Invoice[], contact?: { id?: number; syncId?: string }): Invoice[] {
  const taken = new Set(orders.filter((o) => o.id !== order.id).map((o) => o.invoiceId));
  const name = order.customer.trim().toLowerCase();
  const same = (i: Invoice) => invoiceTotals(i).netGBP === orderNet(order);
  return invoices
    .filter((i) => i.status !== 'void' && !taken.has(i.id) && ((contact && belongsTo(i, contact)) || i.customerName.trim().toLowerCase() === name))
    .filter((i) => same(i) || (!!order.recordedAt && i.createdAt >= order.recordedAt))
    .sort((a, b) => Number(same(b)) - Number(same(a)) || b.createdAt.localeCompare(a.createdAt));
}

/** Records that an existing invoice covers this order, so it isn't billed again. */
export async function linkOrderToInvoice(orderId: string, invoiceId: string): Promise<void> {
  const orders = db.table('dispatchOrders');
  await db.transaction('rw', orders, db.invoices, async () => {
    const [all, invoices] = [(await orders.toArray()) as OrderToInvoice[], await db.invoices.toArray()];
    const o = all.find((x) => x.id === orderId);
    if (!o || !ordersToInvoice([o], invoices).length) throw new Error('That order has already been invoiced, or hasn’t been dispatched.');
    if (!invoices.some((i) => i.id === invoiceId && i.status !== 'void')) throw new Error('That invoice has been voided or deleted.');
    const other = all.find((x) => x.id !== orderId && x.invoiceId === invoiceId);
    if (other) throw new Error(`That invoice already covers order ${other.orderNumber}.`);
    await orders.update(orderId, { invoiceId });
  });
}

/** A dispatched order → a draft invoice, ready to check and issue. The order remembers it, so it isn't billed twice. */
export async function invoiceOrder(orderId: string, termsDays?: number): Promise<Invoice> {
  const orders = db.table('dispatchOrders');
  return db.transaction('rw', orders, db.contacts, db.invoices, async () => {
    const o = (await orders.get(orderId)) as OrderToInvoice | undefined;
    if (!o || !ordersToInvoice([o], await db.invoices.toArray()).length) throw new Error('That order has already been invoiced, or hasn’t been dispatched.');
    const contact: any = o.contactId != null ? await db.contacts.get(o.contactId) : undefined;
    const inv = newDraft({
      customerName: o.customer, customerEmail: contact?.email || '', contactId: contact?.id, contactSyncId: contact?.syncId, billingAddress: contact?.billingAddress, termsDays,
      lines: o.lineValues!.map((l) => ({ description: l.name, quantity: l.quantity, unitPrice: l.unitPrice, vatCode: l.vatCode ?? 'standard' })),
    });
    inv.notes = `Order ${o.orderNumber}.`;
    if ((o as any).dispatchedAt) inv.supplyDate = String((o as any).dispatchedAt).slice(0, 10);
    await db.invoices.put(inv);
    await orders.update(orderId, { invoiceId: inv.id });
    return inv;
  });
}
