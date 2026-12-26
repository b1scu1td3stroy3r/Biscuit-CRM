import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { creditNoteFileName, creditNotePdf, purchaseOrderFileName, purchaseOrderPdf } from '../packages/storage/src/documentPdf';

const company = { name: 'Shop & Co', address: '1 Test Lane\nAnytown', email: 'a@shop.test', vatNumber: 'GB1' } as any;

describe('PDFs for credit notes and purchase orders', () => {
  it('makes a credit note, whatever is typed in the names', async () => {
    const n = { creditNoteNumber: 'CRN-1', customerName: 'Łódź “Café” 日本', amount: 50, grossAmount: 60, refundDue: 60, reason: 'Returned goods', issuedAt: '2026-12-26T10:00:00Z', parts: [{ net: 50, vat: 10, code: 'standard' }], returned: [{ qty: 1, name: 'Kettle' }] } as any;
    const doc = await PDFDocument.load(await creditNotePdf(n, company, '3 Quay\nPort'));
    expect([doc.getTitle(), doc.getPageCount()]).toEqual(['Credit note CRN-1', 1]);
    expect(creditNoteFileName(n, company)).toBe('Shop  Co CRN-1.pdf');
  });
  it('runs a long order over several pages', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => ({ sku: `S${i}`, name: `Part ${i} `.repeat(12), quantity: i + 1, unitCost: 1.5 }));
    const po = { poNumber: 'PO-1', vendorName: 'Maker', item: 'x', quantity: 1, unitPrice: 1, net: 4860, date: '26/12/2026', lines };
    const doc = await PDFDocument.load(await purchaseOrderPdf(po, company));
    expect(doc.getPageCount()).toBeGreaterThan(2);
    expect(purchaseOrderFileName(po, { name: '' })).toBe('PO-1.pdf');
  });
});
