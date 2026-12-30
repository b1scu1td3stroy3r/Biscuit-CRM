'use client';

// On the rota: offer a shift, say you'll do somebody else's, and, for whoever
// writes the rota, agree it (shiftSwaps.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeftRight } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db, EmployeeProfile, LeaveRequest } from '../packages/storage/src/db';
import { Shift, startsAt } from '../packages/storage/src/rota';
import { backOut, decideSwap, live, mayDecide, offerShift, ShiftSwap, swapWarnings, takeShift } from '../packages/storage/src/shiftSwaps';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const words = (s: Pick<Shift, 'date' | 'start' | 'end'>) => `${new Date(`${s.date}T12:00:00Z`).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}, ${s.start} to ${s.end}`;
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;

export default function ShiftSwaps({ me, people, shifts, leave }: { me: EmployeeProfile; people: EmployeeProfile[]; shifts: Shift[]; leave: LeaveRequest[] }) {
  const [all, setAll] = useState<ShiftSwap[]>([]), [asking, setAsking] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [f, setF] = useState({ shift: '', to: '', why: '' });
  useEffect(() => { const s = liveQuery(() => db.shiftSwaps.toArray()).subscribe({ next: setAll, error: () => setMsg({ ok: false, text: 'Shift swaps couldn’t be opened. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, []);
  const now = Date.now(), who = people.find((p) => p.id === me.id) ?? me, on = all.filter((s) => live(s, shifts, now)).sort((a, b) => a.shift.date.localeCompare(b.shift.date));
  const mine = shifts.filter((s) => s.employeeId === me.id && s.publishedAt && startsAt(s) > now).sort((a, b) => startsAt(a) - startsAt(b)), free = mine.filter((s) => !on.some((x) => x.shiftId === s.id));
  const act: Act = async (fn, ok) => { setMsg(null); try { await fn(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  const others = people.filter((p) => p.id !== me.id && p.status !== 'Dormant').sort((a, b) => a.name.localeCompare(b.name));
  // Answers to what they asked, for a week.
  const done = all.filter((s) => (s.fromId === me.id || s.takenById === me.id) && (s.state === 'agreed' || s.state === 'declined') && now - Date.parse(s.updatedAt) < 7 * 86_400_000);
  const decide = on.filter((s) => mayDecide(who, s, people)), offers = on.filter((s) => s.state === 'asked' && s.fromId !== me.id && (s.toId == null || s.toId === me.id)), ours = on.filter((s) => (s.fromId === me.id || s.takenById === me.id) && !decide.includes(s));
  if (!mine.length && !on.length && !done.length && !msg) return null;
  const ask = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => offerShift(me, f.shift, { toId: f.to ? Number(f.to) : undefined, why: f.why }), 'Asked. Your team will see it once team sync has run.')) { setAsking(false); setF({ shift: '', to: '', why: '' }); } };
  return (
    <section aria-label="Shift swaps" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Shift swaps</h3>{free.length > 0 && !asking && <button className={quiet} onClick={() => { setMsg(null); setF({ ...f, shift: free[0].id }); setAsking(true); }}><ArrowLeftRight className="h-3.5 w-3.5" /> Ask to swap a shift</button>}</div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {asking && (
        <form onSubmit={ask} className="grid items-end gap-3 sm:grid-cols-3">
          <label className={label}>Which shift<select className={input} value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })}>{free.map((s) => <option key={s.id} value={s.id}>{words(s)}</option>)}</select></label>
          <label className={label}>Who to ask<select className={input} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}><option value="">Anybody</option>{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className={label}>Why (optional, your team can read it)<input maxLength={200} className={input} value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} /></label>
          <div className="flex gap-2 sm:col-span-3"><button className={main}>Ask</button><button type="button" className={quiet} onClick={() => setAsking(false)}>Cancel</button></div>
        </form>
      )}
      <ul className="space-y-3 text-sm">
        {decide.map((s) => <Decide key={s.id} s={s} warn={swapWarnings(s, shifts, people, leave)} act={act} me={who} />)}
        {offers.map((s) => <Offer key={s.id} s={s} mine={free} act={act} me={me} />)}
        {ours.map((s) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-2"><span>{s.fromId === me.id ? <>You asked to swap {words(s.shift)}. {s.state === 'taken' ? `${s.takenByName} said yes. It’s waiting to be agreed.` : 'Nobody’s said yes yet.'}</> : <>You said you’d do {words(s.shift)} for {s.fromName}. It’s waiting to be agreed.</>}</span><button className={quiet} onClick={() => act(() => backOut(me, s.id), 'Done.')}>{s.fromId === me.id ? 'I’ll do it after all' : 'I can’t after all'}</button></li>)}
        {done.map((s) => <li key={s.id} className="text-xs text-slate-300">{s.state === 'agreed' ? `${s.decidedBy} agreed: ${s.takenByName} is doing ${words(s.shift)}${s.forShift ? `, and ${s.fromName} is doing ${words(s.forShift)}` : ''}.` : `${s.decidedBy} said no to swapping ${words(s.shift)}${s.note ? `: ${s.note}` : '.'}`}</li>)}
      </ul>
      {!decide.length && !offers.length && !ours.length && !done.length && !asking && <p className="text-xs text-slate-400">Nobody’s asking to swap.</p>}
    </section>
  );
}

function Offer({ s, mine, act, me }: { s: ShiftSwap; mine: Shift[]; act: Act; me: EmployeeProfile }) {
  const [back, setBack] = useState('');
  return (
    <li className="space-y-2"><p>{s.fromName} wants somebody to do {words(s.shift)}.{s.why ? ` “${s.why}”` : ''}</p>
      <div className="flex flex-wrap items-end gap-2">{mine.length > 0 && <label className={label}>For one of yours?<select className={input} value={back} onChange={(e) => setBack(e.target.value)}><option value="">No, I’ll just do it</option>{mine.map((x) => <option key={x.id} value={x.id}>{words(x)}</option>)}</select></label>}<button className={main} aria-label={`I’ll do it: ${s.fromName}’s shift`} onClick={() => act(() => takeShift(me, s.id, back || undefined), 'Thanks. It’s waiting to be agreed.')}>I’ll do it</button></div>
    </li>
  );
}
function Decide({ s, warn, act, me }: { s: ShiftSwap; warn: string[]; act: Act; me: EmployeeProfile }) {
  const [note, setNote] = useState('');
  return (
    <li className="space-y-2 rounded-lg border border-amber-500/40 p-3">
      <p><b>To agree:</b> {s.takenByName} would do {s.fromName}’s {words(s.shift)}{s.forShift ? `, and ${s.fromName} would do ${s.takenByName}’s ${words(s.forShift)}` : ''}.{s.why ? ` “${s.why}”` : ''}</p>
      {warn.length > 0 && <ul className="list-inside list-disc text-xs text-amber-300">{warn.map((w) => <li key={w}>{w}</li>)}</ul>}
      <div className="flex flex-wrap items-end gap-2"><label className={label}>Anything to say (optional)<input maxLength={200} className={input} value={note} onChange={(e) => setNote(e.target.value)} /></label><button className={main} onClick={() => act(() => decideSwap(me, s.id, true, note), 'Agreed, and the rota’s changed.')}>{warn.length ? 'Agree anyway' : 'Agree'}</button><button className={quiet} onClick={() => act(() => decideSwap(me, s.id, false, note), 'Turned down. The rota hasn’t changed.')}>Turn down</button></div>
    </li>
  );
}
