// packages/storage/src/receiptReader.ts
//
// Reads a photo of a receipt or bill on this computer: nothing is sent
// anywhere. The text comes from Tesseract, running in a worker that can only
// reach Biscuit's own files (proxy.ts). What it finds is a suggestion to check,
// because a creased till receipt is easily misread.

import type { ExpenseType } from './expenses';

export interface ReceiptFacts {
  merchant?: string;
  date?: string;
  total?: number;
  vat?: number;
  invoiceNumber?: string;
  type?: ExpenseType;
}

const pence = (n: number) => Math.round(n * 100);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Money on a line, in pounds. Percentages aren't money. */
function amounts(line: string): number[] {
  const out: number[] = [];
  for (const m of line.replace(/\d+(?:[.,]\d+)?\s*%/g, ' ').matchAll(/(?<![\d.,/-])(\d{1,3}(?:,\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d/]|[.,-]\d)/g)) out.push(Number(m[1].replace(/,/g, '')) + Number(m[2]) / 100);
  return out;
}

function findDate(text: string, today: string): string | undefined {
  const real = (y: number, m: number, d: number) => {
    if (y < 100) y += 2000;
    const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const t = Date.parse(`${s}T00:00:00Z`);
    // A date that doesn't exist, is still to come or is years old was misread.
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s) && s <= today && y >= Number(today.slice(0, 4)) - 2 ? s : undefined;
  };
  const found: { at: number; date?: string }[] = [];
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) found.push({ at: m.index, date: real(+m[1], +m[2], +m[3]) });
  for (const m of text.matchAll(/\b(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(20\d\d|\d\d)\b/g)) found.push({ at: m.index, date: real(+m[3], +m[2], +m[1]) });
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,-]+(20\d\d|\d\d)\b/gi)) found.push({ at: m.index, date: real(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) });
  return found.filter((f) => f.date).sort((a, b) => a.at - b.at)[0]?.date;
}

const GUESSES: [RegExp, ExpenseType][] = [
  [/\b(railway|trains?|taxi|uber|parking|car park|ncp|bus|tfl|airways|airport|ferry|toll)\b/i, 'travel'],
  [/\b(hotel|inn|premier inn|travelodge|guest house|b&b)\b/i, 'hotel'],
  [/\bcaf[eé](?!\p{L})|\b(coffee|restaurant|sandwich|greggs|costa|pret|starbucks|mcdonald'?s|bakery|pub|bar)\b/iu, 'meals'],
  [/\b(post office|royal mail|vodafone|broadband|o2|ee)\b/i, 'phone'],
  [/\b(screwfix|toolstation|travis perkins|jewson|b&q|wickes|howdens|builders)\b/i, 'materials'],
  [/\b(ryman|staples|stationery|currys)\b/i, 'office'],
];

/** What a receipt's text seems to say. Anything uncertain is left out rather than guessed. */
export function receiptFacts(text: string, today: string): ReceiptFacts {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const facts: ReceiptFacts = {};

  const strong: number[] = [], plain: number[] = [];
  lines.forEach((l, i) => {
    if (!/\b(total|amount due|balance due|to pay|amount paid)\b/i.test(l) || /sub\s*-?total|total\s+(vat|saving|discount|items|net)|vat\s+total|\b(ex|excl|excluding|before)\b\.?\s*vat|\bnet\b/i.test(l)) return;
    // The figure can sit on the line below its label.
    const own = amounts(l);
    const n = own.at(-1) ?? (/\d/.test(l) ? undefined : amounts(lines[i + 1] ?? '')[0]);
    if (n) (/grand total|amount due|balance due|to pay|inc(l|luding)?\.?\s*vat/i.test(l) ? strong : plain).push(n);
  });
  const total = strong.length ? strong.at(-1) : plain.length ? Math.max(...plain) : undefined;
  if (total) facts.total = total;

  if (total) {
    const most = pence(total) / 6 + 2;
    const all = lines.filter((l) => /\bv\.?\s?a\.?\s?t\b/i.test(l) && !/vat\s*(no|reg|number|#)/i.test(l)).map((l) => amounts(l).filter((n) => pence(n) > 0 && pence(n) <= most));
    const every = all.flat();
    // Exactly a sixth (20%) or a twenty-first (5%) of the total is almost certainly it.
    const exact = every.find((n) => [6, 21].some((d) => Math.abs(pence(n) - pence(total) / d) <= 1));
    const vat = exact ?? all.filter((a) => a.length === 1).at(-1)?.[0];
    if (vat) facts.vat = vat;
  }

  facts.date = findDate(text, today);
  const dull = /^(\W*)(tax |vat |sales )?(receipt|invoice|customer copy|merchant copy|duplicate|copy|welcome|thank you|tel|phone|www|http|vat|date|order|table)\b/i;
  const name = lines.slice(0, 6).find((l) => (l.match(/\p{L}/gu)?.length ?? 0) >= 3 && (l.match(/[\p{L}&' ]/gu)?.length ?? 0) / l.length > 0.75 && !dull.test(l) && !/@/.test(l));
  if (name) facts.merchant = name.replace(/^[^\p{L}\d]+|[^\p{L}\d.)]+$/gu, '').slice(0, 60);
  const inv = /\binv(?:oice)?\s*(?:no|number|num|ref|#)?\s*[.:#]*\s*([A-Z0-9][A-Z0-9/-]{2,19})\b/gi;
  for (const m of lines.flatMap((l) => [...l.matchAll(inv)])) if (/\d/.test(m[1]) && !/^\d{1,2}[/-]\d{1,2}[/-]/.test(m[1])) { facts.invoiceNumber = m[1]; break; }
  facts.type = GUESSES.find(([r]) => r.test(text))?.[1];
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) as ReceiptFacts;
}

/** The text in a picture. The reader's files (about 7 MB) come from Biscuit's own site the first time it's used. */
export async function readPicture(data: string): Promise<string> {
  const { createWorker, OEM } = await import('tesseract.js');
  const base = `${window.location.origin}/ocr/7`;
  const worker = await createWorker('eng', OEM.LSTM_ONLY, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false, cacheMethod: 'none' });
  try {
    return (await worker.recognize(data)).data.text;
  } finally {
    await worker.terminate();
  }
}
