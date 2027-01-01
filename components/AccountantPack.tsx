'use client';

// The figures an accountant asks for at the year end, to check and download.

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download } from 'lucide-react';
import { dayHere, locale, taxYearEnd, taxYearHere } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { ledgerCsv, trialBalance, trialBalanceCsv } from '../packages/storage/src/accountantPack';
import { downloadCsv } from '../packages/storage/src/csv';
import { addDays } from '../packages/storage/src/invoicing';
import { accountCode, sayAccount } from '../packages/storage/src/vat';
import HeadOffice from './HeadOffice';
import MonthEndCheck from './MonthEndCheck';
import ShareBooks from './ShareBooks';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const money = (n: number) => (n ? n.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50';

function AccountantPack() {
  const [ledger, setLedger] = useState<JournalEntry[] | null>(null);
  useEffect(() => { const s = liveQuery(() => db.journalEntries.toArray()).subscribe({ next: setLedger, error: () => setLedger([]) }); return () => s.unsubscribe(); }, []);
  return <div className="space-y-8"><MonthEndCheck /><ShareBooks /><TrialView ledger={ledger} title="Or download the figures" /><details><summary className="cursor-pointer text-sm font-semibold text-slate-200">Part of a group, or run more than one company?</summary><div className="mt-3"><HeadOffice /></div></details></div>;
}

export function TrialView({ ledger, title = 'Trial balance' }: { ledger: JournalEntry[] | null; title?: string }) {
  const today = dayHere();
  const start = taxYearHere(today);
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(taxYearEnd(start));
  const ok = !!from && !!to && from <= to;
  const t = useMemo(() => (ledger && ok ? trialBalance(ledger, from, to) : null), [ledger, from, to, ok]);
  const lastYear = () => { const y = addDays(start, -1); setFrom(taxYearHere(y)); setTo(y); };
  return (
    <section aria-label="Trial balance" className="space-y-4 text-slate-100">
      <div>
        <h3 className="text-base font-bold">{title}</h3>
        <p className="max-w-2xl text-xs text-slate-400">A trial balance and every ledger entry for a period, as spreadsheets. They come from what’s recorded in Biscuit CRM and haven’t been checked by an accountant.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-slate-300"><span className="block">From</span><input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="space-y-1 text-xs text-slate-300"><span className="block">To</span><input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button onClick={lastYear} className={`${btn} border border-slate-600`}>Last tax year</button>
        <button disabled={!t?.rows.length} onClick={() => downloadCsv(trialBalanceCsv(t!, from, to), `trial-balance-${from}-to-${to}.csv`)} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Trial balance</button>
        <button disabled={!t?.entries} onClick={() => downloadCsv(ledgerCsv(ledger!, from, to), `ledger-${from}-to-${to}.csv`)} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Every entry</button>
      </div>
      {!ok && <p role="alert" className="text-xs text-rose-300">The start needs to be before the end.</p>}
      {t && t.problems > 0 && <p role="alert" className="text-xs text-amber-300">{t.problems} {t.problems === 1 ? 'entry is' : 'entries are'} left out, with no readable date or an account missing.</p>}
      {t && !t.rows.length && <p className="text-xs text-slate-400">Nothing is in the ledger up to that date.</p>}
      {t && t.rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-3">Code</th><th className="p-3">Account</th><th className="p-3 text-right">Debit ({homeUnit()})</th><th className="p-3 text-right">Credit ({homeUnit()})</th></tr></thead>
            <tbody className="divide-y divide-slate-800">{t.rows.map((r) => <tr key={r.account}><td className="p-3 text-slate-400">{accountCode(r.account)}</td><td className="p-3">{sayAccount(r.account).replace(/^\s*\d+\s*/, '')}</td><td className="p-3 text-right">{money(r.debit)}</td><td className="p-3 text-right">{money(r.credit)}</td></tr>)}</tbody>
            <tfoot className="border-t border-slate-700 font-bold"><tr><td className="p-3" /><td className="p-3">Total</td><td className="p-3 text-right">{money(t.debit)}</td><td className="p-3 text-right">{money(t.credit)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

export default needsBooks(AccountantPack, 'These files are made from the books.');
