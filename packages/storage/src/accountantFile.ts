// packages/storage/src/accountantFile.ts
//
// Lets a business's accountant see the books without an account, and without
// being able to change them. The business saves one encrypted file holding
// only the books. The accountant opens it at /accountant with a code, and can
// send back a file of questions and suggested entries. Nothing they send goes
// in the ledger until someone in the business says so.
//
// Neither file passes through Biscuit's servers.

import { country, countryFor, isCountry, Where } from './country';
import { db, JournalEntry } from './db';
import { needBooks } from './inMoney';
import { toIsoDate } from './dates';
import { Invoice, invoiceTotals } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { currentVatBasis } from './invoiceStore';
import { validDate } from './leave';
import { newCode, openFile, sealFile, tidyCode } from './lockedFile';
import { liveEntries, posting } from './postings';
import { accountCode, ACCOUNTS } from './vat';
import { home } from './homeCurrency';

export const ACCOUNTANT_KEY = 'biscuit_accountant';
const FORMAT = 'biscuit-accountant';
const VERSION = 1;
export const MAX_FILE = 100 * 1024 * 1024;
const MAX_ITEMS = 500;

export type BookEntry = Pick<JournalEntry, 'entryDate' | 'reference' | 'memo' | 'debitAccount' | 'creditAccount' | 'amount' | 'reconciled' | 'createdAt' | 'vatCode' | 'vatRate' | 'box6' | 'undoes'>;
export interface BookInvoice { number: string; customer: string; date: string; due: string; currency: string; total: number; owed: number; status: string }
export interface BookBill { supplier: string; reference: string; date: string; net: number; vat: number; total: number; paid: boolean }
export interface Suggested { date: string; debit: string; credit: string; amount: number }
export interface Item {
  id: string;
  text: string;
  /** The entry, invoice or bill it's about, in words. */
  about?: string;
  /** An entry the accountant would like added. */
  entry?: Suggested;
  at: string;
  status: 'open' | 'answered' | 'added' | 'declined';
  answer?: string;
}
/** An invoice's state in words. One that's past its date says so, whatever was last done with it. */
export function invoiceState(i: Pick<BookInvoice, 'status' | 'due' | 'owed'>, on: string): string {
  const said = i.status.replace(/_/g, ' ');
  return i.status !== 'void' && i.owed > 0 && !!i.due && i.due < on ? (i.status === 'part_paid' ? 'overdue, part paid' : 'overdue') : said;
}
export interface Books { id: string; business: string; /** What the books are kept in: pounds in files from before it could be anything else. */ currency: string; /** Where the business is. */ country: Where; vatNumber?: string; madeAt: string; /** Whether VAT goes by invoices or by payments. Missing from files made before it was said. */ vatBasis?: 'invoice' | 'cash'; startMonth: number; entries: BookEntry[]; invoices: BookInvoice[]; bills: BookBill[]; items: Item[] }
export interface Reply { id: string; items: Item[] }
interface Settings { id: string; code: string; items: Item[] }

// ---- the code, and the files ----

export { newCode, tidyCode };

const kindOf = (kind: 'books' | 'reply') => ({ format: FORMAT, version: VERSION, kind });
export const seal = (kind: 'books' | 'reply', data: Books | Reply, code: string): Promise<string> => sealFile(kindOf(kind), data, code);
const open = (kind: 'books' | 'reply', text: string, code: string): Promise<any> => openFile(kindOf(kind), text, code, {
  notOurs: 'That isn’t one of Biscuit CRM’s accountant files.',
  wrongKind: kind === 'books' ? 'That’s an accountant’s reply. The business opens it in Biscuit CRM, under For your accountant.' : 'That’s the file you send to your accountant. Choose the one they sent back.',
});

// ---- reading what's inside ----

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** An account as "code name". VAT accounts are left to the VAT return. */
export function accountProblem(account: string): string | null {
  if (!/^\d{4} [\p{L}\d][\p{L}\d ,.'’&()/-]{1,60}$/u.test(account)) return 'An account is a four-figure code and a name, such as 2109 Accruals.';
  if ([ACCOUNTS.outputVat, ACCOUNTS.inputVat].some((a) => accountCode(a) === accountCode(account))) return 'VAT accounts can’t be adjusted here, because it would change the VAT return.';
  return null;
}
export function entryProblem(e: Suggested): string | null {
  if (!validDate(e.date)) return 'Choose a date.';
  if (!(e.amount > 0) || e.amount > 1e9 || Math.abs(e.amount * 100 - Math.round(e.amount * 100)) > 1e-4) return 'Enter an amount in pounds and pence.';
  const p = accountProblem(e.debit) ?? accountProblem(e.credit);
  return p ?? (accountCode(e.debit) === accountCode(e.credit) ? 'The two accounts need to be different.' : null);
}

function readItems(v: unknown): Item[] {
  const seen = new Set<string>();
  return list(v).slice(0, MAX_ITEMS).flatMap((i): Item[] => {
    const id = str(i.id, 60), text = str(i.text, 2000).trim();
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || seen.has(id) || !text) return [];
    seen.add(id);
    const e = i.entry && { date: str(i.entry.date, 10), debit: str(i.entry.debit, 70), credit: str(i.entry.credit, 70), amount: num(i.entry.amount) };
    if (e && entryProblem(e)) return [];
    return [{ id, text, at: str(i.at, 30), status: ['answered', 'added', 'declined'].includes(i.status) ? i.status : 'open', ...(i.about ? { about: str(i.about, 300) } : {}), ...(e ? { entry: e } : {}), ...(i.answer ? { answer: str(i.answer, 2000) } : {}) }];
  });
}

export async function openBooks(text: string, code: string): Promise<Books> {
  const b = await open('books', text, code);
  const m = num(b?.startMonth);
  return {
    id: str(b?.id, 60), business: str(b?.business, 200) || 'Unnamed business', currency: /^[A-Z]{3}$/.test(b?.currency) ? b.currency : 'GBP', country: isCountry(b?.country) ? b.country : countryFor(/^[A-Z]{3}$/.test(b?.currency) ? b.currency : 'GBP'), vatNumber: str(b?.vatNumber, 20) || undefined, madeAt: str(b?.madeAt, 30), ...(b?.vatBasis === 'cash' || b?.vatBasis === 'invoice' ? { vatBasis: b.vatBasis } : {}), startMonth: m >= 1 && m <= 12 ? Math.trunc(m) : 4,
    entries: list(b?.entries).map((e) => ({ entryDate: str(e.entryDate, 30), reference: str(e.reference, 200), memo: str(e.memo, 500), debitAccount: str(e.debitAccount, 100), creditAccount: str(e.creditAccount, 100), amount: num(e.amount), reconciled: e.reconciled === true, createdAt: str(e.createdAt, 30), ...(e.vatCode ? { vatCode: str(e.vatCode, 200) as any } : {}), ...(typeof e.vatRate === 'number' ? { vatRate: num(e.vatRate) } : {}), ...(e.box6 ? { box6: num(e.box6) } : {}), ...(e.undoes ? { undoes: str(e.undoes, 200) } : {}) })),
    invoices: list(b?.invoices).map((i) => ({ number: str(i.number, 60), customer: str(i.customer, 200), date: str(i.date, 10), due: str(i.due, 10), currency: str(i.currency, 3), total: num(i.total), owed: num(i.owed), status: str(i.status, 20) })),
    bills: list(b?.bills).map((i) => ({ supplier: str(i.supplier, 200), reference: str(i.reference, 100), date: str(i.date, 10), net: num(i.net), vat: num(i.vat), total: num(i.total), paid: i.paid === true })),
    items: readItems(b?.items),
  };
}

// ---- the business's side ----

export async function accountantSettings(): Promise<Settings | null> {
  const v = (await db.settings.get(ACCOUNTANT_KEY))?.value as Settings | undefined;
  return v?.id && tidyCode(v.code) ? { ...v, items: Array.isArray(v.items) ? v.items : [] } : null;
}
const store = (s: Settings) => db.settings.put({ key: ACCOUNTANT_KEY, value: s, updatedAt: new Date().toISOString() });

/** Makes a code the first time, or a new one: files already sent still open with the old one. */
export async function startSharing(): Promise<Settings> {
  return db.transaction('rw', db.settings, async () => {
    const was = await accountantSettings();
    const s: Settings = { id: was?.id ?? crypto.randomUUID(), code: newCode(), items: was?.items ?? [] };
    await store(s);
    return s;
  });
}

/** Only the books: no contact details, bank details, staff, wages or notes. */
export async function buildBooks(startMonth: number): Promise<Books> {
  needBooks('This sends the books');
  const s = await accountantSettings();
  if (!s) throw new Error('Make a code first.');
  const { company } = await loadInvoiceSettings();
  const [entries, invoices, bills] = await Promise.all([db.journalEntries.toArray(), db.invoices.toArray() as Promise<Invoice[]>, db.table('financialTransactions').toArray() as Promise<any[]>]);
  return {
    id: s.id, business: company.name || '', currency: home(), country: country(), vatNumber: company.vatNumber || undefined, madeAt: new Date().toISOString(), vatBasis: await currentVatBasis(), startMonth,
    entries: entries.map((e) => ({ entryDate: toIsoDate(e.entryDate) || String(e.entryDate ?? ''), reference: e.reference, memo: e.memo, debitAccount: e.debitAccount, creditAccount: e.creditAccount, amount: Number(e.amount) || 0, reconciled: !!e.reconciled, createdAt: e.createdAt, vatCode: e.vatCode, vatRate: e.vatRate, box6: e.box6, undoes: e.undoes })),
    invoices: invoices.filter((i) => i.status !== 'draft').map((i) => { const t = invoiceTotals(i); return { number: i.number, customer: i.customerName, date: i.issueDate ?? '', due: i.dueDate ?? '', currency: i.currency, total: t.gross, owed: i.status === 'void' ? 0 : t.balance, status: i.status }; }),
    bills: bills.filter((b) => b.category === 'Supplier Payable').map((b) => ({ supplier: b.counterparty ?? '', reference: b.invoiceNumber || b.reference || '', date: toIsoDate(b.invoiceDate || b.timestamp) || '', net: Number(b.netAmount) || 0, vat: Number(b.vatAmount) || 0, total: Number(b.cis?.billed ?? b.grossAmount) || 0, paid: b.status === 'Settled' })),
    items: s.items,
  };
}

/** Adds what's new in an accountant's reply. What the business has already answered stays as it is. */
export async function takeReply(text: string): Promise<number> {
  const s = await accountantSettings();
  if (!s) throw new Error('Make a code and send your accountant the books first.');
  const r = await open('reply', text, s.code);
  if (str(r?.id, 60) !== s.id) throw new Error('That reply is about a different business’s books.');
  const items = readItems(r.items);
  return db.transaction('rw', db.settings, async () => {
    const now = (await accountantSettings())!;
    const have = new Set(now.items.map((i) => i.id));
    const fresh = items.filter((i) => !have.has(i.id)).map((i): Item => { const { answer: _a, ...rest } = i; return { ...rest, status: 'open' }; });
    if (now.items.length + fresh.length > MAX_ITEMS) throw new Error('There are too many questions here already. Clear the finished ones first.');
    await store({ ...now, items: [...now.items, ...fresh] });
    return fresh.length;
  });
}

const change = async (id: string, f: (i: Item) => Item) => {
  const s = await accountantSettings();
  const i = s?.items.find((x) => x.id === id);
  if (!s || !i) throw new Error('That question isn’t here any more.');
  if (i.status !== 'open') throw new Error('That one’s already dealt with.');
  await store({ ...s, items: s.items.map((x) => (x.id === id ? f(x) : x)) });
};
export const answerItem = (id: string, answer: string, declined = false) => db.transaction('rw', db.settings, () => {
  if (!declined && !answer.trim()) throw new Error('Write an answer first.');
  return change(id, (i) => ({ ...i, status: declined ? 'declined' : 'answered', answer: answer.trim().slice(0, 2000) || undefined }));
});
export const clearFinished = () => db.transaction('rw', db.settings, async () => { const s = await accountantSettings(); if (s) await store({ ...s, items: s.items.filter((i) => i.status === 'open') }); });

/** Puts a suggested entry in the ledger. It never counts towards the VAT return, and is never offered against a bank line. */
export async function addSuggested(id: string): Promise<void> {
  await db.transaction('rw', db.settings, db.journalEntries, async () => {
    const i = (await accountantSettings())?.items.find((x) => x.id === id);
    if (!i?.entry) throw new Error('There’s no entry to add.');
    const problem = entryProblem(i.entry);
    if (problem) throw new Error(problem);
    await change(id, (x) => ({ ...x, status: 'added' }));
    const ledger = await db.journalEntries.toArray();
    const source = `adjust:${id}`;
    if (liveEntries(ledger).some((e) => e.source === source)) return;
    // One name for each code, whatever the accountant called it.
    const named = (a: string) => { for (const e of ledger) for (const n of [e.debitAccount, e.creditAccount]) if (n && accountCode(n) === accountCode(a)) return n; return a; };
    await db.journalEntries.bulkAdd(posting([{ entryDate: i.entry.date, reference: 'ACCOUNTANT', memo: i.text.slice(0, 300), debitAccount: named(i.entry.debit), creditAccount: named(i.entry.credit), amount: Math.round(i.entry.amount * 100) / 100, vatCode: 'outside_scope', vatRate: 0, reconciled: true, createdAt: new Date().toISOString() } as JournalEntry], source));
  });
}
