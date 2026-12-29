'use client';

// Jobs → Hire: what you hire out, what's free, who has it, and what's late.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { usualCode } from '../packages/storage/src/vat';
import { locale, taxWord } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { billedTo, chargedTo, daysLate, freeBetween, Hire, HIRE_STATUS, HireItem, hireDays, hireLines, hireProblem, HireStatus, hireTotal, overbooked } from '../packages/storage/src/hire';
import { cancelHire, handOver, invoiceHire, returnDeposit, saveHire, saveHireItem, takeBack, ukToday } from '../packages/storage/src/hireStore';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { addDays, Invoice, startingVat, ukDate } from '../packages/storage/src/invoicing';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const what = (h: Hire) => h.lines.map((l) => `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.name}`).join(', ');
const TONE: Record<HireStatus, string> = { booked: 'bg-sky-500/15 text-sky-200', out: 'bg-amber-500/15 text-amber-200', back: 'bg-emerald-500/15 text-emerald-200', cancelled: 'bg-slate-800 text-slate-400' };
interface Data { items: HireItem[]; hires: Hire[]; invoices: Invoice[] }

export default function HireDesk({ contacts }: { contacts: Contact[] }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<{ kind: 'item'; item?: HireItem } | { kind: 'book'; hire?: Hire } | { kind: 'hire'; id: string } | null>(null);
  const [show, setShow] = useState<'now' | 'past'>('now');
  useEffect(() => {
    const s = liveQuery(async () => { const [items, hires, invoices] = await Promise.all([db.hireItems.toArray(), db.hires.toArray(), db.invoices.toArray()]); return { items, hires, invoices }; }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  if (failed) return <p role="alert" className="text-sm text-rose-300">Hire couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;
  const t = ukToday(), live = d.items.filter((i) => !i.retired).sort((a, b) => a.name.localeCompare(b.name));
  if (view?.kind === 'item') return <ItemForm was={view.item} onClose={() => setView(null)} />;
  if (view?.kind === 'book') return <BookForm d={d} was={view.hire} contacts={contacts} onClose={(id) => setView(id ? { kind: 'hire', id } : null)} />;
  const one = view?.kind === 'hire' && d.hires.find((h) => h.id === view.id);
  if (one) return <HireView key={one.id} h={one} invoices={d.invoices} onBack={() => setView(null)} onEdit={() => setView({ kind: 'book', hire: one })} />;
  const rows = d.hires.filter((h) => (show === 'now' ? h.status === 'booked' || h.status === 'out' : h.status === 'back' || h.status === 'cancelled')).sort((a, b) => daysLate(b, t) - daysLate(a, t) || (show === 'now' ? (a.status === 'out' ? a.to : a.from).localeCompare(b.status === 'out' ? b.to : b.from) : b.updatedAt.localeCompare(a.updatedAt)));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-400">Tools, plant, furniture or anything else you hire out. Biscuit CRM won’t book more than you have.</p>
        <span className="flex gap-2"><button onClick={() => setView({ kind: 'item' })} className={quiet}><Plus className="h-4 w-4" /> Add something to hire</button><button disabled={!live.length || !contacts.length} onClick={() => setView({ kind: 'book' })} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> Book a hire</button></span>
      </div>
      {live.length > 0 && !contacts.length && <p className="text-xs text-amber-200">Add a customer first, then book their hire.</p>}
      {overbooked(live, d.hires, t).map((o) => <p key={o.item.id} role="alert" className="flex gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-100"><AlertTriangle className="h-4 w-4 shrink-0" /> {o.item.name} is {o.short} short on {ukDate(o.on)}. Either something’s late back, or two people booked it at the same time. Ring one of the customers.</p>)}
      {live.length > 0 && <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{live.map((i) => { const { free } = freeBetween(i, t, t, d.hires, t); return <li key={i.id}><button onClick={() => setView({ kind: 'item', item: i })} className={`${card} w-full text-left hover:bg-slate-800/50`}><span className="block break-words text-sm font-semibold">{i.name}</span><span className="block text-xs text-slate-400">{gbp(i.dayRate)} a day{i.weekRate ? `, ${gbp(i.weekRate)} a week` : ''}</span><span className={`block text-xs ${free > 0 ? 'text-emerald-300' : 'text-amber-300'}`}>{Math.max(0, free)} of {i.quantity} free today</span></button></li>; })}</ul>}
      {!d.items.length && <p className={`${card} text-sm text-slate-400`}>Nothing to hire yet. Add something, how many you have and what it costs a day.</p>}
      {d.hires.length > 0 && <div className="flex gap-2">{([['now', 'Booked and out'], ['past', 'Finished']] as const).map(([k, l]) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)} className={show === k ? `${btn} bg-slate-200 text-slate-950` : quiet}>{l}</button>)}</div>}
      {rows.length > 0 ? <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">{rows.slice(0, 200).map((h) => { const late = daysLate(h, t); return (
        <li key={h.id}><button onClick={() => setView({ kind: 'hire', id: h.id })} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50">
          <span className="min-w-0 flex-1 basis-48"><span className="block break-words text-sm font-semibold">{h.customerName}</span><span className="block break-words text-xs text-slate-400">{what(h)} · {ukDate(h.from)} to {ukDate(h.to)}</span></span>
          {late > 0 && <span className="text-xs font-semibold text-rose-300">{late} {late === 1 ? 'day' : 'days'} late</span>}
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[h.status]}`}>{HIRE_STATUS[h.status]}</span>
        </button></li>); })}</ul> : d.hires.length > 0 && <p className={`${card} text-sm text-slate-400`}>Nothing here.</p>}
      {d.items.some((i) => i.retired) && <details className="text-xs text-slate-400"><summary className="cursor-pointer">No longer for hire</summary><ul className="mt-1 space-y-1">{d.items.filter((i) => i.retired).map((i) => <li key={i.id}><button onClick={() => setView({ kind: 'item', item: i })} className="underline">{i.name}</button></li>)}</ul></details>}
    </div>
  );
}

function ItemForm({ was, onClose }: { was?: HireItem; onClose: () => void }) {
  const [f, setF] = useState({ name: was?.name ?? '', quantity: String(was?.quantity ?? 1), dayRate: String(was?.dayRate ?? ''), weekRate: String(was?.weekRate ?? ''), notes: was?.notes ?? '', retired: !!was?.retired });
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await saveHireItem({ name: f.name, quantity: Number(f.quantity), dayRate: f.dayRate.trim() === '' ? NaN : Number(f.dayRate), weekRate: f.weekRate.trim() === '' ? undefined : Number(f.weekRate), notes: f.notes, retired: f.retired }, was?.id); onClose(); } catch (err) { setError(why(err)); } };
  return (
    <form onSubmit={save} aria-label="Something to hire" className={`${card} max-w-xl space-y-3`}>
      <h3 className="text-base font-bold">{was ? `Change ${was.name}` : 'Add something to hire'}</h3>
      <label className={label}>What it is<input className={input} maxLength={120} placeholder="Mini digger, 1.5 tonne" value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>How many you have<input type="number" min="1" step="1" className={input} value={f.quantity} onChange={(e) => set({ quantity: e.target.value })} /></label>
        <label className={label}>Price a day ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.dayRate} onChange={(e) => set({ dayRate: e.target.value })} /></label>
        <label className={label}>Price a week ({homeUnit()}, optional)<input type="number" min="0" step="0.01" className={input} value={f.weekRate} onChange={(e) => set({ weekRate: e.target.value })} /></label>
      </div>
      <p className="text-xs text-slate-400">For each one, before {taxWord()}. A week is any 7 days. Nobody pays more for part of a week than for all of it.</p>
      <label className={label}>Notes for you (optional)<textarea rows={2} className={input} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      {was && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={f.retired} onChange={(e) => set({ retired: e.target.checked })} /> No longer for hire. Bookings already made stay.</label>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-amber-500 text-slate-950`}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

function BookForm({ d, was, contacts, onClose }: { d: Data; was?: Hire; contacts: Contact[]; onClose: (id?: string) => void }) {
  const t = ukToday(), items = d.items.filter((i) => !i.retired || was?.lines.some((l) => l.itemId === i.id)).sort((a, b) => a.name.localeCompare(b.name));
  const [f, setF] = useState({ contactId: String(was?.contactId ?? ''), from: was?.from ?? t, to: was?.to ?? addDays(t, 6), deposit: String(was?.deposit ?? ''), notes: was?.notes ?? '', lines: was?.lines.map((l) => ({ itemId: l.itemId, quantity: String(l.quantity) })) ?? [{ itemId: items[0]?.id ?? '', quantity: '1' }] });
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const c = contacts.find((x) => String(x.id) === f.contactId);
  const lines = f.lines.filter((l) => l.itemId).map((l) => { const i = d.items.find((x) => x.id === l.itemId), old = was?.lines.find((x) => x.itemId === l.itemId); return { itemId: l.itemId, quantity: Number(l.quantity), name: i?.name ?? '', dayRate: (old ?? i)?.dayRate ?? 0, weekRate: (old ?? i)?.weekRate }; });
  const h = { contactId: c?.id, customerName: c ? nameOf(c) : '', lines, from: f.from, to: f.to, deposit: f.deposit.trim() ? Number(f.deposit) : undefined, notes: f.notes };
  const problem = hireProblem({ ...h, contactId: h.contactId ?? 0 }, d.items, d.hires, t, was?.id);
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { onClose((await saveHire(h, was?.id)).id); } catch (err) { setError(why(err)); } };
  const setLine = (n: number, p: Partial<{ itemId: string; quantity: string }>) => set({ lines: f.lines.map((l, i) => (i === n ? { ...l, ...p } : l)) });
  return (
    <form onSubmit={save} aria-label="Book a hire" className={`${card} max-w-2xl space-y-3`}>
      <h3 className="text-base font-bold">{was ? `Change ${was.number}` : 'Book a hire'}</h3>
      <label className={label}>Customer<select required className={input} value={f.contactId} onChange={(e) => set({ contactId: e.target.value })}><option value="">Choose…</option>{[...contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}</select></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className={label}>First day<input type="date" required className={input} value={f.from} onChange={(e) => set({ from: e.target.value })} /></label><label className={label}>Last day<input type="date" required className={input} value={f.to} onChange={(e) => set({ to: e.target.value })} /></label></div>
      {f.lines.map((l, n) => { const i = d.items.find((x) => x.id === l.itemId), free = i && f.from && f.to >= f.from ? freeBetween(i, f.from, f.to, d.hires, t, was?.id).free : null; return (
        <div key={n} className="flex flex-wrap items-end gap-2">
          <label className={`${label} min-w-0 flex-1 basis-40`}>What<select className={input} value={l.itemId} onChange={(e) => setLine(n, { itemId: e.target.value })}>{items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={`${label} w-24`}>How many<input type="number" min="1" step="1" className={input} value={l.quantity} onChange={(e) => setLine(n, { quantity: e.target.value })} /></label>
          {free != null && <span className={`py-2 text-xs ${free > 0 ? 'text-emerald-300' : 'text-amber-300'}`}>{Math.max(0, free)} free then</span>}
          {f.lines.length > 1 && <button type="button" aria-label="Take this off" onClick={() => set({ lines: f.lines.filter((_, i2) => i2 !== n) })} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}
        </div>); })}
      {f.lines.length < items.length && <button type="button" onClick={() => set({ lines: [...f.lines, { itemId: items.find((i) => !f.lines.some((l) => l.itemId === i.id))!.id, quantity: '1' }] })} className="text-xs text-amber-300 hover:text-amber-200">Add something else</button>}
      <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Deposit ({homeUnit()}, optional)<input type="number" min="0" step="0.01" className={input} value={f.deposit} onChange={(e) => set({ deposit: e.target.value })} /></label><label className={label}>Notes (optional)<input className={input} placeholder="Delivery, condition, what goes with it" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label></div>
      {problem ? <p role="status" className="text-xs text-amber-200">{problem}</p> : <p role="status" className="text-sm font-semibold">{hireDays(f.from, f.to)} {hireDays(f.from, f.to) === 1 ? 'day' : 'days'}, {gbp(hireTotal({ lines, from: f.from }, f.to))} before {taxWord()}</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={!!problem} className={`${btn} bg-amber-500 text-slate-950`}>{was ? 'Save' : 'Book it'}</button><button type="button" onClick={() => onClose(was?.id)} className={quiet}>Cancel</button></div>
    </form>
  );
}

function HireView({ h, invoices, onBack, onEdit }: { h: Hire; invoices: Invoice[]; onBack: () => void; onEdit: () => void }) {
  const t = ukToday(), late = daysLate(h, t), billed = billedTo(h, invoices), left = hireLines(h, billed, t, usualCode()).reduce((n, l) => n + l.quantity * l.unitPrice, 0);
  const [back, setBack] = useState({ backOn: t, notes: h.notes ?? '', depositReturned: false });
  const [taken, setTaken] = useState(!!h.depositTaken);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (f: () => Promise<unknown>, ok: string) => { setNote(null); try { await f(); setNote({ ok: true, text: ok }); } catch (e) { setNote({ ok: false, text: why(e) }); } };
  const bill = () => act(async () => { const s = await loadInvoiceSettings(); await invoiceHire(h.id, { termsDays: s.termsDays, vatCode: startingVat(s.company, await db.contacts.get(h.contactId)) }); }, 'Draft invoice made. Check and issue it in Invoices.');
  return (
    <div className="max-w-2xl space-y-3">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-4 w-4" /> All hires</button>
      <div className={`${card} space-y-2`}>
        <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="break-words text-base font-bold">{h.customerName}</h3><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[h.status]}`}>{HIRE_STATUS[h.status]}</span></div>
        <p className="text-sm text-slate-300">{what(h)}</p>
        <p className="text-xs text-slate-400">{h.number} · {ukDate(h.from)} to {ukDate(h.to)}{h.backOn ? `, back on ${ukDate(h.backOn)}` : ''}</p>
        {late > 0 && <p className="text-sm font-semibold text-rose-300">{late} {late === 1 ? 'day' : 'days'} late. The extra days are being added to the price.</p>}
        {h.status !== 'cancelled' && <p className="text-sm">{gbp(hireTotal(h, chargedTo(h, t)))} before {taxWord()}{billed ? `, invoiced up to ${ukDate(billed)}` : ', not invoiced yet'}{billed && left > 0 ? `. ${gbp(left)} still to invoice` : ''}</p>}
        {h.deposit ? <p className="text-xs text-slate-300">Deposit {gbp(h.deposit)}: {h.depositReturned ? 'given back' : h.depositTaken ? 'held' : 'not taken yet'}. This is a note; record the money itself in Finance.</p> : null}
        {h.notes && <p className="whitespace-pre-wrap break-words text-xs text-slate-300">{h.notes}</p>}
        {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}
        {h.status === 'booked' && h.deposit ? <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={taken} onChange={(e) => setTaken(e.target.checked)} /> Deposit taken</label> : null}
        <div className="flex flex-wrap gap-2">
          {h.status === 'booked' && <><button onClick={() => act(() => handOver(h.id, { depositTaken: taken }), 'It’s out.')} className={`${btn} bg-amber-500 text-slate-950`}>They’ve got it</button><button onClick={onEdit} className={quiet}>Change</button><button onClick={() => { if (confirm(`Cancel this hire for ${h.customerName}?${billed ? ' It’s been invoiced, so void or credit that too.' : ''}`)) act(() => cancelHire(h.id), 'Cancelled.'); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Cancel it</button></>}
          {left > 0 && <button onClick={bill} className={quiet}>{billed ? 'Invoice the extra' : 'Make the invoice'}</button>}
          {h.status === 'back' && h.depositTaken && !h.depositReturned && <button onClick={() => act(() => returnDeposit(h.id), 'Marked as given back.')} className={quiet}>Deposit given back</button>}
        </div>
      </div>
      {h.status === 'out' && (
        <form onSubmit={(e) => { e.preventDefault(); act(() => takeBack(h.id, back), 'It’s back.'); }} className={`${card} space-y-3`}>
          <h4 className="text-sm font-bold">When it comes back</h4>
          <label className={label}>Back on<input type="date" required max={t} min={h.from} className={input} value={back.backOn} onChange={(e) => setBack({ ...back, backOn: e.target.value })} /></label>
          <label className={label}>What state it’s in<textarea rows={2} className={input} value={back.notes} onChange={(e) => setBack({ ...back, notes: e.target.value })} /></label>
          {h.depositTaken && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={back.depositReturned} onChange={(e) => setBack({ ...back, depositReturned: e.target.checked })} /> Deposit given back</label>}
          <button className={`${btn} bg-emerald-600 text-white`}>It’s back</button>
        </form>
      )}
    </div>
  );
}
