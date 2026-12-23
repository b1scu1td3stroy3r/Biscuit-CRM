// Faults that only appear when two people share data: contact numbers differ on every device.
import { beforeEach, describe, expect, it } from 'vitest';
import { contactForRecipient } from '../packages/storage/src/campaignSender';
import { db } from '../packages/storage/src/db';
import { belongsTo } from '../packages/storage/src/invoicing';
import { linkInvoiceCustomers, shareInvoiceCustomers, SYNCED_TABLES } from '../packages/storage/src/sync/teamSync';
import { syncableData } from '../packages/storage/src/sync/tableBridge';

const contact = (id: number, name: string, x: object = {}) => ({ id, accountNumber: `A${id}`, name, company: name, email: `${name.toLowerCase()}@c.test`, ...x }) as any;

beforeEach(async () => {
  await db.contacts.clear();
  await db.invoices.clear();
});

describe('a campaign carried on by a colleague', () => {
  it('uses the right customer, not whoever has that number here', async () => {
    await db.contacts.bulkPut([contact(1, 'Zoe', { syncId: 's-zoe' }), contact(2, 'Pat', { syncId: 's-pat' })]);
    const r = await contactForRecipient({ email: 'pat@c.test', contactId: 1, contactSyncId: 's-pat', name: 'Pat', status: 'queued' });
    expect(r.contact.name).toBe('Pat');
  });
  it('falls back to the name on the campaign, never to a stranger', async () => {
    await db.contacts.put(contact(1, 'Zoe'));
    const r = await contactForRecipient({ email: 'pat@c.test', contactId: 1, name: 'Pat', status: 'queued' });
    expect(r.contact.name).toBe('Pat');
  });
  it('respects an opt-out, also under a second record or a changed address', async () => {
    await db.contacts.bulkPut([contact(1, 'Zoe'), contact(2, 'Pat', { syncId: 's-pat' }), contact(3, 'Pat', { marketingConsent: 'opted_out' })]);
    expect((await contactForRecipient({ email: 'PAT@c.test', contactId: 1, contactSyncId: 's-pat', name: 'Pat', status: 'queued' })).optedOut).toBe(true);
    await db.contacts.clear();
    await db.contacts.put(contact(2, 'Pat', { email: 'new@c.test', marketingConsent: 'opted_out' }));
    expect((await contactForRecipient({ email: 'pat@c.test', contactId: 2, name: 'Pat', status: 'queued' })).optedOut).toBe(true);
  });
});

describe('shared invoices', () => {
  it('raised before sync was on: carry the customer, not the local number', async () => {
    await db.contacts.put(contact(1, 'Pat', { syncId: 's-pat' }));
    await db.invoices.put({ id: 'i1', number: 'INV-0001', contactId: 1 } as any);
    await shareInvoiceCustomers();
    const sent = syncableData(SYNCED_TABLES.find((t) => t.table === 'invoices')!, (await db.invoices.get('i1'))!);
    expect(sent.contactSyncId).toBe('s-pat');
    expect('contactId' in sent).toBe(false);
  });
  it('are linked to this device’s copy of the customer', async () => {
    await db.contacts.bulkPut([contact(1, 'Zoe', { syncId: 's-zoe' }), contact(7, 'Pat', { syncId: 's-pat' })]);
    await db.invoices.put({ id: 'i1', number: 'INV-0001', contactSyncId: 's-pat' } as any);
    await linkInvoiceCustomers();
    const inv = (await db.invoices.get('i1'))!;
    expect(inv.contactId).toBe(7);
    expect(belongsTo(inv, contact(1, 'Zoe', { syncId: 's-zoe' }))).toBe(false);
  });
});
