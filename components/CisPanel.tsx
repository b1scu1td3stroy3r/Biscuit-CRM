'use client';

// The Construction Industry Scheme month by month: what was held back from
// each subcontractor, their statements, the figures for HMRC, and tax held
// back from this business by its own customers (cis.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, Printer } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { CIS_RATES, CisRate, CisSettings, loadCis, monthDates, monthRows, paidToHmrc, recordHmrcPayment, returnCsv, saveSubcontractor, statementHtml, Subcontractor, sufferedIn, taxMonth } from '../packages/storage/src/cis';
import { downloadCsv } from '../packages/storage/src/csv';
import { ukDate } from '../packages/storage/src/invoicing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { taxYearStart } from '../packages/storage/src/simpleView';
import { printHtml } from '../lib/printWindow';

const gbp = (n: number) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
const today = () => dayHere();
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const EMPLOYER_REF = 'biscuit_cis_employer_ref';
const blank: Subcontractor = { name: '', rate: 30 };

function CisPanel() {
  const [data, setData] = useState<{ bills: any[]; ledger: JournalEntry[]; cis: CisSettings; ref: string } | null>(null);
  const [tm, setTm] = useState(taxMonth(today()));
  const [form, setForm] = useState<Subcontractor | null>(null);
  const [paidOn, setPaidOn] = useState(today());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(() => Promise.all([db.table('financialTransactions').toArray(), db.journalEntries.toArray(), loadCis(), db.settings.get(EMPLOYER_REF)])).subscribe({ next: ([bills, ledger, cis, ref]) => setData({ bills, ledger, cis, ref: String(ref?.value ?? '') }), error: () => setMsg({ ok: false, text: 'These records couldn’t be loaded. Reload the page to try again.' }) });
    return () => s.unsubscribe();
  }, []);
  const rows = useMemo(() => (data ? monthRows(data.bills, tm, data.cis) : []), [data, tm]);
  if (!data) return msg ? <p role="alert" className="text-sm text-rose-300">{msg.text}</p> : <p className="text-sm text-slate-400">Adding it up…</p>;
  const months = Array.from({ length: 13 }, (_, i) => { const [y, m] = taxMonth(today()).split('-').map(Number); const n = y * 12 + m - 1 - i; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; });
  const d = monthDates(tm), total = rows.reduce((t, r) => t + r.deducted, 0), paid = paidToHmrc(data.ledger, tm);
  const year = taxYearStart(today());
  const run = async (f: () => Promise<string>) => { setMsg(null); try { setMsg({ ok: true, text: await f() }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } };
  const print = async (i: number) => { const s = await loadInvoiceSettings(); printHtml(statementHtml(rows[i], tm, s.company, data.ref)); };
  return (
    <section aria-label="CIS" className="space-y-5 text-slate-100">
      <div>
        <h3 className="text-base font-bold">Subcontractors and CIS</h3>
        <p className="max-w-3xl text-xs text-slate-400">For the Construction Industry Scheme. Tick “Subcontractor, under CIS” when you log their bill, and Biscuit CRM works out what to hold back. It doesn’t verify subcontractors or send returns: do both on HMRC’s CIS online service, using the figures here.</p>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}

      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>Tax month<select className={input} value={tm} onChange={(e) => setTm(e.target.value)}>{months.map((m) => <option key={m} value={m}>{ukDate(monthDates(m).from)} to {ukDate(monthDates(m).to)}</option>)}</select></label>
        <label className={label}>Your employer’s reference<input className={input} defaultValue={data.ref} placeholder="123/AB456" onBlur={(e) => db.settings.put({ key: EMPLOYER_REF, value: e.target.value.trim().slice(0, 20), updatedAt: new Date().toISOString() })} /></label>
        <button disabled={!rows.length} onClick={() => downloadCsv(returnCsv(rows, tm), `cis-return-${tm}.csv`)} className={`${btn} bg-purple-600 text-white`}><Download className="h-3.5 w-3.5" /> Figures for the return</button>
      </div>
      {!rows.length ? <p className="text-xs text-slate-400">No subcontractors were paid under CIS in this tax month. HMRC may still expect you to tell them so.</p> : (
        <>
          <div className="relative overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-3">Subcontractor</th><th className="p-3 text-right">Paid, without VAT</th><th className="p-3 text-right">Materials</th><th className="p-3 text-right">Rate</th><th className="p-3 text-right">Held back</th><th className="p-3"><span className="sr-only">Statement</span></th></tr></thead>
              <tbody className="divide-y divide-slate-800">{rows.map((r, i) => <tr key={`${r.name}${r.rate}`}><th scope="row" className="p-3"><span className="block font-semibold">{r.name}</span>{!r.utr && r.rate !== 30 && <span className="block text-amber-300">Add their tax reference below: the return needs it.</span>}{r.rate === 30 && !r.verification && <span className="block text-amber-300">Add HMRC’s verification number below.</span>}</th><td className="p-3 text-right">{gbp(r.paid)}</td><td className="p-3 text-right">{gbp(r.materials)}</td><td className="p-3 text-right">{r.rate}%</td><td className="p-3 text-right font-bold">{gbp(r.deducted)}</td><td className="p-3 text-right">{r.deducted > 0 && <button onClick={() => print(i)} className="inline-flex items-center gap-1 text-sky-300 underline"><Printer className="h-3 w-3" /> Statement</button>}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
            <p>For the month to {ukDate(d.to)}: send the return and give subcontractors their statements by <b>{ukDate(d.returnBy)}</b>, and pay HMRC <b>{gbp(total)}</b> by <b>{ukDate(d.payBy)}</b> (the 19th if you pay by post).</p>
            {paid ? <p className="text-emerald-300">Paid to HMRC on {ukDate(paid.entryDate)}.</p> : total > 0 && (
              <form onSubmit={(e) => { e.preventDefault(); run(async () => `Recorded ${gbp(await recordHmrcPayment(tm, paidOn))} paid to HMRC. Your bank statement will tick it off.`); }} className="flex flex-wrap items-end gap-3">
                <label className={label}>Paid on<input type="date" max={today()} className={input} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
                <button disabled={today() <= d.to} className={`${btn} border border-slate-600`}>Record it as paid</button>
                {today() <= d.to && <span className="text-slate-400">The month hasn’t finished yet.</span>}
              </form>
            )}
          </div>
        </>
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3"><h4 className="text-sm font-bold">Your subcontractors</h4>{!form && <button onClick={() => setForm(blank)} className={`${btn} border border-slate-600`}>Add one</button>}</div>
        {form && (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => { await saveSubcontractor(form); setForm(null); return 'Saved. Bills already paid keep the rate they were paid at.'; }); }} className="grid items-end gap-3 rounded-2xl border border-slate-700 bg-slate-900/60 p-4 sm:grid-cols-2">
            <label className={label}>Name, as on their bills<input className={input} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className={label}>What HMRC told you to hold back<select className={input} value={form.rate} onChange={(e) => setForm({ ...form, rate: Number(e.target.value) as CisRate })}>{CIS_RATES.map((r) => <option key={r.rate} value={r.rate}>{r.label}</option>)}</select></label>
            <label className={label}>Their tax reference (UTR)<input className={input} inputMode="numeric" value={form.utr ?? ''} onChange={(e) => setForm({ ...form, utr: e.target.value })} /></label>
            <label className={label}>HMRC’s verification number<input className={input} maxLength={20} value={form.verification ?? ''} onChange={(e) => setForm({ ...form, verification: e.target.value })} /></label>
            <div className="flex gap-2"><button className={`${btn} bg-purple-600 text-white`}>Save</button><button type="button" onClick={() => setForm(null)} className={`${btn} border border-slate-600`}>Cancel</button></div>
          </form>
        )}
        {!Object.keys(data.cis.subs).length && !form && <p className="text-xs text-slate-400">None yet. Until you add someone with the rate HMRC gave you, their bills start at 30%.</p>}
        <ul className="divide-y divide-slate-800 text-xs">{Object.values(data.cis.subs).sort((a, b) => a.name.localeCompare(b.name)).map((s) => <li key={s.name} className="flex justify-between gap-3 py-2"><span>{s.name} <span className="text-slate-400">· {s.rate}%{s.utr ? ` · UTR ending ${s.utr.slice(-3)}` : ''}</span></span><button onClick={() => setForm(s)} className="text-slate-300 underline">Change</button></li>)}</ul>
        <p className="text-xs text-slate-400">Tax references stay on this computer and in its backups. They aren’t shared through team sync.</p>
      </div>

      <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
        <h4 className="text-sm font-bold">Held back from you</h4>
        <p>{gbp(sufferedIn(data.ledger, year, today()))} by your customers since {ukDate(year)}. When you record a payment on an invoice, enter the CIS tax they kept. Your accountant sets it against your own tax.</p>
      </div>
    </section>
  );
}

export default needsBooks(CisPanel, 'Tax held back from subcontractors is worked out from their bills.');
