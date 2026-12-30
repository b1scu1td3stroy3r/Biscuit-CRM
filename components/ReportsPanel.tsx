'use client';

// Profit and loss, or the balance sheet, with periods side by side (reports.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { BUDGET_KEY, Budgets, NO_BUDGETS, yearStart } from '../packages/storage/src/budgets';
import { downloadCsv } from '../packages/storage/src/csv';
import { balanceReport, columnsFor, Layout, profitReport, reportCsv } from '../packages/storage/src/reports';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const money = (n: number) => (n === 0 ? '–' : n.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const LAYOUTS: [Layout, string][] = [['compare', 'This year and last year, to today'], ['months', 'Month by month'], ['quarters', 'Every three months'], ['years', 'The last three years']];

/** The business's own ledger, or the books an accountant has open. */
function ReportsPanel({ books }: { books?: { entries: JournalEntry[]; startMonth: number } } = {}) {
  const [ledger, setLedger] = useState<JournalEntry[] | null>(null);
  const [startMonth, setStartMonth] = useState(NO_BUDGETS.startMonth);
  const [report, setReport] = useState<'profit' | 'balance'>('profit');
  const [layout, setLayout] = useState<Layout>('compare');
  useEffect(() => {
    if (books) { setLedger(books.entries); setStartMonth(books.startMonth); return; }
    const s = liveQuery(() => Promise.all([db.journalEntries.toArray(), db.settings.get(BUDGET_KEY)])).subscribe({ next: ([l, b]) => { setLedger(l); setStartMonth((b?.value as Budgets | undefined)?.startMonth ?? NO_BUDGETS.startMonth); }, error: () => setLedger([]) });
    return () => s.unsubscribe();
  }, [books]);
  const today = dayHere();
  const columns = useMemo(() => columnsFor(layout, yearStart(today, startMonth), today), [layout, startMonth, today]);
  const rows = useMemo(() => (!ledger ? [] : report === 'profit' ? profitReport(ledger, columns) : balanceReport(ledger, columns, today)), [ledger, report, columns, today]);
  const title = report === 'profit' ? 'Profit and loss' : 'Balance sheet';
  return (
    <section aria-label="Reports" className="space-y-4 text-slate-100">
      <div><h3 className="text-base font-bold">Reports</h3><p className="max-w-2xl text-xs text-slate-400">Every account, with periods side by side. From what’s recorded in Biscuit CRM, and not checked by an accountant. Wages count once they’re in Payroll or posted from the bank, and courier costs once you post their bank lines. {books ? 'The year starts in the month the business chose.' : 'Your year starts in the month set under Budgets.'}</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-slate-300"><span className="block">Report</span><select className={input} value={report} onChange={(e) => setReport(e.target.value as 'profit' | 'balance')}><option value="profit">Profit and loss</option><option value="balance">Balance sheet</option></select></label>
        <label className="min-w-0 max-w-full space-y-1 text-xs text-slate-300"><span className="block">Show</span><select className={`${input} max-w-full`} value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>{LAYOUTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button disabled={!rows.length} onClick={() => downloadCsv(reportCsv(title, columns, rows), `${report === 'profit' ? 'profit-and-loss' : 'balance-sheet'}-${today}.csv`)} className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Download className="h-3.5 w-3.5" /> Download</button>
      </div>
      {!ledger ? <p className="text-sm text-slate-400">Adding it up…</p> : !rows.length ? <p className="text-xs text-slate-400">Nothing is in the ledger for these dates.</p> : (
        <div className="relative overflow-x-auto rounded-xl border border-slate-800">
          <table aria-label={title} className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-2.5">{title} ({homeUnit()})</th>{columns.map((c) => <th key={c.from} className="whitespace-nowrap p-2.5 text-right">{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} className={r.kind === 'total' ? 'border-y border-slate-700 font-bold' : ''}>{r.kind === 'heading' ? <th colSpan={columns.length + 1} className="px-2.5 pb-1 pt-4 text-slate-300">{r.label}</th> : <><td className="p-2.5">{r.label}</td>{r.values.map((v, j) => <td key={j} className={`p-2.5 text-right ${v < 0 ? 'text-rose-300' : ''}`}>{money(v)}</td>)}</>}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default needsBooks(ReportsPanel, 'Profit and loss and the balance sheet come from the books.', (p: { books?: unknown }) => !!p.books);
