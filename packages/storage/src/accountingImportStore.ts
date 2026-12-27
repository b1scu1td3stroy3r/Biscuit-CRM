// packages/storage/src/accountingImportStore.ts
// Saves what accountingImport.ts read, without duplicating anything already in Biscuit.

import { db } from './db';
import { ImportedContact, ImportedItem, OpeningBalance, openingEntries } from './accountingImport';
import type { Invoice } from './invoicing';
import { findItem, moveStock } from './stockStore';
import { randomRef } from './refs';
import { posting, SOURCE } from './postings';

const lower = (s?: string) => String(s || '').trim().toLowerCase();

export async function saveContacts(list: ImportedContact[], source: string): Promise<{ added: number; skipped: number }> {
  const existing = await db.contacts.toArray();
  const emails = new Set(existing.map(c => lower(c.email)).filter(Boolean));
  const names = new Set(existing.map(c => lower(c.company || c.name)));
  let added = 0, skipped = 0;
  const now = new Date().toISOString();
  for (const c of list) {
    if ((c.email && emails.has(lower(c.email))) || (!c.email && names.has(lower(c.company || c.name)))) { skipped++; continue; }
    await db.contacts.add({
      accountNumber: c.accountNumber || randomRef('ACC'),
      name: c.name || c.company || 'Unnamed',
      company: c.company && c.company !== c.name ? c.company : c.company || undefined,
      email: c.email,
      phone: c.phone,
      billingAddress: c.billingAddress,
      stage: 'Customer Service',
      leadSource: 'Existing customer',
      customFields: c.vatNumber || c.customFields ? { ...c.customFields, ...(c.vatNumber ? { vatNumber: c.vatNumber } : {}) } : undefined,
      internalNotes: `Imported from ${source}`,
      updatedAt: now,
    } as any);
    if (c.email) emails.add(lower(c.email));
    names.add(lower(c.company || c.name));
    added++;
  }
  return { added, skipped };
}

/** Invoices keep their numbers, link to (or create) the customer, and aren't posted to the ledger again. */
export async function saveInvoices(list: Invoice[], source: string): Promise<{ added: number; skipped: number; newCustomers: number }> {
  const have = new Set((await db.invoices.toArray()).map(i => i.number));
  let contacts = await db.contacts.toArray();
  let added = 0, skipped = 0, newCustomers = 0;
  for (const inv of list) {
    if (have.has(inv.number)) { skipped++; continue; }
    let c = contacts.find(x => (inv.customerEmail && lower(x.email) === lower(inv.customerEmail)) || lower(x.company || x.name) === lower(inv.customerName) || lower(x.name) === lower(inv.customerName));
    if (!c) {
      const id = await db.contacts.add({ accountNumber: randomRef('ACC'), name: inv.customerName || 'Customer', company: inv.customerName, email: inv.customerEmail || '', stage: 'Customer Service', leadSource: 'Existing customer', internalNotes: `Created when importing invoices from ${source}`, updatedAt: new Date().toISOString() } as any);
      c = await db.contacts.get(id);
      contacts = [...contacts, c!];
      newCustomers++;
    }
    await db.invoices.put({ ...inv, contactId: c!.id, contactSyncId: (c as any).syncId, customerEmail: inv.customerEmail || c!.email || '' });
    have.add(inv.number);
    added++;
  }
  return { added, skipped, newCustomers };
}

export async function saveItems(list: ImportedItem[], source: string): Promise<{ added: number; skipped: number }> {
  let added = 0, skipped = 0;
  for (const it of list) {
    if (await findItem(it.sku)) { skipped++; continue; }
    await moveStock({ sku: it.sku, name: it.name, type: 'opening', onHandDelta: it.stocked ? it.onHand : 0, reservedDelta: 0, note: `Imported from ${source}` });
    const created = await findItem(it.sku);
    if (created?.id) await db.inventory.update(created.id, { unitPrice: it.unitPrice, unitCost: it.unitCost, category: it.category || 'General' });
    added++;
  }
  return { added, skipped };
}

export async function hasOpeningBalances(): Promise<boolean> {
  return (await db.journalEntries.where('reference').equals('OPENING').count()) > 0;
}

export async function saveOpeningBalances(list: OpeningBalance[], date: string, replace = false): Promise<number> {
  if (await hasOpeningBalances()) {
    if (!replace) throw new Error('Opening balances are already in the ledger. Replace them, or leave them as they are.');
    await db.journalEntries.where('reference').equals('OPENING').delete();
  }
  const entries = posting(openingEntries(list, date) as any[], SOURCE.opening);
  await db.journalEntries.bulkAdd(entries as any);
  return entries.length;
}
