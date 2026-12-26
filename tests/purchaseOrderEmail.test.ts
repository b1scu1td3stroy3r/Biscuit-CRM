import { describe, expect, it } from 'vitest';
import { missingForPurchaseOrder, purchaseOrderEmail } from '../packages/storage/src/purchaseOrderEmail';

const po = { poNumber: 'PO-2026-0007', quoteRef: 'Q-9', vendorName: 'Made Up Tea Ltd', vendorVatNumber: 'GB1', item: 'Tea crate', quantity: 30, unitPrice: 40, net: 1200, leadTimeDays: 3, date: '24/12/2026', sentBy: 'Pat' };

describe('purchase order email', () => {
  it("uses the business's own details", () => {
    const m = purchaseOrderEmail(po, { name: 'Oakfield Motors', address: '1 Test Lane\nAnytown', email: 'accounts@oakfield.test' });
    expect(m.subject).toBe('Purchase order PO-2026-0007 from Oakfield Motors (your quote Q-9)');
    expect(m.text).toContain('Deliver to:\nOakfield Motors\n1 Test Lane');
    expect(m.text).toContain('Send the invoice to accounts@oakfield.test.');
    expect(m.text).toContain('£1440.00');
  });

  it('leaves out what is not filled in, and never makes an address up', () => {
    const m = purchaseOrderEmail(po, { name: '' });
    expect(m.text).not.toMatch(/Deliver to|@|Leeds|Biscuit/);
    expect(m.subject).not.toContain('from');
    expect(missingForPurchaseOrder({ name: '' }, '')).toHaveLength(4);
    expect(missingForPurchaseOrder({ name: 'A', address: 'B', email: 'c@d.test' }, 'e@f.test')).toEqual([]);
  });

  it('an order typed in has no quote on it, and lists each line', () => {
    const m = purchaseOrderEmail({ ...po, quoteRef: undefined, leadTimeDays: undefined, lines: [{ name: 'Tea', quantity: 10, unitCost: 40 }, { name: 'Lid', quantity: 200, unitCost: 0.035 }] }, { name: 'A' });
    expect(m.subject).toBe('Purchase order PO-2026-0007 from A');
    expect(m.text).not.toMatch(/quote|Lead time|undefined/i);
    expect(m.text).toContain('Unit price:      £0.035');
  });

  it('adds no VAT for a supplier with no VAT number', () => {
    const m = purchaseOrderEmail({ ...po, vendorVatNumber: ' ' }, { name: 'A' });
    expect(m.text).toContain('£1200.00 before VAT');
    expect(m.text).not.toContain('£1440');
  });
});
