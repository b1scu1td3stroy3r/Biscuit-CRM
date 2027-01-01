// packages/storage/src/booksWaiting.ts
//
// Finds sales, payments and refunds that happened but aren't in the books, and
// puts them in when somebody says so.
//
// Usually nothing is: whoever records a payment writes its ledger entries in the
// same breath. It matters once the person taking a payment can't open the ledger
// (docs/folders-plan.md), and for anything that went astray before then.
//
// It only ever adds, and never by itself. It says less rather than guess: if
// there's an older entry that might be the one that's missing, it's left alone.
// Every entry says what it came from, so if two people do this at once the
// second set is cancelled (sync/ledgerSync.ts, settleLedger).

import { db, JournalEntry } from './db';
import { CreditNote, creditNotePostings, Refund, REFUND_CATEGORY, refundFor } from './creditNotes';
import { paymentForClaim, paymentIdFor } from './expenseStore';
import { CREDIT_METHOD, Invoice, postingsForIssue, postingsForPayment } from './invoicing';
import { currentVatBasis, issueEntriesIn, voidPostings } from './invoiceStore';
import { bankLineKey, liveEntries, posting, SOURCE, timesUndone, undoPosting } from './postings';
import { loadTeamSyncSettings, teamSyncStatus } from './sync/teamSync';
import { closingPostings } from './till';
import { dayHere } from './country';
import { billedAgain, CardPayment, cardOrderPostings, isCardOrder } from './cardOrders';
import { loadInvoiceSettings } from './invoiceSettings';
import { inMoney } from './inMoney';
import { addRecord } from './recordTables';
import { claimTotal, ExpenseClaim } from './expenses';
import { accountCode, chargesTax } from './vat';

export type WaitingKind = 'sale' | 'payment' | 'void' | 'credit' | 'refund' | 'claim' | 'till' | 'card';
export interface Waiting {
  /** The same on every computer. */
  key: string;
  kind: WaitingKind;
  what: string;
  /** The day it will count from. */
  date: string;
  amount: number;
  /** What would go in the ledger. Empty for a bill to pay, which goes in once it's paid. */
  lines: { debit: string; credit: string; amount: number; vat?: string }[];
  /** VAT in it: more to pay, or less if it's below nothing. */
  vat: number;
  /** Money already in the books that could be the same payment, or the money for this sale. */
  like?: string;
  /** That money was recorded as income, so adding the sale would count it twice. */
  asSale?: boolean;
  /** What moving that money onto the invoice would do first: take these out. `key`: the payment it becomes. `sale`: its sale, if that has to go in too. */
  move?: { key: string; sale?: string; out: Waiting['lines']; vat: number };
}
type Found0 = Omit<Waiting, 'lines' | 'vat' | 'like' | 'asSale' | 'move'>; // before it's written out for a person
type Found = Found0 & { /** The sale this goes with, if that isn't in the books either. */ needs?: string; entries?: Omit<JournalEntry, 'id'>[]; bill?: Record<string, unknown> };

/** A colleague's invoice can arrive a moment before its entries. */
export const SETTLE_MS = 10 * 60_000;
const LEFT_OUT = 'books-left-out';

/** Paid in the system this invoice was moved from, so it's in the opening balances. */
const paidBefore = (inv: Invoice, method?: string) => !!inv.importedFrom && /^Paid before moving/.test(method || '');
const isSale = (e: Partial<JournalEntry>) => /^4/.test(accountCode(e.creditAccount || ''));

/**
 * Whether this computer has the whole of the books, so that something missing
 * from them really is missing. In a team that doesn't share its accounts, each
 * computer only has what was recorded on it.
 */
export function seesAllTheBooks(): boolean {
  return !inMoney() && (!loadTeamSyncSettings()?.enabled || !!teamSyncStatus().ledger?.on);
}

async function find(now: number): Promise<Found[]> {
  const team = !!loadTeamSyncSettings()?.enabled;
  // The scheme is read alongside the rest, not before it. Waiting for something that never touches the database makes liveQuery lose track, and the list on the screen stops keeping up.
  const [basis, invoices, all, money, notes, claims, contacts, shifts] = await Promise.all([
    currentVatBasis(), db.invoices.toArray(), db.journalEntries.toArray(), db.table('financialTransactions').toArray() as Promise<any[]>, db.table('creditNotes').toArray() as Promise<CreditNote[]>,
    db.expenseClaims.toArray(), db.contacts.toArray(), db.tillShifts.toArray(),
  ]);
  const unsettled = new Set(team ? teamSyncStatus().conflicts.map((c) => c.id) : []);
  const wait = (r: any, at?: string) => unsettled.has(r.syncId) || (team && now - Date.parse(at || '') < SETTLE_MS);
  // Anything ever recorded counts as known, even if it's been cancelled since: that was decided already.
  const known = new Set(all.map((e) => e.source)), postings = new Set(all.map((e) => e.posting));
  const byRef = new Map<string, JournalEntry[]>();
  for (const e of all) if (e.reference) byRef.set(e.reference, [...(byRef.get(e.reference) ?? []), e]);
  const out: Found[] = [];
  /** Invoices whose sale is in the books, or will be. */
  const sold = new Set<string>(), missing = new Set<string>();
  /** When what was still owed went in, on leaving cash accounting. Credit given before that is already off it. */
  const owedFrom = new Map<string, string>();

  for (const inv of invoices) {
    const issued = issueEntriesIn(byRef.get(inv.number) ?? [], inv);
    if (issued.length) sold.add(inv.id);
    if (issued.length && issued[0].entryDate !== inv.issueDate) owedFrom.set(inv.id, issued[0].createdAt);
    if (inv.status === 'draft' || !inv.number || !inv.issueDate || wait(inv, inv.updatedAt)) continue;
    const refs = byRef.get(inv.number) ?? [], unnamed = refs.filter((e) => !e.source && !issued.includes(e)), who = `${inv.number}, ${inv.customerName}`;
    if (inv.status === 'void') {
      if (issued.length && !known.has(SOURCE.void(inv.id)) && !unnamed.length) { const day = inv.voidedAt ?? inv.updatedAt.slice(0, 10), entries = voidPostings(inv, issued, day); out.push({ key: SOURCE.void(inv.id), kind: 'void', what: `${who}: voided`, date: day, amount: total(entries), entries }); }
      continue;
    }
    const paidFor = refs.filter((e) => e.source?.startsWith(`pay:${inv.id}:`));
    // On cash accounting a sale counts when it's paid, so there's nothing to add until then, or if payments have counted it already.
    if (basis === 'invoice' && !inv.importedFrom && !issued.length && !known.has(SOURCE.issue(inv.id)) && !unnamed.length && !liveEntries(paidFor).some(isSale)) {
      const entries = postingsForIssue(inv);
      if (entries.length) { sold.add(inv.id); missing.add(inv.id); out.push({ key: SOURCE.issue(inv.id), kind: 'sale', what: `${who}: the sale`, date: inv.issueDate, amount: total(entries), entries }); }
    }
    if (unnamed.length) continue; // from before entries said which payment they were for
    for (const p of inv.payments || []) {
      const key = SOURCE.payment(inv.id, p.id);
      if (p.method === CREDIT_METHOD || paidBefore(inv, p.method) || known.has(key)) continue;
      const entries = postingsForPayment(inv, p, sold.has(inv.id) ? 'invoice' : basis);
      if (entries.length) out.push({ key, kind: 'payment', what: `${who}: paid`, date: p.date, amount: p.amountGBP ?? p.amount, entries, needs: missing.has(inv.id) ? SOURCE.issue(inv.id) : undefined });
    }
  }

  for (const n of notes) {
    if (!n.parts?.length || wait(n, n.issuedAt)) continue;
    const date = n.date ?? n.issuedAt.slice(0, 10), what = `${n.creditNoteNumber}, ${n.customerName}`;
    // Not if the sales it came off aren't in the books, as when they were made on cash accounting.
    const from = invoices.filter((i) => i.payments?.some((p) => p.method === CREDIT_METHOD && p.reference === n.creditNoteNumber)), counted = from.filter((i) => sold.has(i.id) && !(n.issuedAt < (owedFrom.get(i.id) ?? '')));
    if (basis === 'invoice' && (!from.length || counted.length) && !known.has(SOURCE.credit(n.id)) && !byRef.has(n.creditNoteNumber)) out.push({ key: SOURCE.credit(n.id), kind: 'credit', what: `${what}: credit note`, date, amount: n.grossAmount ?? n.amount, entries: creditNotePostings(n, date), needs: counted.length && counted.every((i) => missing.has(i.id)) ? SOURCE.issue(counted[0].id) : undefined });
    if ((n.refundDue || 0) > 0 && !money.some((t) => t.category === REFUND_CATEGORY && t.reference === n.creditNoteNumber)) {
      const bill: Refund = refundFor(n, contacts.find((c) => c.id === n.contactId) as any);
      out.push({ key: bill.id, kind: 'refund', what: `${what}: refund to pay`, date, amount: n.refundDue!, bill: bill as any });
    }
  }
  for (const c of claims as ExpenseClaim[]) {
    if (c.status !== 'approved' || wait(c, c.decidedAt) || money.some((t) => t.claimId === c.id || t.id === paymentIdFor(c.id))) continue;
    out.push({ key: paymentIdFor(c.id), kind: 'claim', what: `${c.number}, ${c.employeeName}: expenses to repay`, date: (c.decidedAt || c.updatedAt || '').slice(0, 10), amount: claimTotal(c), bill: paymentForClaim(c) });
  }
  for (const s of shifts) {
    if (!s.closed || wait(s, s.closed.at)) continue;
    const gaps = closingPostings(s, await db.tillSales.where('shiftId').equals(s.id).toArray()).filter((p) => !postings.has(`till-${s.id}-${p.key}`));
    for (const p of gaps) out.push({ key: SOURCE.till(s.id, p.key), kind: 'till', what: p.entries[0].memo || s.till, date: p.entries[0].entryDate, amount: total(p.entries), entries: p.entries.map((e, line) => ({ ...e, source: SOURCE.till(s.id, p.key), posting: `till-${s.id}-${p.key}`, line })) as any });
  }
  // Orders paid by card before 29 December 2026 never reached the ledger. If the same amount left the bank within
  // two weeks, somebody may have put it in from the statement, so it's left alone.
  // If the supplier's invoice was approved as well, its bill has the cost and VAT already, or will once it's marked as paid.
  const billed = new Set([...billedAgain(money).values()].map((t) => t.id));
  const cards = (money as CardPayment[]).filter((t) => isCardOrder(t) && !billed.has(t.id) && !known.has(SOURCE.billPayment(t.id)) && !byRef.has(t.reference) && !wait(t, t.timestamp));
  if (cards.length) {
    const registered = chargesTax((await loadInvoiceSettings()).company), days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
    const left = new Map<string, { date: string; pence: number }>();
    for (const e of liveEntries(all)) if (accountCode(e.creditAccount) === '1200') { const k = e.posting || `${e.reference}|${e.createdAt}`, was = left.get(k); left.set(k, { date: e.entryDate, pence: (was?.pence ?? 0) + Math.round(e.amount * 100) }); }
    for (const t of cards) {
      const day = dayHere(t.timestamp), size = Math.round(t.grossAmount * 100);
      if ([...left.values()].some((l) => l.pence === size && days(l.date, day) <= 14)) continue;
      out.push({ key: SOURCE.billPayment(t.id), kind: 'card', what: `${t.reference.replace(/ \(.*/, '')}, ${t.counterparty}: paid by card`, date: day, amount: t.grossAmount, entries: cardOrderPostings(t, registered) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** What a sale comes to, whichever way round its entries go. */
const total = (es: { amount: number }[]) => Math.round(es.reduce((a, e) => a + e.amount * 100, 0)) / 100;

const pence = (es: Omit<JournalEntry, 'id'>[], test: RegExp, k: 'debitAccount' | 'creditAccount') => es.reduce((t, e) => t + (test.test(accountCode(e[k])) ? Math.round(e.amount * 100) : 0), 0);
const vatIn = (es: Omit<JournalEntry, 'id'>[]) => (pence(es, /^220[01]$/, 'creditAccount') - pence(es, /^220[01]$/, 'debitAccount')) / 100 || 0;
const written = (es: Omit<JournalEntry, 'id'>[]): Waiting['lines'] => es.map((e) => ({ debit: e.debitAccount, credit: e.creditAccount, amount: e.amount, ...(e.vatCode ? { vat: String(e.vatCode) } : {}) }));

/** Something for the same amount that went in the bank within a week of a payment. Not another invoice's payment, which is known to be that. */
function alike(f: Found, ledger: JournalEntry[]): (Pick<Waiting, 'like' | 'asSale' | 'move'> & { from?: JournalEntry[] }) | undefined {
  if (f.kind !== 'payment') return undefined;
  const money = (e: { debitAccount: string }) => /^12/.test(accountCode(e.debitAccount));
  const p = Math.round((f.entries ?? []).filter((e) => money(e)).reduce((t, e) => t + e.amount * 100, 0)), day = Date.parse(f.date);
  const by = new Map<string, JournalEntry[]>();
  for (const e of liveEntries(ledger)) if (money(e) && !e.source?.startsWith('pay:') && Math.abs(Date.parse(e.entryDate) - day) <= 7 * 86_400_000) { const k = e.posting || String(e.id); by.set(k, [...(by.get(k) ?? []), e]); }
  const hits = [...by.values()].filter((es) => Math.round(es.reduce((t, e) => t + e.amount * 100, 0)) === p), sale = hits.find((es) => es.some(isSale)), hit = (sale ?? hits[0])?.[0];
  if (!hit) return undefined;
  // Only money recorded from a bank line can be moved. Anything else, such as a till, has its own record.
  const from = sale?.every((e) => e.posting && e.source?.startsWith('bank:')) ? sale : undefined;
  return { like: [hit.reference, hit.memo].filter(Boolean).join(', ') + `|${hit.entryDate}`, ...(sale ? { asSale: true } : {}), ...(from ? { from, move: { key: f.key, ...(f.needs ? { sale: f.needs } : {}), out: written(from), vat: vatIn(from) } } : {}) };
}
const inWords = ({ entries, bill: _b, needs: _n, ...w }: Found, like?: ReturnType<typeof alike>): Waiting => {
  const { from: _f, ...said } = like ?? {};
  return { ...w, lines: written(entries ?? []), vat: vatIn(entries ?? []), ...said };
};

/** What somebody's said to leave alone. */
export const leftOut = async (): Promise<string[]> => { const v = (await db.settings.get(LEFT_OUT))?.value; return Array.isArray(v) ? v : []; };

/** What isn't in the books. Null if this computer can't tell. `left`: what somebody has said to leave out. */
export async function booksWaiting(now = Date.now()): Promise<{ waiting: Waiting[]; left: Waiting[]; basis: 'invoice' | 'cash' } | null> {
  if (!seesAllTheBooks()) return null;
  const out = new Set(await leftOut()), found = await find(now), ledger = found.some((f) => f.kind === 'payment') ? await db.journalEntries.toArray() : [], likes = new Map(found.map((f) => [f.key, alike(f, ledger)]));
  // If a payment's money went in as a sale, the sale it goes with is in already too.
  for (const f of found) { const l = likes.get(f.key); if (l?.asSale && f.needs && !likes.get(f.needs)) likes.set(f.needs, l); }
  const all = found.map((f) => inWords(f, likes.get(f.key)));
  return { waiting: all.filter((w) => !out.has(w.key)), left: all.filter((w) => out.has(w.key)), basis: await currentVatBasis() };
}

/** Puts these in the books: all of them, or none. Looks again first, so doing it twice adds nothing. Returns how many. */
export async function putInBooks(keys: string[], now = Date.now()): Promise<number> {
  if (!seesAllTheBooks()) throw new Error('This computer doesn’t have all of the books, so it can’t tell what’s missing.');
  const want = new Set(keys), money = db.table('financialTransactions');
  return db.transaction('rw', [db.invoices, db.journalEntries, money, db.table('creditNotes'), db.expenseClaims, db.contacts, db.tillShifts, db.tillSales, db.settings], async () => {
    const found = (await find(now)).filter((f) => want.has(f.key));
    // A payment on a sale that isn't in would leave the customer in credit.
    const short = found.find((f) => f.needs && !want.has(f.needs));
    if (short) throw new Error(`Put the sale in as well, or leave this out: ${short.what}.`);
    for (const f of found) {
      if (f.entries) await db.journalEntries.bulkAdd((f.kind === 'till' ? f.entries : posting(f.entries, f.key)) as JournalEntry[]);
      if (f.bill) await addRecord('financialTransactions', f.bill);
    }
    return found.length;
  });
}

/**
 * For money that was recorded from a bank line as a sale, when it was paying an
 * invoice: cancels what was recorded, on the same day, VAT included, and puts the
 * payment in its place, with the invoice's sale if that's missing too. All or
 * nothing. Returns how many things went in, or 0 if somebody has done it already.
 */
export async function moveOntoInvoice(key: string, now = Date.now()): Promise<number> {
  if (!seesAllTheBooks()) throw new Error('This computer doesn’t have all of the books, so it can’t tell what’s missing.');
  return db.transaction('rw', [db.invoices, db.journalEntries, db.bankLines, db.table('financialTransactions'), db.table('creditNotes'), db.expenseClaims, db.contacts, db.tillShifts, db.tillSales, db.settings], async () => {
    const found = await find(now), f = found.find((x) => x.key === key), ledger = await db.journalEntries.toArray();
    if (!f) return 0;
    const from = alike(f, ledger)?.from;
    if (!from) throw new Error('That bank money has changed since this was shown. Look again.');
    const posted = from[0].posting!, whole = ledger.filter((e) => e.posting === posted).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    await db.journalEntries.bulkAdd(undoPosting(whole, timesUndone(ledger).get(posted) ?? 0) as JournalEntry[]);
    const both = [found.find((x) => x.key === f.needs), f].filter((x): x is Found => !!x);
    // The bank line has been ticked off already, so this mustn't be offered against another.
    for (const x of both) await db.journalEntries.bulkAdd(posting(x === f ? x.entries!.map((e) => ({ ...e, reconciled: true })) : x.entries!, x.key) as JournalEntry[]);
    // The bank line pays the invoice now. Otherwise team sync would put the old entries back.
    const line = (await db.bankLines.toArray()).find((l) => `bank:${bankLineKey(l)}` === from[0].source);
    if (line) await db.bankLines.update(line.id!, { matchedTo: { kind: 'invoice', id: key.split(':')[1], label: f.what } });
    return both.length;
  });
}

export async function leaveOut(keys: string[], out = true): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const was = await leftOut();
    await db.settings.put({ key: LEFT_OUT, value: out ? [...new Set([...was, ...keys])] : was.filter((k) => !keys.includes(k)), updatedAt: new Date().toISOString() });
  });
}
