'use client';

// Customer Services tickets: log one, move it along, see what was done.
// Used on the Customer Services desk and as that department's board.

import React, { useEffect, useMemo, useState } from 'react';
import { locale } from '../packages/storage/src/country';
import { SuggestedArticles } from './HelpArticles';
import RecordTalk from './RecordTalk';
import { useOpenRecord } from './openRecord';
import { liveQuery } from 'dexie';
import { Plus, X } from 'lucide-react';
import { Contact, CustomerTicket, CustomerTicketStatus, db } from '../packages/storage/src/db';
import { giveTicket, moveTicket, customersCalled, openTicket, overdue, recordReply, setWaiting, TICKET_STATUSES, TICKET_TYPES } from '../packages/storage/src/customerTickets';
import { isWaiting, nextClock, standing } from '../packages/storage/src/ticketTargets';
import { TicketClocks, TicketDue, TicketResults, useTicketTargets } from './TicketTargets';
import type { WorkSource } from '../packages/storage/src/progression';

/** Every ticket, newest first, kept up to date as team sync brings changes in. */
export function useCustomerTickets(): CustomerTicket[] {
  const [tickets, setTickets] = useState<CustomerTicket[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.customerTickets.toArray()).subscribe({
      next: (rows) => setTickets(rows.sort((a, b) => b.openedAt.localeCompare(a.openedAt))),
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, []);
  return tickets;
}

const COLUMN: Record<CustomerTicketStatus, { label: string; hint: string; color: string }> = {
  New: { label: '1. New', hint: 'Not looked at yet', color: 'border-teal-500/40 text-teal-400 bg-teal-500/10' },
  Ongoing: { label: '2. Ongoing', hint: 'Being looked into', color: 'border-sky-500/40 text-sky-400 bg-sky-500/10' },
  Disputed: { label: '3. Disputed', hint: 'The customer or courier disagrees', color: 'border-amber-500/40 text-amber-400 bg-amber-500/10' },
  Resolved: { label: '4. Resolved', hint: 'Sorted out', color: 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10' },
};
const PRIORITY: Record<CustomerTicket['priority'], string> = {
  Urgent: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  High: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  Normal: 'bg-slate-800 text-slate-300 border-slate-700',
};
const field = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-hidden focus:border-indigo-500';
const customerLabel = (c: Contact) => `${c.company || c.name}${c.company ? ` (${c.name})` : ''}${c.accountNumber ? ` · ${c.accountNumber}` : ''}`;

export default function CustomerTickets({ me, contacts, targetMinutes, onWork }: {
  me: string;
  contacts: Contact[];
  targetMinutes?: number;
  onWork?: (source: WorkSource, itemKey: string, what: string) => void;
}) {
  const tickets = useCustomerTickets();
  const clock = useTicketTargets();
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => { db.employees.toArray().then((all) => setPeople(all.filter((p) => p.status !== 'Dormant').map((p) => p.name).sort())).catch(() => {}); }, []);
  const dueAt = (t: CustomerTicket) => { const s = standing(t, clock.targets, clock.holidays, clock.now); return s ? nextClock(s).due : Infinity; };
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  useOpenRecord('ticket', setOpenId);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const blank = { customer: '', type: 'General' as CustomerTicket['type'], priority: 'Normal' as CustomerTicket['priority'], description: '' };
  const [form, setForm] = useState(blank);
  const shown = tickets.find((t) => t.id === openId) || null;
  const byLabel = useMemo(() => new Map(contacts.map((c) => [customerLabel(c), c])), [contacts]);

  const called = useMemo(() => customersCalled(form.customer, contacts), [form.customer, contacts]);
  const who = byLabel.get(form.customer) ?? (called.length === 1 ? called[0] : undefined), several = !who && called.length > 1;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const c = who;
    try {
      if (several) throw new Error('More than one customer is called that. Choose the right one from the list.');
      await openTicket({
        customerName: c?.name || form.customer, company: c?.company, accountNumber: c?.accountNumber, contactId: c?.id,
        type: form.type, priority: form.priority, description: form.description,
      }, me);
      setForm(blank);
      setAdding(false);
    } catch (err: any) { setError(err?.message || 'The ticket couldn’t be saved.'); }
  };

  const move = async (status: CustomerTicketStatus) => {
    if (!shown) return;
    setError('');
    try {
      await moveTicket(shown.id, status, me, note);
      if (status === 'Resolved') onWork?.('ticket_resolved', `cs:${shown.ticketNumber}`, `Customer ticket ${shown.ticketNumber}`);
      setNote('');
    } catch (err: any) { setError(err?.message || 'That change couldn’t be saved.'); }
  };

  const act = async (f: () => Promise<unknown>) => { setError(''); try { await f(); setNote(''); } catch (err: any) { setError(err?.message || 'That change couldn’t be saved.'); } };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center gap-3">
        <h3 className="text-sm font-bold text-slate-200">Customer tickets</h3>
        <button type="button" onClick={() => { setError(''); setAdding((v) => !v); }} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition">
          <Plus className="w-3.5 h-3.5" /> New ticket
        </button>
      </div>

      <TicketResults tickets={tickets} clock={clock} />

      {adding && (
        <form onSubmit={add} aria-label="New customer ticket" className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl border border-slate-800 bg-slate-950/40">
          <label className="text-[11px] text-slate-400 space-y-1">Customer
            <input required list="ticket-customers" value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })} placeholder="Choose a customer, or type a name" className={field} />
            <datalist id="ticket-customers">{contacts.map((c) => <option key={c.id} value={customerLabel(c)} />)}</datalist>
            {form.customer.trim().length > 1 && <span role="status" className={`block ${who ? 'text-emerald-300' : 'text-amber-300'}`}>{who ? `For ${customerLabel(who)}` : several ? `${called.length} customers are called that. Choose one from the list.` : 'Not on your customer list, so the ticket won’t be on anyone’s record, and there’ll be no address to reply to.'}</span>}
          </label>
          <label className="text-[11px] text-slate-400 space-y-1">Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CustomerTicket['type'] })} className={field}>{TICKET_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </label>
          <label className="text-[11px] text-slate-400 space-y-1">Priority
            <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as CustomerTicket['priority'] })} className={field}><option>Normal</option><option>High</option><option>Urgent</option></select>
          </label>
          <label className="text-[11px] text-slate-400 space-y-1 md:col-span-3">What does the customer need?
            <textarea required rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={field} />
          </label>
          <div className="md:col-span-3 flex items-center gap-3">
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">Save ticket</button>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        {TICKET_STATUSES.map((s) => {
          const mine = tickets.filter((t) => t.status === s);
          if (clock.targets && s !== 'Resolved') mine.sort((a, b) => { const x = dueAt(a), y = dueAt(b); return x === y ? 0 : x - y; }); // soonest due first
          return (
            <section key={s} aria-label={`${s} tickets`} className="rounded-xl border border-slate-800 bg-slate-900/40 p-2.5 min-h-[180px]">
              <div className="flex items-center justify-between">
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-sm border ${COLUMN[s].color}`}>{COLUMN[s].label}</span>
                <span className="text-[11px] font-mono text-slate-500">{mine.length}</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1 mb-2">{COLUMN[s].hint}</p>
              <div className="space-y-2">
                {mine.map((t) => (
                  <button key={t.id} type="button" onClick={() => { setOpenId(t.id); setNote(''); setError(''); }} className="block w-full text-left p-2.5 rounded-lg border border-slate-800 bg-slate-900 hover:border-indigo-500/60 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono text-indigo-300">{t.ticketNumber}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-sm border ${PRIORITY[t.priority]}`}>{t.priority}</span>
                    </span>
                    <span className="block text-xs font-semibold text-slate-100">{t.company || t.customerName}</span>
                    <span className="block text-[11px] text-slate-400 line-clamp-2">{t.type}: {t.description}</span>
                    <TicketDue ticket={t} clock={clock} />
                    {t.assignedTo && s !== 'Resolved' && <span className="block text-[11px] text-slate-500">With {t.assignedTo}</span>}
                    {!clock.targets && targetMinutes != null && overdue(t, targetMinutes) && <span className="block text-[10px] text-rose-300">Past the {targetMinutes} minute target</span>}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {shown && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div role="dialog" aria-label={`Ticket ${shown.ticketNumber}`} className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono text-indigo-300">{shown.ticketNumber} · {shown.status}</p>
                <h3 className="text-base font-bold text-white">{shown.company || shown.customerName}</h3>
                <p className="text-xs text-slate-400">{[shown.company ? shown.customerName : '', shown.accountNumber, shown.type, `${shown.priority} priority`].filter(Boolean).join(' · ')}</p>
              </div>
              <button type="button" aria-label="Close ticket" onClick={() => setOpenId(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-200 whitespace-pre-wrap">{shown.description}</p>
            <TicketClocks ticket={shown} clock={clock} />
            {shown.status !== 'Resolved' && <label className="flex items-center gap-2 text-xs text-slate-400">With <select value={shown.assignedTo || ''} onChange={(e) => { if (e.target.value) act(() => giveTicket(shown.id, e.target.value, me)); }} className={`${field} !w-auto`}>{!shown.assignedTo && <option value="">Nobody yet</option>}{[...new Set([...(shown.assignedTo ? [shown.assignedTo] : []), ...people])].map((p) => <option key={p}>{p}</option>)}</select></label>}
            {shown.status !== 'Resolved' && <SuggestedArticles text={shown.description} />}
            <ol className="space-y-1 border-l border-slate-800 pl-3 text-[11px] text-slate-400">
              {shown.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString(locale())}, {h.by}: {h.text}</li>)}
            </ol>
            <RecordTalk key={shown.id} kind="ticket" id={shown.id} />
            <label className="block text-[11px] text-slate-400 space-y-1">Note{shown.status !== 'Resolved' ? ' (needed to resolve it)' : ''}
              <textarea data-quick-customer={shown.contactId} rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
            </label>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
            {shown.status !== 'Resolved' && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => act(() => recordReply(shown.id, me, note))} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white">{shown.repliedAt ? 'Replied again' : 'I’ve replied to them'}</button>
              {(shown.repliedAt || isWaiting(shown)) && <button type="button" onClick={() => act(() => setWaiting(shown.id, !isWaiting(shown), me))} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-700 text-slate-200">{isWaiting(shown) ? 'They’ve got back to us' : 'Waiting for the customer'}</button>}
            </div>}
            <div className="flex flex-wrap gap-2">
              {TICKET_STATUSES.filter((s) => s !== shown.status).map((s) => (
                <button key={s} type="button" onClick={() => move(s)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${COLUMN[s].color}`}>{s === 'Resolved' ? 'Resolve' : shown.status === 'Resolved' ? `Reopen as ${s}` : `Move to ${s}`}</button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
