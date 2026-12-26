// packages/storage/src/customerTickets.ts
//
// Customer Services tickets: problems and questions from customers, kept in
// the database and shared through team sync. (They used to live only on the
// screen, so a reload lost them.)

import { db, CustomerTicket, CustomerTicketStatus } from './db';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';

export const TICKET_TYPES: CustomerTicket['type'][] = ['General', 'Complaint', 'Delivery Delay', 'Damaged Item', 'Invoice Query'];
export const TICKET_STATUSES: CustomerTicketStatus[] = ['New', 'Ongoing', 'Disputed', 'Resolved'];

const table = () => db.customerTickets;

export async function openTicket(t: Pick<CustomerTicket, 'customerName' | 'type' | 'priority' | 'description'> & Partial<Pick<CustomerTicket, 'contactId' | 'company' | 'accountNumber'>>, by: string): Promise<CustomerTicket> {
  const description = t.description.trim(), customerName = t.customerName.trim();
  if (!customerName) throw new Error('Say who the customer is.');
  if (!description) throw new Error('Say what the customer needs.');
  const now = new Date().toISOString();
  const ticket: CustomerTicket = {
    id: newRecordId(), ticketNumber: randomRef('TKT', 6), status: 'New', ...t, customerName, description,
    openedAt: now, updatedAt: now, history: [{ at: now, by, text: 'Opened' }],
  };
  await table().add(ticket);
  return ticket;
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
      resolvedAt: status === 'Resolved' ? now : undefined,
      history: [...t.history, { at: now, by, text: `${status === 'Resolved' ? 'Resolved' : t.status === 'Resolved' ? `Reopened as ${status}` : `Moved to ${status}`}${note.trim() ? `: ${note.trim()}` : ''}` }],
    };
    await table().put(next);
    return next;
  });
}

/** Tickets waiting longer than the target, in minutes. Resolved ones don't count. */
export const overdue = (t: CustomerTicket, targetMinutes: number, at = Date.now()) =>
  t.status !== 'Resolved' && at - Date.parse(t.openedAt) > targetMinutes * 60_000;
