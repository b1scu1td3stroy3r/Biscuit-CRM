'use client';

// "What if…": the next 12 months as things are, and with some changes, side by
// side (whatIf.ts). It never touches the books.

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Trash2 } from 'lucide-react';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { bankBalance, CashPlan, PLAN_KEY } from '../packages/storage/src/cashFlow';
import { Contact, db, JournalEntry } from '../packages/storage/src/db';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';
import type { Invoice } from '../packages/storage/src/invoicing';
import { invoiceWorth, Records } from '../packages/storage/src/projectCosts';
import { addChange, addPlan, Base, baseMonth, Change, CHANGE, ChangeKind, deletePlan, monthAfter, Outcome, Plan, plansFrom, removeChange, run, WHAT_IF_KEY } from '../packages/storage/src/whatIf';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const named = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-purple-600 text-white hover:bg-purple-500`, quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
interface Data { ledger: JournalEntry[]; invoices: Invoice[]; credits: Records['credits']; contacts: Contact[]; plans: Plan[]; typed?: { amount: number } }

/** A change in words, the way somebody would say it. */
export function inWords(c: Omit<Change, 'id'>): string {
  const n = gbp(Math.abs(c.amount)), pct = `${Math.abs(c.amount)}%`, from = named(c.from), what = c.what ? `: ${c.what}` : '';
  switch (c.kind) {
    case 'price': return `Prices go ${c.amount > 0 ? 'up' : 'down'} by ${pct} from ${from}`;
    case 'sales': return `You sell ${pct} ${c.amount > 0 ? 'more' : 'less'} from ${from}`;
    case 'customer': return `You lose ${c.what || 'a customer'}, worth ${n} a month, from ${from}`;
    case 'person': return `You take on ${c.what || 'somebody'} at ${n} a year${c.extra ? `, plus ${gbp(c.extra)} a year on top` : ''}, from ${from}`;
    case 'cost': return `${c.amount > 0 ? 'A new cost' : 'A saving'} of ${n} a month from ${from}${what}`;
    case 'income': return `New income of ${n} a month from ${from}${what}`;
    case 'once_out': return `A one-off cost of ${n} in ${from}${what}`;
    case 'once_in': return `One-off income of ${n} in ${from}${what}`;
    case 'loan': return `You borrow ${n} in ${from}, paying back ${gbp(c.repay ?? 0)} a month for ${c.times} months${what}`;
  }
}

function WhatIf() {
  const [d, setD] = useState<Data | null>(null), [failed, setFailed] = useState(false), [on, setOn] = useState<string | null>(null), [name, setName] = useState(''), [want, setWant] = useState(12), [problem, setProblem] = useState(''), [sure, setSure] = useState(false);
  useEffect(() => {
    const s = liveQuery(async (): Promise<Data> => {
      const [ledger, invoices, credits, contacts, saved, cash] = await Promise.all([db.journalEntries.toArray(), db.invoices.toArray(), db.table('creditNotes').toArray(), db.contacts.toArray(), db.settings.get(WHAT_IF_KEY), db.settings.get(PLAN_KEY)]);
      return { ledger, invoices, credits, contacts, plans: plansFrom(saved?.value), typed: (cash?.value as CashPlan | undefined)?.balance };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const today = dayHere(), first = monthAfter(today.slice(0, 7));
  const base = useMemo(() => (d ? baseMonth(d.ledger, today, want) : null), [d, today, want]);
  const bank = d ? d.typed?.amount ?? bankBalance(d.ledger, today) : 0;
  const plan = d?.plans.find((x) => x.id === on) ?? d?.plans[0];
  const same = useMemo(() => base && run(base, bank, [], first), [base, bank, first]), then = useMemo(() => base && plan && run(base, bank, plan.changes, first), [base, bank, first, plan]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">This couldn’t be opened. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Adding it up…</p>;
  const act = async (f: () => Promise<unknown>) => { setProblem(''); try { await f(); return true; } catch (e) { setProblem(said(e)); return false; } };
  const add = async (e: React.FormEvent) => { e.preventDefault(); await act(async () => { setOn(await addPlan(name)); setName(''); }); };
  return (
    <section aria-label="What if" className="space-y-4 text-slate-100">
      <div>
        <h3 className="text-base font-bold">What if…</h3>
        <p className="max-w-2xl text-xs text-slate-400">Try a decision before you make it. It takes an average month from your books, changes what you say, and shows the next 12 months both ways. Nothing here touches your books.</p>
      </div>
      {!base || !same ? <p className={`${card} text-sm text-slate-300`}>There isn’t a whole month in your books yet. Come back once there’s one to start from.</p> : <>
        <div className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm text-slate-300">An average month: <b className="tabular-nums text-slate-100">{gbp(base.sales / 100)}</b> in sales, <b className="tabular-nums text-slate-100">{gbp((base.direct + base.fixed) / 100)}</b> in costs. {gbp(base.direct / 100)} of the costs go up and down with sales. From {base.months === 1 ? named(base.from) : `${named(base.from)} to ${named(base.to)}`}.</p>
            <label className={label}>Averaged over<select className={input} value={want} onChange={(e) => setWant(Number(e.target.value))}><option value={3}>The last 3 months</option><option value={6}>The last 6 months</option><option value={12}>The last 12 months</option></select></label>
          </div>
          {base.months < 6 && <p className="text-xs text-amber-300">That’s only {base.months === 1 ? 'one month' : `${base.months} months`}, so a good or bad one changes the answer a lot.</p>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {d.plans.map((x) => <button key={x.id} aria-pressed={plan?.id === x.id} onClick={() => { setOn(x.id); setSure(false); setProblem(''); }} className={`max-w-full [overflow-wrap:anywhere] ${plan?.id === x.id ? `${btn} bg-slate-200 text-slate-950` : quiet}`}>{x.name}</button>)}
          <form onSubmit={add} className="flex items-end gap-2"><label className={label}>New plan<input className={input} maxLength={60} placeholder="Take on an apprentice" value={name} onChange={(e) => setName(e.target.value)} /></label><button className={main}><Plus className="h-3.5 w-3.5" /> Add</button></form>
        </div>
        {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
        {plan && then && <>
          <div className={`${card} space-y-3`}>
            <div className="flex items-start justify-between gap-3"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{plan.name}</h4><button className="text-slate-400 hover:text-white" aria-label={`Delete ${plan.name}`} onClick={() => setSure(true)}><Trash2 className="h-4 w-4" /></button></div>
            {sure && <div className="flex flex-wrap items-center gap-2 text-sm"><span>Delete this plan?</span><button className={`${btn} bg-rose-600 text-white`} onClick={() => act(async () => { await deletePlan(plan.id); setSure(false); setOn(null); })}>Delete it</button><button className={quiet} onClick={() => setSure(false)}>Keep it</button></div>}
            {!plan.changes.length ? <p className="text-xs text-slate-400">No changes yet. Add the first one below.</p> : <ul className="divide-y divide-slate-800 text-sm">{plan.changes.map((c) => <li key={c.id} className="flex items-start justify-between gap-3 py-2"><span className="[overflow-wrap:anywhere]">{inWords(c)}</span><button aria-label={`Remove: ${inWords(c)}`} className="text-slate-400 hover:text-white" onClick={() => act(() => removeChange(plan.id, c.id))}><Trash2 className="h-3.5 w-3.5" /></button></li>)}</ul>}
            <AddChange key={plan.id} d={d} base={base} first={first} onAdd={(c) => act(() => addChange(plan.id, c))} />
          </div>
          {plan.changes.length > 0 && <Answer same={same} then={then} />}
        </>}
        <p className="max-w-3xl text-xs text-slate-400">This is a sum, not a forecast. It takes every month as average, so it can’t see busy and quiet times. It leaves out {taxWord()}, tax on profit, what owners take out, loans you already have, and the wait for customers to pay. For the next 13 weeks from real invoices and bills, use Cash Flow. For a big decision, ask your accountant.</p>
      </>}
    </section>
  );
}

function AddChange({ d, base, first, onAdd }: { d: Data; base: Base; first: string; onAdd: (c: Omit<Change, 'id'>) => Promise<boolean> }) {
  const blank = { kind: 'price' as ChangeKind, from: first, amount: '', what: '', extra: '', repay: '', times: '' };
  const [f, setF] = useState(blank), k = CHANGE[f.kind];
  const set = (n: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [n]: e.target.value });
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  /** What each customer's been worth a month, over the same months as the average. */
  const worth = useMemo(() => {
    const by = new Map<number, number>();
    for (const i of d.invoices) if (i.contactId != null && i.status !== 'draft' && i.issueDate && i.issueDate.slice(0, 7) >= base.from && i.issueDate.slice(0, 7) <= base.to) by.set(i.contactId, (by.get(i.contactId) ?? 0) + invoiceWorth(i, d.credits));
    return [...by].filter(([, n]) => n > 0).map(([id, n]) => { const c = d.contacts.find((x) => x.id === id); return { name: c ? c.company || c.name : 'A customer who’s been deleted', n: Math.round((n / base.months) * 100) / 100 }; }).sort((a, b) => b.n - a.n);
  }, [d, base]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await onAdd({ kind: f.kind, from: f.from, amount: Number(f.amount || NaN), what: f.what || undefined, ...(f.kind === 'person' ? { extra: num(f.extra) } : {}), ...(f.kind === 'loan' ? { repay: num(f.repay), times: num(f.times) } : {}) })) setF({ ...blank, from: f.from });
  };
  return (
    <form onSubmit={add} aria-label="Add a change" className="grid items-start gap-3 border-t border-slate-800 pt-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className={label}>What changes?<select className={input} value={f.kind} onChange={(e) => setF({ ...blank, from: f.from, kind: e.target.value as ChangeKind })}>{Object.entries(CHANGE).map(([id, c]) => <option key={id} value={id}>{c.label}</option>)}</select></label>
      {f.kind === 'customer' && worth.length > 0 && <label className={label}>Which customer<select className={input} value={f.what} onChange={(e) => { const c = worth.find((x) => x.name === e.target.value); setF({ ...f, what: e.target.value, amount: c ? String(c.n) : '' }); }}><option value="">Somebody else</option>{worth.map((c, n) => <option key={n} value={c.name}>{c.name}</option>)}</select></label>}
      <label className={label}>{k.amount} ({k.unit === '%' ? '%' : homeUnit()})<input type="number" step={k.unit === '%' ? '0.1' : '0.01'} className={input} value={f.amount} onChange={set('amount')} /></label>
      {f.kind === 'person' && <label className={label}>What you’d pay on top, a year ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.extra} onChange={set('extra')} /><span className="block text-slate-400">{ukTax() ? 'Employer’s National Insurance and pension. Your payroll software or accountant can tell you.' : 'Payroll tax, insurance and pension.'}</span></label>}
      {f.kind === 'loan' && <><label className={label}>Paid back each month ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.repay} onChange={set('repay')} /></label><label className={label}>For how many months<input type="number" min="1" step="1" className={input} value={f.times} onChange={set('times')} /></label></>}
      <label className={label}>{f.kind === 'once_in' || f.kind === 'once_out' || f.kind === 'loan' ? 'In' : 'From'}<input type="month" className={input} value={f.from} onChange={set('from')} /></label>
      {!['price', 'sales', 'customer'].includes(f.kind) && <label className={label}>{f.kind === 'person' ? 'Who, or what job' : 'What for'}<input className={input} maxLength={60} value={f.what} onChange={set('what')} /></label>}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3"><button className={main}>Add the change</button>{k.hint && <p className="text-xs text-slate-400">{k.hint}</p>}</div>
    </form>
  );
}

function Answer({ same, then }: { same: Outcome; then: Outcome }) {
  const gap = Math.round(then.profit - same.profit), made = (n: number) => (n < 0 ? `a loss of ${gbp(-n)}` : `a profit of ${gbp(n)}`);
  const rows: [string, string, string][] = [['Sales', gbp(same.sales), gbp(then.sales)], ['Costs', gbp(same.costs), gbp(then.costs)], ['Profit before tax', gbp(same.profit), gbp(then.profit)], ['In the bank after 12 months', gbp(same.end), gbp(then.end)], ['The lowest the bank gets', `${gbp(same.lowest.amount)}, ${named(same.lowest.month)}`, `${gbp(then.lowest.amount)}, ${named(then.lowest.month)}`]];
  return (
    <div aria-label="The answer" role="group" className={`${card} space-y-3`}>
      <p className="text-sm">{gap === 0 ? <>It makes no difference to your profit over 12 months.</> : <>You’d be <b className={gap > 0 ? 'text-emerald-300' : 'text-rose-300'}>{gbp(Math.abs(gap))} {gap > 0 ? 'better' : 'worse'} off</b> over 12 months: {made(then.profit)}, instead of {made(same.profit)}.</>}</p>
      {then.shortIn && <p className="text-sm font-semibold text-rose-300">The bank would run out in {named(then.shortIn)}.{same.shortIn && ` As things are, it would run out in ${named(same.shortIn)}.`}</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-xs tabular-nums"><thead className="text-slate-400"><tr><th className="py-2 pr-3 font-semibold">Over 12 months</th><th className="py-2 pr-3 text-right font-semibold">As things are</th><th className="py-2 text-right font-semibold">With the changes</th></tr></thead><tbody className="divide-y divide-slate-800">{rows.map(([n, a, b]) => <tr key={n}><th scope="row" className="py-2 pr-3 font-normal text-slate-300">{n}</th><td className="py-2 pr-3 text-right">{a}</td><td className="py-2 text-right font-bold">{b}</td></tr>)}</tbody></table></div>
      <details><summary className="cursor-pointer text-xs font-bold text-slate-300">Month by month</summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs tabular-nums"><thead className="text-slate-400"><tr><th className="py-2 pr-3">Month</th><th className="py-2 pr-3 text-right">Profit as things are</th><th className="py-2 pr-3 text-right">Profit with the changes</th><th className="py-2 pr-3 text-right">Bank as things are</th><th className="py-2 text-right">Bank with the changes</th></tr></thead><tbody className="divide-y divide-slate-800">{then.months.map((m, n) => <tr key={m.month}><th scope="row" className="py-2 pr-3 font-normal text-slate-300">{named(m.month)}</th><td className="py-2 pr-3 text-right">{gbp(same.months[n].profit)}</td><td className="py-2 pr-3 text-right">{gbp(m.profit)}</td><td className="py-2 pr-3 text-right">{gbp(same.months[n].bank)}</td><td className={`py-2 text-right ${m.bank < 0 ? 'font-bold text-rose-300' : ''}`}>{gbp(m.bank)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  );
}

export default needsBooks(WhatIf, 'Trying out a decision starts from the books.');
