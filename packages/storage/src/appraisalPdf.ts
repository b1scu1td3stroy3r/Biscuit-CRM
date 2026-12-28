// packages/storage/src/appraisalPdf.ts
//
// An appraisal as a PDF, made in the browser, for the person it's about.
// Everything on the screen is in it: there's nowhere to write about someone
// that they wouldn't see.

import { PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import { paper } from './country';
import { Appraisal, OVERALL, RESULTS } from './appraisals';
import { safe, wrap } from './invoicePdf';
import { ukDate } from './invoicing';
import { PdfTags, Tag } from './pdfTags';

/** What's in it, in order. A gap in `body` starts a new paragraph. */
export function parts(a: Appraisal): { heading: string; body: string[] }[] {
  const say = (heading: string, s: string) => ({ heading, body: s.trim() ? s.trim().split('\n') : [] });
  return [
    { heading: 'Goals from last time', body: a.past.filter((p) => p.text.trim()).map((p) => `${p.text.trim()}: ${p.result ? RESULTS[p.result].toLowerCase() : 'not decided yet'}.${p.note ? ` ${p.note}` : ''}`) },
    say('What went well', a.wentWell), say('What to work on', a.improve), say('Training and support', a.support),
    { heading: 'Goals for next time', body: a.next.filter((n) => n.text.trim()).map((n) => `${n.text.trim()}${n.measure ? ` (${n.measure})` : ''}${n.by ? `, by ${ukDate(n.by)}` : ''}`) },
    say('Summary', a.summary),
    ...(a.overall ? [{ heading: 'Overall', body: [OVERALL[a.overall]] }] : []),
    say(`${a.employeeName}’s comments`, a.theirs),
    { heading: 'Added later', body: a.added.map((n) => `${ukDate(new Date(n.at).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }))}, ${n.by}: ${n.text}`) },
  ].filter((p) => p.body.length);
}

export async function appraisalPdf(a: Appraisal, business: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), title = `Appraisal: ${a.employeeName}`;
  doc.setTitle(safe(title)); doc.setAuthor(safe(a.managerName)); doc.setCreator('Biscuit CRM');
  const tags = new PdfTags(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.11, 0.16), grey = rgb(0.38, 0.42, 0.49);
  const [W, H] = paper(), M = 56, FOOT = 64;
  let page = doc.addPage([W, H]), y = H - M;
  const room = (need: number) => { if (y - need < FOOT) { page = doc.addPage([W, H]); y = H - M; } };
  const put = (s: string, o: { size?: number; f?: PDFFont; color?: typeof ink; gap?: number; keep?: number; tag?: Tag } = {}) => {
    const size = o.size ?? 11, f = o.f ?? font, part = tags.add(o.tag ?? 'P');
    wrap(safe(s), f, size, W - 2 * M).forEach((l, i) => { room(size * 1.4 + (i ? 0 : o.keep ?? 0)); if (l.trim()) tags.mark(page, part, () => page.drawText(l, { x: M, y: y - size, size, font: f, color: o.color ?? ink })); y -= size * 1.4; });
    y -= o.gap ?? 0;
  };
  put(title, { size: 20, f: bold, gap: 6, tag: 'H1' });
  if (a.status === 'draft') put('Draft: not finished yet', { f: bold, gap: 4 });
  put([a.jobTitle, business].filter(Boolean).join(', ') || ' ', { color: grey });
  put(`Covers ${ukDate(a.from)} to ${ukDate(a.to)}${a.metOn ? `. Talked through on ${ukDate(a.metOn)}` : ''} with ${a.managerName}.`, { color: grey });
  if (a.nextDue) put(`Next one due ${ukDate(a.nextDue)}.`, { color: grey });
  for (const p of parts(a)) {
    y -= 12;
    put(p.heading, { size: 12, f: bold, gap: 3, keep: 32, tag: 'H2' });
    for (const line of p.body) if (line.trim()) put(line, { gap: 3 }); else y -= 6;
  }
  if (a.status === 'done') {
    room(110); y -= 44;
    for (const [i, name] of [a.employeeName, a.managerName].entries()) {
      const x = M + i * ((W - 2 * M) / 2 + 12), w = (W - 2 * M) / 2 - 12;
      tags.decor(page, () => page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.8, color: grey }));
      const [first] = wrap(safe(`${name}, and the date`), font, 9, w);
      tags.mark(page, tags.add('P'), () => page.drawText(first, { x, y: y - 14, size: 9, font, color: grey }));
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => tags.decor(p, () => p.drawText(`Private. Page ${i + 1} of ${pages.length}`, { x: M, y: 36, size: 9, font, color: grey })));
  tags.finish();
  return doc.save();
}

export const appraisalFileName = (a: Pick<Appraisal, 'employeeName' | 'to' | 'status'>) => `Appraisal ${a.employeeName.replace(/[^\p{L}\d _.-]/gu, '').replace(/\s+/g, ' ').trim()} ${a.to}${a.status === 'draft' ? ' draft' : ''}.pdf`;
