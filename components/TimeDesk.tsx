'use client';

// Time spent on customers' work: a timer or typed in, billable or not. Billing
// it is in Finance → Invoices, where unbilled time becomes a draft invoice.

import React, { useEffect, useState } from 'react';
import { Padlock } from './PrivateApps';
import { isLocked } from '../packages/storage/src/privateApps';
import { liveQuery } from 'dexie';
import { Pause, Play, Trash2 } from 'lucide-react';
import { dayHere, locale, taxWord } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { isDone } from '../packages/storage/src/workBoards';
import { loadWorkBoards } from '../packages/storage/src/workBoardStore';
import { onOf, SpentOn, deleteTime, isBilled, parseTime, saveTime, showTime, TimeEntry, Timer, TIMER_KEY, worth } from '../packages/storage/src/timeTracking';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const today = () => dayHere();
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const blank = () => ({ date: today(), time: '', contactId: '', note: '', billable: true, rate: '', on: '' });

export default function TimeDesk({ me }: { me: EmployeeProfile }) {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [timer, setTimer] = useState<Timer | null>(null);
  const [form, setForm] = useState(blank());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [work, setWork] = useState<{ group: string; items: { key: string; name: string; done: boolean }[] }[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    const s = liveQuery(() => Promise.all([db.tasks.toArray(), loadWorkBoards(me)])).subscribe({
      next: ([tasks, boards]) => setWork([
        { group: 'Your tasks', items: tasks.filter((t) => (t.assignee || '').trim().toLowerCase() === me.name.trim().toLowerCase()).map((t) => ({ key: `task:${t.id}`, name: t.title, done: t.status === 'Done' })) },
        ...boards.filter(({ board }) => !board.scope.startsWith('personal:') && board.fields.some((f) => f.type === 'hours' && !f.calc)).map(({ board, items }) => ({ group: isLocked(board.scope) ? `${board.name} (private)` : board.name, items: items.map((i) => ({ key: `item:${i.id}`, name: i.name, done: isDone(board, i) })) })),
      ]),
      error: () => {},
    });
    return () => s.unsubscribe();
  }, [me]);
  useEffect(() => {
    const s = liveQuery(() => Promise.all([db.timeEntries.toArray(), db.contacts.toArray(), db.invoices.toArray(), db.settings.get(TIMER_KEY)])).subscribe({
      next: ([e, c, i, t]) => { setEntries(e); setContacts(c.filter((x) => !x.isDeleted)); setInvoices(i); setTimer((t?.value as Timer) ?? null); },
      error: () => setMsg({ ok: false, text: 'Your time couldn’t be loaded. Reload the page to try again.' }),
    });
    return () => s.unsubscribe();
  }, []);
  useEffect(() => { if (!timer) return; const id = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(id); }, [timer]);

  const nameOf = (c: Contact) => c.company || c.name;
  const mine = entries.filter((e) => (e.employeeId != null ? e.employeeId === me.id : e.employeeName === me.name)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  // The rate last used for this customer, or for anyone.
  const pick = (contactId: string) => { const last = mine.find((e) => e.rate && String(e.contactId) === contactId) ?? mine.find((e) => e.rate); set({ contactId, ...(form.rate || !last ? {} : { rate: String(last.rate) }) }); };
  const start = async () => {
    setMsg(null);
    await db.settings.put({ key: TIMER_KEY, value: { startedAt: new Date().toISOString(), note: '' } satisfies Timer, updatedAt: new Date().toISOString() });
  };
  const elapsed = timer ? Math.max(0, Math.round((Date.now() - Date.parse(timer.startedAt)) / 60_000)) : 0;
  const stop = async () => {
    set({ time: showTime(Math.max(1, elapsed)), date: today() });
    await db.settings.delete(TIMER_KEY);
    setMsg({ ok: true, text: 'Timer stopped. Check the time, say what you did, and save it.' });
  };
  const open = work.map((g) => ({ ...g, items: g.items.filter((i) => !i.done) })).filter((g) => g.items.length);
  const workName = (o?: SpentOn) => o && work.flatMap((g) => g.items).find((i) => i.key === `${o.kind}:${o.id}`)?.name;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const minutes = parseTime(form.time);
      if (!minutes) throw new Error('Type the time as 1:30, 1.5 or 90m.');
      const c = contacts.find((x) => String(x.id) === form.contactId);
      await saveTime({ employeeId: me.id, employeeName: me.name, contactId: c?.id, customerName: c && nameOf(c), date: form.date, minutes, note: form.note.trim(), billable: form.billable, rate: form.billable ? Number(form.rate) || 0 : undefined, on: form.on ? { kind: form.on.startsWith('task:') ? 'task' : 'item', id: form.on.slice(5) } : undefined });
      setForm({ ...blank(), date: form.date, contactId: form.contactId, billable: form.billable, rate: form.rate, on: form.on });
      setMsg({ ok: true, text: 'Saved.' });
    } catch (err) { setMsg({ ok: false, text: why(err) }); }
  };
  const monday = (() => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  const week = mine.filter((e) => e.date >= monday);
  const waiting = mine.filter((e) => e.billable && !isBilled(e, invoices));

  return (
    <section aria-label="Time" className="space-y-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-bold">Time</h3><p className="text-xs text-slate-400">This week: <b className="tabular-nums text-slate-200">{showTime(week.reduce((t, e) => t + e.minutes, 0))}</b>. Not billed yet: <b className="tabular-nums text-slate-200">{gbp(waiting.reduce((t, e) => t + worth(e), 0))}</b>. Bill it from Invoices.</p></div>
        {timer ? <button onClick={stop} className={`${btn} bg-rose-500 text-white`}><Pause className="h-4 w-4" /> Stop the timer, {showTime(elapsed)}</button> : <button onClick={start} className={`${btn} bg-amber-500 text-slate-950`}><Play className="h-4 w-4" /> Start a timer</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}
      <form onSubmit={save} className="grid items-end gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>Day<input type="date" max={today()} className={input} value={form.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className={label}>How long<input className={input} placeholder="1:30, 1.5 or 90m" value={form.time} onChange={(e) => set({ time: e.target.value })} /></label>
        <label className={`${label} lg:col-span-2`}>What you did<input className={input} maxLength={200} value={form.note} onChange={(e) => set({ note: e.target.value })} /></label>
        <label className={label}>Customer<select className={input} value={form.contactId} onChange={(e) => pick(e.target.value)}><option value="">None</option>{[...contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
        {open.length > 0 && <label className={label}>Task or board item (optional)<select className={input} value={form.on} onChange={(e) => set({ on: e.target.value })}><option value="">None</option>{open.map((g) => <optgroup key={g.group} label={g.group}>{g.items.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}</optgroup>)}</select></label>}
        <label className="flex items-center gap-2 py-2 text-xs text-slate-300"><input type="checkbox" checked={form.billable} onChange={(e) => set({ billable: e.target.checked })} /> Bill the customer</label>
        <label className={label}>Rate an hour, before {taxWord()} ({homeUnit()})<input type="number" min="0" step="0.01" disabled={!form.billable} className={`${input} disabled:opacity-40`} value={form.rate} onChange={(e) => set({ rate: e.target.value })} /></label>
        <button className={`${btn} justify-center bg-emerald-500 text-slate-950`}>Save time</button>
      </form>
      {!mine.length && <p className="text-xs text-slate-400">Nothing recorded yet.</p>}
      <ul className="divide-y divide-slate-800 text-xs">
        {mine.slice(0, 100).map((e) => {
          const billed = isBilled(e, invoices);
          const inv = billed ? invoices.find((i) => i.id === e.invoiceId) : undefined;
          return (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0 flex-1"><span className="block">{e.note}{e.locked && <> <Padlock /></>}</span><span className="block text-slate-400">{ukDate(e.date)}{e.customerName ? ` · ${e.customerName}` : ''}{workName(onOf(e)) ? ` · ${workName(onOf(e))}` : ''} · {!e.billable ? 'not billable' : billed ? (inv?.number ? `on ${inv.number}` : 'on a draft invoice') : `${gbp(worth(e))} to bill`}</span></span>
              <b className="tabular-nums">{showTime(e.minutes)}</b>
              {!billed && <button aria-label={`Delete ${e.note}`} onClick={async () => { if (!confirm('Delete this time?')) return; try { await deleteTime(e.id); } catch (err) { setMsg({ ok: false, text: why(err) }); } }} className="text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
