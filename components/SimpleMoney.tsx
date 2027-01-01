'use client';

// What's owed, what came in and went out, and the way in to the fuller
// accounts screens. Figures come from the invoices and the ledger.

import { InMoneyNote, useInMoney } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronRight } from 'lucide-react';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import AskBiscuit from './AskBiscuit';
import StatementFolder from './StatementFolder';
import { PayrollDue } from './PayrollPanel';
import BooksWaiting from './BooksWaiting';
import { moneySummary } from '../packages/storage/src/simpleView';
import { home, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
export type MoneyScreen = 'reconciliation' | 'payables' | 'tax_hmrc' | 'dashboard' | 'payments' | 'credit_control' | 'expenses' | 'cash_flow' | 'project_costs' | 'what_if' | 'accountant' | 'budgets' | 'time' | 'reports' | 'cis' | 'income_tax' | 'payroll' | 'tax_rates';
const MORE: [MoneyScreen, string, string][] = [
  ['reconciliation', 'Bank statement', 'Import one from your bank and match it to your invoices and bills.'],
  ['payables', 'Bills to pay', 'What you owe suppliers.'],
  ['expenses', 'Expenses and mileage', 'What you paid for yourself, and business miles.'],
  ['time', 'Time', 'Hours on customers’ work, ready to bill.'],
  ['cash_flow', 'Cash coming up', 'What the bank balance should do over the next 13 weeks.'],
  ['project_costs', 'Project costs', 'What a whole job or project has cost, against its price.'],
  ['what_if', 'What if', 'Try a price rise, somebody new or a lost customer before it happens.'],
  ['reports', 'Reports', 'Profit and loss and the balance sheet, month by month or year by year.'],
  ['payroll', 'Wages and PAYE', 'What each payday cost, and what’s still owed to staff, HMRC and the pension.'],
  ['cis', 'Subcontractors and CIS', 'For building work: tax held back from subcontractors, or from you.'],
  ['budgets', 'Budgets', 'What you planned to earn and spend, and what happened.'],
  ['credit_control', 'Refunds and credit', 'Credit notes, refunds and customers on hold.'],
  ['tax_hmrc', 'VAT and HMRC', 'Work out your VAT return, ready to send and pay, if you’re registered.'],
  ['tax_rates', 'Tax rates', 'The tax you add to sales, and what you’ve charged and paid.'],
  ['income_tax', 'Income Tax for sole traders', 'Your totals for HMRC each quarter, ready for the software that sends them.'],
  ['accountant', 'For your accountant', 'Send them the books to look at, and see what they ask.'],
  ['dashboard', 'Full accounts', 'Every figure, the ledger, and profit and loss.'],
];

/** What still works without the books. */
const WITHOUT_BOOKS = new Set<MoneyScreen>(['expenses', 'time', 'credit_control', 'tax_rates']);
const UK_ONLY = new Set<MoneyScreen>(['payroll', 'cis', 'tax_hmrc', 'income_tax']);

export default function SimpleMoney({ onInvoices, onOpen }: { onInvoices: () => void; onOpen: (s: MoneyScreen) => void }) {
  const [data, setData] = useState<{ invoices: Invoice[]; ledger: JournalEntry[] } | null>(null), inMoney = useInMoney();
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.invoices.toArray(), db.journalEntries.toArray()])).subscribe({ next: ([invoices, ledger]) => setData({ invoices, ledger }), error: () => setData({ invoices: [], ledger: [] }) });
    return () => sub.unsubscribe();
  }, []);
  const m = useMemo(() => data && moneySummary(data.invoices, data.ledger, dayHere()), [data]);
  if (!m) return <p className="text-sm text-slate-400">Adding it up…</p>;
  const owed: [string, number, string] = ['Owed to you', m.owed, m.overdue > 0 ? `${gbp(m.overdue)} of it is overdue` : 'None of it is overdue'];
  const cards: [string, number, string][] = inMoney ? [owed] : [
    owed,
    ['In this month', m.monthIn, 'Money received'],
    ['Out this month', m.monthOut, 'Money paid'],
    [m.profit < 0 ? 'Loss this tax year' : 'Profit this tax year', Math.abs(m.profit), `Before tax, since ${ukDate(m.taxYearFrom)}`],
  ];
  return (
    <section aria-label="Money" className="space-y-5">
      <h2 className="text-lg font-bold">Money</h2>
      <StatementFolder onOpen={() => onOpen('reconciliation')} />
      <PayrollDue onOpen={() => onOpen('payroll')} />
      <BooksWaiting />
      <AskBiscuit onOpen={(s) => (s === 'invoices' ? onInvoices() : onOpen(s))} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label, amount, note]) => (
          <div key={label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="text-sm text-slate-300">{label}</h3>
            <p className="mt-1 text-2xl font-extrabold tabular-nums">{gbp(amount)}</p>
            <p className="mt-1 text-xs text-slate-400">{note}</p>
          </div>
        ))}
      </div>
      {inMoney ? <InMoneyNote who={inMoney}>Money in and out, profit, bills and the bank are there. You can still send invoices, take payments and see who owes what.</InMoneyNote>
        : <p className="text-xs text-slate-400">These only count what’s been recorded in Biscuit CRM. Money in and out includes any {taxWord()}.</p>}
      {m.late.length > 0 && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-rose-200">Overdue</h3>
            <button onClick={onInvoices} className="text-sm font-semibold text-amber-300 underline">Chase them in Invoices</button>
          </div>
          <ul className="mt-2 space-y-1 text-sm">
            {m.late.slice(0, 5).map((l) => <li key={l.id} className="flex justify-between gap-3"><span className="min-w-0 truncate">{l.customer} · {l.number} · {l.days} {l.days === 1 ? 'day' : 'days'} late</span><span className="font-semibold tabular-nums">{gbp(l.amount)}</span></li>)}
          </ul>
          {m.late.length > 5 && <p className="mt-2 text-xs text-slate-400">And {m.late.length - 5} more.</p>}
        </div>
      )}
      <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40">
        {MORE.filter(([id]) => (!inMoney || WITHOUT_BOOKS.has(id)) && (ukTax() ? id !== 'tax_rates' : !UK_ONLY.has(id))).map(([id, label, text]) => (id === 'expenses' && !ukTax() ? [id, 'Expenses', 'What you paid for yourself.'] as const : [id, label, text] as const)).map(([id, label, text]) => (
          <li key={id}><button onClick={() => onOpen(id)} className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-slate-800/60"><span><span className="block text-sm font-semibold">{label}</span><span className="block text-xs text-slate-400">{text}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate-400" /></button></li>
        ))}
      </ul>
    </section>
  );
}
