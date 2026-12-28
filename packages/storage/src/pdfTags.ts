// packages/storage/src/pdfTags.ts
//
// Tags for the PDFs Biscuit makes, so a screen reader knows what's a heading,
// a paragraph or a cell under which column, and reads them in the right order.
// Without tags a PDF is only letters at positions on a page. pdf-lib draws the
// letters and has no tags of its own, so this writes them (PDF 32000-1, 14.7).
//
// Order comes from when `add` is called, not from when something is drawn.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, PDFPage, PDFRef } from 'pdf-lib';

export type Tag = 'H1' | 'H2' | 'P' | 'Table' | 'TR' | 'TH' | 'TD' | 'Figure';
export interface Part { tag: Tag; kids: (Part | { page: PDFPage; id: number })[]; alt?: string }

const op = (name: string, args: (PDFName | string)[] = []) => PDFOperator.of(name as PDFOperatorNames, args);

export class PdfTags {
  private top: Part[] = [];
  private used = new Map<PDFPage, Part[]>();
  constructor(private doc: PDFDocument) {}

  /** A new part, after everything already added to `to`, or to the document. */
  add(tag: Tag, to?: Part, alt?: string): Part {
    const p: Part = { tag, kids: [], ...(alt ? { alt } : {}) };
    (to?.kids ?? this.top).push(p);
    return p;
  }

  /** Whatever `draw` puts on the page belongs to this part. */
  mark(page: PDFPage, part: Part, draw: () => void): void {
    const here = this.used.get(page) ?? [], id = here.length;
    this.used.set(page, [...here, part]);
    part.kids.push({ page, id });
    page.pushOperators(op('BDC', [PDFName.of(part.tag), `<</MCID ${id}>>`]));
    draw();
    page.pushOperators(op('EMC'));
  }

  /** Lines, shading and page numbers: not read out. */
  decor(page: PDFPage, draw: () => void): void {
    page.pushOperators(op('BMC', [PDFName.of('Artifact')]));
    draw();
    page.pushOperators(op('EMC'));
  }

  /** Writes the tags. Call once, last. */
  finish(lang = 'en-GB'): void {
    const { context: c, catalog } = this.doc, name = (s: string) => PDFName.of(s);
    const root = c.nextRef(), whole = c.nextRef(), refs = new Map<Part, PDFRef>();
    const write = (p: Part, parent: PDFRef): PDFRef => {
      const ref = c.nextRef();
      refs.set(p, ref);
      const kids = p.kids.map((k) => ('tag' in k ? write(k, ref) : c.obj({ Type: 'MCR', Pg: k.page.ref, MCID: k.id })));
      const d = c.obj({ Type: 'StructElem', S: p.tag, P: parent, K: kids }) as PDFDict;
      if (p.alt) d.set(name('Alt'), PDFHexString.fromText(p.alt));
      if (p.tag === 'TH') d.set(name('A'), c.obj({ O: 'Table', Scope: 'Column' }));
      c.assign(ref, d);
      return ref;
    };
    const kids = this.top.filter(full).map((p) => write(p, whole));
    c.assign(whole, c.obj({ Type: 'StructElem', S: 'Document', P: root, K: kids }));
    const nums = PDFArray.withContext(c);
    [...this.used].forEach(([page, parts], i) => {
      page.node.set(name('StructParents'), PDFNumber.of(i));
      page.node.set(name('Tabs'), name('S'));
      nums.push(PDFNumber.of(i));
      nums.push(c.obj(parts.map((p) => refs.get(p)!)));
    });
    c.assign(root, c.obj({ Type: 'StructTreeRoot', K: [whole], ParentTree: c.register(c.obj({ Nums: nums })), ParentTreeNextKey: this.used.size }));
    catalog.set(name('StructTreeRoot'), root);
    catalog.set(name('MarkInfo'), c.obj({ Marked: true }));
    this.doc.setLanguage(lang);
    // Readers say the title, not the file's name.
    catalog.getOrCreateViewerPreferences().setDisplayDocTitle(true);
  }
}
/** An empty cell still counts, or the ones after it would be under the wrong column. */
const full = (p: Part): boolean => p.tag === 'Table' || p.kids.length > 0;
