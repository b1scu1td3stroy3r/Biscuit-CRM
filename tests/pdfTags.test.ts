import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { purchaseOrderPdf } from '../packages/storage/src/documentPdf';
import { invoicePdf } from '../packages/storage/src/invoicePdf';

const company = { name: 'Oak & Co', address: '1 Test Lane\nAnytown', email: 'a@shop.test', vatNumber: 'GB1', sortCode: '00-00-00', accountNumber: '12345678', bankName: 'Test Bank' } as any;
const invoice = (lines: number) => ({ number: 'INV-1', status: 'issued', issueDate: '2026-12-28', dueDate: '2027-01-27', termsDays: 30, currency: 'GBP', fxRate: 1, customerName: 'Harbour Café', customerEmail: 'b@shop.test', billingAddress: '3 Quay\nPort', lines: Array.from({ length: lines }, (_, i) => ({ description: `Shelf ${i} `.repeat(14), quantity: 2, unitPrice: 10, vatCode: 'standard' })), payments: [], notes: 'Thank you' }) as any;

/** The tags as a screen reader meets them, with the words each one holds. */
async function outline(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes), c = doc.context;
  const words = new Map<string, string>();
  const untagged: string[] = [];
  doc.getPages().forEach((p) => {
    const all = p.node.Contents()!, streams = all instanceof PDFArray ? all.asArray().map((r) => c.lookup(r)) : [all];
    const raw = streams.map((s) => { const b = Buffer.from((s as PDFRawStream).contents); try { return inflateSync(b).toString('latin1'); } catch { return b.toString('latin1'); } }).join('\n');
    let id: string | null = null;
    for (const m of raw.matchAll(/\/(\w+) <<\/MCID (\d+)>> BDC|\/Artifact BMC|\bEMC\b|<([0-9A-F]+)> Tj/g)) {
      if (m[2]) id = `${p.ref.tag} ${m[2]}`; else if (m[0].startsWith('/Artifact')) id = 'decor'; else if (m[0] === 'EMC') id = null;
      else { const t = Buffer.from(m[3], 'hex').toString('latin1'); if (id) words.set(id, `${words.get(id) ?? ''}${t}`); else untagged.push(t); }
    }
  });
  const walk = (ref: PDFRef | PDFDict): any => {
    const d = c.lookup(ref, PDFDict), kids = (d.lookup(PDFName.of('K'), PDFArray)).asArray().map((k) => c.lookup(k as PDFRef, PDFDict));
    const own = kids.filter((k) => k.has(PDFName.of('MCID'))).map((k) => words.get(`${(k.get(PDFName.of('Pg')) as PDFRef).tag} ${k.lookup(PDFName.of('MCID'), PDFNumber).asNumber()}`) ?? '');
    return { tag: d.lookup(PDFName.of('S'), PDFName).decodeText(), text: own.join(' '), kids: kids.filter((k) => !k.has(PDFName.of('MCID'))).map(walk) };
  };
  const root = doc.catalog.lookup(PDFName.of('StructTreeRoot'), PDFDict);
  const top = walk(root.lookup(PDFName.of('K'), PDFArray).get(0) as PDFRef);
  return { doc, untagged, parts: top.kids as { tag: string; text: string; kids: any[] }[] };
}

describe('PDFs a screen reader can read', () => {
  it('an invoice has a heading, a table with headings, and says its title and language', async () => {
    const { doc, untagged, parts } = await outline(await invoicePdf(invoice(2), company));
    expect(untagged).toEqual([]);
    expect(parts[0]).toMatchObject({ tag: 'H1', text: 'INVOICE' });
    expect(parts.filter((p) => p.tag === 'H2').map((p) => p.text)).toEqual(['Bill to', 'How to pay']);
    expect(parts.map((p) => p.text)).toContain('Invoice number INV-1');
    expect(parts.map((p) => p.text)).toContain('Total £48.00');
    const table = parts.find((p) => p.tag === 'Table')!;
    expect(table.kids[0].kids.map((k: any) => [k.tag, k.text])).toEqual([['TH', 'Description'], ['TH', 'Qty'], ['TH', 'Unit price'], ['TH', 'VAT'], ['TH', 'Amount']]);
    // The description is drawn last, but read first.
    expect(table.kids[1].kids.map((k: any) => k.text.slice(0, 7))).toEqual(['Shelf 0', '2', '£10.00', '20%', '£20.00']);
    expect(doc.catalog.lookup(PDFName.of('MarkInfo'), PDFDict).get(PDFName.of('Marked'))!.toString()).toBe('true');
    expect(String(doc.catalog.lookup(PDFName.of('Lang')))).toContain('en-GB');
    expect(doc.catalog.getViewerPreferences()!.getDisplayDocTitle()).toBe(true);
  });
  it('one over several pages keeps every row under its headings', async () => {
    const { doc, untagged, parts } = await outline(await invoicePdf(invoice(40), company));
    expect(doc.getPageCount()).toBeGreaterThan(2);
    expect(untagged).toEqual([]);
    const rows = parts.find((p) => p.tag === 'Table')!.kids;
    expect(rows.map((r: any) => r.kids.length)).toEqual(Array(41).fill(5));
    const nums = doc.catalog.lookup(PDFName.of('StructTreeRoot'), PDFDict).lookup(PDFName.of('ParentTree'), PDFDict).lookup(PDFName.of('Nums'), PDFArray);
    expect(nums.size()).toBe(doc.getPageCount() * 2);
  });
  it('a purchase order too', async () => {
    const { untagged, parts } = await outline(await purchaseOrderPdf({ poNumber: 'PO-1', vendorName: 'Maker', item: 'x', quantity: 1, unitPrice: 1, net: 3, date: '26/12/2026', lines: [{ sku: 'A', name: 'Bracket', quantity: 2, unitCost: 1.5 }] } as any, company));
    expect(untagged).toEqual([]);
    expect(parts[0]).toMatchObject({ tag: 'H1', text: 'Purchase order PO-1' });
    expect(parts.find((p) => p.tag === 'Table')!.kids[1].kids.map((k: any) => k.text)).toEqual(['Bracket (A)', '2', '£1.50', '£3.00']);
  });
});
