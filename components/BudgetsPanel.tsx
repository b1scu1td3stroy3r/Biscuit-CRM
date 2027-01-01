'use client';

// What was planned for each kind of income and cost, against the ledger (budgets.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { BUDGET_KEY, budgetRows, Budgets, NO_BUDGETS, yearStart } from '../packages/storage/src/budgets';
import { COST_KINDS } from '../packages/storage/src/costKinds';
import { MILEAGE_ACCOUNT } from '../packages/storage/src/expenses';
import { ukDate } from '../packages/storage/src/invoicing';
import { accountCode, ACCOUNTS, sayAccount } from '../packages/storage/src/vat';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'rounded-lg px-3 py-2 text-xs font-bold';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const KNOWN = [...new Set([ACCOUNTS.sales, ACCOUNTS.otherIncome, ACCOUNTS.purchases, ACCOUNTS.nonVatCosts, MILEAGE_ACCOUNT, ...COST_KINDS.map((k) => k.account)])];

function BudgetsPanel() {
  const [data, setData] = useState<{ ledger: JournalEntry[]; b: Budgets } | null>(null);
  const [form, setForm] = useState({ account: '', amount: '' });
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const s = liveQuery(() => Promise.all([db.journalEntries.toArray(), db.settings.get(BUDGET_KEY)])).subscribe({ next: ([ledger, saved]) => setData({ ledger, b: { ...NO_BUDGETS, ...((saved?.value as Budgets) ?? {}) } }), error: () => setData({ ledger: [], b: NO_BUDGETS }) });
    return () => s.unsubscribe();
  }, []);
  const today = dayHere();
  const rows = useMemo(() => (data ? budgetRows(data.ledger, data.b, today) : []), [data, today]);
  if (!data) return <p className="text-sm text-slate-400">Adding it up…</p>;
  const save = (b: Budgets) => db.settings.put({ key: BUDGET_KEY, value: b, updatedAt: new Date().toISOString() });
  const names = new Map([...KNOWN, ...data.ledger.flatMap((e) => [e.debitAccount, e.creditAccount])].filter((a) => /^[4-8]/.test(accountCode(a))).map((a) => [accountCode(a), a]));
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!form.account || !(amount > 0)) return setProblem('Choose what it’s for and a monthly amount.');
    setProblem('');
    await save({ ...data.b, monthly: { ...data.b.monthly, [form.account]: { account: names.get(form.account)!, amount } } });
    setForm({ account: '', amount: '' });
  };
  const remove = (code: string) => { const { [code]: _gone, ...monthly } = data.b.monthly; return save({ ...data.b, monthly }); };
  const from = yearStart(today, data.b.startMonth);
  return (
    <section aria-label="Budgets" className="space-y-4 text-slate-100">
      <div>
        <h3 className="text-base font-bold">Budgets</h3>
        <p className="max-w-2xl text-xs text-slate-400">A monthly amount for each kind of income or cost, against what’s in the ledger. Amounts leave out {taxWord()} you reclaim. Say what each bill was for when you log it, or it counts under Cost of Sales. Budgets stay on this computer and in its backups.</p>
      </div>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 max-w-full space-y-1 text-xs text-slate-300"><span className="block">What for</span><select className={`${input} max-w-full`} value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value, amount: String(data.b.monthly[e.target.value]?.amount ?? '') })}><option value="">Choose…</option>{[...names].sort().map(([c, a]) => <option key={c} value={c}>{sayAccount(a).replace(/^\s*\d+\s*/, '')}</option>)}</select></label>
        <label className="space-y-1 text-xs text-slate-300"><span className="block">A month ({homeUnit()})</span><input type="number" min="0" step="0.01" className={input} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
        <button className={`${btn} bg-purple-600 text-white`}>Set budget</button>
        <label className="space-y-1 text-xs text-slate-300"><span className="block">Your year starts in</span><select className={input} value={data.b.startMonth} onChange={(e) => save({ ...data.b, startMonth: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
      </form>
      {problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
      {!rows.length ? <p className="text-xs text-slate-400">Nothing planned or recorded this year yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-3">Kind</th><th className="p-3 text-right">This month</th><th className="p-3 text-right">Planned</th><th className="p-3 text-right">Since {ukDate(from)}</th><th className="p-3 text-right">Planned</th><th className="p-3 text-right">Difference</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-slate-800">
              {rows.map((r) => {
                const gap = Math.abs(Math.round((r.year.actual - r.year.planned) * 100) / 100);
                return (
                  <tr key={r.code}>
                    <th scope="row" className="p-3"><span className="font-semibold">{sayAccount(r.account)}</span></th>
                    <td className="p-3 text-right">{gbp(r.month.actual)}</td><td className="p-3 text-right text-slate-400">{r.unplanned ? 'None' : gbp(r.month.planned)}</td>
                    <td className="p-3 text-right">{gbp(r.year.actual)}</td><td className="p-3 text-right text-slate-400">{r.unplanned ? 'None' : gbp(r.year.planned)}</td>
                    <td className={`p-3 text-right font-semibold ${r.unplanned ? 'text-slate-500' : r.behind ? 'text-rose-300' : 'text-emerald-300'}`}>{r.unplanned ? 'No budget' : gap === 0 ? 'On plan' : `${gbp(gap)} ${r.year.actual > r.year.planned ? 'over' : 'under'}`}</td>
                    <td className="p-3 text-right">{!r.unplanned && <button onClick={() => remove(r.code)} aria-label={`Remove the budget for ${sayAccount(r.account)}`} className="text-slate-300 underline">Remove</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-400">Planned figures count the whole of this month, so costs usually look under until it ends.</p>
    </section>
  );
}

export default needsBooks(BudgetsPanel, 'Budgets are checked against what’s been earned and spent.');
