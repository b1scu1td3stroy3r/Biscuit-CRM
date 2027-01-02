import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { hasDetails } from '../packages/storage/src/invoiceSettings';
import { newDraft } from '../packages/storage/src/invoicing';
import { invoicePdf } from '../packages/storage/src/invoicePdf';
import { quoteHtml } from '../packages/storage/src/quoteHtml';
import { quoteTotals } from '../packages/storage/src/quoting';

const us = { name: 'Robin <b>Shelves</b>', address: '1 Test Street\nExampleton', email: 'robin@example.com' };
const quote = { number: 'Q-1', version: 1, customerName: 'Pat', validUntil: '2027-02-01', depositPct: 0, lines: [{ description: 'Shelf', quantity: 1, unitPrice: 69, discountPct: 0, vatCode: 'standard' }] } as any;

describe('who a quote or invoice is from', () => {
  it('needs a name and an address, and spaces aren’t either', () => {
    expect([us, { name: 'A' }, { name: ' ', address: 'B' }, { name: 'A', address: ' ' }, {}, undefined].map((c) => hasDetails(c as any))).toEqual([true, false, false, false, false, false]);
  });
  it('a printed quote says who it’s from, as text', () => {
    const html = quoteHtml(quote, quoteTotals(quote), us);
    expect(html).toContain('<strong>Robin &lt;b&gt;Shelves&lt;/b&gt;</strong><br>1 Test Street<br>Exampleton<br>robin@example.com</p>');
    expect(html).not.toContain('SAMPLE');
  });
  it('one from the sample business says it isn’t real', async () => {
    expect(quoteHtml(quote, quoteTotals(quote), us, true)).toContain('Not a real quote.');
    const inv = newDraft({ customerName: 'Pat', lines: [{ description: 'Shelf', quantity: 1, unitPrice: 69, vatCode: 'standard' }] } as any);
    const title = async (o?: object) => (await PDFDocument.load(await invoicePdf(inv, us as any, o))).getTitle();
    expect(await title({ sample: true })).toBe('Sample invoice draft');
    expect(await title()).toBe('Invoice draft');
  });
});
