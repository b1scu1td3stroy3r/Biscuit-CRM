import { describe, expect, it } from 'vitest';
import { receiptFacts } from '../packages/storage/src/receiptReader';
import { config, contentSecurityPolicy, OCR_POLICY, proxy } from '../proxy';
import { NextRequest } from 'next/server';

const read = (t: string) => receiptFacts(t, '2026-12-27');

describe('what a receipt says', () => {
  it('a till receipt with a VAT table', () => {
    expect(read('RECEIPT\nScrewfix Direct\n12 Mill Road, Leeds\nVAT No 123 4567 89\n04/12/2026 14:32\nWood screws 2 x 4.99 9.98\nDrill bits 26.02\nSubtotal 30.00\nVAT 20% 30.00 6.00\nTOTAL £36.00\nVISA 36.00\nThank you'))
      .toEqual({ merchant: 'Screwfix Direct', date: '2026-12-04', total: 36, vat: 6, type: 'materials' });
  });
  it('a supplier’s bill, with the figure under its label', () => {
    expect(read('Northern Paper Co Ltd\nTAX INVOICE\nInvoice No: NP-4471\nInvoice date 3 December 2026\nNet total 1,000.00\nTotal VAT 200.00\nAmount due\n£1,200.00'))
      .toEqual({ merchant: 'Northern Paper Co Ltd', date: '2026-12-03', total: 1200, vat: 200, invoiceNumber: 'NP-4471' });
  });
  it('5% VAT, a total including VAT, and “ex VAT” lines ignored', () => {
    expect(read('Heat Co\nTotal ex VAT 100.00\nVAT @ 5.0% 5.00\nTotal inc VAT 105.00')).toMatchObject({ total: 105, vat: 5 });
  });
  it('no VAT shown: none is made up', () => {
    const f = read('Corner Café\nTea 2.10\nTotal 2.10');
    expect(f).toMatchObject({ total: 2.1, type: 'meals' });
    expect(f.vat).toBeUndefined();
  });
  it('leaves out what it can’t be sure of', () => {
    expect(read('|| ~~ \n 31/02/2026 \n 01/01/2031')).toEqual({});
    expect(read('')).toEqual({});
    expect(read('Shop\nDate 14/12/2026\nTel 0113 496 0000').total).toBeUndefined();
  });
});

describe('the reader’s own security policy', () => {
  const get = (path: string) => proxy(new NextRequest(`https://biscuit.example${path}`)).headers.get('content-security-policy')!;
  it('allows WebAssembly only in its worker, which can reach nothing but Biscuit', () => {
    expect(get('/ocr/7/worker.min.js')).toBe(OCR_POLICY);
    expect(OCR_POLICY).toContain("connect-src 'self'");
    expect(OCR_POLICY).not.toMatch(/https?:|\*/);
    expect(contentSecurityPolicy('n')).not.toContain('wasm');
    expect(get('/ocrx')).not.toBe(OCR_POLICY);
    expect(config.matcher).toHaveLength(1);
  });
});
