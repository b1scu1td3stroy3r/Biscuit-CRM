// What the Take payments screen says is owed, and which invoice a payment goes to.
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { amountsDue, invoiceTotals, issue, newDraft, paymentSplit, recordPayment } from '../packages/storage/src/invoicing';
import { invoiceForContact } from '../packages/storage/src/invoiceStore';

const TODAY = '2026-12-27';
const cafe = { id: 1, name: 'Hannah', company: 'Harbour Cafe' };
const draft = (unitPrice: number, p: object = {}) => newDraft({ customerName: 'Harbour Cafe', customerEmail: 'h@example.test', contactId: 1, termsDays: 14, lines: [{ description: 'Work', quantity: 1, unitPrice, vatCode: 'standard' }], ...p });
const issued = (unitPrice: number, on: string, number: string, p: object = {}) => ({ ...issue(draft(unitPrice, p), [], on), number });

describe('what customers owe', () => {
  it('comes from their invoices, not the deal value on their record', () => {
    expect(amountsDue([cafe], [issued(240, '2026-12-24', 'INV-0004')], TODAY)).toMatchObject([{ customer: 'Harbour Cafe', number: 'INV-0004', owed: 288 }]);
    expect(amountsDue([{ ...cafe, dealValue: 9999, invoiceStatus: 'Paid' }], [issued(240, '2026-12-24', 'INV-0004')], TODAY)).toMatchObject([{ owed: 288 }]);
  });
  it('has a row for each unpaid invoice, longest overdue first, then drafts, then deals', () => {
    const part = recordPayment(issued(100, '2026-12-20', 'INV-0003'), { date: TODAY, amount: 20, amountGBP: 20, method: 'Card' });
    const paid = recordPayment(issued(50, '2026-12-01', 'INV-0002'), { date: TODAY, amount: 60, amountGBP: 60, method: 'Card' });
    const rows = amountsDue([cafe, { id: 2, name: 'Grace', dealValue: 3200 }, { id: 3, name: 'Tom' }], [draft(195), part, paid, issued(464, '2026-11-01', 'INV-0001')], TODAY);
    expect(rows.map((r) => [r.number, r.owed, r.status])).toEqual([['INV-0001', 556.8, 'overdue'], ['INV-0003', 100, 'part_paid'], ['', 234, 'draft'], ['', 3840, 'not_invoiced']]);
  });
  it('adds no VAT to a deal for a business that is not registered', () => {
    expect(amountsDue([{ id: 2, name: 'Grace', dealValue: 3200 }], [], TODAY, 'outside_scope')[0].owed).toBe(3200);
  });
  it('says so when a deal is not in pounds, so it is never charged as if it were', () => {
    expect(amountsDue([{ id: 2, name: 'Grace', dealValue: 100, currency: 'EUR' }], [], TODAY)[0].currency).toBe('EUR');
  });
  it('keeps a deal invoiced before invoices had records until it is paid', () => {
    const old = { id: 2, name: 'Grace', dealValue: 100, invoiceStatus: 'Issued', invoiceNumber: 'INV-ACC-1' };
    expect(amountsDue([old], [], TODAY)).toMatchObject([{ number: 'INV-ACC-1', status: 'issued', owed: 120 }]);
    expect(amountsDue([{ ...old, invoiceStatus: 'Paid' }], [], TODAY)).toEqual([]);
  });
  it('includes an invoice whose customer record has gone', () => {
    expect(amountsDue([], [issued(240, '2026-12-24', 'INV-0004')], TODAY)).toMatchObject([{ customer: 'Harbour Cafe', contact: undefined, owed: 288 }]);
  });
});

it('splits a payment the way its invoice is split', () => {
  expect(paymentSplit(issued(240, TODAY, 'A'), 288)).toEqual({ gross: 288, vat: 48, net: 240 });
  expect(paymentSplit(issued(240, TODAY, 'A'), 144)).toEqual({ gross: 144, vat: 24, net: 120 });
  const zero = issued(0, TODAY, 'B', { lines: [{ description: 'Books', quantity: 1, unitPrice: 100, vatCode: 'zero' }] });
  expect(invoiceTotals(zero).balance).toBe(100);
  expect(paymentSplit(zero, 100)).toEqual({ gross: 100, vat: 0, net: 100 });
});

describe('a customer with two unpaid invoices', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });
  it('has the oldest used first, whatever their random IDs', async () => {
    const id = (await db.contacts.add({ accountNumber: 'ACC-1', name: 'Hannah', email: 'h@example.test', updatedAt: '' } as any)) as number;
    await db.invoices.bulkPut([{ ...issued(1, '2026-12-20', 'INV-0002', { contactId: id }), id: 'aaaa' }, { ...issued(1, '2026-11-01', 'INV-0001', { contactId: id }), id: 'zzzz' }]);
    expect((await invoiceForContact((await db.contacts.get(id))!))!.number).toBe('INV-0001');
  });
});
