// packages/storage/src/bankMatch.ts
//
// Bank statements in, payments matched out. Reads CSV and OFX exports from
// UK banks, then matches each line to what it most likely pays:
//   money in  → an open sales invoice (reference, amount, customer name)
//   money out → a supplier invoice approved for payment (amount, supplier, reference)
// Confident, unambiguous matches can settle by themselves; the rest are
// offered as suggestions. Pure functions.

import { monthFirst } from './country';
import { BOTH_WAYS, parseCsv, findHeader, norm, money, isoDate, monthsFirst } from './accountingImport';
import { Invoice, invoiceTotals, isOpen } from './invoicing';
import { mentions } from './ledger';
import { booksInPounds, home, isHome } from './homeCurrency';

export interface BankLine {
  date: string;
  description: string;
  amount: number; // always positive
  type: 'CREDIT' | 'DEBIT';
  /** The bank's own ID (OFX FITID) or a fingerprint, for skipping lines already imported. */
  fingerprint: string;
}

function fingerprintOf(l: Omit<BankLine, 'fingerprint'>, n: number): string {
  return `${l.date}|${l.type}|${l.amount.toFixed(2)}|${l.description.toLowerCase().replace(/\s+/g, ' ').trim()}|${n}`;
}

/** Adds an occurrence number so two identical lines on the same day both survive. */
function withFingerprints(lines: Omit<BankLine, 'fingerprint'>[]): BankLine[] {
  const seen = new Map<string, number>();
  return lines.map(l => {
    const base = fingerprintOf(l, 0);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return { ...l, fingerprint: fingerprintOf(l, n) };
  });
}

/** OFX (Quicken/Money web connect), as most UK banks offer. */
export function parseOfx(text: string): BankLine[] {
  const out: (Omit<BankLine, 'fingerprint'> & { fitId?: string })[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  for (const b of blocks) {
    const tag = (t: string) => (new RegExp(`<${t}>([^<\\r\\n]*)`, 'i').exec(b)?.[1] || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
    const amt = Number(tag('TRNAMT').replace(/,/g, ''));
    const d = tag('DTPOSTED');
    if (!Number.isFinite(amt) || amt === 0 || !/^\d{8}/.test(d)) continue;
    out.push({
      date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
      description: [tag('NAME'), tag('MEMO')].filter(Boolean).join(' ').trim() || 'Bank transaction',
      amount: Math.abs(amt),
      type: amt > 0 ? 'CREDIT' : 'DEBIT',
      fitId: tag('FITID') || undefined,
    });
  }
  const fps = withFingerprints(out);
  return fps.map((l, i) => ({ ...l, fingerprint: out[i].fitId ? `ofx:${out[i].fitId}` : l.fingerprint }));
}

/** CSV exports: one signed amount column, or separate paid in / paid out columns. */
export const parseBankCsv = (text: string, usual = monthFirst()): BankLine[] => readBankCsv(text, usual).lines;
/** The lines, and whether the dates were read month first. A file with its dates both ways is refused. */
function readBankCsv(text: string, usual: boolean): { lines: BankLine[]; monthFirst: boolean } {
  let rows = parseCsv(text);
  // HSBC's download has no headings, just date, description and amount.
  if (rows.length && rows.every((r) => r.length === 3 && isoDate(r[0], usual) && r[1] && /^[-+£\d.,\s]+$/.test(r[2]))) rows = [['Date', 'Description', 'Amount'], ...rows];
  if (rows.length < 2) return { lines: [], monthFirst: usual };
  const h = findHeader(rows);
  const headers = rows[h].map(norm);
  const col = (...tests: RegExp[]) => headers.findIndex(x => tests.some(t => t.test(x)));
  const date = col(/^date$/, /transactiondate/, /^posted/, /date/);
  // Banks split who, what and the reference across different columns, and any of them can hold the invoice number.
  const about = headers.flatMap((x, i) => (/description|narrative|details|memo|payee$|payer$|counterparty|reference|^ref$|^name$|^notes/.test(x) && !/date|account|card|amount/.test(x) ? [i] : []));
  const state = col(/^state$/, /^status$/);
  const amount = col(/^amount$/, /^value$/, /amount/);
  const paidIn = col(/paidin/, /^credit/, /moneyin/, /^in$/);
  const paidOut = col(/paidout/, /^debit/, /moneyout/, /^out$/);
  const typeCol = col(/^type$/, /transactiontype/, /^drcr$/);
  const way = monthsFirst(rows.slice(h + 1).map((r) => r[date] || ''), usual);
  if (way === 'both') throw new Error(BOTH_WAYS);
  const lines: Omit<BankLine, 'fingerprint'>[] = [];
  for (const r of rows.slice(h + 1)) {
    const d = isoDate(r[date] || '', way);
    if (!d) continue;
    // Declined, reversed and still-pending payments haven't moved any money.
    if (state >= 0 && /declin|revert|fail|cancel|pending/i.test(r[state] || '')) continue;
    let signed = 0;
    if (paidIn >= 0 || paidOut >= 0) {
      const inn = paidIn >= 0 ? money(r[paidIn]) : 0;
      const outt = paidOut >= 0 ? money(r[paidOut]) : 0;
      signed = Math.abs(inn) > 0 ? Math.abs(inn) : -Math.abs(outt);
    }
    if (!signed && amount >= 0) {
      signed = money(r[amount]);
      // Some banks show every amount positive with a DR/CR (or debit/credit) column.
      const t = typeCol >= 0 ? String(r[typeCol] || '').toLowerCase() : '';
      if (signed > 0 && /^(dr|debit|d|dd|so|fpo|pos|card)/.test(t) && !/credit|cr|fpi|bgc/.test(t)) signed = -signed;
    }
    if (!signed) continue;
    const parts = about.map((i) => (r[i] || '').replace(/^'/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const description = parts.filter((x, i) => !parts.some((y, j) => j !== i && y.toLowerCase().includes(x.toLowerCase()) && (y.length > x.length || j < i))).join(' ') || 'Bank transaction';
    lines.push({ date: d, description, amount: Math.round(Math.abs(signed) * 100) / 100, type: signed > 0 ? 'CREDIT' : 'DEBIT' });
  }
  return { lines: withFingerprints(lines), monthFirst: way };
}

/** `turned` says so if a file's dates are the other way round from how this country writes them. */
export function readBankFile(name: string, text: string, usual = monthFirst()): { lines: BankLine[]; turned?: 'day' | 'month' } {
  if (/<OFX>|<STMTTRN>/i.test(text) || /\.(ofx|qfx)$/i.test(name)) return { lines: parseOfx(text) };
  const r = readBankCsv(text, usual);
  return { lines: r.lines, ...(r.monthFirst !== usual ? { turned: r.monthFirst ? 'month' as const : 'day' as const } : {}) };
}
export const parseBankFile = (name: string, text: string, usual = monthFirst()): BankLine[] => readBankFile(name, text, usual).lines;

// ---------------------------------------------------------------- matching

export interface Payable {
  id: string;
  reference: string;
  counterparty: string;
  grossAmount: number;
  status: string;
  /** Money going back to a customer, not a supplier's bill. */
  refund?: boolean;
  /** Set if the bill isn't in pounds, so what leaves the bank is only near `grossAmount`. */
  currency?: string;
}

export interface MatchCandidate {
  refund?: boolean;
  kind: 'invoice' | 'payable';
  id: string;
  label: string;
  score: number;
  reasons: string[];
  /** For invoices: how much of the invoice this line pays, in the invoice currency. */
  amount: number;
  partial?: boolean;
}

const words = (s: string) => String(s || '').toLowerCase().replace(/\b(ltd|limited|plc|llp|the|and|co|uk)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w.length > 2);
const compact = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** How well a name appears in a bank description: 1 = every distinctive word, 0 = none. */
export function nameScore(name: string, description: string): number {
  const ws = words(name);
  if (!ws.length) return 0;
  const d = ` ${words(description).join(' ')} `;
  const hit = ws.filter(w => d.includes(` ${w} `) || d.includes(` ${w.slice(0, 6)}`)).length;
  return hit / ws.length;
}

/** Whether a document reference (INV-0042, 1042, S-77) appears in the description, allowing for banks that drop punctuation. */
export function refInText(ref: string, description: string): boolean {
  const r = compact(ref);
  if (r.length < 3) return false;
  if (mentions(description, ref)) return true;
  // With a device code (INV-K7Q-0012), "12" alone could just as well be INV-0012.
  if (/-[A-Z][A-Z0-9]{2}-\d+$/.test(ref)) return false;
  // "INV-0042" often arrives as "INV42" or "0042".
  const digits = /(\d{2,})$/.exec(r)?.[1];
  if (!digits) return false;
  const trimmed = digits.replace(/^0+/, '');
  return new RegExp(`(^|[^0-9])0*${trimmed}([^0-9]|$)`).test(description) && trimmed.length >= 2;
}

const near = (a: number, b: number, tol = 0.005) => Math.abs(a - b) <= tol;

export function candidatesFor(line: Pick<BankLine, 'date' | 'description' | 'amount' | 'type'>, invoices: Invoice[], payables: Payable[]): MatchCandidate[] {
  const out: MatchCandidate[] = [];
  if (line.type === 'CREDIT') {
    for (const inv of invoices) {
      if (!isOpen(inv)) continue;
      const t = invoiceTotals(inv);
      const balGBP = Math.round(t.balance * inv.fxRate * 100) / 100;
      const reasons: string[] = [];
      let score = 0;
      const hasRef = refInText(inv.number, line.description);
      if (hasRef) { score += 45; reasons.push(`mentions ${inv.number}`); }
      const exact = isHome(inv.currency) ? near(line.amount, t.balance) : Math.abs(line.amount - balGBP) <= Math.max(1, balGBP * 0.03);
      if (exact) { score += 40; reasons.push(isHome(inv.currency) ? 'exact amount owed' : `about the ${inv.currency} amount in ${booksInPounds() ? 'pounds' : home()}`); }
      const partial = !exact && isHome(inv.currency) && line.amount < t.balance;
      const ns = nameScore(inv.customerName, line.description);
      if (ns >= 0.5) { score += Math.round(20 * ns); reasons.push(`names ${inv.customerName}`); }
      // Part payments are only ever suggested, and only with a reference or the customer's name.
      if (partial && (hasRef || ns >= 0.5)) { score += 30; reasons.push('part payment'); }
      if (inv.issueDate && line.date < inv.issueDate) score -= 30;
      if (!exact && !partial) continue; // amount must make sense
      if (score < 40) continue;
      out.push({ kind: 'invoice', id: inv.id, label: `${inv.number} · ${inv.customerName}`, score, reasons, amount: exact ? t.balance : Math.round((line.amount / inv.fxRate) * 100) / 100, partial });
    }
  } else {
    for (const p of payables) {
      if (p.status !== 'Pending') continue;
      const reasons: string[] = [];
      let score = 0;
      const due = Number(p.grossAmount) || 0;
      if (p.currency ? Math.abs(line.amount - due) > Math.max(2, due * 0.08) : !near(line.amount, due, 0.01)) continue;
      score += p.currency ? 35 : 45; reasons.push(p.currency ? `about the ${p.currency} amount in ${booksInPounds() ? 'pounds' : home()}` : 'exact amount due');
      const ref = String(p.reference || '').split(/[\s[]/)[0];
      if (ref && refInText(ref, line.description)) { score += 40; reasons.push(`mentions ${ref}`); }
      const ns = nameScore(p.counterparty, line.description);
      if (ns >= 0.5) { score += Math.round(30 * ns); reasons.push(`names ${p.counterparty}`); }
      if (p.refund && /\b(refund|rfnd)/i.test(line.description)) { score += 10; reasons.push('says it’s a refund'); }
      if (score < 60) continue;
      out.push({ kind: 'payable', id: p.id, label: `${p.reference} · ${p.counterparty}`, score, reasons, amount: line.amount, ...(p.refund ? { refund: true } : {}) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** A match safe to apply without asking: strong, and clearly better than any other. */
export function confidentMatch(cands: MatchCandidate[]): MatchCandidate | null {
  const [a, b] = cands;
  if (!a || a.score < 85 || a.partial) return null;
  if (b && b.score > a.score - 25) return null;
  return a;
}

/**
 * Plans matches for a whole statement so two lines can't both claim the same
 * invoice or payable. Lines are taken oldest first.
 */
export function planMatches(lines: (BankLine & { id: number })[], invoices: Invoice[], payables: Payable[]) {
  const taken = new Set<string>();
  const auto: { lineId: number; match: MatchCandidate }[] = [];
  const suggestions = new Map<number, MatchCandidate[]>();
  for (const l of [...lines].sort((x, y) => x.date.localeCompare(y.date))) {
    const cands = candidatesFor(l, invoices, payables).filter(c => !taken.has(`${c.kind}:${c.id}`));
    const sure = confidentMatch(cands);
    if (sure) {
      auto.push({ lineId: l.id, match: sure });
      taken.add(`${sure.kind}:${sure.id}`);
    } else if (cands.length) suggestions.set(l.id, cands.slice(0, 3));
  }
  return { auto, suggestions };
}
