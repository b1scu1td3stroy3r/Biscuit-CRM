import { describe, expect, it } from 'vitest';
import { missingForPurchaseOrder, purchaseOrderEmail } from '../packages/storage/src/purchaseOrderEmail';

const po = { poNumber: 'PO-2026-0007', quoteRef: 'Q-9', vendorName: 'Made Up Tea Ltd', item: 'Tea crate', quantity: 30, unitPrice: 40, net: 1200, leadTimeDays: 3, date: '24/12/2026', sentBy: 'Pat' };

describe('purchase order email', () => {
  it("uses the business's own details", () => {
    const m = purchaseOrderEmail(po, { name: 'Oakfield Motors', address: '1 Test Lane\nWarrington', email: 'accounts@oakfield.test' });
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
});
