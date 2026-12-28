// packages/storage/src/contractPdf.ts
//
// A locked contract as a PDF, made in the browser, to email, print or keep.

import { PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import { locale, paper } from './country';
import { blocks, Contract, contractPrint, facts, pdfText, shortPrint } from './contracts';
import { safe, wrap } from './invoicePdf';
import { ukDate } from './invoicing';
import { Part, PdfTags, Tag } from './pdfTags';

const plain = (s: string) => safe(pdfText(s));

export { facts };

export async function contractPdf(c: Contract): Promise<Uint8Array> {
  if (!c.final) throw new Error('Lock the contract first.');
  const doc = await PDFDocument.create();
  doc.setTitle(plain(c.title));
  doc.setAuthor(plain(c.ourName || ''));
  doc.setCreator('Biscuit CRM');
  const tags = new PdfTags(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.11, 0.16), grey = rgb(0.38, 0.42, 0.49), rule = rgb(0.8, 0.83, 0.87);
  const [W, H] = paper(), M = 56, FOOT = 64;
  let page = doc.addPage([W, H]), y = H - M;
  const room = (need: number) => { if (y - need < FOOT) { page = doc.addPage([W, H]); y = H - M; } };
  const put = (s: string, o: { size?: number; f?: PDFFont; color?: typeof ink; x?: number; width?: number; gap?: number; keep?: number; tag?: Tag; in?: Part } = {}) => {
    const size = o.size ?? 11, f = o.f ?? font, x = o.x ?? M, part = o.in ?? tags.add(o.tag ?? 'P');
    wrap(plain(s), f, size, o.width ?? W - M - x).forEach((l, i) => { room(size * 1.4 + (i ? 0 : o.keep ?? 0)); if (l.trim()) tags.mark(page, part, () => page.drawText(l, { x, y: y - size, size, font: f, color: o.color ?? ink })); y -= size * 1.4; });
    y -= o.gap ?? 0;
  };
  put(c.title, { size: 20, f: bold, gap: 10, tag: 'H1' });
  put(`Between ${c.ourName} and ${c.partyName}`, { f: bold, gap: 10 });
  for (const [k, v] of facts(c)) { room(16); const p = tags.add('P'); tags.mark(page, p, () => page.drawText(plain(k), { x: M, y: y - 11, size: 11, font, color: grey })); put(v, { x: M + 130, in: p }); }
  y -= 14;
  for (const b of blocks(c.final)) {
    if (b.heading) { y -= 6; put(b.heading, { size: 12, f: bold, gap: 3, keep: 32, tag: 'H2' }); }
    else if (!b.body!.trim()) y -= 7;
    else put(b.body!, { gap: 2 });
  }
  const typed = !!(c.ours?.portal || c.theirs?.portal), when = (at: string) => new Date(at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
  room(typed ? 260 : 150);
  y -= 24;
  const top = y, half = (W - 2 * M - 24) / 2;
  for (const [i, who] of (['ours', 'theirs'] as const).entries()) {
    const x = M + i * (half + 24), s = c[who];
    y = top;
    put(`Signed for ${who === 'ours' ? c.ourName : c.partyName}`, { x, width: half, f: bold, size: 10, tag: 'H2' });
    const line = top - 88;
    if (s?.portal) {
      y = top - 44;
      put('Signed by typing their name and agreeing, in the customer portal', { x, width: half, size: 10 });
    } else if (s) {
      const pic = /^data:image\/jpe?g/i.test(s.data) ? await doc.embedJpg(s.data) : await doc.embedPng(s.data);
      const k = Math.min(half / pic.width, 48 / pic.height);
      tags.mark(page, tags.add('Figure', undefined, `Signature of ${s.name}`), () => page.drawImage(pic, { x, y: line + 3, width: pic.width * k, height: pic.height * k }));
    }
    tags.decor(page, () => page.drawLine({ start: { x, y: line }, end: { x: x + half, y: line }, thickness: 0.8, color: rule }));
    y = line - 6;
    put(s ? `Name: ${s.name}` : 'Name:', { x, width: half, size: 10 });
    put(s ? `Date: ${new Date(s.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' })}` : 'Date:', { x, width: half, size: 10 });
    if (s?.portal) {
      const p = s.portal;
      for (const l of [`Signed in with a link sent to ${p.sentTo}`, p.code === 'matched' ? 'Gave the right code, passed on another way' : 'No code was asked for', `Checked by ${p.confirmedBy}, ${when(p.confirmedAt)}`, `Reference ${shortPrint(await contractPrint(c))}`]) put(l, { x, width: half, size: 9, color: grey });
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => tags.decor(p, () => p.drawText(plain(`Version ${c.version}. Page ${i + 1} of ${pages.length}`), { x: M, y: 36, size: 9, font, color: grey })));
  tags.finish();
  return doc.save();
}

export const contractFileName = (c: Contract) => `${[c.title, c.partyName, `v${c.version}`].map((s) => s.replace(/[^\p{L}\d _.-]/gu, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' - ')}.pdf`;

export function contractEmail(c: Contract): { subject: string; text: string } {
  const signed = c.status === 'signed';
  return {
    subject: `${c.title}, from ${c.ourName}`,
    text: [`Hello ${c.partyName},`, '', signed ? `Here’s your copy of ${c.title}, signed by both of us.` : `${c.title} is attached for you to read.`,
      ...(signed ? [] : ['If you’re happy with it, please sign it and send it back. If you’d like anything changed, reply and tell me what.']), '', 'Kind regards,', c.ourName || ''].join('\n'),
  };
}
