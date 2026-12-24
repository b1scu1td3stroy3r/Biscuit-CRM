import { describe, expect, it } from 'vitest';
import { moneyIn } from '../packages/storage/src/moneyIn';
import { boardStage, stageFromImport } from '../packages/storage/src/pipelineStage';

const inv = (o: any) => ({ id: o.customerName, contactId: 1, status: 'paid', payments: [], ...o }) as any;
const pay = (date: string, amountGBP: number) => ({ id: 'p', date, amount: amountGBP, amountGBP, method: 'Bank' });
const december = (d: string) => d.startsWith('2026-12');
const got = (o: any) => ({ type: 'incoming', status: 'Settled', category: 'Customer Settlement', ...o });

describe('money in', () => {
  it('counts invoice payments, part payments included, in the period they arrived', () => {
    const list = [inv({ customerName: 'Acme', payments: [pay('2026-12-02', 1200)] }), inv({ customerName: 'Brightside', contactId: 2, status: 'part_paid', payments: [pay('2026-11-04', 50), pay('2026-12-04', 150)] }), inv({ customerName: 'Void', status: 'void', payments: [pay('2026-12-04', 999)] })];
    expect(moneyIn(list, [], [], december)).toBe(1350);
  });
  it('does not count the receipt logged with an invoice payment twice', () => {
    const list = [inv({ customerName: 'Acme', payments: [pay('2026-12-02', 1200)] })];
    const contact = { id: 1, company: 'Acme', name: 'A', invoiceStatus: 'Paid', dealValue: 1000, updatedAt: '2026-12-02T10:00:00Z' };
    const tx = [got({ counterparty: 'Acme', grossAmount: 1200, timestamp: '2026-12-02T10:00:00Z' }), got({ category: 'Other', counterparty: 'HMRC', grossAmount: 30, timestamp: '2026-12-03T10:00:00Z' })];
    expect(moneyIn(list, [contact], tx, december)).toBe(1230);
  });
  it('still counts customers marked paid before invoices had their own records', () => {
    expect(moneyIn([], [{ id: 3, name: 'Old', invoiceStatus: 'Paid', dealValue: 80, updatedAt: '2026-12-01' }], [], december)).toBe(80);
  });
});

describe('pipeline stages from other CRMs', () => {
  it('keeps deals that are not won in the funnel', () => {
    for (const s of ['Quote sent', 'Negotiation', 'Proposal', 'Demo booked', 'Legal review', 'Qualified lead', '']) expect(stageFromImport(s)).toBe('Lead');
  });
  it('places the rest', () => {
    expect(['Cold', 'Callback', 'Sales', 'Delivery', 'Active customer', 'Closed Won', 'Closed Lost'].map(stageFromImport)).toEqual(['Prospect', 'Callback', 'Sales', 'Logistics', 'Customer Service', 'Customer Service', 'Winback']);
  });
  it('shows customers saved with the old hidden stage', () => {
    expect(boardStage('Procurement')).toBe('Lead');
    expect(boardStage('Winback')).toBe('Winback');
  });
});
