'use client';

// Repeat invoices: what's due, what's running and what it brings in a month.
// Lives at the top of Invoices.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Repeat, X } from 'lucide-react';
import { Contact, db } from '../packages/storage/src/db';
import { formatMoney, InvoiceLine, startingVat, ukDate, vatProblem } from '../packages/storage/src/invoicing';
import type { InvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { dueDates, eachTime, howOften, makeDueInvoices, monthlyValue, nextDate, RecurringInvoice, saveRecurring, setRecurringStatus, Unit } from '../packages/storage/src/recurring';
import { VAT_CODES } from '../packages/storage/src/vat';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const today = () => new Date().toISOString().slice(0, 10);
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function RecurringInvoices({ contacts, settings, onMade }: { contacts: Contact[]; settings: InvoiceSettings; onMade: () => void }) {
  const [all, setAll] = useState<RecurringInvoice[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringInvoice | 'new' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(() => db.recurringInvoices.toArray()).subscribe({ next: setAll, error: () => setMsg({ ok: false, text: 'Repeat invoices couldn’t be loaded.' }) }); return () => s.unsubscribe(); }, []);
  const t = today();
  const due = all.reduce((n, r) => n + dueDates(r, t).length, 0);
  const make = async () => {
    setBusy(true);
    try {
      const r = await makeDueInvoices(t);
      setMsg({ ok: !r.problems.length, text: [r.made.length ? `${r.made.length} ${r.made.length === 1 ? 'draft' : 'drafts'} made. Check and send from the list.` : 'No drafts were needed.', ...r.problems].join(' ') });
      if (r.made.length) onMade();
    } catch (e) { setMsg({ ok: false, text: why(e) }); } finally { setBusy(false); }
  };
  const status = async (r: RecurringInvoice, s: RecurringInvoice['status']) => { try { await setRecurringStatus(r.id, s, t); setMsg(null); } catch (e) { setMsg({ ok: false, text: why(e) }); } };
  const order = { active: 0, paused: 1, ended: 2 };
  return (
    <section aria-label="Repeat invoices" className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 text-left text-xs font-bold"><Repeat className="h-4 w-4 text-amber-300" /> Repeat invoices{all.some((r) => r.status === 'active') && <span className="font-normal text-slate-400">{formatMoney(monthlyValue(all, t), 'GBP')} a month before VAT</span>}</button>
        <div className="flex gap-2">
          {due > 0 && <button onClick={make} disabled={busy} className={`${btn} bg-amber-500 text-slate-950`}>Make {due} {due === 1 ? 'draft' : 'drafts'} now due</button>}
          <button onClick={() => { setOpen(true); setEditing('new'); }} className={quiet}><Plus className="h-4 w-4" /> New repeat</button>
        </div>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {open && editing && <Form key={editing === 'new' ? 'new' : editing.id} was={editing === 'new' ? null : editing} contacts={contacts} settings={settings} onClose={() => setEditing(null)} />}
      {open && !editing && (all.length === 0
        ? <p className="mt-3 text-xs text-slate-400">For subscriptions, retainers, rent and service plans. When one’s due, Biscuit makes a draft for you to check and send.</p>
        : <ul className="mt-2 divide-y divide-slate-800">
          {[...all].sort((a, b) => order[a.status] - order[b.status] || a.customerName.localeCompare(b.customerName)).map((r) => {
            const next = nextDate(r);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <span className="min-w-0 flex-1 basis-56"><b className="block text-sm">{r.customerName}</b><span className="block text-slate-400">{r.lines.map((l) => l.description).join(', ')} · {formatMoney(eachTime(r), 'GBP')} + VAT {howOften(r)} · {r.status === 'ended' ? 'ended' : r.status === 'paused' ? 'paused' : next ? `next ${ukDate(next)}` : 'no more to come'}</span></span>
                {r.status !== 'ended' && <span className="flex gap-2">
                  <button className={quiet} onClick={() => setEditing(r)}>Change</button>
                  <button className={quiet} onClick={() => status(r, r.status === 'active' ? 'paused' : 'active')}>{r.status === 'active' ? 'Pause' : 'Resume'}</button>
                  <button className={quiet} onClick={() => { if (confirm(`End this for ${r.customerName}? Invoices already made stay.`)) status(r, 'ended'); }}>End</button>
                </span>}
              </li>
            );
          })}
          <li className="pt-2 text-xs text-slate-400">Nothing is billed for time spent paused.</li>
        </ul>)}
    </section>
  );
}

function Form({ was, contacts, settings, onClose }: { was: RecurringInvoice | null; contacts: Contact[]; settings: InvoiceSettings; onClose: () => void }) {
  const line = (): InvoiceLine => ({ description: '', quantity: 1, unitPrice: 0, vatCode: startingVat(settings.company) });
  const [f, setF] = useState({ contactId: was?.contactId != null ? String(was.contactId) : '', lines: was?.lines ?? [line()], every: String(was?.every ?? 1), unit: was?.unit ?? ('month' as Unit), start: was?.start ?? today(), end: was?.end ?? '', terms: String(was?.termsDays ?? settings.termsDays) });
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const setLine = (i: number, p: Partial<InvoiceLine>) => set({ lines: f.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const fixed = !!was?.made;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = contacts.find((x) => String(x.id) === f.contactId);
    try {
      await saveRecurring({ contactId: c?.id, customerName: c ? c.company || c.name : '', lines: f.lines, every: Number(f.every), unit: f.unit, start: f.start, end: f.end || undefined, termsDays: f.terms.trim() === '' ? NaN : Number(f.terms) }, today(), was?.id);
      onClose();
    } catch (err) { setError(why(err)); }
  };
  const vat = vatProblem(f.lines, settings.company);
  return (
    <form onSubmit={save} aria-label="Repeat invoice" className="mt-3 space-y-3 border-t border-slate-800 pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Customer<select disabled={fixed} className={`${input} disabled:opacity-50`} value={f.contactId} onChange={(e) => set({ contactId: e.target.value })}><option value="">Choose…</option>{contacts.filter((c) => !c.isDeleted).map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}</select></label>
        <div className={label}><span>How often</span><span className="flex gap-2"><input aria-label="Every how many" type="number" min="1" max="52" disabled={fixed} className={`${input} !w-20 disabled:opacity-50`} value={f.every} onChange={(e) => set({ every: e.target.value })} /><select aria-label="Weeks, months or years" disabled={fixed} className={`${input} disabled:opacity-50`} value={f.unit} onChange={(e) => set({ unit: e.target.value as Unit })}><option value="week">weeks</option><option value="month">months</option><option value="year">years</option></select></span></div>
        <label className={label}>Days to pay<input type="number" min="0" className={input} value={f.terms} onChange={(e) => set({ terms: e.target.value })} /></label>
        <label className={label}>First invoice<input type="date" disabled={fixed} className={`${input} disabled:opacity-50`} value={f.start} onChange={(e) => set({ start: e.target.value })} /></label>
        <label className={label}>Stop after (optional)<input type="date" className={input} value={f.end} onChange={(e) => set({ end: e.target.value })} /></label>
      </div>
      {f.lines.map((l, i) => (
        <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[2fr_80px_1fr_1fr_auto]">
          <label className={`${label} col-span-2 sm:col-span-1`}>What it’s for<input className={input} placeholder="Website care plan" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></label>
          <label className={label}>How many<input type="number" min="0" step="any" className={input} value={l.quantity || ''} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} /></label>
          <label className={label}>Price each, before VAT (£)<input type="number" min="0" step="0.01" className={input} value={l.unitPrice || ''} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) })} /></label>
          <label className={label}>VAT<select className={input} value={l.vatCode} onChange={(e) => setLine(i, { vatCode: e.target.value as InvoiceLine['vatCode'] })}>{VAT_CODES.map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}</select></label>
          <button type="button" disabled={f.lines.length === 1} aria-label="Remove line" onClick={() => set({ lines: f.lines.filter((_, j) => j !== i) })} className="p-2 text-slate-400 hover:text-rose-300 disabled:opacity-30"><X className="h-4 w-4" /></button>
        </div>
      ))}
      <button type="button" onClick={() => set({ lines: [...f.lines, line()] })} className={quiet}><Plus className="h-4 w-4" /> Add line</button>
      {vat && <p role="alert" className="text-xs text-rose-300">{vat}</p>}
      {fixed && <p className="text-xs text-slate-400">Changes apply from the next invoice. To change the customer or dates, end this one and start another.</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
