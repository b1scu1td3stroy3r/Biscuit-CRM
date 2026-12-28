// packages/storage/src/webhooks.ts
//
// Webhooks: when something happens, tell another app (Zapier, Make, or the
// business's own code). What can be sent, and what's in each message. Sending
// is webhookSender.ts.
//
// Like automations, one runs on the computer that switched it on, while
// Biscuit is open. Every message goes through the business's own relay.

import type { Contact, CustomerTicket } from './db';
import { daysOverdue, Invoice, invoiceTotals } from './invoicing';
import { Quote, quoteTotals } from './quoting';
import { home } from './homeCurrency';

export const EVENTS = [
  { id: 'customer.added', label: 'A customer or lead is added' },
  { id: 'quote.sent', label: 'A quote is sent' },
  { id: 'quote.accepted', label: 'A quote is accepted' },
  { id: 'invoice.issued', label: 'An invoice is issued' },
  { id: 'invoice.paid', label: 'An invoice is paid in full' },
  { id: 'invoice.overdue', label: 'An invoice goes overdue' },
  { id: 'ticket.opened', label: 'A customer ticket is opened' },
  { id: 'ticket.resolved', label: 'A customer ticket is resolved' },
] as const;
export type EventId = (typeof EVENTS)[number]['id'];

export interface Webhook {
  id: string;
  name: string;
  events: EventId[];
  /** Email addresses and phone numbers too. Off unless someone asks for them. */
  contactDetails: boolean;
  enabled: boolean;
  /** The computer it runs on. */
  deviceId?: string;
  /** What had already happened, so only new things are sent. */
  seen: string[];
  /** Why it was switched off by itself. */
  stopped?: string;
  createdAt: string;
  updatedAt: string;
}
/** Kept apart from the webhook, on this computer only: never in a backup or team sync. */
export const WEBHOOK_KEYS = 'biscuit_webhook_keys';
export interface WebhookKey { url: string; secret: string }

export interface WebhookSend {
  id: string;
  hookId: string;
  event: EventId;
  /** What it's about, for the list: an invoice number, say. */
  about: string;
  /** Exactly what's sent. */
  body: string;
  status: 'held' | 'waiting' | 'sending' | 'sent' | 'failed';
  tries: number;
  dueAt: string;
  claimedAt?: string;
  result?: string;
  createdAt: string;
  sentAt?: string;
}

export interface Happenings { contacts: Contact[]; quotes: Quote[]; invoices: Invoice[]; tickets: CustomerTicket[] }
export interface Happened { key: string; event: EventId; about: string; data: Record<string, unknown> }

const day = (s?: string) => s?.slice(0, 10) || null;

/** Everything that counts as each event right now. The sender acts on what's new. */
export function happened(events: readonly EventId[], h: Happenings, today: string, contactDetails: boolean): Happened[] {
  const out: Happened[] = [], want = new Set(events);
  const add = (event: EventId, id: string, about: string, data: Record<string, unknown>) => { if (want.has(event)) out.push({ key: `${event}:${id}`, event, about, data }); };
  const shared = (c?: Contact) => (c ? String((c as { syncId?: string }).syncId ?? c.id) : null);
  for (const c of h.contacts) {
    if (c.id === undefined || c.isDeleted || !c.createdAt) continue;
    add('customer.added', String(c.id), c.company || c.name, { customer_id: shared(c), name: c.name, company: c.company || null, stage: c.stage, source: c.leadSource || null, ...(contactDetails ? { email: c.email || null, phone: c.phone || null } : {}) });
  }
  const byId = new Map(h.contacts.map((c) => [c.id, c]));
  for (const q of h.quotes) {
    const data = () => { const t = quoteTotals(q); return { quote_id: q.id, number: q.number, version: q.version, customer_id: shared(byId.get(q.contactId)), customer_name: q.customerName, currency: home(), total: t.total, vat: t.vat, valid_until: q.validUntil || null, ...(contactDetails ? { customer_email: q.customerEmail || null } : {}) }; };
    if (q.status === 'sent') add('quote.sent', q.id, q.number, data());
    if (q.status === 'accepted' || q.status === 'converted') add('quote.accepted', q.id, q.number, data());
  }
  for (const i of h.invoices) {
    if (i.status === 'draft' || i.status === 'void' || i.importedFrom) continue;
    const t = invoiceTotals(i), paid = i.payments.map((p) => p.date).sort().at(-1);
    const data = { invoice_id: i.id, number: i.number, customer_id: i.contactSyncId ?? (i.contactId === undefined ? null : shared(byId.get(i.contactId))), customer_name: i.customerName, currency: i.currency, total: t.gross, vat: t.vat, owed: t.balance, issue_date: day(i.issueDate), due_date: day(i.dueDate), ...(contactDetails ? { customer_email: i.customerEmail || null } : {}) };
    add('invoice.issued', i.id, i.number, data);
    if (i.status === 'paid') add('invoice.paid', i.id, i.number, { ...data, paid_date: day(paid) });
    const late = daysOverdue(i, today);
    if (late > 0) add('invoice.overdue', i.id, i.number, { ...data, days_overdue: late });
  }
  for (const t of h.tickets) {
    // What the customer wrote is never sent.
    const data = { ticket_id: t.id, number: t.ticketNumber, customer_name: t.company || t.customerName, type: t.type, priority: t.priority, status: t.status, opened_at: t.openedAt };
    add('ticket.opened', t.id, t.ticketNumber, data);
    if (t.status === 'Resolved') add('ticket.resolved', `${t.id}:${t.resolvedAt ?? ''}`, t.ticketNumber, { ...data, resolved_at: t.resolvedAt ?? null });
  }
  return out;
}

export const message = (id: string, event: EventId, at: string, data: Record<string, unknown>, test = false) => JSON.stringify({ id, event, created: at, ...(test ? { test: true } : {}), data });

const EXAMPLE: Happenings = {
  contacts: [{ id: 1, syncId: 'example-customer', name: 'Sam Example', company: 'Example Ltd', email: 'sam@example.test', phone: '01632 960000', stage: 'Lead', leadSource: 'Website', createdAt: '2027-01-04T09:00:00.000Z' }] as unknown as Contact[],
  quotes: ['sent', 'accepted'].map((status) => ({ id: 'example-quote', number: 'Q-0001', version: 1, contactId: 1, customerName: 'Example Ltd', customerEmail: 'sam@example.test', lines: [{ description: 'Example', quantity: 1, unitPrice: 100, vatCode: 'standard' }], validUntil: '2027-02-03', depositPct: 0, status })) as unknown as Quote[],
  invoices: ['sent', 'paid'].map((status) => ({ id: 'example-invoice', number: 'INV-0001', contactId: 1, customerName: 'Example Ltd', customerEmail: 'sam@example.test', issueDate: '2027-01-04', dueDate: '2027-02-03', currency: 'GBP', fxRate: 1, status, lines: [{ description: 'Example', quantity: 1, unitPrice: 100, vatCode: 'standard' }], payments: status === 'paid' ? [{ id: 'p', date: '2027-01-20', amount: 120, amountGBP: 120, method: 'Bank transfer' }] : [], reminders: [] })) as unknown as Invoice[],
  tickets: [{ id: 'example-ticket', ticketNumber: 'T-0001', customerName: 'Sam Example', company: 'Example Ltd', type: 'General', priority: 'Normal', status: 'Resolved', openedAt: '2027-01-04T09:00:00.000Z', resolvedAt: '2027-01-05T10:00:00.000Z' }] as unknown as CustomerTicket[],
};
/** A made-up message, laid out exactly like a real one. */
export const example = (event: EventId, contactDetails: boolean): Record<string, unknown> => happened([event], EXAMPLE, '2027-02-10', contactDetails)[0].data;

/** How long to wait after each failed try. After the last, a person has to look. */
export const WAITS_MIN = [1, 5, 30, 120, 720];

/** What to do about an answer: 2xx is fine; "gone" switches it off; other refusals won't change by asking again. */
export function verdict(status: number): 'sent' | 'retry' | 'refused' | 'gone' {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 410) return 'gone';
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500 ? 'retry' : 'refused';
}
