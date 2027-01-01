'use client';

// Repeat invoices: what's due, what's running and what it brings in a month.
// Lives at the top of Invoices.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Repeat, X } from 'lucide-react';
import { dayHere, TaxWord, taxWord } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { formatMoney, InvoiceLine, startingVat, ukDate, vatProblem } from '../packages/storage/src/invoicing';
import type { InvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { dueDates, eachTime, howOften, makeDueInvoices, monthlyValue, nextDate, RecurringInvoice, saveRecurring, setRecurringStatus, Unit } from '../packages/storage/src/recurring';
import { autoPlan, cantCharge, cardName, chargeCard, endRepeat, linkThatKeepsCard, mayKeep, removeCard, repeatIdOf, setAuto } from '../packages/storage/src/savedCards';
import { Invoice, invoiceTotals, isOpen } from '../packages/storage/src/invoicing';
import ConsumerSub, { SendForMe } from './ConsumerSub';
import { VAT_CODES, chargesTax, codesFor } from '../packages/storage/src/vat';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const today = () => dayHere();
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function RecurringInvoices({ contacts, settings, invoices, stripe, onMade, onPaid }: { contacts: Contact[]; settings: InvoiceSettings; invoices: Invoice[]; /** A Stripe account is connected in this browser. */ stripe: boolean; onMade: () => void; onPaid: () => void }) {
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
  const act = async (f: () => Promise<string | null | void>) => { setBusy(true); setMsg(null); try { const text = await f(); if (text) setMsg({ ok: true, text }); } catch (e) { setMsg({ ok: false, text: why(e) }); } finally { setBusy(false); } };
  const order = { active: 0, paused: 1, ended: 2 };
  return (
    <section aria-label="Repeat invoices" className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 text-left text-xs font-bold"><Repeat className="h-4 w-4 text-amber-300" /> Repeat invoices{all.some((r) => r.status === 'active') && <span className="font-normal text-slate-400">{formatMoney(monthlyValue(all, t), home())} a month before {taxWord()}</span>}</button>
        <div className="flex gap-2">
          {due > 0 && <button onClick={make} disabled={busy} className={`${btn} bg-amber-500 text-slate-950`}>Make {due} {due === 1 ? 'draft' : 'drafts'} now due</button>}
          <button onClick={() => { setOpen(true); setEditing('new'); }} className={quiet}><Plus className="h-4 w-4" /> New repeat</button>
        </div>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-2 text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {open && editing && <Form key={editing === 'new' ? 'new' : editing.id} was={editing === 'new' ? null : editing} contacts={contacts} settings={settings} onClose={() => setEditing(null)} />}
      {open && !editing && (all.length === 0
        ? <p className="mt-3 text-xs text-slate-400">For subscriptions, retainers, rent and service plans. When one’s due, Biscuit CRM makes a draft for you to check and send.</p>
        : <ul className="mt-2 divide-y divide-slate-800">
          {[...all].sort((a, b) => order[a.status] - order[b.status] || a.customerName.localeCompare(b.customerName)).map((r) => {
            const next = nextDate(r);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <span className="min-w-0 flex-1 basis-56"><b className="block text-sm">{r.customerName}</b><span className="block text-slate-400">{r.lines.map((l) => l.description).join(', ')} · {formatMoney(eachTime(r), home())}{chargesTax(settings?.company) ? ` + ${taxWord()}` : ''} {howOften(r)} · {r.status === 'ended' ? 'ended' : r.rules === 'page' && !r.consumer?.joined ? 'not started' : r.status === 'paused' ? 'paused' : next ? `next ${ukDate(next)}` : 'no more to come'}</span></span>
                {r.status !== 'ended' && !r.consumer && <span className="flex gap-2">
                  <button className={quiet} onClick={() => setEditing(r)}>Change</button>
                  <button className={quiet} hidden={r.rules === 'page'} onClick={() => status(r, r.status === 'active' ? 'paused' : 'active')}>{r.status === 'active' ? 'Pause' : 'Resume'}</button>
                  <button className={quiet} onClick={() => { if (confirm(`End this for ${r.customerName}? Invoices already made stay.${r.card ? ' Their saved card is removed.' : ''}`)) act(async () => { const left = await endRepeat(r.id, t); if (left) throw new Error(left); }); }}>End</button>
                </span>}
                {r.rules === 'page' && (r.consumer || r.status !== 'ended') && <ConsumerSub r={r} all={all} invoices={invoices} busy={busy} act={act} />}
                {(r.status !== 'ended' || r.card) && <CardRow r={r} invoices={invoices} stripe={stripe} busy={busy} act={act} onPaid={onPaid} />}
              </li>
            );
          })}
          {all.some((r) => r.consumer) && <li className="py-2.5"><SendForMe /></li>}
          <li className="pt-2 text-xs text-slate-400">Nothing is billed for time spent paused.</li>
        </ul>)}
    </section>
  );
}

const gbp = (n: number) => formatMoney(n, home());

/** Their saved card, and what's waiting to be charged to it. */
function CardRow({ r, invoices, stripe, busy, act, onPaid }: { r: RecurringInvoice; invoices: Invoice[]; stripe: boolean; busy: boolean; act: (f: () => Promise<string | null | void>) => void; onPaid: () => void }) {
  const t = today();
  const mine = invoices.filter((i) => repeatIdOf(i.id) === r.id).sort((a, b) => a.id.localeCompare(b.id));
  const waiting = mine.filter((i) => i.status === 'draft' || isOpen(i)), open = waiting.filter((i) => isOpen(i)).at(-1);
  if ((!r.card && !stripe) || (r.rules === 'page' && !r.consumer?.joined)) return null;
  const remove = <button disabled={busy || !stripe} className={quiet} onClick={() => { if (confirm(`Remove ${r.customerName}’s card? It can’t be put back: they’d have to pay by link again.`)) act(async () => { await removeCard(r.id); return 'Their card is removed.'; }); }}>Remove card</button>;
  if (r.card && !mayKeep(r)) return <div className="basis-full flex flex-wrap items-center gap-2 text-xs text-amber-200"><span>{cardName(r.card)} is saved, but won’t be charged. Remove it if you don’t need it.</span>{remove}</div>;
  if (!mayKeep(r)) return r.buyer === 'consumer' ? null : <p className="basis-full text-xs text-slate-500">To charge their card each time, press Change and say who’s buying.</p>;
  const link = (i: Invoice) => act(async () => {
    const made = await linkThatKeepsCard(i.id);
    return navigator.clipboard.writeText(made.payLink!.url).then(() => `Copied. When they pay ${i.number} with it, their card is kept for the next ones. It’s also in that invoice’s email from now on.`, () => `Card link for ${i.number}: ${made.payLink!.url}`);
  });
  const again = open && <button disabled={busy || !stripe} className={quiet} onClick={() => link(open)}>{r.card ? 'New card link' : 'Card link that keeps their card'}</button>;
  if (!r.card) return <div className="basis-full flex flex-wrap items-center gap-2 text-xs text-slate-400">{open ? <>{again}<span>They pay {open.number} on Stripe’s page, and agree there to be charged for the next ones.</span></> : 'To charge their card each time, issue their next invoice, then send a card link from here.'}</div>;
  const plan = autoPlan(r, invoices, t), unsent = mine.filter((i) => i.status === 'paid' && !i.sentAt && i.payments.some((p) => p.method === 'Card (Stripe)'));
  return (
    <div className="basis-full space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><b>{cardName(r.card)}</b><span className="text-slate-400"> · agreed to {gbp(r.card.agreed.amount)} {howOften(r)}, on {ukDate(r.card.savedAt.slice(0, 10))}</span></span>
        {remove}
      </div>
      <label className="flex items-start gap-2 text-slate-300"><input type="checkbox" className="mt-0.5" checked={!!r.card.auto} disabled={busy} onChange={(e) => { const on = e.target.checked; act(() => setAuto(r.id, on)); }} /><span>Charge it when it’s due, without asking me<span className="block text-slate-500">While Biscuit CRM is open on a computer with Stripe connected. It stops and asks if the card is turned down, more than one invoice is waiting, or one is over two weeks old.</span></span></label>
      {r.cardProblem && <p role="alert" className="text-rose-300">{ukDate(r.cardProblem.at.slice(0, 10))}: {r.cardProblem.text}</p>}
      {plan.hold && <p className="text-amber-200">{plan.hold}</p>}
      {waiting.map((i) => { const no = cantCharge(r, i, t), owed = gbp(invoiceTotals(i).balance), name = i.number || `the draft for ${ukDate(i.id.slice(-10))}`; return (
        <div key={i.id} className="flex flex-wrap items-center gap-2">
          <button disabled={busy || !stripe || !!no} className={`${btn} bg-emerald-600 text-white`} onClick={() => { if (confirm(`Charge ${r.customerName}’s ${cardName(r.card!)} ${owed} for ${name}?`)) act(async () => { const paid = await chargeCard(i.id, t); onPaid(); return `${paid.number} is paid: ${owed} from their card. Send them the invoice from the list.`; }); }}>Charge {owed} for {name}</button>
          {no && <span className="text-amber-200">{no}</span>}
        </div>); })}
      {(r.cardProblem || waiting.some((i) => cantCharge(r, i, t))) && again}
      {unsent.length > 0 && <p className="text-slate-400">Paid by card, but not emailed to them yet: {unsent.map((i) => i.number).join(', ')}.</p>}
      {!stripe && <p className="text-slate-400">Connect Stripe in this browser to charge or remove it.</p>}
    </div>
  );
}

function Form({ was, contacts, settings, onClose }: { was: RecurringInvoice | null; contacts: Contact[]; settings: InvoiceSettings; onClose: () => void }) {
  const starting = (id: string) => startingVat(settings.company, contacts.find((c) => String(c.id) === id)), line = (id = ''): InvoiceLine => ({ description: '', quantity: 1, unitPrice: 0, vatCode: starting(id) });
  const [f, setF] = useState({ contactId: was?.contactId != null ? String(was.contactId) : '', lines: was?.lines ?? [line()], every: String(was?.every ?? 1), unit: was?.unit ?? ('month' as Unit), start: was?.start ?? today(), end: was?.end ?? '', terms: String(was?.termsDays ?? settings.termsDays), buyer: was?.buyer ?? ('' as '' | 'business' | 'consumer'), rules: was?.rules ?? (was?.made || !ukTax() ? ('none' as const) : ('page' as 'page' | 'none')) });
  const page = f.buyer === 'consumer' && f.rules === 'page';
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const setLine = (i: number, p: Partial<InvoiceLine>) => set({ lines: f.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const fixed = !!was?.made;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = contacts.find((x) => String(x.id) === f.contactId);
    try {
      await saveRecurring({ contactId: c?.id, customerName: c ? c.company || c.name : '', lines: f.lines, every: Number(f.every), unit: f.unit, start: f.start, end: f.end || undefined, termsDays: f.terms.trim() === '' ? NaN : Number(f.terms), buyer: f.buyer || undefined, rules: f.buyer === 'consumer' ? f.rules : undefined }, today(), was?.id);
      onClose();
    } catch (err) { setError(why(err)); }
  };
  const vat = vatProblem(f.lines, settings.company);
  return (
    <form onSubmit={save} aria-label="Repeat invoice" className="mt-3 space-y-3 border-t border-slate-800 pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Customer<select disabled={fixed} className={`${input} disabled:opacity-50`} value={f.contactId} onChange={(e) => { const was = starting(f.contactId), next = starting(e.target.value); set({ contactId: e.target.value, ...(was !== next ? { lines: f.lines.map((l) => (l.vatCode === was ? { ...l, vatCode: next } : l)) } : {}) }); }}><option value="">Choose…</option>{contacts.filter((c) => !c.isDeleted).map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}</select></label>
        <div className={label}><span>How often</span><span className="flex gap-2"><input aria-label="Every how many" type="number" min="1" max="52" disabled={fixed} className={`${input} !w-20 disabled:opacity-50`} value={f.every} onChange={(e) => set({ every: e.target.value })} /><select aria-label="Weeks, months or years" disabled={fixed} className={`${input} disabled:opacity-50`} value={f.unit} onChange={(e) => set({ unit: e.target.value as Unit })}><option value="week">weeks</option><option value="month">months</option><option value="year">years</option></select></span></div>
        <label className={label}>Days to pay<input type="number" min="0" className={input} value={f.terms} onChange={(e) => set({ terms: e.target.value })} /></label>
        {!page && <><label className={label}>First invoice<input type="date" disabled={fixed} className={`${input} disabled:opacity-50`} value={f.start} onChange={(e) => set({ start: e.target.value })} /></label>
        <label className={label}>Stop after (optional)<input type="date" className={input} value={f.end} onChange={(e) => set({ end: e.target.value })} /></label></>}
        <label className={label}>Who’s buying<select className={input} value={f.buyer} onChange={(e) => set({ buyer: e.target.value as typeof f.buyer })}><option value="">Not said</option><option value="business">A business, charity or other organisation</option><option value="consumer">A person, for themselves</option></select></label>
      </div>
      {f.buyer === 'consumer' && !ukTax() && <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-100">Many countries have rules about subscriptions sold to people, such as what you tell them first and how they stop. Biscuit CRM only knows the UK’s, so check your own.</p>}
      {f.buyer === 'consumer' && ukTax() && <div role="note" className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-100">
        <p>From 1 January 2027, subscriptions sold to people have UK rules: what you tell them first, reminders, time to change their mind, and an easy way to end it.</p>
        <label className="flex items-start gap-2"><input type="radio" name="rules" className="mt-0.5" checked={f.rules === 'page'} onChange={() => set({ rules: 'page' })} /><span><b>They’ll subscribe on a page of their own.</b> For a service at one price, with no trial and no minimum time. Biscuit CRM writes the page and the emails, and billing starts the day they subscribe.</span></label>
        <label className="flex items-start gap-2"><input type="radio" name="rules" className="mt-0.5" checked={f.rules === 'none'} onChange={() => set({ rules: 'none' })} /><span><b>The rules don’t cover this one.</b> They agreed before 2027, say, or it’s childcare, rent or something else the rules leave out. It’s up to you to check that they do.</span></label>
        <p>Goods, downloads and trials have more rules, which Biscuit CRM doesn’t do. <a className="underline" href="https://www.gov.uk/search/all?keywords=consumer+subscription+contracts+guidance&order=relevance" target="_blank" rel="noopener noreferrer">Read the government’s guidance</a> if you’re not sure.</p>
      </div>}
      {f.lines.map((l, i) => (
        <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[2fr_80px_1fr_1fr_auto]">
          <label className={`${label} col-span-2 sm:col-span-1`}>What it’s for<input className={input} placeholder="Website care plan" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></label>
          <label className={label}>How many<input type="number" min="0" step="any" className={input} value={l.quantity || ''} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} /></label>
          <label className={label}>Price each, before {taxWord()} ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={l.unitPrice || ''} onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) })} /></label>
          <label className={label}>{TaxWord()}<select className={input} value={l.vatCode} onChange={(e) => setLine(i, { vatCode: e.target.value as InvoiceLine['vatCode'] })}>{codesFor(l.vatCode).map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}</select></label>
          <button type="button" disabled={f.lines.length === 1} aria-label="Remove line" onClick={() => set({ lines: f.lines.filter((_, j) => j !== i) })} className="p-2 text-slate-400 hover:text-rose-300 disabled:opacity-30"><X className="h-4 w-4" /></button>
        </div>
      ))}
      <button type="button" onClick={() => set({ lines: [...f.lines, line(f.contactId)] })} className={quiet}><Plus className="h-4 w-4" /> Add line</button>
      {vat && <p role="alert" className="text-xs text-rose-300">{vat}</p>}
      {fixed && <p className="text-xs text-slate-400">Changes apply from the next invoice. To change the customer or dates, end this one and start another.</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
