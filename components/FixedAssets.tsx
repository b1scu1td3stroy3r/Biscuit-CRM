'use client';

// Vans, machines and other things the business keeps: what they cost, what
// they're worth now, and the monthly depreciation (fixedAssets.ts).

import { needsBooks } from './InMoney';
import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, JournalEntry } from '../packages/storage/src/db';
import { assetProblem, chargesDue, CostFrom, disposeAsset, FixedAsset, lastFullMonth, matchingCosts, runDepreciation, saveAsset } from '../packages/storage/src/fixedAssets';
import { ukDate } from '../packages/storage/src/invoicing';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const today = () => dayHere();
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-purple-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const CATEGORIES: FixedAsset['category'][] = ['Equipment', 'Vehicles', 'Computers & IT', 'Leasehold', 'Fixtures & Fittings'];
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });

type Form = { id?: string; name: string; category: FixedAsset['category']; purchaseDate: string; cost: string; end: string; method: FixedAsset['method']; years: string; rate: string; soFar: string; from: string; car: '' | 'yes' | 'no' };
const blank = (): Form => ({ name: '', category: 'Equipment', purchaseDate: today(), cost: '', end: '0', method: 'Straight Line', years: '3', rate: '25', soFar: '0', from: '', car: '' });

function FixedAssets() {
  const [assets, setAssets] = useState<FixedAsset[]>([]);
  const [ledger, setLedger] = useState<JournalEntry[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [selling, setSelling] = useState<{ id: string; on: string; amount: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => Promise.all([db.fixedAssets.toArray(), db.journalEntries.toArray()])).subscribe({ next: ([a, l]) => { setAssets(a); setLedger(l); }, error: () => {} });
    return () => sub.unsubscribe();
  }, []);

  const to = lastFullMonth(today());
  const due = assets.reduce((t, a) => t + chargesDue(a, to).reduce((s, c) => s + c.amount, 0), 0);
  const run = async (f: () => Promise<string>) => { setMsg(null); try { setMsg({ ok: true, text: await f() }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } };
  const set = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p });
  const matches = form && Number(form.cost) > 0 && form.purchaseDate ? matchingCosts(ledger, Number(form.cost), form.purchaseDate) : [];

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    run(async () => {
      if (!form.name.trim()) throw new Error('Say what it is.');
      if (form.category === 'Vehicles' && ukTax() && !form.car) throw new Error('Say whether it’s a car.');
      const match = matches.find((m) => `ledger:${m.id}` === form.from);
      const from: CostFrom | null = match ? { kind: 'ledger', account: match.debitAccount } : form.from === 'owner' ? { kind: 'owner' } : form.from === 'already' ? { kind: 'already' } : null;
      if (!from) throw new Error('Choose how it’s in the books already, so it isn’t counted twice.');
      const soFar = from.kind === 'already' ? Number(form.soFar) || 0 : 0;
      if (soFar < 0 || soFar > Number(form.cost)) throw new Error('What’s been depreciated so far can’t be more than it cost.');
      const old = assets.find((a) => a.id === form.id);
      await saveAsset({
        ...(old ?? {}), id: form.id, name: form.name.trim(), category: form.category, purchaseDate: form.purchaseDate, costBasis: Number(form.cost), salvageValue: Number(form.end) || 0,
        usefulLifeYears: Number(form.years) || 0, method: form.method, yearlyRatePct: Number(form.rate) || 0, accumulatedDepreciation: soFar,
        car: form.category === 'Vehicles' && form.car ? form.car === 'yes' : undefined,
        // What's been charged already runs to the last full month; the next charge is the one after.
        chargedTo: soFar > 0 ? to : undefined,
      }, from);
      setForm(null);
      return `${form.name.trim()} is on the balance sheet.`;
    });
  };
  const sell = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selling) return;
    run(async () => {
      const { gain } = await disposeAsset(selling.id, selling.on, selling.amount === '' ? NaN : Number(selling.amount));
      setSelling(null);
      return gain === 0 ? 'Taken off the balance sheet, at exactly what it was worth.' : `Taken off the balance sheet, with a ${gain > 0 ? 'profit' : 'loss'} of ${gbp(Math.abs(gain))}.`;
    });
  };

  const here = assets.filter((a) => !a.soldOn).sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
  const gone = assets.filter((a) => a.soldOn);
  return (
    <section aria-label="Assets" className="space-y-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">Assets</h3>
          <p className="max-w-2xl text-xs text-slate-400">Things you’ll keep for years, such as vans, machines and computers. Their cost is spread over their life instead of landing in one month. Your accountant can say what’s worth listing. The list stays on this computer and in its backups.</p>
        </div>
        <div className="flex gap-2">
          <button disabled={!(due > 0)} onClick={() => run(async () => { const r = await runDepreciation(to); return `Charged ${gbp(r.total)} of depreciation, up to the end of ${monthName(to)}.${r.waiting ? ` ${r.waiting} still ${r.waiting === 1 ? 'needs' : 'need'} finishing below.` : ''}`; })} className={`${btn} border border-slate-600`}>{due > 0 ? `Charge ${gbp(due)} depreciation` : `Depreciation is up to date`}</button>
          <button onClick={() => { setMsg(null); setForm(blank()); }} className={`${btn} bg-purple-600 text-white`}><Plus className="h-4 w-4" /> Add an asset</button>
        </div>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}

      {form && (
        <form onSubmit={save} className="space-y-3 rounded-2xl border border-purple-500/40 bg-slate-900/60 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={`${label} lg:col-span-2`}>What is it?<input className={input} maxLength={100} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ford Transit, table saw" /></label>
            <label className={label}>Kind<select className={input} value={form.category} onChange={(e) => set({ category: e.target.value as Form['category'] })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            {form.category === 'Vehicles' && ukTax() && <label className={label}>Is it a car?<select className={input} value={form.car} onChange={(e) => set({ car: e.target.value as Form['car'] })}><option value="">Choose</option><option value="yes">Yes, a car</option><option value="no">No, a van, lorry or motorbike</option></select></label>}
            <label className={label}>Bought on<input type="date" max={today()} className={input} value={form.purchaseDate} onChange={(e) => set({ purchaseDate: e.target.value, from: '' })} /></label>
            <label className={label}>Cost, without VAT you reclaimed ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={form.cost} onChange={(e) => set({ cost: e.target.value, from: '' })} /></label>
            <label className={label}>Worth at the end ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={form.end} onChange={(e) => set({ end: e.target.value })} /></label>
            <label className={label}>Spread it<select className={input} value={form.method} onChange={(e) => set({ method: e.target.value as Form['method'] })}><option value="Straight Line">Evenly (straight line)</option><option value="Reducing Balance">Most at the start (reducing balance)</option></select></label>
            {form.method === 'Straight Line'
              ? <label className={label}>How many years will it last?<input type="number" min="1" max="100" step="1" className={input} value={form.years} onChange={(e) => set({ years: e.target.value })} /></label>
              : <label className={label}>Yearly rate (%)<input type="number" min="1" max="99" step="0.1" className={input} value={form.rate} onChange={(e) => set({ rate: e.target.value })} /></label>}
          </div>
          <fieldset className="space-y-1.5 text-xs text-slate-300">
            <legend className="mb-1 font-semibold">Where is its cost in your books now?</legend>
            {matches.slice(0, 5).map((m) => <label key={m.id} className="flex items-center gap-2"><input type="radio" name="from" checked={form.from === `ledger:${m.id}`} onChange={() => set({ from: `ledger:${m.id}` })} /> In costs: {m.memo || m.reference}, {gbp(m.amount)} on {ukDate(m.entryDate)}</label>)}
            {!matches.length && Number(form.cost) > 0 && <p className="text-slate-400">No cost of {gbp(Number(form.cost))} within 60 days of that date. If you paid from the business account, record the bill or bank line first, then add the asset.</p>}
            <label className="flex items-center gap-2"><input type="radio" name="from" checked={form.from === 'owner'} onChange={() => set({ from: 'owner' })} /> Nowhere: the owner bought it, or already had it, and has put it into the business</label>
            <label className="flex items-center gap-2"><input type="radio" name="from" checked={form.from === 'already'} onChange={() => set({ from: 'already' })} /> On the balance sheet already, from opening balances</label>
          </fieldset>
          {form.from === 'already' && <label className={`${label} max-w-xs`}>Depreciated so far, to the end of {monthName(to)} ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={form.soFar} onChange={(e) => set({ soFar: e.target.value })} /></label>}
          <div className="flex gap-2"><button type="submit" className={`${btn} bg-purple-600 text-white`}>Save</button><button type="button" onClick={() => setForm(null)} className={`${btn} border border-slate-600`}>Cancel</button></div>
        </form>
      )}

      {!here.length && !form && <p className="text-xs text-slate-400">Nothing listed yet.</p>}
      {here.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950 text-slate-400"><tr><th className="p-3">Asset</th><th className="p-3">Bought</th><th className="p-3 text-right">Cost</th><th className="p-3 text-right">Depreciated</th><th className="p-3 text-right">Worth now</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-slate-800">
              {here.map((a) => {
                const problem = assetProblem(a) ?? (a.onBalanceSheet ? null : 'Not on the balance sheet yet.');
                return (
                  <tr key={a.id}>
                    <th scope="row" className="p-3"><span className="block font-semibold">{a.name}</span><span className="block text-slate-400">{a.category} · {a.method === 'Straight Line' ? `${a.usefulLifeYears} ${a.usefulLifeYears === 1 ? 'year' : 'years'}` : `${a.yearlyRatePct || '?'}% a year`}{a.chargedTo ? ` · charged to ${monthName(a.chargedTo)}` : ''}</span>{problem && <span className="block text-amber-300">{problem}</span>}
                      {a.category === 'Vehicles' && a.onBalanceSheet && ukTax() && a.car === undefined && <span className="mt-1 block font-normal text-amber-300">Is it a car? Income Tax treats cars differently. {([['Yes', true], ['No', false]] as const).map(([t, car]) => <button key={t} aria-label={`${t}, ${a.name} ${car ? 'is' : 'isn’t'} a car`} onClick={() => run(async () => { await db.fixedAssets.update(a.id, { car } as Partial<FixedAsset>); return `${a.name} is down as ${car ? 'a car' : 'not a car'}.`; })} className="mr-2 underline">{t}</button>)}</span>}</th>
                    <td className="whitespace-nowrap p-3">{ukDate(a.purchaseDate)}</td>
                    <td className="p-3 text-right tabular-nums">{gbp(a.costBasis)}</td>
                    <td className="p-3 text-right tabular-nums">{gbp(a.accumulatedDepreciation)}</td>
                    <td className="p-3 text-right font-bold tabular-nums">{gbp(a.currentBookValue)}</td>
                    <td className="p-3 text-right">
                      {a.onBalanceSheet
                        ? <button onClick={() => { setMsg(null); setSelling({ id: a.id, on: today(), amount: '' }); }} className="text-slate-300 underline">Sold or scrapped</button>
                        : <button onClick={() => { setMsg(null); setForm({ id: a.id, name: a.name, category: a.category, purchaseDate: a.purchaseDate, cost: String(a.costBasis), end: String(a.salvageValue), method: a.method, years: String(a.usefulLifeYears), rate: String(a.yearlyRatePct ?? 25), soFar: String(a.accumulatedDepreciation), from: '', car: a.car === undefined ? '' : a.car ? 'yes' : 'no' }); }} className="text-amber-300 underline">Finish</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selling && (
        <form onSubmit={sell} className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/60 p-4">
          <h4 className="text-sm font-bold">{assets.find((a) => a.id === selling.id)?.name}: sold or scrapped</h4>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={label}>When<input type="date" max={today()} className={input} value={selling.on} onChange={(e) => setSelling({ ...selling, on: e.target.value })} /></label>
            <label className={label}>Sold for, before VAT ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={selling.amount} placeholder="0 if scrapped" onChange={(e) => setSelling({ ...selling, amount: e.target.value })} /></label>
          </div>
          <p className="text-xs text-slate-400">Record the money you got as usual too, with an invoice or its bank line, so the VAT is right. Biscuit CRM moves it out of your sales figure here.</p>
          <div className="flex gap-2"><button type="submit" className={`${btn} bg-purple-600 text-white`}>Take it off</button><button type="button" onClick={() => setSelling(null)} className={`${btn} border border-slate-600`}>Cancel</button></div>
        </form>
      )}
      {gone.length > 0 && <details className="text-xs text-slate-300"><summary className="cursor-pointer">Sold or scrapped ({gone.length})</summary><ul className="mt-2 space-y-1">{gone.map((a) => <li key={a.id}>{a.name}: {ukDate(a.soldOn!)}, {a.soldFor ? gbp(a.soldFor) : 'scrapped'}</li>)}</ul></details>}
    </section>
  );
}

export default needsBooks(FixedAssets, 'What the business owns, and what it’s worth now, is part of the books.');
