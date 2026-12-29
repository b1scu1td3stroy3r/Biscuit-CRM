'use client';

// A business's own tax rates, outside the UK, and what was charged and paid at
// each. Biscuit does the sums and nothing else: packages/storage/src/taxRates.ts.

import { needsBooks } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, X } from 'lucide-react';
import { country, dayHere, here, locale, taxWord } from '../packages/storage/src/country';
import { downloadCsv } from '../packages/storage/src/csv';
import { db, JournalEntry } from '../packages/storage/src/db';
import { home } from '../packages/storage/src/homeCurrency';
import { ukDate } from '../packages/storage/src/invoicing';
import { liveEntries } from '../packages/storage/src/postings';
import { MAX_PARTS, OwnCode, ownTax, taxRates, rateProblem } from '../packages/storage/src/taxRates';
import { addRate, rateName, RATES_EVENT, setUsualRate, stopRate, usesOf } from '../packages/storage/src/taxRateStore';
import { taxReport, taxReportRows } from '../packages/storage/src/taxReport';

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';
const label = 'block space-y-1 text-xs text-slate-300';
const main = 'rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50';
const quiet = 'rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const money = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const many = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

type Draft = { name: string; parts: { name: string; pct: string; back: boolean }[] };
/** Claiming back starts empty: forgetting to tick it costs a correction, and ticking it by mistake claims money that isn't theirs. */
const blank = (): Draft => ({ name: '', parts: [{ name: country() === 'US' ? 'Sales tax' : taxWord() === 'tax' ? '' : taxWord(), pct: '', back: false }] });

function AddRate({ onDone }: { onDone: () => void }) {
  const [d, setD] = useState(blank), [usual, setUsual] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const part = (i: number, p: Partial<Draft['parts'][number]>) => setD({ ...d, parts: d.parts.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const parts = d.parts.map((p) => ({ name: p.name, pct: p.pct.trim() === '' ? NaN : Number(p.pct), back: p.back }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = rateProblem(d.name, parts);
    if (problem) return setError(problem);
    setBusy(true); setError('');
    try { await addRate(d.name, parts, usual); setD(blank()); setUsual(false); onDone(); } catch (x) { setError(x instanceof Error ? x.message : 'That didn’t save. Try again.'); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className={card} aria-label="Add a rate">
      <h3 className="font-bold">Add a rate</h3>
      <label className={label}>What to call it<input className={input} maxLength={40} value={d.name} placeholder="Such as Standard, or the place it’s for" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
      {d.parts.map((p, i) => (
        <fieldset key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
          <legend className="sr-only">Tax {i + 1}</legend>
          <label className={label}>Tax, as it shows on invoices<input className={input} maxLength={20} value={p.name} onChange={(e) => part(i, { name: e.target.value })} /></label>
          <label className={label}>%<input className={input} type="number" min="0" max="100" step="any" inputMode="decimal" value={p.pct} onChange={(e) => part(i, { pct: e.target.value })} /></label>
          {d.parts.length > 1 ? <button type="button" aria-label={`Remove ${p.name || `tax ${i + 1}`}`} className={quiet} onClick={() => setD({ ...d, parts: d.parts.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button> : <span />}
          <label className="col-span-3 flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={p.back} onChange={(e) => part(i, { back: e.target.checked })} /> We can claim this back on what we buy</label>
        </fieldset>
      ))}
      {d.parts.length < MAX_PARTS && <button type="button" className={quiet} onClick={() => setD({ ...d, parts: [...d.parts, { name: '', pct: '', back: false }] })}><Plus className="mr-1 inline h-3.5 w-3.5" />Another tax on the same sale</button>}
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={usual || !taxRates().usual} disabled={!taxRates().usual} onChange={(e) => setUsual(e.target.checked)} /> Start new sales on this one</label>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <button className={main} disabled={busy}>Add it</button>
    </form>
  );
}

function StopRate({ code, onDone, onCancel }: { code: OwnCode; onDone: () => void; onCancel: () => void }) {
  const others = taxRates().list.filter((r) => !r.off && r.code !== code), [instead, setInstead] = useState<OwnCode | 'exempt' | ''>(''), [uses, setUses] = useState<Awaited<ReturnType<typeof usesOf>> | null>(null), [error, setError] = useState('');
  useEffect(() => { usesOf(code).then(setUses, () => {}); }, [code]);
  const used = uses ? [uses.stock && many(uses.stock, 'stock item'), uses.customers && many(uses.customers, 'customer'), uses.repeats && many(uses.repeats, 'repeat invoice')].filter(Boolean).join(', ') : '';
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
      <p>Invoices and quotes you’ve already made keep {rateName(code)}. {used ? `${used} will move to the one you choose.` : 'Nothing else is using it.'} To change a rate, add the new one first.</p>
      <label className={label}>Use this instead<select className={input} value={instead} onChange={(e) => setInstead(e.target.value as OwnCode)}><option value="">Choose…</option>{others.map((r) => <option key={r.code} value={r.code}>{rateName(r.code)}</option>)}<option value="exempt">No tax</option></select></label>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <div className="flex gap-2"><button type="button" disabled={!instead} className={main} onClick={() => stopRate(code, instead as OwnCode).then(onDone, (x) => setError(x instanceof Error ? x.message : 'That didn’t work. Try again.'))}>Stop using it</button><button type="button" className={quiet} onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

const quarter = (today: string) => { const m = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1; return `${today.slice(0, 5)}${String(m).padStart(2, '0')}-01`; };

function Report() {
  const [ledger, setLedger] = useState<JournalEntry[] | null>(null), [from, setFrom] = useState(() => quarter(dayHere())), [to, setTo] = useState(dayHere);
  useEffect(() => { const s = liveQuery(() => db.journalEntries.toArray()).subscribe({ next: (all) => setLedger(liveEntries(all)), error: () => setLedger([]) }); return () => s.unsubscribe(); }, []);
  const r = useMemo(() => ledger && taxReport(ledger, from, to), [ledger, from, to]);
  if (!r) return <p className="text-sm text-slate-400">Adding it up…</p>;
  return (
    <section className={card} aria-label="Tax charged and paid">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="font-bold">What you’ve charged and paid</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className={label}>From<input type="date" className={input} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className={label}>To<input type="date" className={input} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
          <button type="button" disabled={!r.rows.length} className={quiet} onClick={() => downloadCsv(taxReportRows(r), `Tax_${from}_to_${to}.csv`)}>Download</button>
        </div>
      </div>
      {from > to ? <p role="alert" className="text-xs text-amber-200">The first day is after the last.</p> : !r.rows.length ? <p className="text-sm text-slate-400">No sales or costs in the books from {ukDate(from)} to {ukDate(to)}.</p> : (
        <>
          <ul className="grid gap-2 sm:grid-cols-3">{r.taxes.map((t) => <li key={t.tax} className="rounded-xl border border-slate-800 p-3 text-sm"><b>{t.tax}</b><span className="block text-xs text-slate-300">Charged {money(t.charged)}</span>{t.back !== 0 && <span className="block text-xs text-slate-300">To claim back {money(t.back)}</span>}{t.back !== 0 && <span className="block text-xs font-bold">{t.charged >= t.back ? 'Left to pay' : 'Left to get back'} {money(Math.abs(Math.round((t.charged - t.back) * 100) / 100))}</span>}</li>)}</ul>
          <div className="overflow-x-auto"><table className="w-full text-left text-xs">
            <thead className="text-slate-400"><tr><th className="py-2 pr-3">Rate</th><th className="py-2 pr-3 text-right">Sales before tax</th><th className="py-2 pr-3">Tax</th><th className="py-2 pr-3 text-right">Charged</th><th className="py-2 text-right">To claim back</th></tr></thead>
            <tbody className="divide-y divide-slate-800">{r.rows.map((x) => <tr key={x.code} className="align-top"><td className="py-2 pr-3">{x.label}</td><td className="py-2 pr-3 text-right tabular-nums">{money(x.sales)}</td><td className="py-2 pr-3">{x.parts.map((p) => <span key={p.tax} className="block">{p.tax} {p.pct}%</span>)}</td><td className="py-2 pr-3 text-right tabular-nums">{x.parts.map((p) => <span key={p.tax} className="block">{money(p.charged)}</span>)}</td><td className="py-2 text-right tabular-nums">{x.parts.map((p) => <span key={p.tax} className="block">{p.back ? money(p.back) : '–'}</span>)}</td></tr>)}</tbody>
          </table></div>
        </>
      )}
      {(r.unknown > 0 || r.undated > 0) && <p role="alert" className="text-xs text-amber-200">{[r.unknown > 0 && `${many(r.unknown, 'sale or cost')} in the books ${r.unknown === 1 ? 'has' : 'have'} no rate on ${r.unknown === 1 ? 'it' : 'them'}`, r.undated > 0 && `${many(r.undated, 'entry')} ${r.undated === 1 ? 'has' : 'have'} a date Biscuit CRM can’t read`].filter(Boolean).join(', and ').replace(/entrys/, 'entries').replace(/sale or costs/, 'sales or costs')}, so {r.unknown + r.undated === 1 ? 'it isn’t' : 'they aren’t'} counted here.</p>}
      <p className="text-xs text-slate-400">Sales count on the invoice’s date, not when they’re paid. This is a total to work from, not a tax return: check it with your accountant before you file anything.</p>
    </section>
  );
}

const TaxCharged = needsBooks(Report, 'What you’ve charged and paid comes from the books.');

export default function TaxRates({ onChanged }: { onChanged?: () => void }) {
  const [, again] = useState(0), [stopping, setStopping] = useState<OwnCode | null>(null), [error, setError] = useState('');
  useEffect(() => { const f = () => again((n) => n + 1); window.addEventListener(RATES_EVENT, f); return () => window.removeEventListener(RATES_EVENT, f); }, []);
  const { list, usual } = taxRates(), live = list.filter((r) => !r.off), old = list.filter((r) => r.off);
  const done = () => { setStopping(null); again((n) => n + 1); onChanged?.(); };
  return (
    <div className="max-w-4xl space-y-4">
      <div><h2 className="text-lg font-bold">Tax rates</h2><p className="text-sm text-slate-300">Type in the rates you charge{country() !== 'XX' && ` in ${here().name}`}. Biscuit CRM does the sums. It doesn’t know what you should charge, on what, or when to register, so check with your tax office or an accountant.</p></div>
      <section className={card} aria-label="Your rates">
        <h3 className="font-bold">Your rates</h3>
        {!live.length && <p className="text-sm text-slate-400">None yet, so nothing you sell has tax added.</p>}
        <ul className="divide-y divide-slate-800">{live.map(({ code }) => { const t = ownTax(code)!; return (
          <li key={code} className="py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b>{t.name}</b> {t.rate}%{usual === code && <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-xs text-emerald-200">Usual</span>}<span className="block text-xs text-slate-400">{t.parts.map((p) => `${p.name} ${p.pct}%${p.back ? ', which you can claim back' : ''}`).join('; ')}</span></span>
              <span className="flex gap-2">{usual !== code && <button type="button" className={quiet} onClick={() => setUsualRate(code).then(done, (x) => setError(String(x?.message ?? x)))}>Make it the usual one</button>}<button type="button" className={quiet} aria-label={`Stop using ${t.name}`} onClick={() => setStopping(code)}>Stop using</button></span>
            </div>
            {stopping === code && <StopRate code={code} onDone={done} onCancel={() => setStopping(null)} />}
          </li>); })}</ul>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        {live.length > 0 && <p className="text-xs text-slate-400">A sale can also have no tax: choose “No tax” on its line. To charge a customer something other than the usual rate every time, set it on their details, beside their billing address.</p>}
        {old.length > 0 && <details className="text-xs text-slate-400"><summary className="cursor-pointer">Not used now ({old.length})</summary><ul className="mt-1 space-y-0.5">{old.map((r) => <li key={r.code}>{rateName(r.code)}</li>)}</ul></details>}
      </section>
      <AddRate onDone={done} />
      <TaxCharged />
    </div>
  );
}
