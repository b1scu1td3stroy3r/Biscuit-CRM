'use client';

// The next 13 weeks of money in and out, and the lowest the bank balance is
// likely to get (cashFlow.ts). Open a week to see what it's made of.

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Trash2 } from 'lucide-react';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { forecast } from '../packages/storage/src/cashForecast';
import { bankBalance, CashPlan, PLAN_KEY, PlannedMoney, WaitingBill } from '../packages/storage/src/cashFlow';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { PAYROLL_KEY, readPayroll } from '../packages/storage/src/payroll';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const today = () => dayHere();
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const EVERY: Record<PlannedMoney['every'], string> = { once: 'Just once', week: 'Every week', month: 'Every month', quarter: 'Every 3 months', year: 'Every year' };
const blank = () => ({ label: '', direction: 'out' as PlannedMoney['direction'], amount: '', from: today(), every: 'month' as PlannedMoney['every'] });

function CashFlowPanel() {
  const [data, setData] = useState<{ invoices: Invoice[]; bills: WaitingBill[]; ledger: JournalEntry[]; plan: CashPlan; quarterly: boolean } | null>(null);
  const [form, setForm] = useState(blank());
  const [balance, setBalance] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.invoices.toArray(), db.table('financialTransactions').toArray(), db.journalEntries.toArray(), db.settings.get(PLAN_KEY), db.settings.get(PAYROLL_KEY)])).subscribe({
      next: ([invoices, bills, ledger, saved, pay]) => setData({ quarterly: readPayroll(pay?.value).quarterly, invoices, bills: bills as WaitingBill[], ledger, plan: { items: [], ...((saved?.value as CashPlan) ?? {}) } }),
      error: () => setProblem('The forecast couldn’t be worked out. Reload the page to try again.'),
    });
    return () => sub.unsubscribe();
  }, []);

  const t = today();
  const booked = useMemo(() => (data ? bankBalance(data.ledger, t) : 0), [data, t]);
  const typed = data?.plan.balance;
  const flow = useMemo(() => data && forecast({ today: t, ...data }), [data, t]);
  if (problem && !data) return <p role="alert" className="text-sm text-rose-300">{problem}</p>;
  if (!data || !flow) return <p className="text-sm text-slate-400">Adding it up…</p>;

  const save = (plan: CashPlan) => db.settings.put({ key: PLAN_KEY, value: plan, updatedAt: new Date().toISOString() });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!form.label.trim() || !(amount > 0) || !form.from) return setProblem('Give it a name, an amount and a date.');
    setProblem('');
    await save({ ...data.plan, items: [...data.plan.items, { id: newRecordId(), label: form.label.trim(), direction: form.direction, amount, from: form.from, every: form.every }] });
    setForm(blank());
  };
  const useBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (balance.trim() === '' || !Number.isFinite(Number(balance))) return;
    await save({ ...data.plan, balance: { amount: Number(balance), on: t } });
    setBalance('');
  };
  const stale = typed && typed.on < new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const low = flow.lowest;

  return (
    <section aria-label="Cash flow" className="space-y-5 text-slate-100">
      <div>
        <h3 className="text-base font-bold">Cash flow: the next 13 weeks</h3>
        <p className="max-w-2xl text-xs text-slate-400">Worked out from unpaid invoices, bills waiting to be paid{ukTax() && ', wages and PAYE recorded in Payroll, CIS tax you’ve held back,'} and the regular payments you add below. It’s an estimate, and only as complete as what’s in Biscuit CRM.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h4 className="text-sm text-slate-300">In the bank now</h4>
          <p className="text-2xl font-extrabold tabular-nums">{gbp(flow.start)}</p>
          <p className={`text-xs ${stale ? 'text-amber-300' : 'text-slate-400'}`}>{typed ? <>You typed this in on {ukDate(typed.on)}.{stale ? ' Check it’s still right.' : ''} <button className="underline" onClick={() => save({ items: data.plan.items })}>Use Biscuit CRM’s ledger instead</button></> : 'From Biscuit CRM’s ledger. If your bank says something else, type that in.'}</p>
          <form onSubmit={useBalance} className="flex gap-2"><input type="number" step="0.01" aria-label={`What your bank says (${homeUnit()})`} placeholder={`What your bank says (${homeUnit()})`} className={input} value={balance} onChange={(e) => setBalance(e.target.value)} /><button className={`${btn} border border-slate-600`}>Use</button></form>
        </div>
        <div className={`rounded-xl border p-4 ${flow.shortFrom ? 'border-rose-500/50 bg-rose-500/10' : 'border-slate-800 bg-slate-900/60'}`}>
          <h4 className="text-sm text-slate-300">The lowest it gets</h4>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{gbp(low.amount)}</p>
          <p className="mt-1 text-xs text-slate-300">In the week of {ukDate(low.week)}{flow.shortFrom ? `. You’d run out of money in the week of ${ukDate(flow.shortFrom)}.` : '.'}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h4 className="text-sm text-slate-300">After 13 weeks</h4>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{gbp(flow.weeks[flow.weeks.length - 1].close)}</p>
          <p className="mt-1 text-xs text-slate-400">{gbp(flow.weeks.reduce((a, w) => a + w.in, 0))} in, {gbp(flow.weeks.reduce((a, w) => a + w.out, 0))} out</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-800 text-xs">
        <div aria-hidden className="grid grid-cols-4 gap-2 border-b border-slate-800 bg-slate-950 p-3 font-semibold text-slate-400"><span>Week of</span><span className="text-right">In</span><span className="text-right">Out</span><span className="text-right">Left at the end</span></div>
        {flow.weeks.map((w) => (
          <details key={w.from} className="border-b border-slate-800 last:border-0">
            <summary aria-label={`Week of ${short(w.from)}: ${gbp(w.in)} in, ${gbp(w.out)} out, ${gbp(w.close)} left`} className="grid cursor-pointer grid-cols-4 gap-2 p-3 tabular-nums hover:bg-slate-800/40"><span>{short(w.from)}</span><span className="text-right text-emerald-300">{w.in ? gbp(w.in) : '–'}</span><span className="text-right text-slate-200">{w.out ? gbp(w.out) : '–'}</span><span className={`text-right font-bold ${w.close < 0 ? 'text-rose-300' : ''}`}>{gbp(w.close)}</span></summary>
            <ul className="space-y-1 bg-slate-950/50 px-3 pb-3 pt-1">
              {!w.items.length && <li className="text-slate-400">Nothing expected.</li>}
              {w.items.map((i, n) => <li key={n} className="flex justify-between gap-3"><span className="min-w-0 truncate">{short(i.date)} · {i.label}{i.late ? <span className="text-amber-300"> (overdue)</span> : ''}</span><span className="tabular-nums">{i.direction === 'in' ? '+' : '−'}{gbp(i.amount)}</span></li>)}
            </ul>
          </details>
        ))}
      </div>
      <p className="max-w-3xl text-xs text-slate-400">Invoices are expected on their due date, plus however late that customer usually pays once two or more are paid. Anything already later than that is expected in two weeks. Supplier bills are paid 30 days after their date. {ukTax() ? 'Wages, PAYE and pensions are there once a payday is in Payroll. CIS tax you hold back from subcontractors goes out by the 22nd after the tax month they’re paid in. VAT, other tax and future wages aren’t included unless you add them.' : 'Tax and wages aren’t included unless you add them.'}</p>

      <div className="space-y-3">
        <h4 className="text-sm font-bold">Regular and one-off payments</h4>
        <form onSubmit={add} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className={`${label} lg:col-span-2`}>What is it?<input className={input} maxLength={60} placeholder={`Rent, wages, ${taxWord()}`} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
          <label className={label}>In or out<select className={input} value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as 'in' | 'out' })}><option value="out">Money out</option><option value="in">Money in</option></select></label>
          <label className={label}>Amount ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label className={label}>Next on<input type="date" className={input} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label className={label}>How often<select className={input} value={form.every} onChange={(e) => setForm({ ...form, every: e.target.value as PlannedMoney['every'] })}>{Object.entries(EVERY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button className={`${btn} justify-center bg-purple-600 text-white`}>Add</button>
        </form>
        {problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
        <ul className="divide-y divide-slate-800 text-xs">
          {data.plan.items.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-2"><span>{p.label} <span className="text-slate-400">· {EVERY[p.every].toLowerCase()}, from {ukDate(p.from)}</span></span><span className="flex items-center gap-3"><b className="tabular-nums">{p.direction === 'in' ? '+' : '−'}{gbp(p.amount)}</b><button aria-label={`Remove ${p.label}`} onClick={() => save({ ...data.plan, items: data.plan.items.filter((x) => x.id !== p.id) })} className="text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></span></li>)}
        </ul>
      </div>
    </section>
  );
}

export default needsBooks(CashFlowPanel, 'Looking ahead starts from the bank balance and the bills.');
