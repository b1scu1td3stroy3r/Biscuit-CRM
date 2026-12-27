'use client';

// How full the team's weeks are, and whether there's room for more. For
// managers, and only about the people they manage and themselves.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { loadLeaveSettings, ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { rank, scopeOf } from '../packages/storage/src/progression';
import { findRef, loadWorkBoards } from '../packages/storage/src/workBoardStore';
import { canTakeOn, collectWork, Load, loadOf, Pattern, planWorkload, Source, Week, weeksTo } from '../packages/storage/src/workload';
import type { LeaveRequest } from '../packages/storage/src/db';

const HOURS_KEY = 'biscuit_hours_per_day';
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const card = 'rounded-xl border border-slate-800 bg-slate-950/60 p-4';
const BAR: Record<Load, string> = { away: 'bg-slate-700', free: 'bg-emerald-500', busy: 'bg-sky-500', full: 'bg-amber-500', over: 'bg-rose-500' };
const WORD: Record<Load, string> = { away: 'Off', free: 'Has room', busy: 'Busy', full: 'Full', over: 'Too much' };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

interface Data extends Source { leave: LeaveRequest[] }

export default function WorkloadPanel({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [perDay, setPerDay] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [ask, setAsk] = useState({ hours: '', by: '' });
  const today = new Date().toLocaleDateString('sv-SE');
  useEffect(() => {
    (async () => {
      const [s, bankHolidays, saved] = await Promise.all([loadLeaveSettings(), ourBankHolidays(), db.settings.get(HOURS_KEY)]);
      const hoursPerDay = Number(saved?.value) > 0 ? Number(saved!.value) : 7.5;
      setPerDay(String(hoursPerDay)); setPattern({ workDays: s.workDays, bankHolidays, hoursPerDay });
    })().catch(() => setFailed(true));
    const s = liveQuery(async () => {
      const [people, jobs, tasks, leave, boards] = await Promise.all([db.employees.toArray(), db.jobs.toArray(), db.tasks.toArray(), db.leaveRequests.toArray(), loadWorkBoards(me)]);
      return { people, jobs, tasks, leave, boards, find: (r: any) => findRef(people, r) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me]);

  const team = useMemo(() => {
    if (!d) return [];
    const mine = d.people.find((p) => p.id === me.id);
    return [...(mine ? [mine] : []), ...scopeOf(me, d.people)].filter((p) => p.status !== 'Dormant');
  }, [d, me]);
  const work = useMemo(() => (d ? collectWork(d) : []), [d]);
  const rows = useMemo(() => (d && pattern ? planWorkload(team, work, d.leave, pattern, today, 6) : []), [d, team, work, pattern, today]);
  const hours = Number(ask.hours);
  const fit = d && pattern && hours > 0 && ask.by >= today ? canTakeOn(planWorkload(team, work, d.leave, pattern, today, weeksTo(today, ask.by)), hours, ask.by) : null;
  if (failed) return <p role="alert" className="text-sm text-rose-300">The workload couldn’t be loaded. Reload the page to try again.</p>;
  if (!d || !pattern) return <p className="text-xs text-slate-400">Loading…</p>;

  const nobody = work.filter((w) => w.personId == null);
  const savePerDay = async () => {
    const n = Number(perDay);
    if (!(n > 0 && n <= 24)) { setPerDay(String(pattern.hoursPerDay)); return; }
    await db.settings.put({ key: HOURS_KEY, value: n, updatedAt: new Date().toISOString() });
    setPattern({ ...pattern, hoursPerDay: n });
  };
  const over = rows.filter((r) => r.weeks.some((w) => loadOf(w) === 'over'));
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <div><h3 className="text-sm font-bold text-slate-100">Can we take this on?</h3><p className="text-xs text-slate-400">Checks the free hours of the {team.length === 1 ? 'one person' : `${team.length} people`} below.</p></div>
        <div className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
          <label className="space-y-1"><span className="block">Hours of work</span><input type="number" min="1" step="0.5" className={`${input} w-28`} value={ask.hours} onChange={(e) => setAsk({ ...ask, hours: e.target.value })} /></label>
          <label className="space-y-1"><span className="block">Finished by</span><input type="date" min={today} className={input} value={ask.by} onChange={(e) => setAsk({ ...ask, by: e.target.value })} /></label>
        </div>
        {fit && (
          <div role="status" className={`rounded-lg border p-3 text-sm ${fit.enough ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100' : 'border-rose-500/30 bg-rose-500/10 text-rose-100'}`}>
            <p className="font-semibold">{fit.enough ? `Yes, on hours. There are ${fit.free} free and you need ${hours}.` : `No. There are ${fit.free} free hours and you need ${hours}, so you’re ${Math.round((hours - fit.free) * 10) / 10} short.`}</p>
            {fit.people.length > 0 && <p className="mt-1 text-xs">Most free: {fit.people.slice(0, 5).map((p) => `${p.name} (${p.free} h)`).join(', ')}.</p>}
            <p className="mt-1 text-xs opacity-80">This counts hours, not who has the right skills{rows.some((r) => r.unplanned.length) ? ', and leaves out work with no estimate or date' : ''}.</p>
          </div>
        )}
      </div>

      {over.length > 0 && <p className="flex items-start gap-1.5 text-xs text-rose-200"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {over.map((r) => r.person.name).join(' and ')} {over.length === 1 ? 'has' : 'have'} more work than hours in at least one week.</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-xs">
          <thead className="bg-slate-900 text-slate-400"><tr><th scope="col" className="px-3 py-2 text-left">Person</th>{rows[0]?.weeks.map((w, n) => <th key={w.start} scope="col" className="min-w-24 px-3 py-2 text-left">{n === 0 ? 'Rest of this week' : `From ${day(w.start)}`}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <React.Fragment key={r.person.id}>
                <tr className="border-t border-slate-800">
                  <th scope="row" className="px-3 py-2 text-left font-normal"><button aria-expanded={open === r.person.id} onClick={() => setOpen(open === r.person.id ? null : r.person.id!)} className="text-left text-sm font-semibold text-slate-100 hover:text-amber-300">{r.person.name}{r.person.id === me.id ? ' (you)' : ''}</button><span className="block text-slate-400">{[r.late ? `${r.late} late` : '', r.unplanned.length ? `${r.unplanned.length} not counted` : ''].filter(Boolean).join(', ')}</span></th>
                  {r.weeks.map((w) => <WeekCell key={w.start} w={w} />)}
                </tr>
                {open === r.person.id && (
                  <tr className="bg-slate-900/50"><td colSpan={r.weeks.length + 1} className="space-y-2 px-3 py-3 text-slate-300">
                    {r.weeks.filter((w) => w.work.length).map((w) => <div key={w.start}><p className="font-semibold text-slate-200">Week of {day(w.start)}</p><ul>{w.work.map((x) => <li key={`${x.from}${x.what}`}>{x.what}: {x.hours} h</li>)}</ul></div>)}
                    {r.unplanned.length > 0 && <div><p className="font-semibold text-amber-200">Not counted, because there’s no estimate or no date</p><ul>{r.unplanned.map((x, n) => <li key={n}>{x.what} ({x.from.toLowerCase()})</li>)}</ul></div>}
                    {!r.weeks.some((w) => w.work.length) && !r.unplanned.length && <p>Nothing booked.</p>}
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {nobody.length > 0 && <p className="text-xs text-amber-200">{nobody.length} {nobody.length === 1 ? 'piece of work has' : 'pieces of work have'} nobody down to do {nobody.length === 1 ? 'it' : 'them'}: {nobody.slice(0, 5).map((w) => w.what).join('; ')}{nobody.length > 5 ? '…' : '.'}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <label className="flex items-center gap-2">Hours in a working day <input type="number" min="1" max="24" step="0.25" disabled={rank(me.tier) < 2 && me.department !== 'MD'} className={`${input} w-20`} value={perDay} onChange={(e) => setPerDay(e.target.value)} onBlur={savePerDay} /></label>
        <span>Counts jobs, tasks with hours, and boards with a person and an hours column. Days off, approved leave and bank holidays are taken out. Work is spread evenly up to its deadline.</span>
      </div>
    </div>
  );
}

function WeekCell({ w }: { w: Week }) {
  const l = loadOf(w), pct = w.capacity ? Math.round((w.booked / w.capacity) * 100) : 0;
  return (
    <td className="px-3 py-2 align-top">
      <span className="block h-1.5 overflow-hidden rounded-full bg-slate-800"><span className={`block h-full ${BAR[l]}`} style={{ width: `${l === 'over' ? 100 : Math.min(100, pct)}%` }} /></span>
      <span className="mt-1 block tabular-nums text-slate-200">{w.capacity ? `${w.booked} of ${w.capacity} h` : w.booked ? `${w.booked} h` : ''}</span>
      <span className={l === 'over' ? 'font-semibold text-rose-300' : 'text-slate-400'}>{WORD[l]}</span>
    </td>
  );
}
