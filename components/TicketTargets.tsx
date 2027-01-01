'use client';

// Ticket targets on screen: setting them (Business set-up), how the last month
// has gone, and the notice that a ticket is running late.

import { inUK } from '../packages/storage/src/country';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlarmClock, X } from 'lucide-react';
import { CustomerTicket, db, EmployeeProfile } from '../packages/storage/src/db';
import { STRUCTURE_KEY } from '../packages/storage/src/approvals';
import { normaliseStructure } from '../packages/storage/src/businessStructure';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { alertsFor, Clock, nextClock, PRIORITIES, Results, results, share, showDue, standing, startingTargets, TicketTargets } from '../packages/storage/src/ticketTargets';

const box = 'rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-200';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SEEN = 'biscuit_ticket_notices_seen';

/** The targets, bank holidays and the time, which moves on every half minute. */
export function useTicketTargets(): { targets?: TicketTargets; holidays: Set<string>; now: number } {
  const [targets, setTargets] = useState<TicketTargets>();
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const s = liveQuery(() => db.settings.get(STRUCTURE_KEY)).subscribe({ next: (r) => setTargets(r?.value ? normaliseStructure(r.value as any).tickets : undefined), error: () => {} });
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => { s.unsubscribe(); clearInterval(tick); };
  }, []);
  const on = !!targets;
  useEffect(() => { if (on) ourBankHolidays().then(setHolidays).catch(() => {}); }, [on]);
  return { targets, holidays, now };
}

const TONE: Record<Clock['mark'], string> = { late: 'text-rose-300 font-semibold', missed: 'text-rose-300', soon: 'text-amber-300', ok: 'text-slate-400', met: 'text-emerald-300', paused: 'text-slate-400' };
/** What's due next on a ticket, in a line. */
export function TicketDue({ ticket, clock }: { ticket: CustomerTicket; clock: ReturnType<typeof useTicketTargets> }) {
  const s = standing(ticket, clock.targets, clock.holidays, clock.now);
  if (!s || ticket.status === 'Resolved') return null;
  const c = nextClock(s), verb = c.what === 'reply' ? 'Reply' : 'Sort out';
  return <span className={`block text-xs ${TONE[c.mark]}`}>{c.mark === 'paused' ? 'Waiting for the customer' : c.mark === 'late' ? `Late: ${c.what === 'reply' ? 'reply' : 'sorting out'} was due ${showDue(c.due, clock.now)}` : `${verb} by ${showDue(c.due, clock.now)}`}</span>;
}

/** Both clocks, for the ticket itself. */
export function TicketClocks({ ticket, clock }: { ticket: CustomerTicket; clock: ReturnType<typeof useTicketTargets> }) {
  const s = standing(ticket, clock.targets, clock.holidays, clock.now);
  if (!s) return null;
  const line = (c: Clock, name: string) => <p><span className="text-slate-400">{name}: </span><span className={TONE[c.mark]}>{c.mark === 'met' ? 'in time' : c.mark === 'missed' ? `late, due ${showDue(c.due, clock.now)}` : c.mark === 'late' ? `late, was due ${showDue(c.due, clock.now)}` : c.mark === 'paused' ? 'stopped while you wait for the customer' : `by ${showDue(c.due, clock.now)}`}</span></p>;
  return <div className="space-y-0.5 text-xs">{line(s.reply, 'First reply')}{line(s.fix, 'Sorted out')}</div>;
}

export function TicketResults({ tickets, clock }: { tickets: CustomerTicket[]; clock: ReturnType<typeof useTicketTargets> }) {
  const r: Results = useMemo(() => results(tickets, clock.targets, clock.holidays, 30, clock.now), [tickets, clock]);
  if (!clock.targets) return null;
  const pct = (x: { met: number; of: number }) => (x.of ? `${share(x)}% (${x.met} of ${x.of})` : 'None yet');
  return (
    <details className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-xs text-slate-300">
      <summary className="cursor-pointer">Last 30 days: <b className="text-slate-100">{r.reply.of ? `${share(r.reply)}% answered in time` : 'no replies due yet'}</b>, <b className="text-slate-100">{r.fix.of ? `${share(r.fix)}% sorted out in time` : 'none due to be sorted out yet'}</b>{r.late ? <b className="text-rose-300">, {r.late} late now</b> : ', none late now'}</summary>
      <table className="mt-2 w-full max-w-lg text-left tabular-nums"><thead className="text-slate-400"><tr><th scope="col" className="py-1 font-normal">Priority</th><th scope="col" className="font-normal">Answered in time</th><th scope="col" className="font-normal">Sorted out in time</th></tr></thead>
        <tbody>{PRIORITIES.map((p) => <tr key={p} className="border-t border-slate-800"><th scope="row" className="py-1 font-normal">{p}</th><td>{pct(r.by[p].reply)}</td><td>{pct(r.by[p].fix)}</td></tr>)}</tbody></table>
      <p className="mt-2 text-slate-500">Counts tickets opened in that time, against the targets as they are now.</p>
    </details>
  );
}

/** Tells people about tickets running out of time, on whichever screen they're on. */
export function TicketNotice({ me, onOpen }: { me: EmployeeProfile | null; onOpen?: () => void }) {
  const clock = useTicketTargets();
  const [d, setD] = useState<{ tickets: CustomerTicket[]; people: EmployeeProfile[]; seen: string[] } | null>(null);
  const on = !!clock.targets && !!me;
  useEffect(() => {
    if (!on) return;
    const s = liveQuery(async () => {
      const [tickets, people, seen] = await Promise.all([db.customerTickets.toArray(), db.employees.toArray(), db.settings.get(SEEN)]);
      return { tickets, people, seen: Array.isArray(seen?.value) ? (seen!.value as string[]) : [] };
    }).subscribe({ next: setD, error: () => {} });
    return () => s.unsubscribe();
  }, [on]);
  if (!on || !d) return null;
  const all = alertsFor(me!, d.tickets, d.people, clock.targets, clock.holidays, clock.now);
  const fresh = all.filter((a) => !d.seen.includes(a.key));
  if (!fresh.length) return null;
  // Only what's still true is remembered, so the list can't grow for ever.
  const hide = () => db.settings.put({ key: SEEN, value: all.map((a) => a.key), updatedAt: new Date().toISOString() });
  const late = fresh.filter((a) => a.mark === 'late').length;
  return (
    <aside role="status" aria-label="Tickets needing attention" className="fixed bottom-20 right-4 z-40 w-[min(22rem,calc(100vw-2rem))] space-y-2 rounded-2xl border border-amber-500/40 bg-slate-900 p-4 text-slate-100 shadow-2xl md:bottom-5">
      <div className="flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold"><AlarmClock className="h-4 w-4 text-amber-300" /> {late ? `${late} ${late === 1 ? 'ticket is' : 'tickets are'} late` : `${fresh.length} ${fresh.length === 1 ? 'ticket is' : 'tickets are'} running out of time`}</h2>
        <button aria-label="Hide until something changes" onClick={hide} className="p-0.5 text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
      </div>
      <ul className="space-y-1.5 text-xs">{fresh.slice(0, 4).map((a) => <li key={a.key}><b>{a.ticket.company || a.ticket.customerName}</b> <span className="text-slate-400">({a.ticket.priority}{a.mine ? '' : `, ${a.ticket.assignedTo || 'nobody has it'}`})</span><span className={`block ${a.mark === 'late' ? 'text-rose-300' : 'text-amber-300'}`}>{a.what === 'reply' ? 'Reply' : 'Sorting out'} {a.mark === 'late' ? 'was due' : 'due'} {showDue(a.due, clock.now)}</span></li>)}</ul>
      {fresh.length > 4 && <p className="text-xs text-slate-400">And {fresh.length - 4} more.</p>}
      {onOpen && <button onClick={() => { hide(); onOpen(); }} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950">Open tickets</button>}
    </aside>
  );
}

/** Part of Management → Business set-up. */
export function TargetsForm({ value, onChange }: { value?: TicketTargets; onChange: (t: TicketTargets | undefined) => void }) {
  const t = value;
  const set = (p: Partial<TicketTargets>) => onChange({ ...t!, ...p });
  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <h3 className="text-xs font-bold text-slate-100">Answering customers’ tickets</h3>
      <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={!!t} onChange={(e) => onChange(e.target.checked ? startingTargets(new Date().toISOString()) : undefined)} /> Set targets for how quickly tickets are answered and sorted out</label>
      {t && <>
        <table className="text-xs text-slate-300"><thead className="text-left text-slate-400"><tr><th scope="col" className="pr-6 font-normal">Priority</th><th scope="col" className="pr-6 font-normal">First reply (hours)</th><th scope="col" className="font-normal">Sorted out (hours)</th></tr></thead>
          <tbody>{PRIORITIES.map((p) => <tr key={p}><th scope="row" className="py-1 pr-6 text-left font-normal">{p}</th>{(['reply', 'fix'] as const).map((w) => <td key={w} className="py-1"><input type="number" min="0.25" step="0.25" aria-label={`${p}: hours to ${w === 'reply' ? 'reply' : 'sort out'}`} className={`${box} w-20`} value={t[w][p] || ''} onChange={(e) => set({ [w]: { ...t[w], [p]: Number(e.target.value) } })} /></td>)}</tr>)}</tbody></table>
        <div className="space-y-2 text-xs text-slate-300">
          <label className="flex items-center gap-2"><input type="radio" name="ticket-hours" checked={!t.always} onChange={() => set({ always: false })} /> Count only when we’re open</label>
          {!t.always && <div className="ml-6 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5, 6, 0].map((d) => <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={t.days.includes(d)} onChange={(e) => set({ days: e.target.checked ? [...t.days, d].sort() : t.days.filter((x) => x !== d) })} />{DAYS[d]}</label>)}</span>
            <span className="flex items-center gap-2">from <input type="time" aria-label="Opens" className={box} value={t.opens} onChange={(e) => set({ opens: e.target.value })} /> to <input type="time" aria-label="Closes" className={box} value={t.closes} onChange={(e) => set({ closes: e.target.value })} /></span>
            <span className="text-slate-500">{inUK() ? 'Bank' : 'Public'} holidays don’t count.</span>
          </div>}
          <label className="flex items-center gap-2"><input type="radio" name="ticket-hours" checked={t.always} onChange={() => set({ always: true })} /> Count day and night, every day</label>
          <label className="flex flex-wrap items-center gap-2">Tell directors once a ticket is <input type="number" min="0.25" step="0.25" className={`${box} w-20`} value={t.directorsAfter || ''} onChange={(e) => set({ directorsAfter: Number(e.target.value) })} /> hours late</label>
        </div>
        <p className="text-[11px] text-slate-500">Whoever has the ticket is told as time runs out, and their manager once it’s late. People are told inside Biscuit CRM, while it’s open. The numbers to start with are only a suggestion. Tickets opened before you switched this on don’t count.</p>
      </>}
    </section>
  );
}
