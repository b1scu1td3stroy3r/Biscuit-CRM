// packages/storage/src/sampleBusiness.ts
//
// "Try it with sample data": a made-up joinery firm to look around. It lives in
// its own workspace (workspace.ts), so it can't mix with real records, and it's
// deleted when the person leaves. Backups and team sync refuse to run in it.
//
// Everything goes through the same functions as real work, so the ledger, VAT
// and stock add up. Names are invented; addresses use example.com and phone
// numbers come from Ofcom's ranges for drama, so nothing reaches a real person.

import { dayHere } from './country';
import { Contact, db, InventoryItem } from './db';
import { newRecordId } from './contract/ids';
import { randomRef } from './refs';
import { InvoiceLine, newDraft, addDays } from './invoicing';
import { issueInvoice, markSent as invoiceSent, payInvoice } from './invoiceStore';
import { loadInvoiceSettings, saveInvoiceSettings } from './invoiceSettings';
import { markAccepted, markSent as quoteSent, newQuote, submitQuote } from './quoteStore';
import { ensureSelfProfile } from './selfProfile';
import { withStatus } from './stockStore';

const READY = 'biscuit_sample_ready';
export const SAMPLE_OWNER = 'Sample owner';

const CUSTOMERS: Array<Pick<Contact, 'name' | 'company' | 'stage' | 'phone' | 'billingAddress'> & { mail: string; dealValue?: number }> = [
  { name: 'Hannah Moss', company: 'Harbour Café', stage: 'Sales', mail: 'hannah', phone: '01632 960101', billingAddress: '4 Quay Street, Exampleton, EX1 2AB' },
  { name: 'Owen Price', company: 'Price & Daughters Lettings', stage: 'Logistics', mail: 'owen', phone: '01632 960102', billingAddress: '18 Mill Lane, Exampleton, EX1 3CD' },
  { name: 'Farah Aziz', company: 'Willow Nursery', stage: 'Sales', mail: 'farah', phone: '01632 960103', billingAddress: 'Willow House, Park Road, Exampleton, EX2 4EF' },
  { name: 'Tom Bell', company: '', stage: 'Lead', mail: 'tom', phone: '07700 900104', billingAddress: '9 Orchard Close, Exampleton, EX2 5GH' },
  { name: 'Grace Okoro', company: 'Okoro Dental', stage: 'Lead', mail: 'grace', phone: '01632 960105', dealValue: 3200 },
  { name: 'Lewis Hart', company: 'Hart Books', stage: 'Callback', mail: 'lewis', phone: '01632 960106' },
];

const STOCK: Array<Pick<InventoryItem, 'sku' | 'name' | 'category' | 'onHand' | 'reorderPoint' | 'unitPrice' | 'unitCost'>> = [
  { sku: 'OAK-SHELF-120', name: 'Oak shelf, 120 cm', category: 'Shelving', onHand: 24, reorderPoint: 10, unitPrice: 45, unitCost: 21 },
  { sku: 'BRACKET-BLK', name: 'Black shelf bracket', category: 'Fixings', onHand: 6, reorderPoint: 20, unitPrice: 6.5, unitCost: 2.4 },
  { sku: 'TABLE-CAFE', name: 'Café table, beech', category: 'Furniture', onHand: 9, reorderPoint: 4, unitPrice: 180, unitCost: 92 },
];

const line = (description: string, quantity: number, unitPrice: number): InvoiceLine => ({ description, quantity, unitPrice, vatCode: 'standard' });

/** Fills an empty sample workspace. Safe to call every time it opens; one left half-made is started again. */
export async function seedSampleBusiness(today = dayHere()): Promise<void> {
  if (await db.settings.get(READY)) return;
  for (const t of db.tables) await t.clear();
  const at = `${today}T09:00:00.000Z`;
  const settings = await loadInvoiceSettings();
  await saveInvoiceSettings({ ...settings, company: { ...settings.company, name: 'Oak & Ember Joinery (sample)', address: 'Unit 3, Example Yard, Exampleton, EX1 1AA', email: 'hello@example.com', vatNumber: 'GB000000000', bankName: 'Example Bank', sortCode: '00-00-00', accountNumber: '00000000' } });

  const me = await ensureSelfProfile(SAMPLE_OWNER);

  const people: Contact[] = [];
  for (const { mail, ...c } of CUSTOMERS) {
    const row = { ...c, email: `${mail}@example.com`, accountNumber: randomRef('ACC'), leadSource: 'Referral', marketingConsent: 'unknown', updatedAt: at } as Contact;
    people.push({ ...row, id: (await db.contacts.add(row)) as number });
  }
  const [cafe, lettings, nursery, , dental] = people;

  for (const s of STOCK) await db.inventory.add(withStatus({ ...s, binLocation: 'Workshop', reserved: 0, availableToSell: s.onHand, status: 'Healthy', updatedAt: at }));

  // Invoices: one paid, one part paid, one overdue, one just sent, one draft.
  const invoice = async (c: Contact, lines: InvoiceLine[], daysAgo: number, termsDays = 30) => {
    const draft = newDraft({ customerName: c.company || c.name, customerEmail: c.email, billingAddress: c.billingAddress, contactId: c.id, termsDays, lines }, at);
    const done = await issueInvoice(draft, { today: addDays(today, -daysAgo) });
    await invoiceSent(done.id, c.email);
    return done;
  };
  const pay = (id: string, amount: number, daysAgo: number) => payInvoice(id, { date: addDays(today, -daysAgo), amount, amountGBP: amount, method: 'Bank transfer' });
  const paid = await invoice(cafe, [line('Café table, beech', 6, 180), line('Delivery and fitting', 1, 120)], 40);
  await pay(paid.id, 1440, 21);
  const part = await invoice(lettings, [line('Fitted wardrobes, flat 2', 1, 1850)], 24);
  await pay(part.id, 1000, 10);
  await invoice(nursery, [line('Oak shelf, 120 cm', 8, 45), line('Black shelf bracket', 16, 6.5)], 38, 14);
  await invoice(cafe, [line('Counter repair', 1, 240)], 3);
  await db.invoices.put(newDraft({ customerName: lettings.company!, customerEmail: lettings.email, billingAddress: lettings.billingAddress, contactId: lettings.id, lines: [line('Door repairs, flat 5', 3, 65)] }, at));

  // Quotes: one waiting for an answer, one accepted and ready to invoice.
  const quote = async (c: Contact, lines: InvoiceLine[]) => {
    const q = await newQuote(me, { contactId: c.id, name: c.company || c.name, email: c.email });
    const done = await submitQuote({ ...q, lines: lines.map((l) => ({ ...l, discountPct: 0 })) }, me);
    return (await quoteSent(done.quote.id)).id;
  };
  await quote(dental, [line('Reception desk in oak', 1, 2600), line('Fitting', 1, 600)]);
  await markAccepted(await quote(nursery, [line('Coat pegs, set of 12', 4, 38)]));

  const task = (projectId: string, title: string, inDays: number, priority: 'Medium' | 'High') => db.tasks.put({ id: newRecordId(), projectId, title, assignee: SAMPLE_OWNER, status: 'Backlog', startDate: today, dueDate: addDays(today, inDays), priority, progress: 0, dependencies: [], durationDays: 1 });
  await task('sales', 'Call Hart Books back about window shelving', 1, 'High');
  await task('procurement', 'Order more black shelf brackets', 2, 'Medium');

  await db.settings.put({ key: READY, value: true, updatedAt: at } as any);
}
