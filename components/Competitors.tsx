'use client';

// Competitors on screen: who you're up against on a customer's panel, why a
// quote was turned down, the won-and-lost report in Quotes, and the notes in
// Business set-up. Rules in competitors.ts and winLoss.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Swords, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { loadStructure } from '../packages/storage/src/approvals';
import { cleanNames, Competitor, known, LOST_WHY, LostWhy, MAX_COMPETITORS, nameKey, namesInUse, tidyName } from '../packages/storage/src/competitors';
import { setLostWhy, setRivals } from '../packages/storage/src/competitorStore';
import { isOpenLead } from '../packages/storage/src/leadScore';
import { Quote } from '../packages/storage/src/quoting';
import { ENOUGH_ANSWERS, outOf, wonAndLost } from '../packages/storage/src/winLoss';
import { home } from '../packages/storage/src/homeCurrency';

const field = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Book { list: Competitor[]; contacts: Contact[]; quotes: Quote[] }
function useBook(on = true): Book | null {
  const [book, setBook] = useState<Book | null>(null);
  useEffect(() => {
    if (!on) return;
    const sub = liveQuery(async () => {
      const [s, contacts, quotes] = await Promise.all([loadStructure(), db.contacts.toArray(), db.quotes.toArray()]);
      return { list: s.competitors ?? [], contacts, quotes };
    }).subscribe({ next: setBook, error: () => {} });
    return () => sub.unsubscribe();
  }, [on]);
  return book;
}
const Names = ({ id, book }: { id: string; book: Book }) => <datalist id={id}>{namesInUse(book.list, book.contacts, book.quotes).map((n) => <option key={n} value={n} />)}</datalist>;

/** On a customer's panel, while there's a sale to be won. */
export function CustomerRivals({ contact: opened, onChanged }: { contact: Contact; onChanged: () => void }) {
  const book = useBook();
  const [text, setText] = useState('');
  const [said, setSaid] = useState('');
  useEffect(() => { setText(''); setSaid(''); }, [opened.id]);
  if (!book) return null;
  // The latest copy: the panel keeps the one it was opened with.
  const contact = book.contacts.find((c) => c.id === opened.id) ?? opened;
  const names = cleanNames(contact.rivals);
  if (!names.length && !isOpenLead(contact) && !book.quotes.some((q) => q.contactId === contact.id && q.status === 'sent')) return null;
  const save = async (next: string[]) => {
    setSaid('');
    try { await setRivals(contact.id!, next); setText(''); onChanged(); } catch (e) { setSaid(why(e)); }
  };
  return (
    <section aria-label="Competitors">
      <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">Up against</h3>
      {names.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {names.map((n) => { const own = known(n, book.list); return (
            <li key={n} className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-200">
              <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words font-semibold">{own ? tidyName(own.name) : n}</span>
                <button aria-label={`Take off ${n}`} onClick={() => save(names.filter((x) => x !== n))} className="text-slate-500 hover:text-rose-300"><X className="w-3.5 h-3.5" /></button></div>
              {own?.notes.trim() && <p className="mt-1 whitespace-pre-line break-words text-slate-400">{own.notes.trim()}</p>}
            </li>
          ); })}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (tidyName(text)) save([...names, text]); }}>
        <input aria-label="Competitor" list="biscuit-rivals" maxLength={80} placeholder="Who else are they talking to?" value={text} onChange={(e) => setText(e.target.value)} className={`${field} min-w-0 flex-1`} />
        <Names id="biscuit-rivals" book={book} />
        <button disabled={!tidyName(text)} className={`${btn} border border-slate-700 text-slate-200`}>Add</button>
      </form>
      {said && <p role="alert" className="mt-1 text-[11px] text-rose-300">{said}</p>}
    </section>
  );
}

/** Under a quote they turned down. It can be filled in later. */
export function LostReason({ quote, onSaved }: { quote: Quote; onSaved: (text: string) => void }) {
  const book = useBook();
  const [reason, setReason] = useState<LostWhy | ''>(quote.lostWhy ?? '');
  const [to, setTo] = useState(quote.lostTo ?? '');
  const [said, setSaid] = useState('');
  useEffect(() => { setReason(quote.lostWhy ?? ''); setTo(quote.lostTo ?? ''); setSaid(''); }, [quote.id, quote.lostWhy, quote.lostTo]);
  if (quote.status !== 'declined' || !book) return null;
  const asks = reason === 'competitor' || reason === 'price';
  const same = reason === (quote.lostWhy ?? '') && (!asks || tidyName(to) === (quote.lostTo ?? ''));
  return (
    <form className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3" onSubmit={async (e) => {
      e.preventDefault();
      if (!reason) return;
      try { await setLostWhy(quote.id, reason, to); onSaved('Saved. It counts in Won and lost.'); } catch (x) { setSaid(why(x)); }
    }}>
      <label className="text-[11px] text-slate-400">Why did they say no?
        <select value={reason} onChange={(e) => setReason(e.target.value as LostWhy)} className={`${field} mt-1 block`}>
          <option value="" disabled>Choose…</option>
          {(Object.keys(LOST_WHY) as LostWhy[]).map((k) => <option key={k} value={k}>{LOST_WHY[k]}</option>)}
        </select></label>
      {asks && <label className="text-[11px] text-slate-400">Who did they choose? (if you know)
        <input list="biscuit-lost-to" maxLength={80} value={to} onChange={(e) => setTo(e.target.value)} className={`${field} mt-1 block`} /><Names id="biscuit-lost-to" book={book} /></label>}
      <button disabled={!reason || same} className={`${btn} bg-amber-500 text-slate-950`}>Save</button>
      {said && <p role="alert" className="w-full text-[11px] text-rose-300">{said}</p>}
    </form>
  );
}

/** Quotes → Won and lost. */
export function WonAndLostPanel() {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(true);
  const book = useBook(open);
  const w = useMemo(() => {
    if (!book) return null;
    const today = new Date().toISOString().slice(0, 10);
    return wonAndLost(book.quotes, book.contacts, book.list, today, year ? new Date(Date.parse(today) - 365 * 86_400_000).toISOString().slice(0, 10) : '');
  }, [book, year]);
  return (
    <section aria-label="Won and lost" className="rounded-2xl border border-slate-800 bg-slate-900/60">
      <h3><button aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 p-4 text-left text-sm font-bold text-slate-100"><Swords className="h-4 w-4 text-amber-400" /> Won and lost <span className="ml-auto text-xs font-normal text-slate-400">{open ? 'Hide' : 'Show'}</span></button></h3>
      {open && !w && <p className="px-4 pb-4 text-xs text-slate-400">Adding it up…</p>}
      {open && w && (
        <div className="space-y-4 px-4 pb-4 text-xs text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-slate-400">Quotes answered <select value={year ? 'year' : 'all'} onChange={(e) => setYear(e.target.value === 'year')} className={field}><option value="year">in the last year</option><option value="all">at any time</option></select></label>
            <p><strong className="text-white">Won {outOf(w.won, w.lost).toLowerCase()}</strong>{w.won + w.lost > 0 && <>: {gbp(w.wonValue)} won and {gbp(w.lostValue)} lost, before VAT.</>}</p>
          </div>
          {w.why.length > 0 && (
            <div><h4 className="mb-1 font-semibold text-slate-100">Why quotes were lost</h4>
              <ul className="space-y-1">{w.why.map((x) => <li key={x.why ?? 'none'} className="flex max-w-md justify-between gap-3"><span className={x.why ? '' : 'text-slate-400'}>{x.why ? LOST_WHY[x.why] : 'No reason recorded'}</span><span className="tabular-nums">{x.count} · {gbp(x.value)}</span></li>)}</ul></div>
          )}
          {w.rivals.length ? (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="stack-on-phone w-full">
                <thead className="bg-slate-900 text-slate-400"><tr><th className="px-3 py-2 text-left">Competitor</th><th className="px-3 py-2 text-left">You won</th><th className="px-3 py-2 text-left">Lost to them</th><th className="px-3 py-2 text-left">Up against now</th></tr></thead>
                <tbody>{w.rivals.map((r) => (
                  <tr key={nameKey(r.name)} className="border-t border-slate-800 align-top">
                    <td className="px-3 py-2 font-semibold text-slate-100">{r.name}</td>
                    <td data-label="You won" className="px-3 py-2">{outOf(r.won, r.lost)}</td>
                    <td data-label="Lost to them" className="px-3 py-2">{r.toThem ? `${r.toThem} · ${gbp(r.toThemValue)}` : 'None recorded'}</td>
                    <td data-label="Up against now" className="px-3 py-2">{r.open ? `${r.open}${r.openValue ? ` · ${gbp(r.openValue)}` : ''}` : 'None'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="text-slate-400">No competitors yet. Add them on a customer’s panel, under Up against.</p>}
          <p className="text-[11px] text-slate-500">Each quote counts once, by who was listed when it was answered. A quote that ran out counts as lost. Percentages show once there are {ENOUGH_ANSWERS} answers.</p>
        </div>
      )}
    </section>
  );
}

/** In Management → Business set-up. */
export function CompetitorsForm({ value, onChange }: { value?: Competitor[]; onChange: (list: Competitor[]) => void }) {
  const list = value ?? [];
  const set = (id: string, patch: Partial<Competitor>) => onChange(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  return (
    <section aria-label="Competitors" className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Competitors</h3>
        <p className="text-[11px] text-slate-400">What to say when each one comes up. It shows on a customer’s panel when they’re listed there. Stick to what you can back up.</p>
      </div>
      {list.map((c, i) => (
        <div key={c.id} className="space-y-1.5 border-t border-slate-800 pt-2">
          <div className="flex items-center gap-2"><input aria-label={`Competitor ${i + 1}: name`} maxLength={80} placeholder="Name" value={c.name} onChange={(e) => set(c.id, { name: e.target.value })} className={`${field} flex-1`} />
            <button aria-label={`Delete competitor ${i + 1}`} onClick={() => onChange(list.filter((x) => x.id !== c.id))} className="text-slate-500 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button></div>
          <textarea aria-label={`Competitor ${i + 1}: what to say`} rows={2} maxLength={1000} placeholder="Where you’re stronger, what they charge, what to ask" value={c.notes} onChange={(e) => set(c.id, { notes: e.target.value })} className={`${field} w-full`} />
        </div>
      ))}
      <button disabled={list.length >= MAX_COMPETITORS} onClick={() => onChange([...list, { id: newRecordId(), name: '', notes: '' }])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Add competitor</button>
    </section>
  );
}
