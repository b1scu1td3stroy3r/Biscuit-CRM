// packages/storage/src/customerTickets.ts
//
// Customer Services tickets: problems and questions from customers, kept in
// the database and shared through team sync. (They used to live only on the
// screen, so a reload lost them.)

import { Contact, db, CustomerTicket, CustomerTicketStatus } from './db';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';
import { isWaiting } from './ticketTargets';

export const TICKET_TYPES: CustomerTicket['type'][] = ['General', 'Complaint', 'Delivery Delay', 'Damaged Item', 'Invoice Query'];
export const TICKET_STATUSES: CustomerTicketStatus[] = ['New', 'Ongoing', 'Disputed', 'Resolved'];

const table = () => db.customerTickets;

/**
 * Who a typed name means, if it's exactly somebody's: their name, business, email or
 * account number. Several, if more than one customer has it, so nobody's guessed at.
 */
export function customersCalled(typed: string, contacts: Contact[]): Contact[] {
  const flat = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase(), t = flat(typed);
  return t ? contacts.filter((c) => !c.isDeleted && [c.company, c.name, c.email, c.accountNumber].some((v) => flat(v) === t)) : [];
}

export async function openTicket(t: Pick<CustomerTicket, 'customerName' | 'type' | 'priority' | 'description'> & Partial<Pick<CustomerTicket, 'contactId' | 'company' | 'accountNumber'>>, by: string, id = newRecordId()): Promise<CustomerTicket> {
  const description = t.description.trim(), customerName = t.customerName.trim();
  if (!customerName) throw new Error('Say who the customer is.');
  if (!description) throw new Error('Say what the customer needs.');
  const now = new Date().toISOString();
  const ticket: CustomerTicket = {
    id, ticketNumber: randomRef('TKT', 6), status: 'New', ...t, customerName, description,
    openedAt: now, updatedAt: now, history: [{ at: now, by, text: 'Opened' }],
  };
  // One that came from outside has an ID already, so collecting it twice makes one ticket.
  return db.transaction('rw', table(), async () => (await table().get(id)) ?? (await table().add(ticket), ticket));
}

/** Moves a ticket along. Resolving needs a line on what was done, so the next person can see it. */
export async function moveTicket(id: string, status: CustomerTicketStatus, by: string, note = ''): Promise<CustomerTicket> {
  return db.transaction('rw', table(), async () => {
    const t = await table().get(id);
    if (!t) throw new Error('That ticket no longer exists.');
    if (t.status === status) return t;
    if (status === 'Resolved' && !note.trim()) throw new Error('Say how it was resolved.');
    const now = new Date().toISOString();
    const next: CustomerTicket = {
      ...t, status, updatedAt: now, assignedTo: t.assignedTo || by,
      // Nobody's waiting for anybody once it's resolved, and one that comes back gets a new clock.
      ...(status === 'Resolved' && isWaiting(t) ? { waits: endWait(t, now) } : {}),
      ...(t.status === 'Resolved' ? { reopenedAt: now } : {}),
      resolvedAt: status === 'Resolved' ? now : undefined,
      history: [...t.history, { at: now, by, text: `${status === 'Resolved' ? 'Resolved' : t.status === 'Resolved' ? `Reopened as ${status}` : `Moved to ${status}`}${note.trim() ? `: ${note.trim()}` : ''}` }],
    };
    await table().put(next);
    return next;
  });
}

const endWait = (t: CustomerTicket, at: string) => (Array.isArray(t.waits) ? t.waits : []).map((w) => (w && !w.to ? { ...w, to: at } : w));

/** Changes an open ticket and adds a line to its history. */
async function step(id: string, by: string, text: string, change: (t: CustomerTicket, now: string) => Partial<CustomerTicket> | null): Promise<CustomerTicket> {
  return db.transaction('rw', table(), async () => {
    const t = await table().get(id);
    if (!t) throw new Error('That ticket no longer exists.');
    if (t.status === 'Resolved') throw new Error('That ticket is resolved. Reopen it first.');
    const now = new Date().toISOString();
    const changes = change(t, now);
    if (!changes) return t; // already so
    const next: CustomerTicket = { ...t, assignedTo: t.assignedTo || by, ...changes, updatedAt: now, history: [...t.history, { at: now, by, text }] };
    await table().put(next);
    return next;
  });
}

/** Someone's got back to the customer. The first one is what the target measures. */
export const recordReply = (id: string, by: string, note = '') =>
  step(id, by, `Replied to the customer${note.trim() ? `: ${note.trim()}` : ''}`, (t, now) => ({ repliedAt: t.repliedAt || now, ...(t.status === 'New' ? { status: 'Ongoing' as const } : {}) }));

/** What the customer wrote back, added by whoever read it. The clock starts again. */
export const recordTheirs = (id: string, by: string, text: string) =>
  step(id, by, `The customer wrote: ${text}`, (t, now) => (isWaiting(t) ? { waits: endWait(t, now) } : {}));

/** Stops or restarts the clock while it's the customer's turn. Only once they've been answered. */
export const setWaiting = (id: string, waiting: boolean, by: string) =>
  step(id, by, waiting ? 'Waiting for the customer' : 'The customer got back to us', (t, now) => {
    if (waiting === isWaiting(t)) return null;
    if (waiting && !t.repliedAt) throw new Error('Record your reply first, then wait for theirs.');
    return { waits: waiting ? [...(Array.isArray(t.waits) ? t.waits : []), { from: now }] : endWait(t, now) };
  });

export const giveTicket = (id: string, to: string, by: string) => step(id, by, `Given to ${to}`, (t) => (t.assignedTo === to ? null : { assignedTo: to }));

/** Tickets waiting longer than the target, in minutes. Resolved ones don't count. */
export const overdue = (t: CustomerTicket, targetMinutes: number, at = Date.now()) =>
  t.status !== 'Resolved' && at - Date.parse(t.openedAt) > targetMinutes * 60_000;
