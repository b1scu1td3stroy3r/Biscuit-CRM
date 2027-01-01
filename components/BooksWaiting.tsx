'use client';

// Sales, payments and refunds that aren't in the books yet (booksWaiting.ts).
// Shows nothing if there aren't any, which is nearly always.

import { needsBooks } from './InMoney';
import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { booksWaiting, leaveOut, moveOntoInvoice, putInBooks, Waiting } from '../packages/storage/src/booksWaiting';
import { ukTax, home } from '../packages/storage/src/homeCurrency';
import { markPaidFromBank, MaybePaid, maybePaid, notThat } from '../packages/storage/src/paidFromBank';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { sayAccount, taxLabel } from '../packages/storage/src/vat';
import { onTeamSyncStatus } from '../packages/storage/src/sync/teamSync';

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`;

function BooksWaiting({ canAdd = true }: { canAdd?: boolean }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof booksWaiting>>>(null);
  const [open, setOpen] = useState(false), [old, setOld] = useState(false);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  // Team sync says whether the team shares its accounts, and when a run has finished.
  const [run, setRun] = useState('');
  useEffect(() => onTeamSyncStatus((s) => setRun(`${s.lastRunAt}|${!!s.ledger?.on}`)), []);
  useEffect(() => { const s = liveQuery(() => booksWaiting()).subscribe({ next: setFound, error: (e) => console.warn('Biscuit CRM: checking what isn’t in the books failed.', e) }); return () => s.unsubscribe(); }, [run]);
  const [paid, setPaid] = useState<MaybePaid[]>([]);
  useEffect(() => { const s = liveQuery(() => maybePaid()).subscribe({ next: setPaid, error: (e) => console.warn('Biscuit CRM: checking for invoices that may be paid failed.', e) }); return () => s.unsubscribe(); }, [run]);
  const list = found?.waiting ?? [], left = found?.left ?? [];
  if (!list.length && !left.length && !paid.length && !said) return null;

  // Everything starts ticked, except what may be in already. `skip` is what somebody's changed.
  const ticked = (w: Waiting) => skip.has(w.key) === !!w.like;
  const chosen = list.filter(ticked);
  const act = async (what: () => Promise<string>) => {
    setBusy(true); setSaid(null);
    try { setSaid({ ok: true, text: await what() }); setSkip(new Set()); } catch (e) { setSaid({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const vatDate = !ukTax() ? null : found?.basis === 'cash'
    ? <>Your VAT is on cash accounting, so <b>the day you were paid</b> decides which VAT return each one is in.</>
    : <>Your VAT goes by invoices, so <b>the invoice’s date</b> decides which VAT return a sale is in, not the day it was paid.</>;
  const table = (lines: Waiting['lines']) => <div className="mt-1 overflow-x-auto"><table className="w-full text-left tabular-nums"><thead className="text-slate-400"><tr><th className="py-1 pr-3">Debit</th><th className="py-1 pr-3">Credit</th><th className="py-1 pr-3">Tax rate</th><th className="py-1 text-right">Amount</th></tr></thead><tbody>{lines.map((l, i) => <tr key={i} className="border-t border-amber-500/20"><td className="py-1 pr-3">{sayAccount(l.debit)}</td><td className="py-1 pr-3">{sayAccount(l.credit)}</td><td className="py-1 pr-3">{l.vat ? taxLabel(l.vat) : '–'}</td><td className="py-1 text-right">{formatMoney(l.amount, home())}</td></tr>)}</tbody></table></div>;
  /** Shown once for each payment: on its sale if that's missing too. */
  const mover = (w: Waiting) => !!w.move && (w.kind === 'sale' || !list.some((x) => x.kind === 'sale' && x.move?.key === w.move!.key));
  const moveIt = (w: Waiting) => {
    const going = list.filter((x) => x.key === w.move!.sale || x.key === w.move!.key), vat = Math.round((going.reduce((t, x) => t + x.vat, 0) - w.move!.vat) * 100) / 100;
    return (
      <details className="ml-7 rounded-lg border border-amber-500/30 p-3 text-xs text-slate-300">
        <summary aria-label={`Same money: move it onto ${w.what}`} className="cursor-pointer font-semibold text-amber-300 underline">It’s the same money: put it right</summary>
        <p className="mt-2 font-semibold text-amber-100">Take out what was recorded from the bank, on {ukDate(w.like!.split('|').pop()!)}</p>
        {table(w.move!.out.map((l) => ({ ...l, debit: l.credit, credit: l.debit })))}
        {going.map((x) => <div key={x.key}><p className="mt-2 font-semibold text-amber-100">Put in {x.what}, on {ukDate(x.date)}</p>{table(x.lines)}</div>)}
        {ukTax() && <p className="mt-2">{vat ? `${formatMoney(Math.abs(vat), home())} ${vat > 0 ? 'more' : 'less'} VAT to pay in all.` : 'No change to your VAT in all.'} If any of these dates is in a VAT return you’ve sent, ask your accountant first.</p>}
        <button disabled={busy} onClick={() => act(async () => (await moveOntoInvoice(w.move!.key) ? 'Done. The money is on the invoice, and counts once.' : 'Somebody has already done that.'))} className="mt-2 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">Move it onto the invoice</button>
      </details>
    );
  };
  const whatGoesIn = (w: Waiting) => (
    <details className="ml-7 text-xs text-slate-300">
      <summary aria-label={`What goes in the books for ${w.what}`} className="cursor-pointer text-amber-300 underline">What goes in</summary>
      {w.lines.length ? table(w.lines)
        : <p className="mt-1">A bill to pay. It goes in the ledger once it’s paid.</p>}
      {ukTax() && w.lines.length > 0 && <p className="mt-1">{w.vat ? `${formatMoney(Math.abs(w.vat), home())} ${w.vat > 0 ? 'more' : 'less'} VAT to pay, in the return that covers ${ukDate(w.date)}.` : 'No change to your VAT.'}</p>}
    </details>
  );
  const row = (w: Waiting) => <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3"><span className="basis-full break-words sm:min-w-0 sm:flex-1 sm:basis-0">{w.what}</span><span className="text-slate-300">{ukDate(w.date)}</span><span className="text-right font-semibold tabular-nums sm:w-24">{formatMoney(w.amount, home())}</span></span>;
  return (
    <section aria-label="Not in the books yet" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      {paid.length > 0 && <div className="space-y-2">
        <p><b>{paid.length === 1 ? 'An invoice may have been paid already.' : `${paid.length} invoices may have been paid already.`}</b> The same amount came into the bank and was recorded as a sale, so it could be counted twice.</p>
        <ul className="space-y-2">{paid.map((p) => <li key={p.key} className="rounded-lg border border-amber-500/30 p-3 text-xs text-slate-300">
          <p><b className="text-amber-100">{p.number}, {p.customer}</b>, {formatMoney(p.amount, home())} owed since {ukDate(p.issued)}. The bank had {formatMoney(p.amount, home())} on {ukDate(p.date)}: {p.says || 'no reference'}.</p>
          {canAdd ? <div className="mt-2 flex flex-wrap gap-2">
            <button disabled={busy} aria-label={`Same money: mark ${p.number} as paid`} onClick={() => act(async () => { await markPaidFromBank(p.key); return `${p.number} is marked as paid on ${ukDate(p.date)}, and the money counts once.`; })} className="rounded-lg bg-amber-400 px-3 py-2 font-bold text-slate-950 disabled:opacity-50">It’s the same money</button>
            <button disabled={busy} aria-label={`Different money from ${p.number}`} onClick={() => act(async () => { await notThat(p.key); return 'Left as it was.'; })} className="rounded-lg border border-amber-400/50 px-3 py-2 font-bold disabled:opacity-50">It’s different money</button>
          </div> : <p className="mt-1">A Finance manager, or a managing director, can put it right.</p>}
        </li>)}</ul>
        {canAdd && <p className="text-xs">“The same money” takes the sale back out on that day and marks the invoice as paid.{ukTax() && ' If that day is in a VAT return you’ve sent, ask your accountant first.'}</p>}
      </div>}
      {list.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
        <p><b>{things(list.length)} {list.length === 1 ? 'isn’t' : 'aren’t'} in the books yet.</b> Your reports and tax don’t count {list.length === 1 ? 'it' : 'them'}.</p>
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="font-semibold text-amber-300 underline">{open ? 'Close' : 'See what'}</button>
      </div>}
      {open && list.length > 0 && <>
        <ul className="max-h-[32rem] space-y-1 overflow-y-auto">
          {list.map((w) => <li key={w.key}><label className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-amber-500/10">
            {canAdd && <input type="checkbox" className="mt-0.5" checked={ticked(w)} onChange={() => setSkip((s) => { const n = new Set(s); if (!n.delete(w.key)) n.add(w.key); return n; })} />}{row(w)}</label>
            {w.like && <p className="ml-7 px-2 text-xs text-rose-300"><b>Is this already in?</b> {w.kind === 'sale' ? 'The same amount as its payment' : 'The same amount'} went into the bank on {ukDate(w.like.split('|').pop()!)}{w.asSale ? ', recorded as a sale' : ''}: {w.like.slice(0, w.like.lastIndexOf('|')) || 'no reference'}. {w.asSale ? <>If it’s the same money, adding this would count it twice. {w.move && canAdd ? (mover(w) ? 'Put it right below instead.' : 'Put it right under its sale instead.') : 'Leave it unticked, and ask your accountant to move that money from sales onto the invoice first.'}{canAdd && ' If it’s different money, tick this.'}</>
              : canAdd ? <>If it’s different money, tick this. If it’s the same, <button disabled={busy} aria-label={`Leave out ${w.what}`} onClick={() => act(async () => { await leaveOut([w.key]); return 'Left out. You can bring it back below.'; })} className="font-semibold underline">leave it out</button>.</> : 'It may be this payment.'}</p>}
            {canAdd && mover(w) && moveIt(w)}
            {whatGoesIn(w)}</li>)}
        </ul>
        <p className="text-xs">Each counts from the date shown. <b>Check the dates against any {ukTax() ? 'VAT return' : 'tax return'} you’ve already sent,</b> because Biscuit CRM doesn’t know which those are. {vatDate} If one falls inside a return you’ve sent, untick it and leave it here for your accountant. {ukTax() && 'They’ll correct it on your next return, or tell HMRC if it’s a large amount.'}</p>
        {canAdd ? <div className="flex flex-wrap gap-2">
          <button disabled={busy || !chosen.length} onClick={() => act(async () => { const n = await putInBooks(chosen.map((w) => w.key)); return n ? `${things(n)} put in the books.` : 'Those were already in the books.'; })} className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">{chosen.length ? `Put ${things(chosen.length)} in the books` : 'Put in the books'}</button>
          <button disabled={busy || !chosen.length} onClick={() => act(async () => { await leaveOut(chosen.map((w) => w.key)); return `${things(chosen.length)} left out. You can bring ${chosen.length === 1 ? 'it' : 'them'} back below.`; })} className="rounded-lg border border-amber-400/50 px-3 py-2 text-xs font-bold disabled:opacity-50">Leave {chosen.length === 1 ? 'it' : 'them'} out</button>
        </div> : <p className="text-xs">A Finance manager, or a managing director, can put them in.</p>}
      </>}
      {said && <p role={said.ok ? 'status' : 'alert'} className={said.ok ? 'text-emerald-300' : 'text-rose-300'}>{said.text}</p>}
      {left.length > 0 && (list.length === 0 || open) && <div className="text-xs">
        <button aria-expanded={old} onClick={() => setOld(!old)} className="underline">{old ? 'Hide' : 'Show'} what’s been left out ({left.length})</button>
        {old && <ul className="mt-2 space-y-1">{left.map((w) => <li key={w.key} className="flex items-start gap-3 px-2">{row(w)}{canAdd && <button disabled={busy} onClick={() => act(async () => { await leaveOut([w.key], false); return 'Brought back.'; })} className="shrink-0 font-semibold text-amber-300 underline">Bring back</button>}</li>)}</ul>}
      </div>}
    </section>
  );
}

export default needsBooks(BooksWaiting, null);
