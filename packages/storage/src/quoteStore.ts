// packages/storage/src/quoteStore.ts
// Saves quotes and moves them through draft → (approval) → sent → accepted → invoice or order.

import { db, EmployeeProfile } from './db';
import { newRecordId } from './contract/ids';
import { addDays, newDraft } from './invoicing';
import { allowedActions, approvalFor, nextQuoteNumber, Quote, quoteProblems, quoteTotals, toInvoiceLines } from './quoting';
import { loadStructure, requestApproval } from './approvals';
import { randomRef } from './refs';
import { reserveForOrder } from './stockStore';
import { addRecord } from './recordTables';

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
  const number = q.number || nextQuoteNumber(await db.quotes.toArray(), s.quotes.prefix);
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
  const need = approvalFor(saved, s.rules);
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
export const markAccepted = (id: string) => move(id, 'accept', { status: 'accepted', decidedOn: today() });
export const markDeclined = (id: string) => move(id, 'decline', { status: 'declined', decidedOn: today() });

/** A new version as a draft; the old one is kept as superseded. */
export async function revise(id: string, by: EmployeeProfile): Promise<Quote> {
  const q = await db.quotes.get(id);
  if (!q) throw new Error('That quote no longer exists.');
  if (!allowedActions(q, today()).includes('revise')) throw new Error("This quote can't be revised.");
  const s = await loadStructure();
  await db.quotes.put({ ...q, status: 'superseded', updatedAt: now() });
  const next: Quote = {
    ...q, id: newRecordId(), version: q.version + 1, status: 'draft', approval: undefined, sentAt: undefined, decidedOn: undefined,
    validUntil: addDays(today(), s.quotes.validityDays), createdBy: by.name, createdById: by.id, createdAt: now(), updatedAt: now(),
  };
  await db.quotes.put(next);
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
  return inv.id;
}

/** Accepted quote → a sales order for Operations, with stock reserved (anything short goes on back order). */
export async function convertToOrder(id: string, by: string): Promise<{ orderNumber: string; shortfalls: { name: string; short: number }[] }> {
  const q = await db.quotes.get(id);
  if (!q || !allowedActions(q, today()).includes('convert')) throw new Error('Only accepted quotes can become orders.');
  const contact: any = q.contactId != null ? await db.contacts.get(q.contactId) : undefined;
  const orderNumber = randomRef('ORD');
  const plan = await reserveForOrder(orderNumber, q.lines.map((l, i) => ({ id: `line-${i + 1}`, sku: l.sku, name: l.description, quantity: l.quantity })), by);
  await addRecord('dispatchOrders', {
    id: `DSP-${Date.now()}`, orderNumber, customer: q.customerName, contactId: q.contactId,
    destination: contact?.shippingAddress || contact?.billingAddress || '', carrier: '', trackingCode: '',
    status: 'Ready for Picking', paymentRoute: q.orderType === 'on_account' ? 'Invoice Terms' : q.orderType, orderType: q.orderType, fromQuote: `${q.number} v${q.version}`,
    lineValues: q.lines.map((l) => ({ name: l.description, quantity: l.quantity, unitPrice: Math.round(l.unitPrice * (1 - l.discountPct / 100) * 100) / 100 })),
    items: plan.lines.map((l) => ({ ...l, location: l.location || '' })),
  });
  await db.quotes.put({ ...q, status: 'converted', convertedTo: { kind: 'order', ref: orderNumber }, updatedAt: now() });
  return { orderNumber, shortfalls: plan.shortfalls };
}
