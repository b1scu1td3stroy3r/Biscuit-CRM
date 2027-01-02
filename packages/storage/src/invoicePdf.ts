// packages/storage/src/invoicePdf.ts
//
// A real PDF invoice, made in the browser with pdf-lib (no server, no paid service).
// Includes everything a UK VAT invoice needs: number, dates, supplier and customer
// details, VAT number, each line's VAT rate, totals, and VAT in sterling when the
// invoice is in another currency.

import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'pdf-lib';
import { country, here, paper, taxWord } from './country';
import { CompanyDetails, Invoice, formatMoney, formatUnitPrice, invoiceTotals, lineNet, ukDate, localAccount } from './invoicing';
import { Part, PdfTags } from './pdfTags';
import { rateFor, taxLines } from './vat';
import { home, isHome, ukTax } from './homeCurrency';

// Standard PDF fonts only cover Windows-1252: swap anything else for safe text.
export function safe(s: string): string {
  return String(s ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2009\u202F]/g, ' ') // the narrow space some countries put in a time
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€£¥]/g, '?');
}

export function moneyText(n: number, currency: string, format = formatMoney): string {
  const s = format(n, currency);
  return /^[\x20-\x7E\xA0-\xFF€£¥]+$/.test(s) ? s : `${currency} ${n.toFixed(2)}`;
}

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** One made in the sample business says so, so it can't pass for a real one. */
export async function invoicePdf(inv: Invoice, company: CompanyDetails, opts: { sample?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${opts.sample ? 'Sample invoice' : 'Invoice'} ${inv.number || 'draft'}`);
  doc.setAuthor(company.name);
  doc.setCreator('Biscuit CRM');
  const tags = new PdfTags(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.11, 0.16);
  const grey = rgb(0.42, 0.46, 0.53);
  const line = rgb(0.86, 0.88, 0.91);

  const [W, H] = paper(), M = 48;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const text = (s: string, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: any; right?: boolean; /** What it's part of. A paragraph of its own if left out. */ in?: Part } = {}) => {
    const size = o.size ?? 10, f = o.f ?? font, t = safe(s);
    const xx = o.right ? x - f.widthOfTextAtSize(t, size) : x;
    if (t.trim()) tags.mark(page, o.in ?? tags.add('P'), () => page.drawText(t, { x: xx, y: yy, size, font: f, color: o.color ?? ink }));
  };
  const newPageIfNeeded = (need: number) => {
    if (y - need < M + 40) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };

  // Header
  if (opts.sample) text('SAMPLE: made in Biscuit CRM\'s sample business. Not a real invoice.', M, H - 24, { size: 9, f: bold, color: rgb(0.75, 0.1, 0.1) });
  text(`${opts.sample ? 'SAMPLE ' : inv.status === 'draft' ? 'DRAFT ' : ''}${country() === 'AU' && inv.lines.some((l) => rateFor(l.vatCode) > 0) ? 'TAX INVOICE' : 'INVOICE'}`, W - M, y, { size: 18, f: bold, right: true, in: tags.add('H1') });
  text(company.name || 'Your business', M, y, { size: 18, f: bold });
  y -= 18;
  const from = tags.add('P');
  for (const l of wrap(company.address || '', font, 9, 240)) { text(l, M, y, { size: 9, color: grey, in: from }); y -= 12; }
  const contactBits = [company.email, company.phone].filter(Boolean).join('  ·  ');
  if (contactBits) { text(contactBits, M, y, { size: 9, color: grey }); y -= 12; }
  if (company.vatNumber) { text(`${here().taxNumber ?? 'Tax number'}: ${company.vatNumber}`, M, y, { size: 9, color: grey }); y -= 12; }
  if (company.companyNumber) { text(`${here().companyNumber}: ${company.companyNumber}`, M, y, { size: 9, color: grey }); y -= 12; }

  // Invoice facts (right column)
  let ry = H - M - 26;
  const fact = (k: string, v: string) => { const p = tags.add('P'); text(k, W - M - 150, ry, { size: 9, color: grey, in: p }); text(v, W - M, ry, { size: 9, f: bold, right: true, in: p }); ry -= 13; };
  fact('Invoice number', inv.number || '(not issued)');
  fact('Invoice date', ukDate(inv.issueDate) || '-');
  if (inv.supplyDate || inv.status === 'draft') fact('Supply date', ukDate(inv.supplyDate) || 'Same as invoice date');
  fact('Due date', ukDate(inv.dueDate) || `${inv.termsDays} days from issue`);
  fact('Currency', inv.currency);

  y = Math.min(y, ry) - 18;
  text('Bill to', M, y, { size: 9, color: grey, in: tags.add('H2') }); y -= 13;
  text(inv.customerName, M, y, { size: 11, f: bold }); y -= 13;
  const to = tags.add('P');
  for (const l of wrap(inv.billingAddress || '', font, 9, 260)) { text(l, M, y, { size: 9, in: to }); y -= 12; }
  text(inv.customerEmail, M, y, { size: 9, color: grey }); y -= 26;

  // Lines
  const cols = { desc: M, qty: W - M - 230, price: W - M - 160, vat: W - M - 90, total: W - M };
  // A business that isn't VAT registered shouldn't show VAT at all, not even 0%.
  const showVat = !!company.vatNumber?.trim() || inv.lines.some((l) => rateFor(l.vatCode) > 0);
  const table = tags.add('Table');
  const head = () => {
    const r = tags.add('TR', table), th = () => tags.add('TH', r);
    tags.decor(page, () => page.drawRectangle({ x: M - 6, y: y - 5, width: W - 2 * M + 12, height: 18, color: rgb(0.96, 0.97, 0.98) }));
    text('Description', cols.desc, y, { size: 9, f: bold, in: th() });
    text('Qty', cols.qty, y, { size: 9, f: bold, right: true, in: th() });
    text('Unit price', cols.price, y, { size: 9, f: bold, right: true, in: th() });
    if (showVat) text(ukTax() ? 'VAT' : 'Tax', cols.vat, y, { size: 9, f: bold, right: true, in: th() });
    text('Amount', cols.total, y, { size: 9, f: bold, right: true, in: th() });
    y -= 20;
  };
  head();
  for (const l of inv.lines) {
    const desc = wrap(l.description, font, 9, cols.qty - cols.desc - 50);
    newPageIfNeeded(desc.length * 12 + 8);
    const r = tags.add('TR', table), what = tags.add('TD', r), td = () => tags.add('TD', r);
    text(String(l.quantity), cols.qty, y, { size: 9, right: true, in: td() });
    text(moneyText(Number(l.unitPrice) || 0, inv.currency, formatUnitPrice), cols.price, y, { size: 9, right: true, in: td() });
    if (showVat) text(`${rateFor(l.vatCode)}%`, cols.vat, y, { size: 9, right: true, in: td() });
    text(moneyText(lineNet(l), inv.currency), cols.total, y, { size: 9, right: true, in: td() });
    for (const d of desc) { text(d, cols.desc, y, { size: 9, in: what }); y -= 12; }
    tags.decor(page, () => page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.5, color: line }));
    y -= 6;
  }

  // Totals
  const t = invoiceTotals(inv);
  newPageIfNeeded(140);
  y -= 6;
  const total = (k: string, v: string, b = false) => { const p = tags.add('P'); text(k, W - M - 150, y, { size: 10, f: b ? bold : font, in: p }); text(v, W - M, y, { size: 10, f: b ? bold : font, right: true, in: p }); y -= 15; };
  total('Subtotal', moneyText(t.net, inv.currency));
  for (const [label, amount] of taxLines(t.byVat)) total(label, moneyText(amount, inv.currency));
  total('Total', moneyText(t.gross, inv.currency), true);
  if (t.paid > 0) { total('Paid', `-${moneyText(t.paid, inv.currency)}`); total('Balance due', moneyText(t.balance, inv.currency), true); }
  if (!isHome(inv.currency)) {
    y -= 4;
    text(ukTax() ? `Sterling equivalent at ${inv.fxRate} GBP per ${inv.currency}: net ${moneyText(t.netGBP, home())}, VAT ${moneyText(t.vatGBP, home())}, total ${moneyText(t.grossGBP, home())}.` : `At ${inv.fxRate} ${home()} per ${inv.currency}, the total is ${moneyText(t.grossGBP, home())}${t.vatGBP ? `, with ${moneyText(t.vatGBP, home())} ${taxWord()}` : ''}.`, M, y, { size: 8, color: grey });
    y -= 14;
  }
  const exempt = !ukTax() ? [] : t.byVat.filter(g => g.code === 'zero' || g.code === 'exempt' || g.code === 'overseas' || (g.code === 'outside_scope' && !!company.vatNumber)); // a business that isn't registered has nothing to explain
  if (exempt.length) { text(`Includes lines that are ${exempt.map(g => g.code === 'zero' ? 'zero-rated' : g.code === 'exempt' ? 'exempt from VAT' : g.code === 'overseas' ? 'supplied outside the UK, so no UK VAT is charged' : 'outside the scope of VAT').join(', ')}.`, M, y, { size: 8, color: grey }); y -= 14; }

  // Payment details
  y -= 10;
  newPageIfNeeded(80);
  text('How to pay', M, y, { size: 10, f: bold, in: tags.add('H2') }); y -= 14;
  const pay: string[] = [];
  if (company.bankName) pay.push(`Bank: ${company.bankName}`);
  const local = localAccount(company);
  if (local) pay.push(local);
  if (company.iban) pay.push(`IBAN ${company.iban}${company.bic ? `   BIC ${company.bic}` : ''}`);
  pay.push(`Please quote ${inv.number || 'the invoice number'} as the reference.`);
  for (const p of pay) { text(p, M, y, { size: 9 }); y -= 12; }
  if (inv.notes) { y -= 6; const notes = tags.add('P'); for (const l of wrap(inv.notes, font, 9, W - 2 * M)) { newPageIfNeeded(12); text(l, M, y, { size: 9, color: grey, in: notes }); y -= 12; } }
  if (company.footer) { const foot = tags.add('P'); for (const l of wrap(company.footer, font, 8, W - 2 * M)) text(l, M, M - 6 + 0, { size: 8, color: grey, in: foot }); }

  tags.finish();
  return doc.save();
}

export function invoiceFileName(inv: Invoice, company: CompanyDetails): string {
  const who = (company.name || 'Invoice').replace(/[^A-Za-z0-9 _.-]/g, '').trim() || 'Invoice';
  return `${who} ${inv.number || 'draft'}.pdf`;
}
