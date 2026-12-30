// packages/storage/src/monthEnd.ts
//
// The checks a bookkeeper does at the end of a month, on a chosen day:
// - what customers owe by their invoices, against what the ledger says (the "debtors control")
// - the same for suppliers' bills
// - the ledger's bank balance, against the one on the statement
// - entries that can't be right, invoice numbers used twice, and what's still to do
//
// And the figures to hold up beside another system's, for a business running both.
//
// It only reads. Where two figures differ it says by how much and what might
// explain it; it never says which one is wrong.

import { booksWaiting, seesAllTheBooks } from './booksWaiting';
import { isCardOrder } from './cardOrders';
import { CreditNote, REFUND_CATEGORY } from './creditNotes';
import { toIsoDate } from './dates';
import { BankStatementLine, db, JournalEntry } from './db';
import { homeUnit, ukTax } from './homeCurrency';
import { dayHere } from './country';
import { duplicateNumbers, Invoice, invoiceTotals, CREDIT_METHOD } from './invoicing';
import { currentVatBasis, issueEntriesIn } from './invoiceStore';
import { ledgerStatements } from './ledger';
import { liveEntries, SOURCE } from './postings';
import { billReference, SupplierBill } from './supplierBills';
import { accountCode, ACCOUNTS, computeVatReturn, VatBasis } from './vat';

const pence = (n: unknown) => Math.round((Number(n) || 0) * 100);
const pounds = (p: number) => p / 100 || 0;
const code = (a: string) => accountCode(a);
const creditNoteDate = (n: CreditNote) => n.date ?? n.issuedAt.slice(0, 10);

export interface MonthEndData {
  entries: JournalEntry[];
  invoices: Invoice[];
  notes: CreditNote[];
  /** financialTransactions: bills, refunds and claims. */
  money: (SupplierBill & { type?: string; category?: string; status?: string; settledAt?: string; updatedAt?: string })[];
  bankLines: BankStatementLine[];
  basis: VatBasis;
  /** What booksWaiting.ts found, up to the day. */
  waiting: number;
}

export interface Reason { what: string; amount: number }
export interface Control {
  /** By the invoices or bills themselves. */
  records: number;
  ledger: number;
  /** Known reasons for the two to differ, such as balances brought from an old system. */
  explained: Reason[];
  /** What's left once those are taken off. */
  difference: number;
  /** Where to look first, if there's a difference. */
  look: Reason[];
}
export interface Finding { ok: boolean; what: string; detail?: string[] }
export interface MonthEnd {
  from: string;
  to: string;
  debtors: Control;
  creditors: Control;
  bank: { ledger: number; unticked: number; statement: number; linesWaiting: number };
  findings: Finding[];
  figures: { key: string; label: string; value: number }[];
}

/** Which way an entry moves an account, in pence. */
const moves = (e: JournalEntry, account: string) => (code(e.debitAccount) === account ? pence(e.amount) : 0) - (code(e.creditAccount) === account ? pence(e.amount) : 0);
const byReference = (es: JournalEntry[]) => { const m = new Map<string, JournalEntry[]>(); for (const e of es) if (e.reference) { const l = m.get(e.reference); if (l) l.push(e); else m.set(e.reference, [e]); } return m; };
const total = (es: JournalEntry[], account: string) => es.reduce((a, e) => a + moves(e, account), 0);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const biggest = (list: { what: string; p: number }[]) => list.filter((r) => r.p).sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).slice(0, 8).map((r) => ({ what: r.what, amount: pounds(r.p) }));

/** What's owed on an invoice at the end of a day, in the company's own money, at the invoice's rate. Less than nothing if it was paid before its date. */
function owedOn(inv: Invoice, to: string): number {
  if (!inv.issueDate || inv.status === 'draft') return 0;
  if (inv.status === 'void' && (inv.voidedAt ?? inv.updatedAt.slice(0, 10)) <= to) return 0;
  const t = invoiceTotals(inv), gross = pence(t.gross), home = pence(t.grossGBP);
  if (gross <= 0) return 0;
  const paid = (inv.payments || []).filter((p) => toIsoDate(p.date) <= to).reduce((a, p) => a + pence(p.amount), 0);
  return (inv.issueDate <= to ? home : 0) - Math.round((home * Math.min(paid, gross)) / gross);
}

function debtors(d: MonthEndData, live: JournalEntry[], ever: JournalEntry[], to: string): Control {
  const at = code(ACCOUNTS.debtors), byRef = byReference(live), later = byReference(ever);
  const taken = new Map<string, number>();
  for (const i of d.invoices) for (const x of i.payments || []) if (x.method === CREDIT_METHOD && x.reference) taken.set(x.reference, (taken.get(x.reference) ?? 0) + pence(x.amount));
  const opening = total(live.filter((e) => e.reference === 'OPENING'), at);
  const seen = new Set<JournalEntry>(), odd: { what: string; p: number }[] = [];
  let records = 0, movedOwed = 0, movedLedger = 0;
  for (const inv of d.invoices) {
    if (!inv.number) continue;
    const mine = (byRef.get(inv.number) ?? []).filter((e) => (e.source ? e.source.includes(`:${inv.id}`) : moves(e, at)));
    mine.forEach((e) => seen.add(e));
    const sold = issueEntriesIn(later.get(inv.number) ?? [], inv).length > 0, owed = owedOn(inv, to), ledger = total(mine, at);
    if (inv.importedFrom) { if (d.basis === 'invoice') { movedOwed += owed; movedLedger += ledger; records += owed; } else if (ledger) odd.push({ what: `${inv.number}, ${inv.customerName}`, p: ledger }); continue; }
    // On cash accounting a sale isn't in the ledger until it's paid, so what's owed isn't either.
    if (!sold) { if (ledger) odd.push({ what: `${inv.number}, ${inv.customerName}: the sale isn’t in the ledger`, p: ledger }); continue; }
    records += owed;
    // Credit comes off the invoice here, but goes in the ledger under the credit note's own number.
    const credited = (inv.payments || []).filter((p) => p.method === CREDIT_METHOD && toIsoDate(p.date) <= to).reduce((a, p) => a + pence(p.amount), 0);
    if (ledger - credited !== owed) odd.push({ what: `${inv.number}, ${inv.customerName}`, p: ledger - credited - owed });
  }
  // Money owed back to customers, until it's paid.
  const refs = new Set(d.notes.map((n) => n.creditNoteNumber));
  for (const n of d.notes) {
    const mine = (byRef.get(n.creditNoteNumber) ?? []).filter((e) => moves(e, at)); mine.forEach((e) => seen.add(e));
    if (!mine.length || creditNoteDate(n) > to) continue;
    const refund = d.money.find((m) => m.category === REFUND_CATEGORY && m.reference === n.creditNoteNumber);
    const back = refund?.status === 'Settled' && toIsoDate(refund.settledAt || refund.updatedAt) <= to ? 0 : pence(n.refundDue);
    records -= back;
    // What it took off their invoices, and what's still to be paid back.
    const off = taken.get(n.creditNoteNumber) ?? 0;
    const inBooks = total(mine, at);
    if (d.basis === 'invoice' && inBooks !== -off - back) odd.push({ what: `Credit note ${n.creditNoteNumber}, ${n.customerName}`, p: inBooks + off + back });
  }
  const other = live.filter((e) => !seen.has(e) && e.reference !== 'OPENING' && !refs.has(e.reference) && moves(e, at));
  // Entries made together that come to nothing, such as a till's day or a paid ticket, need no explaining.
  const groups = new Map<string, JournalEntry[]>();
  for (const e of other) { const k = e.posting || e.reference; groups.set(k, [...(groups.get(k) ?? []), e]); }
  const byHand = [...groups.values()].map((g) => ({ what: `${g[0].reference}: ${g[0].memo}`, p: total(g, at) })).filter((g) => g.p);
  const hand = byHand.reduce((a, g) => a + g.p, 0), ledger = total(live, at);
  const explained: Reason[] = hand ? [{ what: `Other entries made to this account (${byHand.length})`, amount: pounds(hand) }] : [];
  const look = [...odd, ...byHand];
  // Invoices moved from another system are only in the ledger as part of the opening balance.
  const moved = opening + movedLedger - movedOwed;
  if (moved) look.unshift({ what: !opening ? 'Invoices were moved from your old system, but its opening balances weren’t' : 'The opening balance for customers isn’t what the invoices you moved came to', p: moved });
  return { records: pounds(records), ledger: pounds(ledger), explained, difference: pounds(ledger - records - hand), look: biggest(look) };
}

function creditors(d: MonthEndData, live: JournalEntry[], ever: JournalEntry[], to: string): Control {
  const at = code(ACCOUNTS.creditors), ledger = -total(live, at), byRef = byReference(live), later = byReference(ever);
  const used = new Set<JournalEntry>(), odd: { what: string; p: number }[] = [];
  let records = 0;
  for (const b of d.money) {
    if (b.type !== 'outgoing' || b.category === REFUND_CATEGORY) continue;
    const ref = billReference(b), who = `Supplier invoice from ${b.counterparty}`;
    const isBill = (e: JournalEntry) => !used.has(e) && !!e.memo?.startsWith(who) && moves(e, at) < 0;
    const billed = (byRef.get(ref) ?? []).filter(isBill);
    const settled = b.status === 'Settled' && toIsoDate(b.settledAt || b.updatedAt) <= to;
    billed.forEach((e) => used.add(e));
    // Not in the books until it's paid, as on cash accounting and for expense claims.
    // Paid before the date on the bill: until then, the supplier has your money.
    const full = pence(b.grossAmount) + pence(b.cis?.deducted), early = !billed.length && settled && (later.get(ref) ?? []).some(isBill);
    const owed = early ? -full : !billed.length || settled ? 0 : full;
    records += owed;
    const paid = (byRef.get(ref) ?? []).filter((e) => !used.has(e) && moves(e, at) && (e.source ? e.source === SOURCE.billPayment(b.id || '') : settled));
    paid.forEach((e) => used.add(e));
    const inBooks = -total([...billed, ...paid], at);
    if (inBooks !== owed) odd.push({ what: `${ref}, ${b.counterparty}: the bill and the ledger differ`, p: inBooks - owed });
  }
  const opening = -total(live.filter((e) => e.reference === 'OPENING'), at);
  const explained: Reason[] = opening ? [{ what: 'Owed to suppliers when you moved to Biscuit CRM, which has no bills here', amount: pounds(opening) }] : [];
  const refs = new Set(d.money.map((b) => billReference(b)));
  const groups = new Map<string, JournalEntry[]>();
  for (const e of live) if (moves(e, at) && e.reference !== 'OPENING' && !refs.has(e.reference)) groups.set(e.posting || e.reference, [...(groups.get(e.posting || e.reference) ?? []), e]);
  const byHand = [...groups.values()].map((g) => ({ what: `${g[0].reference}: ${g[0].memo}`, p: -total(g, at) })).filter((g) => g.p), hand = byHand.reduce((a, g) => a + g.p, 0);
  if (hand) explained.push({ what: `Other entries made to this account (${byHand.length})`, amount: pounds(hand) });
  return { records: pounds(records), ledger: pounds(ledger), explained, difference: pounds(ledger - records - opening - hand), look: biggest([...odd, ...byHand]) };
}

export function monthEnd(d: MonthEndData, from: string, to: string, today = dayHere()): MonthEnd {
  const dated = d.entries.filter((e) => { const day = toIsoDate(e.entryDate); return day && day <= to && e.debitAccount && e.creditAccount; });
  // Cancelled entries and what cancelled them come to nothing, but would each look like something on their own.
  const live = liveEntries(dated);
  const inMonth = dated.filter((e) => toIsoDate(e.entryDate) >= from);
  const cash = code(ACCOUNTS.bank), bankAll = total(dated, cash), unticked = live.filter((e) => moves(e, cash) && !e.reconciled);
  const open = d.bankLines.filter((l) => l.status === 'PENDING' && toIsoDate(l.date) <= to);
  const findings: Finding[] = [];
  const add = (bad: number | boolean, good: string, what: string, detail?: string[]) => findings.push(bad ? { ok: false, what, detail: detail?.slice(0, 8) } : { ok: true, what: good });

  add(d.waiting, 'Every sale, payment and refund is in the books', `${many(d.waiting, 'thing')} ${d.waiting === 1 ? 'isn’t' : 'aren’t'} in the books yet. Money and Finance say what, and can put ${d.waiting === 1 ? 'it' : 'them'} in.`);
  // On invoice accounting, paying a bill only clears what's owed. If the bill itself never went in, its cost never counts.
  const everBy = new Set(d.entries.map((e) => e.reference));
  const unbilled = d.basis !== 'invoice' ? [] : d.money.filter((b) => b.type === 'outgoing' && b.category === 'Supplier Payable' && !isCardOrder(b) && !everBy.has(billReference(b)) && (toIsoDate((b as { invoiceDate?: string }).invoiceDate || (b as { timestamp?: string }).timestamp) || from) <= to);
  add(unbilled.length, 'Every supplier’s bill is in the ledger', `${many(unbilled.length, 'supplier’s bill')} ${unbilled.length === 1 ? 'isn’t' : 'aren’t'} in the ledger, so the cost isn’t counted.`, unbilled.map((b) => `${billReference(b)}, ${b.counterparty}: ${pounds(pence(b.grossAmount)).toFixed(2)}`));
  const broken = d.entries.filter((e) => !toIsoDate(e.entryDate) || !e.debitAccount || !e.creditAccount || !Number.isFinite(Number(e.amount)) || Number(e.amount) < 0);
  add(broken.length, 'Every ledger entry has a date, two accounts and an amount', `${many(broken.length, 'ledger entry', 'ledger entries')} can’t be counted: no readable date, account or amount.`, broken.map((e) => `${e.reference || 'No reference'}: ${e.memo || ''}`));
  const twice = new Map<string, Set<string>>();
  for (const e of liveEntries(d.entries)) if (e.source && e.posting && e.source !== 'undo') twice.set(e.source, (twice.get(e.source) ?? new Set()).add(e.posting));
  const doubled = [...twice].filter(([, p]) => p.size > 1).map(([s]) => d.entries.find((e) => e.source === s)!);
  add(doubled.length, 'Nothing is counted twice', `${many(doubled.length, 'thing is', 'things are')} in the ledger twice. Team sync usually puts this right by itself: sync, then check again.`, doubled.map((e) => `${e.reference}: ${e.memo}`));
  const same = duplicateNumbers(d.invoices);
  add(same.length, 'No two invoices share a number', `${many(same.length, 'invoice number is', 'invoice numbers are')} used more than once.`, same);
  const vat = computeVatReturn(d.entries, { from, to });
  if (ukTax()) add(vat.warnings.length, 'Every sale and cost says how it’s taxed', vat.warnings.join(' '));
  const ahead = d.entries.filter((e) => toIsoDate(e.entryDate) > today);
  add(ahead.length, 'Nothing is dated in the future', `${many(ahead.length, 'ledger entry is', 'ledger entries are')} dated after today.`, ahead.map((e) => `${toIsoDate(e.entryDate)} ${e.reference}: ${e.memo}`));
  add(open.length, 'Every imported bank line has been dealt with', `${many(open.length, 'bank line')} still to match in Bank reconciliation.`);

  const profit = ledgerStatements(inMonth), ever = liveEntries(d.entries), deb = debtors(d, live, ever, to), cre = creditors(d, live, ever, to);
  return {
    from, to, debtors: deb, creditors: cre,
    bank: { ledger: pounds(bankAll), unticked: unticked.length, statement: pounds(bankAll - total(unticked, cash)), linesWaiting: open.length },
    findings,
    figures: [
      { key: 'sales', label: 'Sales, before tax', value: profit.revenue },
      { key: 'costs', label: 'Costs, before tax', value: pounds(pence(profit.cogs) + pence(profit.expenses)) },
      { key: 'profit', label: 'Profit', value: profit.netProfit },
      { key: 'bank', label: 'In the bank at the end', value: pounds(bankAll) },
      { key: 'debtors', label: 'Customers owed you at the end', value: deb.ledger },
      { key: 'creditors', label: 'You owed suppliers at the end', value: cre.ledger },
      ...(ukTax() ? [{ key: 'box1', label: 'VAT on sales (box 1)', value: vat.box1 }, { key: 'box4', label: 'VAT on costs (box 4)', value: vat.box4 }] : []),
    ],
  };
}

/** Reads this company's books. Null if a team doesn't share its accounts, because this computer only has some of them. */
export async function loadMonthEnd(from: string, to: string): Promise<MonthEnd | null> {
  if (!seesAllTheBooks()) return null;
  const [entries, invoices, notes, money, bankLines, basis, waiting] = await Promise.all([
    db.journalEntries.toArray(), db.invoices.toArray(), db.table('creditNotes').toArray(), db.table('financialTransactions').toArray(), db.bankLines.toArray(), currentVatBasis(), booksWaiting(),
  ]);
  return monthEnd({ entries, invoices, notes, money, bankLines, basis, waiting: waiting?.waiting.filter((w) => w.date <= to).length ?? 0 }, from, to);
}

/** A record of the check, to keep or send. `theirs`: another system's figures, by key. */
export function monthEndCsv(m: MonthEnd, business: string, theirs: Record<string, number | undefined>, statement?: number): unknown[][] {
  const n = (x: number) => x.toFixed(2);
  const control = (name: string, by: string, c: Control) => [[name], ['', by, n(c.records)], ...c.explained.map((r) => ['', r.what, n(r.amount)]), ['', 'In the ledger', n(c.ledger)], ['', 'Difference', n(c.difference)], ...(c.difference ? c.look.map((r) => ['', `Look at: ${r.what}`, n(r.amount)]) : []), []];
  return [
    ['Month-end check', business, `${m.from} to ${m.to}`, `Amounts in ${homeUnit()}`], [],
    ...control('Customers', 'By the invoices', m.debtors), ...control('Suppliers', 'By the bills', m.creditors),
    ['Bank'], ['', 'In the ledger', n(m.bank.ledger)], ['', `Not on the bank’s statement yet (${m.bank.unticked})`, n(pounds(pence(m.bank.statement) - pence(m.bank.ledger)))], ['', 'So the statement should say', n(m.bank.statement)],
    ...(statement === undefined ? [] : [['', 'The statement says', n(statement)], ['', 'Difference', n(pounds(pence(statement) - pence(m.bank.statement)))]]), [],
    ['Checks'], ...m.findings.flatMap((f) => [[f.ok ? 'OK' : 'Look at', f.what], ...(f.detail ?? []).map((x) => ['', x])]), [],
    ['Figures', 'Biscuit CRM', 'Other system', 'Difference'],
    ...m.figures.map((f) => { const t = theirs[f.key]; return [f.label, n(f.value), t === undefined ? '' : n(t), t === undefined ? '' : n(pounds(pence(f.value) - pence(t)))]; }),
  ];
}
