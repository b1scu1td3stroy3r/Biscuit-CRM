'use client';

// The checks to do at the end of a month (monthEnd.ts), and Biscuit's figures beside
// another system's, for a business running both until it's sure.

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { downloadCsv } from '../packages/storage/src/csv';
import { booksInPounds, home } from '../packages/storage/src/homeCurrency';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { Control, loadMonthEnd, MonthEnd, monthEndCsv } from '../packages/storage/src/monthEnd';

const money = (n: number) => formatMoney(n, home());
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50';
const pence = (n: number) => Math.round(n * 100);
const typed = (s: string | undefined) => { const n = Number((s ?? '').replace(/[£$€,\s]/g, '')); return s?.trim() && Number.isFinite(n) ? n : undefined; };

/** Last month, start to end. */
function lastMonth(): [string, string] {
  const now = new Date(), iso = (d: Date) => d.toISOString().slice(0, 10);
  return [iso(new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))), iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0)))];
}

const Row = ({ what, amount, strong }: { what: React.ReactNode; amount: number; strong?: boolean }) => (
  <div className={`flex justify-between gap-4 ${strong ? 'font-bold' : 'text-slate-300'}`}><dt>{what}</dt><dd className="tabular-nums">{money(amount)}</dd></div>
);
const Tick = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <span className="flex items-start gap-2">{ok ? <CheckCircle2 aria-label="Fine" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <AlertTriangle aria-label="Look at this" className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />}<span className="min-w-0">{children}</span></span>
);

function ControlCard({ title, by, c }: { title: string; by: string; c: Control }) {
  return (
    <section aria-label={title} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm">
      <h4 className="font-bold"><Tick ok={!c.difference}>{title}: {c.difference ? `${money(Math.abs(c.difference))} unexplained` : 'agrees'}</Tick></h4>
      <dl className="space-y-1"><Row what={by} amount={c.records} />{c.explained.map((r) => <Row key={r.what} what={r.what} amount={r.amount} />)}<Row what="In the ledger" amount={c.ledger} strong /></dl>
      {c.difference !== 0 && c.look.length > 0 && <div><p className="text-xs font-semibold text-amber-200">Look here first</p><ul className="mt-1 space-y-1 text-xs">{c.look.map((r) => <li key={r.what} className="flex justify-between gap-4"><span className="min-w-0 break-words">{r.what}</span><span className="tabular-nums">{money(r.amount)}</span></li>)}</ul></div>}
    </section>
  );
}

export default function MonthEndCheck() {
  const [[from, to], setDates] = useState(lastMonth);
  const [m, setM] = useState<MonthEnd | null>(null);
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const [statement, setStatement] = useState(''), [theirs, setTheirs] = useState<Record<string, string>>({});
  const ok = !!from && !!to && from <= to, says = typed(statement), out = says === undefined || !m ? 0 : (pence(says) - pence(m.bank.statement)) / 100;
  const run = async () => {
    setBusy(true); setNote('');
    try { const r = await loadMonthEnd(from, to); setM(r); if (!r) setNote('Your team doesn’t share its accounts, so this computer only has some of them. Do this on the computer the books are kept on, or share the accounts in Team sync.'); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const change = (a: string, b: string) => { setDates([a, b]); setM(null); };
  const save = async () => {
    const { company } = await loadInvoiceSettings();
    downloadCsv(monthEndCsv(m!, company.name, Object.fromEntries(Object.entries(theirs).map(([k, v]) => [k, typed(v)])), says), `month-end-${m!.to}.csv`);
  };
  const wrong = m ? m.findings.filter((f) => !f.ok).length + (m.debtors.difference ? 1 : 0) + (m.creditors.difference ? 1 : 0) + (out ? 1 : 0) : 0;
  return (
    <section aria-label="Month-end check" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-slate-100">
      <div className="space-y-1">
        <h3 className="text-base font-bold">Month-end check</h3>
        <p className="max-w-3xl text-xs text-slate-400">Checks that your invoices, bills and bank agree with the ledger, and finds entries that can’t be right. It changes nothing. It can’t tell if something was never recorded at all, so compare it with your bank statement too.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-slate-300"><span className="block">From</span><input type="date" className={input} value={from} onChange={(e) => change(e.target.value, to)} /></label>
        <label className="space-y-1 text-xs text-slate-300"><span className="block">To</span><input type="date" className={input} value={to} onChange={(e) => change(from, e.target.value)} /></label>
        <button type="button" disabled={!ok || busy} onClick={run} className={`${btn} bg-amber-500 text-slate-950`}>{busy ? 'Checking…' : 'Check these dates'}</button>
        {m && <button type="button" onClick={save} className={`${btn} border border-slate-600`}><Download className="h-3.5 w-3.5" /> Save the check</button>}
      </div>
      {!ok && <p role="alert" className="text-xs text-rose-300">The start needs to be before the end.</p>}
      {note && <p role="alert" className="text-xs text-amber-200">{note}</p>}
      {m && <>
        <p role="status" className="text-sm font-semibold">{wrong ? `${wrong} ${wrong === 1 ? 'thing' : 'things'} to look at` : 'Everything agrees'}, up to {ukDate(m.to)}.</p>
        <div className="grid gap-4 lg:grid-cols-3">
          <ControlCard title="Customers" by="Owed on your invoices" c={m.debtors} />
          <ControlCard title="Suppliers" by="Owed on your bills" c={m.creditors} />
          <section aria-label="Bank" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm">
            <h4 className="font-bold">{says === undefined ? 'Bank' : <Tick ok={!out}>Bank: {out ? `${money(Math.abs(out))} ${out > 0 ? 'more' : 'less'} on the statement` : 'agrees'}</Tick>}</h4>
            <dl className="space-y-1"><Row what="In the ledger" amount={m.bank.ledger} /><Row what={`Not ticked off yet (${m.bank.unticked})`} amount={(pence(m.bank.statement) - pence(m.bank.ledger)) / 100} /><Row what="So your statement should say" amount={m.bank.statement} strong /></dl>
            <label className="block space-y-1 text-xs text-slate-300"><span className="block">What does it say on {ukDate(m.to)}?</span><input inputMode="decimal" className={`${input} w-full`} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="0.00" /></label>
            {out !== 0 && <p className="text-xs text-amber-200">Look for a payment that isn’t in Biscuit, one that’s in twice, or a starting balance that was never put in.</p>}
          </section>
        </div>
        <ul aria-label="Checks" className="space-y-2 text-sm">{m.findings.map((f) => <li key={f.what}><Tick ok={f.ok}>{f.what}{f.detail?.length ? <ul className="mt-1 space-y-0.5 text-xs text-slate-300">{f.detail.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}</Tick></li>)}</ul>
        <details className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
          <summary className="cursor-pointer text-sm font-bold">Still using another system? Compare its figures</summary>
          <p className="mt-2 text-xs text-slate-400">Type what it says for the same dates. {booksInPounds() ? 'Use the same VAT scheme in both, or sales and VAT will differ for good reason.' : ''}</p>
          <div className="mt-3 overflow-x-auto"><table className="stack-on-phone w-full text-left text-sm tabular-nums"><thead className="text-xs text-slate-400"><tr><th className="py-1.5 pr-3">Figure</th><th className="px-3 text-right">Biscuit</th><th className="px-3 text-right">The other system</th><th className="pl-3 text-right">Difference</th></tr></thead>
            <tbody className="divide-y divide-slate-800">{m.figures.filter((f) => booksInPounds() || !f.key.startsWith('box')).map((f) => { const t = typed(theirs[f.key]), d = t === undefined ? undefined : (pence(f.value) - pence(t)) / 100; return (
              <tr key={f.key}><td className="py-2 pr-3">{f.label}</td><td data-label="Biscuit" className="px-3 text-right">{money(f.value)}</td><td data-label="The other system" className="px-3 py-1.5 text-right"><input inputMode="decimal" aria-label={`${f.label} in the other system`} className={`${input} w-32 text-right`} value={theirs[f.key] ?? ''} onChange={(e) => setTheirs({ ...theirs, [f.key]: e.target.value })} /></td><td data-label="Difference" className={`pl-3 text-right font-semibold ${d ? 'text-amber-200' : 'text-emerald-300'}`}>{d === undefined ? '' : d ? money(d) : 'Same'}</td></tr>); })}</tbody></table></div>
        </details>
      </>}
    </section>
  );
}
