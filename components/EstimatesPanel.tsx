'use client';

// Management → Estimates and departments: how long work takes against its
// estimate, what's gone over, and departments side by side.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { downloadCsv } from '../packages/storage/src/csv';
import { byKind, compare, departments, deptRows, sayRatio, Took } from '../packages/storage/src/estimates';
import { loadLeaveSettings, ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { scopeOf } from '../packages/storage/src/progression';
import { findRef, loadWorkBoards } from '../packages/storage/src/workBoardStore';
import { collectWork, HOURS_KEY, Pattern, planWorkload } from '../packages/storage/src/workload';

const card = 'space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4';
const h = (n: number) => `${Math.round(n * 10) / 10} h`;
const load = async (me: EmployeeProfile) => {
  const [people, jobs, tasks, leave, entries, tickets, quotes, boards, setup] = await Promise.all([db.employees.toArray(), db.jobs.toArray(), db.tasks.toArray(), db.leaveRequests.toArray(), db.timeEntries.toArray(), db.customerTickets.toArray(), db.quotes.toArray(), loadWorkBoards(me), loadStructure()]);
  const mine = people.find((p) => p.id === me.id);
  return { people, jobs, tasks, leave, entries, tickets, quotes, boards, targets: setup.tickets, team: [...(mine ? [mine] : []), ...scopeOf(me, people)].filter((p) => p.status !== 'Dormant'), find: (r: any) => findRef(people, r) };
};

export default function EstimatesPanel({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [failed, setFailed] = useState(false);
  const today = new Date().toLocaleDateString('sv-SE');
  useEffect(() => {
    Promise.all([loadLeaveSettings(), ourBankHolidays(), db.settings.get(HOURS_KEY)]).then(([s, bankHolidays, v]) => setPattern({ workDays: s.workDays, bankHolidays, hoursPerDay: Number(v?.value) > 0 ? Number(v!.value) : 7.5 })).catch(() => setFailed(true));
    const s = liveQuery(() => load(me)).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me]);
  const found = useMemo(() => {
    if (!d || !pattern) return null;
    const all = compare(d, today), ids = new Set(d.team.map((p) => p.id));
    // Someone else's team's work isn't this person's to judge. Work with nobody down for it is anyone's.
    const ours = (t: { personId?: number }) => t.personId == null || ids.has(t.personId), finished = all.finished.filter(ours);
    return { finished, over: all.over.filter(ours), noEstimate: all.noEstimate.filter(ours).length, kinds: byKind(finished), depts: departments({ team: d.team, loads: planWorkload(d.team, collectWork(d), d.leave, pattern, today, 4), entries: d.entries, finished, tickets: d.tickets, targets: d.targets, holidays: pattern.bankHolidays, quotes: d.quotes }, today) };
  }, [d, pattern, today]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">This couldn’t be loaded. Reload the page to try again.</p>;
  if (!found || !d) return <p className="text-xs text-slate-400">Adding it up…</p>;
  const name = (t: Took) => d.people.find((p) => p.id === t.personId)?.name;
  const rows = (list: Took[]) => <ul className="divide-y divide-slate-800 text-sm">{list.slice(0, 8).map((t) => <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5"><span className="min-w-0 flex-1 basis-48">{t.what}<span className="block text-xs text-slate-400">{[t.kind, name(t)].filter(Boolean).join(', ')}</span></span><span className="text-xs tabular-nums text-slate-300">{h(t.actual)}, estimated {h(t.planned)}</span></li>)}</ul>;
  const more = (n: number) => (n > 8 ? <p className="text-xs text-slate-400">and {n - 8} more.</p> : null);
  return (
    <div className="space-y-4 text-slate-100">
      <section aria-label="Estimates" className={card}>
        <div><h3 className="text-sm font-bold">Are your estimates right?</h3><p className="text-xs text-slate-400">Work finished in the last 90 days that had an estimate and time recorded against it.</p></div>
        {!found.kinds.length ? <p className="text-sm text-slate-300">Nothing to compare yet. Finished jobs count by themselves. For boards and tasks, give them hours of work, then record time against them.</p> : (
          <div className="relative overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-slate-400"><tr><th scope="col" className="py-1.5 pr-4">Work</th><th scope="col" className="py-1.5 pr-4">Finished</th><th scope="col" className="py-1.5 pr-4">Estimated</th><th scope="col" className="py-1.5 pr-4">Took</th><th scope="col" className="py-1.5"><span className="sr-only">What it means</span></th></tr></thead>
            <tbody>{found.kinds.map((k) => <tr key={k.kind} className="border-t border-slate-800"><th scope="row" className="py-2 pr-4 text-left font-semibold">{k.kind}</th><td className="py-2 pr-4 tabular-nums">{k.count}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{h(k.planned)}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{h(k.actual)}</td><td className={`min-w-40 py-2 text-xs ${k.ratio !== null && k.ratio > 1.1 ? 'font-semibold text-amber-200' : 'text-slate-300'}`}>{sayRatio(k.ratio, k.count)}</td></tr>)}</tbody></table></div>)}
        {found.finished.some((t) => t.actual > t.planned) && <details className="text-xs text-slate-300"><summary className="cursor-pointer">What went over the most</summary>{rows(found.finished.filter((t) => t.actual > t.planned))}</details>}
        {found.noEstimate > 0 && <p className="text-xs text-slate-400">{found.noEstimate} finished with time recorded but no estimate, so {found.noEstimate === 1 ? 'it isn’t' : 'they aren’t'} counted.</p>}
      </section>
      {found.over.length > 0 && <section aria-label="Gone over already" className={card}><div><h3 className="text-sm font-bold text-amber-200">Not finished, and over the estimate already</h3><p className="text-xs text-slate-400">Worth a look now, while something can still be done about it.</p></div>{rows(found.over)}{more(found.over.length)}</section>}
      <section aria-label="Departments" className={card}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-bold">Departments side by side</h3><p className="max-w-2xl text-xs text-slate-400">Only the people you manage, and yourself. Departments do different work, so use this to spot where to ask, not to rank people.</p></div><button onClick={() => downloadCsv(deptRows(found.depts), 'departments.csv')} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"><Download className="h-3.5 w-3.5" /> Spreadsheet</button></div>
        <div className="relative overflow-x-auto"><table className="w-full text-sm"><thead className="text-left align-bottom text-xs text-slate-400"><tr>{['Department', 'People', 'How full, next 3 weeks', 'Late work', 'Hours recorded, 30 days', 'Estimates, 90 days', 'Tickets in time, 30 days', 'Quotes accepted, 30 days'].map((x) => <th key={x} scope="col" className="min-w-20 py-1.5 pr-4 font-semibold">{x}</th>)}</tr></thead>
          <tbody>{found.depts.map((r) => <tr key={r.name} className="border-t border-slate-800 tabular-nums"><th scope="row" className="py-2 pr-4 text-left font-semibold">{r.name}</th><td className="py-2 pr-4">{r.people}</td><td className={`py-2 pr-4 ${r.full !== null && r.full > 100 ? 'font-semibold text-rose-300' : ''}`}>{r.full === null ? 'Off' : `${r.full}%`}</td><td className={`py-2 pr-4 ${r.late ? 'text-amber-200' : ''}`}>{r.late}</td><td className="py-2 pr-4">{r.hours}</td><td className="min-w-40 py-2 pr-4 text-xs">{r.estimates.count ? sayRatio(r.estimates.ratio, r.estimates.count) : 'None yet'}</td><td className="py-2 pr-4">{r.tickets === null ? (d.targets ? 'None due' : 'No targets') : `${r.tickets}%`}</td><td className="py-2 pr-4">{r.won}</td></tr>)}</tbody></table></div>
      </section>
    </div>
  );
}
