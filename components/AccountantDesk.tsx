'use client';

// Where an accountant opens the books a business sent them (accountantFile.ts).
// Everything is held in this tab's memory: nothing is saved in the browser or
// uploaded, so closing the tab forgets it.

import React, { useEffect, useMemo, useState } from 'react';
import { Download, FolderOpen, MessageSquare } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { BookBill, BookEntry, BookInvoice, Books, entryProblem, invoiceState, Item, MAX_FILE, openBooks, seal } from '../packages/storage/src/accountantFile';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { downloadCsv } from '../packages/storage/src/csv';
import { toIsoDate } from '../packages/storage/src/dates';
import { ukDate } from '../packages/storage/src/invoicing';
import { EMPLOYER_NI_ACCOUNT, EMPLOYER_PENSION_ACCOUNT } from '../packages/storage/src/payroll';
import { accountCode, ACCOUNTS, computeVatReturn, sayAccount } from '../packages/storage/src/vat';
import { downloadText } from '../lib/downloadText';
import { TrialView } from './AccountantPack';
import ReportsPanel from './ReportsPanel';
import { home, homeUnit, showBooksIn, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number, currency = home()) => n.toLocaleString(locale(), { style: 'currency', currency: /^[A-Z]{3}$/.test(currency) ? currency : home() });
const day = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? ukDate(d.slice(0, 10)) : d);
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-50';
const label = 'block space-y-1 text-sm text-slate-300';
const TABS = ['Trial balance', 'Reports', 'Ledger', 'VAT', 'Invoices', 'Bills', 'Questions'] as const;
/** Offered as well as the accounts already in the books. */
const USUAL = ['1103 Prepayments', '2109 Accruals', '3000 Capital Introduced', '3260 Drawings', '7000 Depreciation', '7050 Wages and Salaries', EMPLOYER_NI_ACCOUNT, EMPLOYER_PENSION_ACCOUNT, '8100 Bad Debts', ...COST_KINDS.map((k) => k.account)];
export const STATUS: Record<Item['status'], string> = { open: 'Waiting', answered: 'Answered', added: 'Added to the ledger', declined: 'Not added' };

function Table({ head, rows, name }: { head: string[]; rows: React.ReactNode[][]; name: string }) {
  if (!rows.length) return <p className="text-sm text-slate-400">Nothing here.</p>;
  return <div className="relative overflow-x-auto rounded-xl border border-slate-800"><table aria-label={name} className="w-full text-left text-xs tabular-nums"><thead className="border-b border-slate-800 text-slate-400"><tr>{head.map((h) => <th key={h} className="whitespace-nowrap p-2.5">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-800">{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="p-2.5 align-top">{c}</td>)}</tr>)}</tbody></table></div>;
}

export default function AccountantDesk() {
  const [file, setFile] = useState<File | null>(null);
  const [code, setCode] = useState('');
  const [books, setBooks] = useState<Books | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Trial balance');
  const [mine, setMine] = useState<Item[]>([]);
  const [saved, setSaved] = useState(true);
  const [about, setAbout] = useState('');
  useEffect(() => {
    if (saved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saved]);

  const open = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!file) return setError('Choose the file they sent you.');
    if (file.size > MAX_FILE) return setError('That file is too big to be one of these.');
    setBusy(true);
    try { const b = await openBooks(await file.text(), code); showBooksIn(b.currency, b.country); setBooks(b); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  if (!books) return (
    <div className="max-w-xl space-y-6 pt-6">
      <h1 className="slab text-3xl font-extrabold">Open a client’s books</h1>
      <p className="leading-relaxed text-slate-300">Your client can send you a file from Biscuit CRM and a code to open it. You can look at everything, download it, ask questions and suggest entries. You can’t change their records.</p>
      <form onSubmit={open} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <label className={label}>The file<input type="file" accept=".biscuit,.json" className={input} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className={label}>The code<input className={`${input} font-mono uppercase`} autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-1234-…" /></label>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <button disabled={busy} className={`${btn} bg-amber-500 text-slate-950`}><FolderOpen className="h-4 w-4" /> {busy ? 'Opening…' : 'Open the books'}</button>
      </form>
      <p className="text-sm text-slate-400">The file is opened in this browser. It isn’t uploaded or kept, and closing this tab forgets it. If the code came in the same email as the file, ask your client to send a new one another way.</p>
    </div>
  );

  const ask = (what: string) => { setAbout(what); setTab('Questions'); };
  const askBtn = (what: string) => <button onClick={() => ask(what)} className="inline-flex items-center gap-1 text-sky-300 underline"><MessageSquare className="h-3 w-3" /> Ask</button>;
  const add = (i: Item) => { setMine((m) => [...m, i]); setSaved(false); setAbout(''); };
  const reply = async () => { downloadText(await seal('reply', { id: books.id, items: mine }, code), `reply-${books.madeAt.slice(0, 10)}.biscuit`); setSaved(true); };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="slab text-2xl font-extrabold">{books.business}</h1><p className="text-sm text-slate-400">As it was on {day(books.madeAt)}.{books.vatNumber ? ` VAT number ${books.vatNumber}.` : ''} Figures come from what’s recorded in Biscuit CRM.</p></div>
        {mine.length > 0 && <button onClick={reply} className={`${btn} bg-amber-500 text-slate-950`}><Download className="h-4 w-4" /> Download your reply ({mine.length})</button>}
      </div>
      {mine.length > 0 && saved && <p role="status" className="text-sm text-emerald-300">Saved. Send that file to your client: the same code opens it.</p>}
      <nav aria-label="Books" className="flex flex-wrap gap-2">{TABS.filter((t) => t !== 'VAT' || ukTax()).map((t) => <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${t === tab ? 'bg-slate-100 text-slate-950' : 'border border-slate-700 text-slate-300'}`}>{t}{t === 'Questions' && books.items.length + mine.length ? ` (${books.items.length + mine.length})` : ''}</button>)}</nav>
      {tab === 'Trial balance' && <TrialView ledger={books.entries} />}
      {tab === 'Reports' && <ReportsPanel books={books} />}
      {tab === 'Ledger' && <Ledger entries={books.entries} askBtn={askBtn} />}
      {tab === 'VAT' && <Vat entries={books.entries} basis={books.vatBasis} />}
      {tab === 'Invoices' && <Invoices rows={books.invoices} on={toIsoDate(books.madeAt) || dayHere()} askBtn={askBtn} />}
      {tab === 'Bills' && <Bills rows={books.bills} askBtn={askBtn} />}
      {tab === 'Questions' && <Questions books={books} mine={mine} about={about} onAdd={add} onRemove={(id) => { const left = mine.filter((i) => i.id !== id); setMine(left); setSaved(!left.length); }} />}
    </div>
  );
}

function Ledger({ entries, askBtn }: { entries: BookEntry[]; askBtn: (s: string) => React.ReactNode }) {
  const [account, setAccount] = useState('');
  const [find, setFind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const accounts = useMemo(() => [...new Map(entries.flatMap((e) => [e.debitAccount, e.creditAccount]).filter(Boolean).map((a) => [accountCode(a) || a, a])).entries()].sort(), [entries]);
  const shown = useMemo(() => entries.filter((e) => (!account || [e.debitAccount, e.creditAccount].some((a) => (accountCode(a) || a) === account)) && (!from || e.entryDate >= from) && (!to || e.entryDate <= to) && (!find || `${e.reference} ${e.memo} ${e.amount.toFixed(2)}`.toLowerCase().includes(find.toLowerCase()))).sort((a, b) => b.entryDate.localeCompare(a.entryDate)), [entries, account, find, from, to]);
  return (
    <section aria-label="Ledger" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className={label}>Account<select className={input} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All of them</option>{accounts.map(([k, a]) => <option key={k} value={k}>{a}</option>)}</select></label>
        <label className={label}>Find<input className={input} value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <label className={label}>From<input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className={label}>To<input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <p className="text-sm text-slate-400">{shown.length} {shown.length === 1 ? 'entry' : 'entries'}{shown.length > 500 ? '. The newest 500 are shown; every entry is in the download under Trial balance.' : '.'}</p>
      <Table name="Ledger entries" head={['Date', 'Reference', 'Details', 'Debit', 'Credit', 'Amount', 'Ask']} rows={shown.slice(0, 500).map((e) => [day(e.entryDate), e.reference, e.memo, sayAccount(e.debitAccount), sayAccount(e.creditAccount), gbp(e.amount), askBtn(`${day(e.entryDate)}, ${e.reference}, ${gbp(e.amount)}: ${e.memo}`)])} />
    </section>
  );
}

function Vat({ entries, basis }: { entries: BookEntry[]; basis?: Books['vatBasis'] }) {
  const now = dayHere();
  const [from, setFrom] = useState(`${now.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(now);
  const v = useMemo(() => computeVatReturn(entries, { from, to }), [entries, from, to]);
  const rows: [string, number][] = [['1. VAT due on sales', v.box1], ['2. VAT due on goods from the EU (Northern Ireland)', v.box2], ['3. Total VAT due', v.box3], ['4. VAT reclaimed', v.box4], [`5. ${v.payable ? 'To pay HMRC' : 'To get back from HMRC'}`, v.box5], ['6. Sales, without VAT', v.box6], ['7. Purchases, without VAT', v.box7], ['8. Goods sent to the EU (Northern Ireland)', v.box8], ['9. Goods got from the EU (Northern Ireland)', v.box9]];
  return (
    <section aria-label="VAT" className="space-y-4">
      <div className="flex flex-wrap gap-3"><label className={label}>From<input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className={label}>To<input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
      <p className="text-sm text-slate-400">Worked out from the ledger for these dates. It isn’t a return that’s been sent. {basis === 'cash' ? <b>VAT is on cash accounting: it counts when money is received or paid.</b> : basis === 'invoice' ? <b>VAT goes by invoices, not payments: it counts on the date of each invoice or bill.</b> : 'This file doesn’t say whether VAT is on cash accounting, so ask your client.'}</p>
      <Table name="VAT boxes" head={['Box', 'Amount']} rows={rows.map(([k, n]) => [k, gbp(n)])} />
      {v.warnings.map((w) => <p key={w} className="text-sm text-amber-300">{w}</p>)}
    </section>
  );
}

function Invoices({ rows, on, askBtn }: { rows: BookInvoice[]; /** The day the file was made. */ on: string; askBtn: (s: string) => React.ReactNode }) {
  const list = [...rows].sort((a, b) => b.date.localeCompare(a.date));
  return <section aria-label="Invoices" className="space-y-4"><button disabled={!rows.length} onClick={() => downloadCsv([['Number', 'Customer', 'Date', 'Due', 'Currency', 'Total', 'Owed', 'Status'], ...list.map((i) => [i.number, i.customer, i.date, i.due, i.currency, i.total.toFixed(2), i.owed.toFixed(2), invoiceState(i, on)])], 'invoices.csv')} className={`${btn} border border-slate-600`}><Download className="h-4 w-4" /> Download</button>
    <Table name="Invoices" head={['Number', 'Customer', 'Date', 'Due', 'Total', 'Owed', 'Status', 'Ask']} rows={list.map((i) => [i.number, i.customer, day(i.date), day(i.due), gbp(i.total, i.currency), gbp(i.owed, i.currency), invoiceState(i, on), askBtn(`Invoice ${i.number}, ${i.customer}, ${gbp(i.total, i.currency)}`)])} /></section>;
}
function Bills({ rows, askBtn }: { rows: BookBill[]; askBtn: (s: string) => React.ReactNode }) {
  const list = [...rows].sort((a, b) => b.date.localeCompare(a.date));
  return <section aria-label="Bills" className="space-y-4"><button disabled={!rows.length} onClick={() => downloadCsv([['Supplier', 'Reference', 'Date', 'Before VAT', 'VAT', 'Total', 'Paid'], ...list.map((i) => [i.supplier, i.reference, i.date, i.net.toFixed(2), i.vat.toFixed(2), i.total.toFixed(2), i.paid ? 'Yes' : 'No'])], 'bills.csv')} className={`${btn} border border-slate-600`}><Download className="h-4 w-4" /> Download</button>
    <Table name="Bills" head={['Supplier', 'Reference', 'Date', 'Before VAT', 'VAT', 'Total', 'Paid', 'Ask']} rows={list.map((i) => [i.supplier, i.reference, day(i.date), gbp(i.net), gbp(i.vat), gbp(i.total), i.paid ? 'Yes' : 'No', askBtn(`Bill ${i.reference} from ${i.supplier}, ${gbp(i.total)}`)])} /></section>;
}

export function EntryLine({ e }: { e: NonNullable<Item['entry']> }) {
  return <p className="rounded-lg bg-slate-950 p-2 text-xs tabular-nums text-slate-300">{day(e.date)}: debit <b>{e.debit}</b>, credit <b>{e.credit}</b>, {gbp(e.amount)}</p>;
}

function Questions({ books, mine, about, onAdd, onRemove }: { books: Books; mine: Item[]; about: string; onAdd: (i: Item) => void; onRemove: (id: string) => void }) {
  const [kind, setKind] = useState<'question' | 'entry'>('question');
  const [text, setText] = useState('');
  const [e, setE] = useState({ date: '', debit: '', credit: '', amount: '' });
  const [error, setError] = useState('');
  const accounts = useMemo(() => {
    const by = new Map(USUAL.map((a) => [accountCode(a), a]));
    for (const x of books.entries) for (const a of [x.debitAccount, x.creditAccount]) if (accountCode(a)) by.set(accountCode(a), a);
    return [...by.values()].filter((a) => ![ACCOUNTS.inputVat, ACCOUNTS.outputVat].some((v) => accountCode(v) === accountCode(a))).sort();
  }, [books]);
  const save = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!text.trim()) return setError(kind === 'entry' ? 'Say what the entry is for.' : 'Write your question.');
    const entry = kind === 'entry' ? { date: e.date, debit: e.debit.trim(), credit: e.credit.trim(), amount: Number(e.amount) } : undefined;
    const problem = entry && entryProblem(entry);
    if (problem) return setError(problem);
    onAdd({ id: crypto.randomUUID(), text: text.trim().slice(0, 2000), ...(about ? { about: about.slice(0, 300) } : {}), ...(entry ? { entry } : {}), at: new Date().toISOString(), status: 'open' });
    setText(''); setE({ date: '', debit: '', credit: '', amount: '' }); setError('');
  };
  const card = (i: Item, own: boolean) => (
    <li key={i.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm">
      {i.about && <p className="text-xs text-slate-400">About: {i.about}</p>}
      <p className="whitespace-pre-line">{i.text}</p>
      {i.entry && <EntryLine e={i.entry} />}
      {i.answer && <p className="whitespace-pre-line border-l-2 border-emerald-500 pl-3 text-slate-300">{i.answer}</p>}
      <p className="text-xs text-slate-400">{own ? <>In your reply. <button onClick={() => onRemove(i.id)} className="underline">Remove</button></> : STATUS[i.status]}</p>
    </li>
  );
  return (
    <section aria-label="Questions" className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={save} className="space-y-4 self-start rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <fieldset className="flex gap-4 text-sm"><legend className="sr-only">What to send</legend>{([['question', 'Ask a question'], ['entry', 'Suggest an entry']] as const).map(([k, v]) => <label key={k} className="flex items-center gap-2"><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /> {v}</label>)}</fieldset>
        {about && <p className="text-xs text-slate-400">About: {about}</p>}
        {kind === 'entry' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Date<input type="date" className={input} value={e.date} onChange={(x) => setE({ ...e, date: x.target.value })} /></label>
            <label className={label}>Amount ({homeUnit()})<input type="number" step="0.01" min="0.01" className={input} value={e.amount} onChange={(x) => setE({ ...e, amount: x.target.value })} /></label>
            <label className={label}>Debit<input list="accounts" className={input} value={e.debit} onChange={(x) => setE({ ...e, debit: x.target.value })} /></label>
            <label className={label}>Credit<input list="accounts" className={input} value={e.credit} onChange={(x) => setE({ ...e, credit: x.target.value })} /></label>
            <datalist id="accounts">{accounts.map((a) => <option key={a} value={a} />)}</datalist>
          </div>
        )}
        <label className={label}>{kind === 'entry' ? 'What it’s for' : 'Your question'}<textarea rows={4} maxLength={2000} className={input} value={text} onChange={(x) => setText(x.target.value)} /></label>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <button className={`${btn} bg-slate-100 text-slate-950`}>Add to your reply</button>
        {kind === 'entry' && <p className="text-xs text-slate-400">Your client decides whether to add it. Entries here don’t count towards the VAT return.</p>}
      </form>
      <div>{!mine.length && !books.items.length ? <p className="text-sm text-slate-400">Nothing asked yet. You can also press Ask beside an entry, invoice or bill.</p> : <ul className="space-y-3">{[...mine].reverse().map((i) => card(i, true))}{[...books.items].reverse().map((i) => card(i, false))}</ul>}</div>
    </section>
  );
}
