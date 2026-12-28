// packages/storage/src/documentPdf.ts
//
// Credit notes and purchase orders as real PDFs, made in the browser with
// pdf-lib like invoices (invoicePdf.ts), to attach to an email or print.

import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'pdf-lib';
import { here, paper, taxWord, TaxWord } from './country';
import type { CreditNote } from './creditNotes';
import { moneyText, safe, wrap } from './invoicePdf';
import { CompanyDetails, formatUnitPrice, ukDate } from './invoicing';
import { PurchaseOrderDocument, purchaseOrderLines, purchaseOrderVat } from './purchaseOrderEmail';
import { Part, PdfTags } from './pdfTags';
import { taxLabel } from './vat';
import { home, ukTax } from './homeCurrency';

interface Layout {
  title: string;
  company: CompanyDetails;
  facts: [string, string][];
  party: { label: string; lines: string[] }[];
  /** Column headings; the first is the wide one, and the rest line up on the right. */
  columns: string[];
  rows: string[][];
  totals: [string, string, boolean?][];
  notes: string[];
}

const gbp = (n: number) => moneyText(n, home());

async function build(d: Layout): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(d.title);
  doc.setAuthor(d.company.name);
  doc.setCreator('Biscuit CRM');
  const tags = new PdfTags(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.11, 0.16), grey = rgb(0.42, 0.46, 0.53), rule = rgb(0.86, 0.88, 0.91);
  const [W, H] = paper(), M = 48;
  let page: PDFPage = doc.addPage([W, H]), y = H - M;
  const text = (s: string, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: any; right?: boolean; /** What it's part of. A paragraph of its own if left out. */ in?: Part } = {}) => {
    const size = o.size ?? 9, f = o.f ?? font, t = safe(s);
    if (t.trim()) tags.mark(page, o.in ?? tags.add('P'), () => page.drawText(t, { x: o.right ? x - f.widthOfTextAtSize(t, size) : x, y: yy, size, font: f, color: o.color ?? ink }));
  };
  const room = (need: number) => { if (y - need < M) { page = doc.addPage([W, H]); y = H - M; return true; } return false; };

  text(d.title, M, y, { size: 18, f: bold, in: tags.add('H1') });
  y -= 26;
  const top = y;
  text(d.company.name || 'Your business', M, y, { size: 11, f: bold }); y -= 14;
  const from = tags.add('P');
  for (const l of wrap(d.company.address || '', font, 9, 240)) { text(l, M, y, { color: grey, in: from }); y -= 12; }
  for (const l of [d.company.email, d.company.phone, d.company.vatNumber && `${here().taxNumber ?? 'Tax number'}: ${d.company.vatNumber}`]) if (l) { text(l, M, y, { color: grey }); y -= 12; }
  let ry = top;
  for (const [k, v] of d.facts) {
    const value = wrap(v, bold, 9, 140);
    const p = tags.add('P');
    text(k, W - M - 230, ry, { color: grey, in: p });
    for (const l of value) { text(l, W - M, ry, { f: bold, right: true, in: p }); ry -= 13; }
  }
  y = Math.min(y, ry) - 16;
  const start = y;
  let low = y;
  d.party.forEach((p, i) => {
    const x = M + i * 260;
    y = start;
    text(p.label, x, y, { color: grey, in: tags.add('H2') }); y -= 13;
    p.lines.forEach((l, n) => { const it = tags.add('P'); for (const w of wrap(l, n ? font : bold, 9, 235)) { text(w, x, y, { f: n ? font : bold, in: it }); y -= 12; } });
    low = Math.min(low, y);
  });
  y = low - 16;

  const right = (i: number) => W - M - (d.columns.length - 1 - i) * 85;
  const wide = right(1) - 60 - M;
  const table = tags.add('Table');
  const head = () => {
    const r = tags.add('TR', table);
    tags.decor(page, () => page.drawRectangle({ x: M - 6, y: y - 5, width: W - 2 * M + 12, height: 18, color: rgb(0.96, 0.97, 0.98) }));
    d.columns.forEach((c, i) => text(c, i ? right(i) : M, y, { f: bold, right: !!i, in: tags.add('TH', r) }));
    y -= 20;
  };
  head();
  for (const r of d.rows) {
    const first = wrap(r[0], font, 9, wide);
    if (room(first.length * 12 + 8)) head();
    const tr = tags.add('TR', table), what = tags.add('TD', tr);
    r.slice(1).forEach((c, i) => text(c, right(i + 1), y, { right: true, in: tags.add('TD', tr) }));
    for (const l of first) { text(l, M, y, { in: what }); y -= 12; }
    tags.decor(page, () => page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.5, color: rule }));
    y -= 6;
  }
  room(d.totals.length * 15 + 10);
  y -= 6;
  for (const [k, v, b] of d.totals) { const p = tags.add('P'); text(k, W - M - 200, y, { size: 10, f: b ? bold : font, in: p }); text(v, W - M, y, { size: 10, f: b ? bold : font, right: true, in: p }); y -= 15; }
  y -= 10;
  for (const n of d.notes) { const p = tags.add('P'); for (const l of wrap(n, font, 9, W - 2 * M)) { room(12); text(l, M, y, { in: p }); y -= 12; } y -= 5; }
  tags.finish();
  return doc.save();
}

const fileName = (company: Pick<CompanyDetails, 'name'>, what: string) => `${[company.name.replace(/[^A-Za-z0-9 _.-]/g, '').trim(), what].filter(Boolean).join(' ')}.pdf`;

export async function creditNotePdf(n: CreditNote, company: CompanyDetails, address?: string): Promise<Uint8Array> {
  const parts = n.parts || [];
  const vat = parts.reduce((a, x) => a + Math.round(x.vat * 100), 0) / 100;
  return build({
    title: `Credit note ${n.creditNoteNumber}`, company,
    facts: [['Date', ukDate(n.issuedAt.slice(0, 10))], ...(n.invoiceNumber ? [['For invoice', n.invoiceNumber] as [string, string]] : []), ['Reason', n.reason]],
    party: [{ label: 'To', lines: [n.customerName, ...(address || '').split(/\r?\n/).filter(Boolean)] }],
    columns: [`${TaxWord()} rate`, `Before ${taxWord()}`, TaxWord(), 'Total'],
    rows: parts.map((x) => [taxLabel(x.code), gbp(x.net), gbp(x.vat), gbp(x.net + x.vat)]),
    totals: [[`Before ${taxWord()}`, gbp(n.amount)], [TaxWord(), gbp(vat)], ['Total credit', gbp(n.grossAmount ?? n.amount + vat), true], ...(n.refundDue ? [['To be refunded', gbp(n.refundDue)] as [string, string]] : [])],
    notes: n.returned?.length ? [`Returned: ${n.returned.map((r) => `${r.qty} x ${r.name}`).join(', ')}.`] : [],
  });
}
export const creditNoteFileName = (n: CreditNote, company: Pick<CompanyDetails, 'name'>) => fileName(company, n.creditNoteNumber);

export async function purchaseOrderPdf(po: PurchaseOrderDocument, company: CompanyDetails): Promise<Uint8Array> {
  const { vat, gross } = purchaseOrderVat(po);
  const address = (company.address || '').split(/\r?\n/).filter(Boolean);
  return build({
    title: `Purchase order ${po.poNumber}`, company,
    facts: [['Date', po.date], ...(po.quoteRef ? [['Your quote', po.quoteRef] as [string, string]] : []), ['Payment terms', po.paymentTerms || 'As agreed'], ...(po.leadTimeDays ? [['Lead time', `${po.leadTimeDays} working days`] as [string, string]] : [])],
    party: [{ label: 'Supplier', lines: [po.vendorName, ...(po.vendorContact ? [po.vendorContact] : [])] }, ...(address.length ? [{ label: 'Deliver to', lines: [company.name || address[0], ...(company.name ? address : address.slice(1))] }] : [])],
    columns: ['Item', 'Quantity', 'Price each', 'Amount'],
    rows: purchaseOrderLines(po).map((l) => [l.sku && l.sku !== l.name ? `${l.name} (${l.sku})` : l.name, String(l.quantity), moneyText(l.unitCost, home(), formatUnitPrice), gbp(l.quantity * l.unitCost)]),
    totals: vat === null ? [[`Total before ${taxWord()}`, gbp(po.net), true]] : [['Before VAT', gbp(po.net)], ['VAT at 20%', gbp(vat)], ['Total', gbp(gross), true]],
    notes: [...(po.notes ? [po.notes] : []), ...(vat === null ? [ukTax() ? 'If you are registered for VAT, add it on your invoice.' : `Add any ${taxWord()} on your invoice.`] : []), `Please put ${po.poNumber} on your delivery note and invoice.${company.email ? ` Send the invoice to ${company.email}.` : ''}`],
  });
}
export const purchaseOrderFileName = (po: Pick<PurchaseOrderDocument, 'poNumber'>, company: Pick<CompanyDetails, 'name'>) => fileName(company, po.poNumber);
