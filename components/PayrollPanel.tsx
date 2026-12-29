'use client';

// Paydays: the totals from whatever software ran the payroll, what's still
// owed to staff, HMRC and the pension provider, and when (payroll.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { ukDate } from '../packages/storage/src/invoicing';
import { alsoPosted, listPayments, listRuns, OWED, OWED_KINDS, Owed, owedIn, OwedTo, PAYROLL_KEY, PayRun, readPayroll, recordPaid, recordRun, runTotals, stillOwed, takeBack } from '../packages/storage/src/payroll';

const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const today = () => dayHere();
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
type Field = Exclude<keyof PayRun, 'date'>;
const FROM_PAY: [Field, string][] = [['tax', 'Income Tax'], ['ni', 'Employees’ National Insurance'], ['loan', 'Student and postgraduate loans'], ['pension', 'Employees’ pension'], ['other', 'Anything else taken out']];
const ON_TOP: [Field, string][] = [['employerNi', 'Employer’s National Insurance'], ['employerPension', 'Employer’s pension'], ['allowance', 'Employment Allowance used'], ['relief', 'Statutory pay you keep back']];
const blank = (): Record<Field, string> & { date: string } => ({ date: today(), gross: '', tax: '', ni: '', loan: '', pension: '', other: '', net: '', employerNi: '', employerPension: '', allowance: '', relief: '' });

function useLedger() {
  const [data, setData] = useState<{ ledger: JournalEntry[]; quarterly: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const s = liveQuery(() => Promise.all([db.journalEntries.toArray(), db.settings.get(PAYROLL_KEY)])).subscribe({ next: ([ledger, saved]) => setData({ ledger, quarterly: readPayroll(saved?.value).quarterly }), error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const owed = useMemo(() => (data ? stillOwed(data.ledger, data.quarterly) : []), [data]);
  return { data, owed, failed };
}
const soon = (o: Owed) => !!o.due && Date.parse(o.due) - Date.parse(today()) <= 7 * 86_400_000;
const when = (o: Owed) => (!o.due ? 'when you’ve been told to pay it' : o.due < today() ? `was due by ${ukDate(o.due)}` : `due by ${ukDate(o.due)}`);

/** Says when wages, PAYE or a pension payment is late or due within a week. Nothing otherwise. */
function Due({ onOpen }: { onOpen?: () => void }) {
  const list = useLedger().owed.filter(soon);
  if (!list.length) return null;
  return (
    <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-bold">Pay to send</p>
      <ul className="mt-1 space-y-1 text-xs">{list.map((o) => <li key={o.to + o.due}>{OWED[o.to].label}: <b>{gbp(o.amount)}</b>, {when(o)}</li>)}</ul>
      {onOpen && <button onClick={onOpen} className="mt-2 text-xs font-semibold text-amber-300 underline">Open Payroll</button>}
    </div>
  );
}

/** What's owed to HMRC for PAYE, from the paydays recorded. */
function Paye({ onOpen }: { onOpen: () => void }) {
  const list = useLedger().owed.filter((o) => o.to === 'hmrc');
  return (
    <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <h4 className="text-xs text-slate-400">PAYE and National Insurance owed</h4>
      <p className="font-mono text-2xl font-black text-purple-400">{gbp(owedIn(list, 'hmrc'))}</p>
      <p className="text-[11px] text-slate-400">{list.length ? `The first ${when(list[0])}.` : 'From the paydays you’ve recorded.'} <button onClick={onOpen} className="text-amber-300 underline">Payroll</button></p>
    </div>
  );
}

function PayrollPanel() {
  const { data, owed, failed } = useLedger();
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [paying, setPaying] = useState<{ to: OwedTo; amount: string; date: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const runs = useMemo(() => (data ? listRuns(data.ledger) : []), [data]);
  const payments = useMemo(() => (data ? listPayments(data.ledger) : []), [data]);
  if (!data) return failed ? <p role="alert" className="text-sm text-rose-300">Payroll couldn’t be loaded. Reload the page to try again.</p> : <p className="text-sm text-slate-400">Adding it up…</p>;
  const run = async (f: () => Promise<unknown>, text: string) => { if (busy) return; setBusy(true); setMsg(null); try { await f(); setMsg({ ok: true, text }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const typed: PayRun | null = form && { ...(Object.fromEntries(Object.entries(form).filter(([k]) => k !== 'date').map(([k, v]) => [k, Number(v) || 0])) as Record<Field, number>), date: form.date };
  const t = typed && runTotals(typed), posted = form ? alsoPosted(data.ledger, form.date) : 0;
  const amount = (k: Field, name: string) => <label key={k} className={label}><span>{name}</span><input type="number" step="0.01" min="0" inputMode="decimal" placeholder="0.00" className={input} value={form![k]} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} /></label>;
  return (
    <section aria-label="Payroll" className="space-y-5 text-slate-100">
      <div className="max-w-3xl space-y-2">
        <h3 className="text-base font-bold">Payroll</h3>
        <p className="text-xs text-slate-400">Run your payroll in software HMRC recognises. <a className="text-amber-300 underline" href="https://www.gov.uk/basic-paye-tools" target="_blank" rel="noopener noreferrer">HMRC’s own is free</a> for fewer than 10 employees. Then put each payday’s totals here, so your profit is right and you can see what’s still to pay. <b className="text-slate-200">Biscuit CRM doesn’t work out tax, pay anyone or tell HMRC.</b></p>
        <p className="text-xs text-slate-400">The totals go in your ledger, so anyone you share your books with can see them, including your accountant. Names don’t. If you have one employee, the total is their pay.</p>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}

      <div className="max-w-3xl space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h4 className="text-sm font-bold">Still to pay</h4>
        {!owed.length ? <p className="text-xs text-slate-400">{runs.length ? 'Everything you’ve recorded is paid.' : 'Nothing yet. Add a payday to begin.'}</p> : (
          <ul className="divide-y divide-slate-800 text-sm">{owed.map((o) => <li key={o.to + (o.due ?? '')} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{OWED[o.to].label}<span className={`block text-xs ${o.due && o.due < today() ? 'text-rose-300' : 'text-slate-400'}`}>{when(o)[0].toUpperCase() + when(o).slice(1)}</span></span><span className="flex items-center gap-3"><b className="tabular-nums">{gbp(o.amount)}</b><button className={`${btn} border border-slate-700`} onClick={() => { setMsg(null); setPaying({ to: o.to, amount: o.amount.toFixed(2), date: today() }); }}>I’ve paid this</button></span></li>)}</ul>
        )}
        {paying && (
          <form className="grid items-end gap-3 rounded-lg border border-slate-700 p-3 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); run(async () => { await recordPaid(paying.to, Number(paying.amount), paying.date); setPaying(null); }, 'Recorded. When the same amount shows on your bank statement, it’ll be ticked off.'); }}>
            <p className="text-xs text-slate-300 sm:col-span-3"><b>{OWED[paying.to].label}</b>. If you import bank statements and paid this in several amounts, close this. Choose “{OWED[paying.to].label}” on each bank line instead, or it’ll count twice.</p>
            <label className={label}><span>Amount paid (£)</span><input type="number" step="0.01" min="0.01" required className={input} value={paying.amount} onChange={(e) => setPaying({ ...paying, amount: e.target.value })} /></label>
            <label className={label}><span>Date paid</span><input type="date" required className={input} value={paying.date} onChange={(e) => setPaying({ ...paying, date: e.target.value })} /></label>
            <span className="flex gap-2"><button disabled={busy} className={`${btn} bg-purple-600 text-white`}><Check className="h-3.5 w-3.5" /> Record it</button><button type="button" className={`${btn} text-slate-300`} onClick={() => setPaying(null)}>Close</button></span>
          </form>
        )}
        <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" className="mt-0.5" checked={data.quarterly} onChange={(e) => db.settings.put({ key: PAYROLL_KEY, value: { quarterly: e.target.checked }, updatedAt: new Date().toISOString() })} /><span>I pay HMRC every three months. You may be able to if you usually pay them less than £1,500 a month.</span></label>
        <p className="text-xs text-slate-400">HMRC’s date is for paying online. Your pension provider may want its money sooner than the legal limit shown.</p>
      </div>

      {!form ? <button className={`${btn} bg-purple-600 text-white`} onClick={() => { setMsg(null); setForm(blank()); }}>Add a payday</button> : (
        <form aria-label="Add a payday" className="max-w-3xl space-y-4 rounded-xl border border-slate-700 p-4" onSubmit={(e) => { e.preventDefault(); run(async () => { await recordRun(typed!, today()); setForm(null); }, 'Payday added. Nothing has been paid or sent.'); }}>
          <p className="text-xs text-slate-400">Totals for everyone paid that day, from your payroll software. Leave out anything that doesn’t apply.</p>
          {posted > 0 && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">{gbp(posted)} is already in your ledger as wages, PAYE or pensions around this date, posted from the bank or entered another way. If it’s for this payday, don’t add it again here.</p>}
          <div className="grid gap-3 sm:grid-cols-2"><label className={label}><span>Payday</span><input type="date" required className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>{amount('gross', 'Gross pay (£)')}</div>
          <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-xs font-bold text-slate-200">Taken out of pay (£)</legend>{FROM_PAY.map(([k, n]) => amount(k, n))}</fieldset>
          <div className="grid items-end gap-3 sm:grid-cols-2">{amount('net', 'Take-home pay (£)')}<p className={`pb-2 text-xs ${typed!.net && Math.round(t!.takeHome * 100) !== Math.round(typed!.net * 100) ? 'text-amber-300' : 'text-slate-400'}`}>From the figures above it should be {gbp(t!.takeHome)}.</p></div>
          <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-xs font-bold text-slate-200">On top of pay (£)</legend>{ON_TOP.map(([k, n]) => amount(k, n))}</fieldset>
          <p className="text-xs text-slate-300">HMRC is owed <b>{gbp(t!.hmrc)}</b>, the pension provider <b>{gbp(t!.pension)}</b>, and it cost the business <b>{gbp(t!.cost)}</b> in all.</p>
          <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-purple-600 text-white`}>Add it</button><button type="button" className={`${btn} text-slate-300`} onClick={() => setForm(null)}>Cancel</button></div>
        </form>
      )}

      {runs.length > 0 && (
        <div className="relative overflow-x-auto rounded-xl border border-slate-800">
          <table aria-label="Paydays" className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-3">Payday</th><th className="p-3 text-right">Take-home</th><th className="p-3 text-right">HMRC</th><th className="p-3 text-right">Pension</th>{runs.some((r) => r.other) && <th className="p-3 text-right">Other</th>}<th className="p-3 text-right">Whole cost</th><th className="p-3"><span className="sr-only">Take back</span></th></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.source} className="border-t border-slate-800"><th scope="row" className="whitespace-nowrap p-3">{ukDate(r.date)}</th><td className="p-3 text-right">{gbp(r.staff)}</td><td className="p-3 text-right">{gbp(r.hmrc)}</td><td className="p-3 text-right">{gbp(r.pension)}</td>{runs.some((x) => x.other) && <td className="p-3 text-right">{gbp(r.other)}</td>}<td className="p-3 text-right font-bold">{gbp(r.cost)}</td><td className="p-3 text-right"><button className="text-slate-300 underline" onClick={() => window.confirm(`Take back the payday of ${ukDate(r.date)}? Entries that cancel it go in the ledger, and you can add it again with the right figures.`) && run(() => takeBack(r.source), 'Taken back.')}>Take back</button></td></tr>)}</tbody>
          </table>
        </div>
      )}
      {payments.length > 0 && (
        <details className="max-w-3xl rounded-xl border border-slate-800 p-4 text-xs">
          <summary className="cursor-pointer text-sm font-semibold">Payments recorded here</summary>
          <ul className="mt-3 divide-y divide-slate-800">{payments.map((p) => <li key={p.source} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{ukDate(p.date)} · {OWED[p.to].label}</span><span className="flex gap-3 tabular-nums">{gbp(p.amount)}{p.onBank ? <span className="text-emerald-300">On your bank statement</span> : <button className="text-slate-300 underline" onClick={() => run(() => takeBack(p.source), 'Taken back. It’s owed again.')}>Take back</button>}</span></li>)}</ul>
        </details>
      )}
    </section>
  );
}

export const PayrollDue = needsBooks(Due, null);
export const PayeOwed = needsBooks(Paye, null);
export default needsBooks(PayrollPanel, 'What each payday cost, and what’s still owed, is in the books.');
