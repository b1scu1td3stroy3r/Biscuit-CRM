'use client';

// Employee Hub → Rota: who's working when. Everyone sees what's been
// published. Team leaders and above write it, a week at a time.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Plus, Printer, Send, Trash2, X } from 'lucide-react';
import { dayHere, locale, inUK } from '../packages/storage/src/country';
import { printHtml } from '../lib/printWindow';
import { db, EmployeeProfile, LeaveRequest } from '../packages/storage/src/db';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { isMine } from '../packages/storage/src/leave';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { addDay, rotaHtml, Shift, shiftHours, shiftProblem, shiftWarnings, showHours, weekOf } from '../packages/storage/src/rota';
import ShiftSwaps from './ShiftSwaps';
import { copyWeek, deleteShift, publishWeek, rotaPeople, saveShift } from '../packages/storage/src/rotaStore';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const today = () => dayHere();
const show = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Data { people: EmployeeProfile[]; shifts: Shift[]; leave: LeaveRequest[] }
interface Draft { id?: string; employeeId?: number; date: string; start: string; end: string; breakMinutes: string; what: string; published?: boolean }

export default function RotaDesk({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState(today);
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<Draft | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [business, setBusiness] = useState('');
  useEffect(() => {
    ourBankHolidays().then(setHolidays).catch(() => {});
    loadInvoiceSettings().then((s) => setBusiness(s.company.name)).catch(() => {});
    const s = liveQuery(async () => { const [people, shifts, leave] = await Promise.all([db.employees.toArray(), db.shifts.toArray(), db.leaveRequests.toArray()]); return { people, shifts, leave }; }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const mine = useMemo(() => (d ? rotaPeople(d.people.find((p) => p.id === me.id) ?? me, d.people) : []), [d, me]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">The rota couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading the rota…</p>;

  const week = weekOf(day), writes = mine.length > 0, t = today();
  const visible = d.shifts.filter((s) => s.publishedAt || (writes && (s.employeeId == null || mine.some((p) => p.id === s.employeeId))));
  const inWeek = visible.filter((s) => week.includes(s.date));
  // Whoever this person manages, then anyone else who's working that week.
  const rows = [...mine, ...d.people.filter((p) => p.status !== 'Dormant' && !mine.some((m) => m.id === p.id) && (inWeek.some((s) => s.employeeId === p.id) || p.id === me.id))];
  const waiting = inWeek.filter((s) => !s.publishedAt).length;
  const next = d.shifts.filter((s) => s.publishedAt && s.employeeId === me.id && s.date >= t).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`)).slice(0, 5);
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: why(e) }); } finally { setBusy(false); } };
  const add = (date: string, employeeId?: number) => { const last = [...d.shifts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]; setNote(null); setForm({ date, employeeId, start: last?.start ?? '09:00', end: last?.end ?? '17:00', breakMinutes: String(last?.breakMinutes ?? 30), what: '' }); };
  const cell = (date: string, p?: EmployeeProfile) => {
    const can = writes && (!p || mine.some((m) => m.id === p.id)), off = p && d.leave.find((l) => l.status === 'Approved' && isMine(l, p) && l.startDate <= date && l.endDate >= date);
    const here = inWeek.filter((s) => s.date === date && (s.employeeId ?? undefined) === p?.id).sort((a, b) => a.start.localeCompare(b.start));
    return (
      <td key={date} className={`min-w-28 space-y-1 border-l border-slate-800 p-1.5 align-top ${date === t ? 'bg-amber-500/5' : ''}`}>
        {off && <span className="block rounded-sm bg-slate-800 px-1.5 py-1 text-slate-300">{off.halfStart || off.halfEnd ? 'Half day off' : 'On leave'}</span>}
        {here.map((s) => {
          const warn = can ? shiftWarnings(s, d.shifts, p, d.leave) : [];
          const text = <><span className="block font-semibold tabular-nums">{s.start} to {s.end}{warn.length > 0 && <AlertTriangle aria-label="Something to check" className="ml-1 inline h-3 w-3 text-amber-300" />}</span>{s.what && <span className="block break-words text-slate-300">{s.what}</span>}{!s.publishedAt && <span className="block text-amber-200">Draft</span>}</>;
          const look = `block w-full rounded-sm px-1.5 py-1 text-left ${s.publishedAt ? 'bg-sky-500/15 text-sky-100' : 'border border-dashed border-amber-400/50 text-slate-100'}`;
          return can ? <button key={s.id} className={`${look} hover:brightness-125`} onClick={() => { setNote(null); setForm({ id: s.id, employeeId: s.employeeId, date: s.date, start: s.start, end: s.end, breakMinutes: String(s.breakMinutes), what: s.what ?? '', published: !!s.publishedAt }); }}>{text}</button> : <span key={s.id} className={look}>{text}</span>;
        })}
        {can && <button aria-label={`Add a shift for ${p?.name ?? 'nobody yet'} on ${show(date, { weekday: 'long', day: 'numeric', month: 'long' })}`} onClick={() => add(date, p?.id)} className="rounded-sm px-1 py-0.5 text-slate-500 hover:bg-slate-800 hover:text-white"><Plus className="h-3.5 w-3.5" /></button>}
      </td>
    );
  };
  const print = () => { if (!printHtml(rotaHtml(week, rows, inWeek, business))) setNote({ ok: false, text: 'Your browser blocked the window. Allow pop-ups for Biscuit CRM, then try again.' }); };
  return (
    <section aria-label="Rota" className="space-y-4 text-slate-100">
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
        <h3 className="text-sm font-bold">Your next shifts</h3>
        {next.length ? <ul className="mt-1 text-xs text-slate-300">{next.map((s) => <li key={s.id}>{show(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}, {s.start} to {s.end}{s.what ? `, ${s.what}` : ''}</li>)}</ul> : <p className="mt-1 text-xs text-slate-400">None published yet.</p>}
      </div>
      <ShiftSwaps me={me} people={d.people} shifts={d.shifts} leave={d.leave} />
      <div className="flex flex-wrap items-center gap-2">
        <button aria-label="Week before" onClick={() => setDay(addDay(day, -7))} className={quiet}><ChevronLeft className="h-4 w-4" /></button>
        <h3 className="text-sm font-bold">Week of {show(week[0], { day: 'numeric', month: 'long', year: 'numeric' })}</h3>
        <button aria-label="Week after" onClick={() => setDay(addDay(day, 7))} className={quiet}><ChevronRight className="h-4 w-4" /></button>
        {!week.includes(t) && <button onClick={() => setDay(t)} className={quiet}>This week</button>}
        <span className="ml-auto flex flex-wrap gap-2">
          {writes && <button disabled={busy} onClick={() => act(async () => { const { added, skipped } = await copyWeek(me, addDay(week[0], -7), week[0]); return `${added ? `Copied ${added} ${added === 1 ? 'shift' : 'shifts'} from the week before, as drafts.` : 'Nothing new to copy from the week before.'}${skipped.length ? ` Left out: ${skipped.join('; ')}.` : ''}`; })} className={quiet}><Copy className="h-3.5 w-3.5" /> Copy the week before</button>}
          <button onClick={print} disabled={!inWeek.some((s) => s.publishedAt)} className={quiet}><Printer className="h-3.5 w-3.5" /> Print</button>
          {writes && <button disabled={busy || !waiting} onClick={() => act(async () => { const n = await publishWeek(me, week[0]); return `Published ${n} ${n === 1 ? 'shift' : 'shifts'}. Your team will see ${n === 1 ? 'it' : 'them'} once team sync has run.`; })} className={`${btn} bg-amber-500 text-slate-950`}><Send className="h-3.5 w-3.5" /> Publish{waiting ? ` ${waiting}` : ''}</button>}
        </span>
      </div>
      {note && <p role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-xs">
          <thead className="bg-slate-900 text-slate-400"><tr><th scope="col" className="min-w-32 px-3 py-2 text-left">Person</th>{week.map((x) => <th key={x} scope="col" className={`border-l border-slate-800 px-2 py-2 text-left ${x === t ? 'text-amber-300' : ''}`}>{show(x, { weekday: 'short', day: 'numeric', month: 'short' })}{holidays.has(x) && <span className="block font-normal text-amber-200">{inUK() ? 'Bank holiday' : 'Public holiday'}</span>}</th>)}</tr></thead>
          <tbody>
            {rows.map((p) => { const total = inWeek.filter((s) => s.employeeId === p.id && !shiftProblem(s)).reduce((n, s) => n + shiftHours(s), 0); return <tr key={p.id} className="border-t border-slate-800"><th scope="row" className="px-3 py-2 text-left align-top"><span className="block text-sm font-semibold text-slate-100">{p.name}</span><span className={total > 48 ? 'font-normal text-amber-200' : 'font-normal text-slate-400'}>{total ? showHours(total) : 'Nothing'}</span></th>{week.map((x) => cell(x, p))}</tr>; })}
            {(writes || inWeek.some((s) => s.employeeId == null)) && <tr className="border-t border-slate-800"><th scope="row" className="px-3 py-2 text-left align-top text-sm font-semibold text-slate-300">Nobody yet</th>{week.map((x) => cell(x))}</tr>}
          </tbody>
        </table>
      </div>
      {writes ? <p className="text-xs text-slate-400">Drafts stay on this computer until you publish them. After that, changes reach the team by themselves. The warnings use the usual limits for people over 18. Biscuit CRM doesn’t know anyone’s age: under-18s can’t work more than 8 hours a day or 40 a week.</p> : <p className="text-xs text-slate-400">Your manager publishes the rota. Ask them about swaps, or about a shift that’s down as “Nobody yet”.</p>}
      {form && <ShiftForm me={me} f={form} d={d} mine={mine} onClose={(text) => { setForm(null); if (text) setNote({ ok: true, text }); }} />}
    </section>
  );
}

function ShiftForm({ me, f: first, d, mine, onClose }: { me: EmployeeProfile; f: Draft; d: Data; mine: EmployeeProfile[]; onClose: (text?: string) => void }) {
  const [f, setF] = useState(first);
  const [error, setError] = useState('');
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [onClose]);
  const set = (p: Partial<Draft>) => setF((x) => ({ ...x, ...p }));
  const shift = { employeeId: f.employeeId, date: f.date, start: f.start, end: f.end, breakMinutes: f.breakMinutes.trim() === '' ? 0 : Number(f.breakMinutes), what: f.what };
  const bad = shiftProblem(shift), person = mine.find((p) => p.id === f.employeeId);
  const warn = bad ? [] : shiftWarnings({ ...shift, id: f.id ?? '', createdAt: '', updatedAt: '' }, d.shifts, person, d.leave);
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await saveShift(me, shift, f.id); onClose(f.published ? 'Changed. The team will see it once team sync has run.' : 'Saved as a draft.'); } catch (err) { setError(why(err)); } };
  const remove = async () => { if (!confirm(f.published ? 'Delete this shift? The team can already see it, so tell them too.' : 'Delete this shift?')) return; try { await deleteShift(me, f.id!); onClose('Deleted.'); } catch (err) { setError(why(err)); } };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" role="dialog" aria-modal="true" aria-label={f.id ? 'Change the shift' : 'Add a shift'}>
      <form onSubmit={save} className="mt-10 w-full max-w-md space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between"><h3 className="text-sm font-bold">{f.id ? 'Change the shift' : 'Add a shift'}</h3><button type="button" onClick={() => onClose()} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        <label className={label}>Who<select className={input} value={f.employeeId ?? ''} onChange={(e) => set({ employeeId: e.target.value ? Number(e.target.value) : undefined })}><option value="">Nobody yet</option>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className={label}>Day<input type="date" required className={input} value={f.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <div className="grid grid-cols-3 gap-2">
          <label className={label}>Starts<input type="time" required className={input} value={f.start} onChange={(e) => set({ start: e.target.value })} /></label>
          <label className={label}>Ends<input type="time" required className={input} value={f.end} onChange={(e) => set({ end: e.target.value })} /></label>
          <label className={label}>Break, minutes<input type="number" min="0" step="5" className={input} value={f.breakMinutes} onChange={(e) => set({ breakMinutes: e.target.value })} /></label>
        </div>
        <label className={label}>Where or what (optional)<input maxLength={120} className={input} placeholder="Shop floor" value={f.what} onChange={(e) => set({ what: e.target.value })} /></label>
        {!bad && <p className="text-xs text-slate-400">{showHours(shiftHours(shift))} without the break{f.end <= f.start ? ', ending the next day' : ''}.</p>}
        {warn.length > 0 && <ul role="status" className="space-y-1 text-xs text-amber-200">{warn.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {w}</li>)}</ul>}
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2"><button className={`${btn} bg-amber-500 text-slate-950`}>{warn.length ? 'Save anyway' : 'Save'}</button>{f.id && <button type="button" onClick={remove} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}</div>
      </form>
    </div>
  );
}
