// packages/storage/src/accountantFile.ts
//
// Lets a business's accountant see the books without an account, and without
// being able to change them. The business saves one encrypted file holding
// only the books. The accountant opens it at /accountant with a code, and can
// send back a file of questions and suggested entries. Nothing they send goes
// in the ledger until someone in the business says so.
//
// Neither file passes through Biscuit's servers.

import { db, JournalEntry } from './db';
import { toIsoDate } from './dates';
import { Invoice, invoiceTotals } from './invoicing';
import { loadInvoiceSettings } from './invoiceSettings';
import { validDate } from './leave';
import { liveEntries, posting } from './postings';
import { accountCode, ACCOUNTS } from './vat';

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
export interface Books { id: string; business: string; vatNumber?: string; madeAt: string; startMonth: number; entries: BookEntry[]; invoices: BookInvoice[]; bills: BookBill[]; items: Item[] }
export interface Reply { id: string; items: Item[] }
interface Settings { id: string; code: string; items: Item[] }

// ---- the code, and the files ----

// No I, L, O or U, so it can be read out over the phone.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 100 random bits: too many to guess, so it needs no slowing down. */
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => LETTERS[b & 31]).join('').match(/.{4}/g)!.join('-');
export function tidyCode(typed: string): string | null {
  const s = String(typed || '').toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return s.length === 20 && [...s].every((c) => LETTERS.includes(c)) ? s : null;
}

const utf8 = (s: string) => new TextEncoder().encode(s) as BufferSource;
const toB64 = (bytes: Uint8Array) => { const out: string[] = []; for (let i = 0; i < bytes.length; i += 24_576) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576)))); return out.join(''); };
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
const label = (kind: string) => `${FORMAT}/${VERSION}/${kind}`;

async function keyFor(code: string, salt: Uint8Array<ArrayBuffer>, kind: string): Promise<CryptoKey> {
  const tidy = tidyCode(code);
  if (!tidy) throw new Error('A code has 20 letters and numbers, such as ABCD-1234-… Check it was copied in full.');
  const base = await crypto.subtle.importKey('raw', utf8(tidy), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(label(kind)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(kind: 'books' | 'reply', data: Books | Reply, code: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(label(kind)) }, await keyFor(code, salt, kind), utf8(JSON.stringify(data)));
  return JSON.stringify({ format: FORMAT, version: VERSION, kind, salt: toB64(salt), iv: toB64(iv), data: toB64(new Uint8Array(sealed)) });
}

async function open(kind: 'books' | 'reply', text: string, code: string): Promise<any> {
  let f: any;
  try { f = JSON.parse(text); } catch { f = null; }
  if (f?.format !== FORMAT || typeof f.data !== 'string') throw new Error('That isn’t one of Biscuit’s accountant files.');
  if (f.version !== VERSION) throw new Error('That file was made by a newer version of Biscuit. Reload this page and try again.');
  if (f.kind !== kind) throw new Error(kind === 'books' ? 'That’s an accountant’s reply. The business opens it in Biscuit, under For your accountant.' : 'That’s the file you send to your accountant. Choose the one they sent back.');
  let salt, iv, data;
  try { salt = fromB64(f.salt); iv = fromB64(f.iv); data = fromB64(f.data); } catch { throw new Error('That file is damaged. Ask for it again.'); }
  const key = await keyFor(code, salt, kind);
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(label(kind)) }, key, data))); }
  catch { throw new Error('That code doesn’t open this file. Check the code, and that the file is the newest one.'); }
}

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
    id: str(b?.id, 60), business: str(b?.business, 200) || 'Unnamed business', vatNumber: str(b?.vatNumber, 20) || undefined, madeAt: str(b?.madeAt, 30), startMonth: m >= 1 && m <= 12 ? Math.trunc(m) : 4,
    entries: list(b?.entries).map((e) => ({ entryDate: str(e.entryDate, 30), reference: str(e.reference, 200), memo: str(e.memo, 500), debitAccount: str(e.debitAccount, 100), creditAccount: str(e.creditAccount, 100), amount: num(e.amount), reconciled: e.reconciled === true, createdAt: str(e.createdAt, 30), ...(e.vatCode ? { vatCode: str(e.vatCode, 20) as any } : {}), ...(typeof e.vatRate === 'number' ? { vatRate: num(e.vatRate) } : {}), ...(e.box6 ? { box6: num(e.box6) } : {}), ...(e.undoes ? { undoes: str(e.undoes, 200) } : {}) })),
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
  const s = await accountantSettings();
  if (!s) throw new Error('Make a code first.');
  const { company } = await loadInvoiceSettings();
  const [entries, invoices, bills] = await Promise.all([db.journalEntries.toArray(), db.invoices.toArray() as Promise<Invoice[]>, db.table('financialTransactions').toArray() as Promise<any[]>]);
  return {
    id: s.id, business: company.name || '', vatNumber: company.vatNumber || undefined, madeAt: new Date().toISOString(), startMonth,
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
