'use client';

// Employee Hub → Clock in: clock yourself in and out, put a mistake right, and,
// for whoever runs the rota, check everybody's week (clock.ts).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, ChevronRight, Coffee, Download, LogIn, LogOut } from 'lucide-react';
import { cancelClocking, checkWeek, clockIn, Clocking, clockOut, clockPeople, endBreak, fixTimes, forgot, hoursRows, isOpen, mayCheck, startBreak, timeAt, WeekRow, weekRows, worked } from '../packages/storage/src/clock';
import { dayHere, locale } from '../packages/storage/src/country';
import { downloadCsv } from '../packages/storage/src/csv';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addDay, Shift, weekOf } from '../packages/storage/src/rota';
import { showTime } from '../packages/storage/src/timeTracking';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const show = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
const longDay = (d: string) => show(d, { weekday: 'long', day: 'numeric', month: 'long' });
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Run = (f: () => Promise<string>) => Promise<boolean>;
interface Editing { who: { id: number; name: string }; date: string; c?: Clocking }

export default function ClockDesk({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<{ people: EmployeeProfile[]; shifts: Shift[]; clockings: Clocking[] } | null>(null), [failed, setFailed] = useState(false);
  const [day, setDay] = useState(dayHere), [now, setNow] = useState(Date.now), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [edit, setEdit] = useState<Editing | null>(null), [open, setOpen] = useState<number | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => { const [people, shifts, clockings] = await Promise.all([db.employees.toArray(), db.shifts.toArray(), db.clockings.toArray()]); return { people, shifts, clockings }; }).subscribe({ next: (x) => { setD(x); setNow(Date.now()); }, error: () => setFailed(true) });
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => { s.unsubscribe(); clearInterval(t); };
  }, []);
  // On a phone it's a long way down, and it's the first thing somebody needs.
  const top = useRef<HTMLElement>(null), ready = !!d;
  useEffect(() => { if (ready && window.innerWidth < 768) top.current?.scrollIntoView({ block: 'start' }); }, [ready]);
  const who = d?.people.find((p) => p.id === me.id) ?? me;
  const team = useMemo(() => (d ? clockPeople(who, d.people).filter((p) => p.id !== me.id || mayCheck(who, me.id!, d.people)) : []), [d, who, me.id]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">The hours couldn’t be opened. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;
  const run: Run = async (f) => { setBusy(true); setMsg(null); try { setMsg({ ok: true, text: await f() }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } finally { setBusy(false); } };
  const week = weekOf(day), on = d.clockings.filter((c) => c.employeeId === me.id && isOpen(c)).sort((a, b) => b.in.localeCompare(a.in))[0], late = on && forgot(on, now);
  const mine = weekRows([{ id: me.id, name: me.name }], d.shifts, d.clockings, day, now)[0], rows = weekRows(team, d.shifts, d.clockings, day, now);
  const own = team.some((p) => p.id === me.id);
  const said1 = msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${msg.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>;
  return (
    <section ref={top} aria-label="Clock in" className="scroll-mt-4 space-y-4 text-slate-100">
      <div className={`${card} flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <h3 className="text-base font-bold">{!on ? 'You aren’t clocked in' : late ? 'You didn’t clock out' : on.breakFrom ? 'You’re on a break' : 'You’re clocked in'}</h3>
          <p className="text-sm text-slate-300">{!on ? 'Press Clock in when you start work.' : late ? `You clocked in on ${longDay(on.date)} at ${timeAt(on.in)}. Say when you finished.` : on.breakFrom ? `Since ${timeAt(on.breakFrom)}. You started work at ${timeAt(on.in)}.` : <>Since {timeAt(on.in)}. <b className="tabular-nums">{showTime(worked(on, now))}</b> worked so far{on.breakMinutes ? `, with ${on.breakMinutes} minutes’ break taken off` : ''}.</>}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!on && <button disabled={busy} className={`${main} px-6 py-3 text-sm`} onClick={() => run(async () => `Clocked in at ${timeAt((await clockIn(me)).in)}.`)}><LogIn className="h-4 w-4" /> Clock in</button>}
          {on && late && <button className={main} onClick={() => setEdit({ who: { id: me.id!, name: me.name }, date: on.date, c: on })}>Say when I finished</button>}
          {on && !late && <><button disabled={busy} className={`${quiet} px-4 py-3 text-sm`} onClick={() => run(async () => { if (on.breakFrom) { await endBreak(me.id!); return 'Back to work.'; } await startBreak(me.id!); return 'Enjoy your break.'; })}><Coffee className="h-4 w-4" /> {on.breakFrom ? 'End break' : 'Start break'}</button><button disabled={busy} className={`${main} px-6 py-3 text-sm`} onClick={() => run(async () => { const c = await clockOut(me.id!); return `Clocked out at ${timeAt(c.out!)}. That’s ${showTime(worked(c))}.`; })}><LogOut className="h-4 w-4" /> Clock out</button></>}
        </div>
      </div>
      {said1}
      {edit && <TimesForm key={edit.c?.id ?? edit.date} e={edit} me={me} run={run} onClose={() => setEdit(null)} />}
      <div className="flex flex-wrap items-center gap-2">
        <button aria-label="Week before" onClick={() => setDay(addDay(day, -7))} className={quiet}><ChevronLeft className="h-4 w-4" /></button>
        <h3 className="text-sm font-bold">Week of {show(week[0], { day: 'numeric', month: 'long', year: 'numeric' })}</h3>
        <button aria-label="Week after" disabled={week[6] >= dayHere()} onClick={() => setDay(addDay(day, 7))} className={quiet}><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className={card}>
        <h4 className="text-sm font-bold">Your hours: {showTime(mine.minutes)}</h4>
        <Days r={mine} now={now} onEdit={(date, c) => setEdit({ who: mine.person, date, c })} may={(c) => own || !c.checkedAt} />
      </div>
      {rows.length > 0 && (
        <div className={`${card} space-y-3`} role="region" aria-label="Everybody’s hours">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-sm font-bold">Everybody’s hours</h4><p className="max-w-2xl text-xs text-slate-400">Compare the week with the rota, put mistakes right, then check it. After that only a manager can change it.</p></div><button className={quiet} disabled={!rows.some((r) => r.minutes)} onClick={() => downloadCsv(hoursRows(rows), `hours-${week[0]}.csv`)}><Download className="h-3.5 w-3.5" /> For payroll</button></div>
          <ul className="divide-y divide-slate-800">
            {rows.map((r) => (
              <li key={r.person.id} className="py-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <button aria-expanded={open === r.person.id} onClick={() => setOpen(open === r.person.id ? null : r.person.id)} className="min-w-0 flex-1 basis-48 text-left"><span className="block font-semibold underline decoration-slate-600 underline-offset-4">{r.person.name}</span><span className="block text-xs text-slate-400">{[r.planned ? `${showTime(r.planned)} on the rota` : 'Not on the rota', r.open ? 'clocked in now' : '', r.notes ? `${r.notes} to look at` : ''].filter(Boolean).join(', ')}</span></button>
                  <b className="tabular-nums">{showTime(r.minutes)}</b>
                  {r.toCheck ? <button disabled={busy} className={quiet} aria-label={`Check ${r.person.name}’s hours`} onClick={() => run(async () => { const n = await checkWeek(me, r.person.id, day); return `Checked ${n} for ${r.person.name}.`; })}>Check</button> : <span className="w-16 text-center text-xs text-slate-400">{r.minutes ? 'Checked' : ''}</span>}
                </div>
                {r.over48 && <p className="text-xs text-amber-300">More than 48 hours. The limit is 48 a week on average, unless they’ve agreed to more in writing.</p>}
                {open === r.person.id && <Days r={r} now={now} onEdit={(date, c) => setEdit({ who: r.person, date, c })} may={() => true} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="max-w-3xl text-xs text-slate-400">Only the times are kept: no location and no pictures. They come from the clock on this computer. Breaks are taken off, so add them back in payroll if you pay for them. Your team can see clocked times, the same as the rota.</p>
    </section>
  );
}

function Days({ r, now, onEdit, may }: { r: WeekRow; now: number; onEdit: (date: string, c?: Clocking) => void; may: (c: Clocking) => boolean }) {
  const today = dayHere(now);
  return (
    <ul className="mt-2 divide-y divide-slate-800/60 text-xs">
      {r.days.filter((x) => x.date <= today).map((x) => (
        <li key={x.date} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2">
          <span className="w-36 shrink-0 text-slate-300">{longDay(x.date)}{x.shifts.length > 0 && <span className="block text-slate-400">Rota {x.shifts.map((s) => `${s.start} to ${s.end}`).join(', ')}</span>}</span>
          <span className="min-w-0 flex-1 space-y-1">
            {x.clockings.map((c) => (
              <span key={c.id} className="block">
                <span className={`tabular-nums ${c.cancelled ? 'text-slate-400 line-through' : ''}`}>{timeAt(c.in)} to {c.out ? timeAt(c.out) : 'now'}{c.breakMinutes ? `, ${c.breakMinutes} minutes’ break` : ''}</span>
                {c.checkedBy && <span className="text-slate-400"> · checked by {c.checkedBy}</span>}
                {!c.cancelled && (c.out || forgot(c, now)) && may(c) && <button className="ml-2 text-slate-300 underline" onClick={() => onEdit(x.date, c)} aria-label={`Change ${timeAt(c.in)} on ${longDay(x.date)}`}>Change</button>}
                {c.fixes.map((f, n) => <span key={n} className="block text-slate-400">{f.by}: {f.why}{f.was ? ` (it said ${timeAt(f.was.in)} to ${f.was.out ? timeAt(f.was.out) : 'not clocked out'})` : ' (typed in)'}</span>)}
              </span>
            ))}
            {x.notes.map((t) => <span key={t} className="block text-amber-300">{t}</span>)}
            {!x.clockings.some((c) => isOpen(c)) && <button className="text-slate-400 underline hover:text-white" onClick={() => onEdit(x.date)} aria-label={`Add time on ${longDay(x.date)} for ${r.person.name}`}>Add time</button>}
          </span>
          <b className="tabular-nums">{x.minutes ? showTime(x.minutes) : ''}</b>
        </li>
      ))}
    </ul>
  );
}

function TimesForm({ e, me, run, onClose }: { e: Editing; me: EmployeeProfile; run: Run; onClose: () => void }) {
  const [f, setF] = useState({ date: e.date, start: e.c ? timeAt(e.c.in) : '', end: e.c?.out ? timeAt(e.c.out) : '', breakMinutes: String(e.c?.breakMinutes ?? 0), why: '' });
  const set = (k: keyof typeof f) => (x: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: x.target.value });
  const save = async (x: React.FormEvent) => { x.preventDefault(); if (await run(async () => { await fixTimes(me, e.who.id, { date: f.date, start: f.start, end: f.end, breakMinutes: f.breakMinutes.trim() === '' ? 0 : Number(f.breakMinutes) }, f.why, e.c?.id); return 'Saved.'; })) onClose(); };
  return (
    <form onSubmit={save} aria-label={e.c ? 'Change the times' : 'Add time'} className={`${card} space-y-3 border-amber-500/40`}>
      <h4 className="text-sm font-bold">{e.c ? 'Change the times' : 'Add time'} for {e.who.id === me.id ? 'you' : e.who.name}</h4>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className={label}>Day<input type="date" max={dayHere()} className={input} value={f.date} onChange={set('date')} /></label>
        <label className={label}>Started<input type="time" className={input} value={f.start} onChange={set('start')} /></label>
        <label className={label}>Finished<input type="time" className={input} value={f.end} onChange={set('end')} /></label>
        <label className={label}>Break, minutes<input type="number" min="0" className={input} value={f.breakMinutes} onChange={set('breakMinutes')} /></label>
      </div>
      <label className={label}>Why<input maxLength={200} placeholder="Forgot to clock out" className={input} value={f.why} onChange={set('why')} /></label>
      <p className="text-xs text-slate-400">What it said before is kept, with your name and the reason. A finish before the start means the next day.</p>
      <div className="flex flex-wrap gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button>{e.c && <button type="button" className={`${btn} text-slate-300 hover:text-rose-300`} onClick={async () => { if (await run(async () => { await cancelClocking(me, e.c!.id, f.why); return 'Taken out of the hours.'; })) onClose(); }}>This shouldn’t be here</button>}</div>
    </form>
  );
}
