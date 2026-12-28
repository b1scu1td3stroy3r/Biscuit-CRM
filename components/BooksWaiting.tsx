'use client';

// Sales, payments and refunds that aren't in the books yet (booksWaiting.ts).
// Shows nothing if there aren't any, which is nearly always.

import { needsBooks } from './InMoney';
import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { booksWaiting, leaveOut, putInBooks, Waiting } from '../packages/storage/src/booksWaiting';
import { booksInPounds, home } from '../packages/storage/src/homeCurrency';
import { formatMoney, ukDate } from '../packages/storage/src/invoicing';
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
  useEffect(() => { const s = liveQuery(() => booksWaiting()).subscribe({ next: setFound, error: (e) => console.warn('Biscuit: checking what isn’t in the books failed.', e) }); return () => s.unsubscribe(); }, [run]);
  const list = found?.waiting ?? [], left = found?.left ?? [];
  if (!list.length && !left.length && !said) return null;

  const chosen = list.filter((w) => !skip.has(w.key));
  const act = async (what: () => Promise<string>) => {
    setBusy(true); setSaid(null);
    try { setSaid({ ok: true, text: await what() }); setSkip(new Set()); } catch (e) { setSaid({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const row = (w: Waiting) => <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3"><span className="basis-full break-words sm:min-w-0 sm:flex-1 sm:basis-0">{w.what}</span><span className="text-slate-300">{ukDate(w.date)}</span><span className="text-right font-semibold tabular-nums sm:w-24">{formatMoney(w.amount, home())}</span></span>;
  return (
    <section aria-label="Not in the books yet" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
      {list.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
        <p><b>{things(list.length)} {list.length === 1 ? 'isn’t' : 'aren’t'} in the books yet.</b> Your reports and tax don’t count {list.length === 1 ? 'it' : 'them'}.</p>
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="font-semibold text-amber-300 underline">{open ? 'Close' : 'See what'}</button>
      </div>}
      {open && list.length > 0 && <>
        <ul className="max-h-80 space-y-1 overflow-y-auto">
          {list.map((w) => <li key={w.key}><label className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-amber-500/10">
            {canAdd && <input type="checkbox" className="mt-0.5" checked={!skip.has(w.key)} onChange={() => setSkip((s) => { const n = new Set(s); if (!n.delete(w.key)) n.add(w.key); return n; })} />}{row(w)}</label></li>)}
        </ul>
        <p className="text-xs">Each counts from the date shown. <b>Check the dates against any {booksInPounds() ? 'VAT return' : 'tax return'} you’ve already sent,</b> because Biscuit doesn’t know which those are. If one falls inside a return you’ve sent, ask your accountant first.</p>
        {canAdd ? <div className="flex flex-wrap gap-2">
          <button disabled={busy || !chosen.length} onClick={() => act(async () => { const n = await putInBooks(chosen.map((w) => w.key)); return n ? `${things(n)} put in the books.` : 'Those were already in the books.'; })} className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">Put {things(chosen.length)} in the books</button>
          <button disabled={busy || !chosen.length} onClick={() => act(async () => { await leaveOut(chosen.map((w) => w.key)); return `${things(chosen.length)} left out. You can bring ${chosen.length === 1 ? 'it' : 'them'} back below.`; })} className="rounded-lg border border-amber-400/50 px-3 py-2 text-xs font-bold disabled:opacity-50">Leave {chosen.length === 1 ? 'it' : 'them'} out</button>
        </div> : <p className="text-xs">Someone in Finance, or a director, can put them in.</p>}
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
