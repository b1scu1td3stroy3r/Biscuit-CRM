// This month's sales, calls and pace on the pipeline. Counted in targets.ts, the
// same way as Management → KPIs & targets, so the two can't disagree.

import React from 'react';
import { TrendingUp } from 'lucide-react';
import { locale, taxWord } from '../packages/storage/src/country';
import type { KPIMetric, TeamKPI } from '../packages/storage/src/db';
import { achieved, dayOf, paceOf, period, progress, targetFor } from '../packages/storage/src/targets';
import { useTargets } from './useTargets';
import { home } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const few = (n: number) => (n >= 10 ? String(Math.ceil(n)) : String(Math.ceil(n * 10) / 10));

export function SalesPacingHUD({ currentUser }: { currentUser: string }) {
  const d = useTargets();
  if (!d) return null;
  const { from, to } = period('Monthly', d.today), pace = paceOf(from, to, d.today, d.workDays, d.bankHolidays);
  const team = (metric: KPIMetric) => ({ targetScope: 'Team', department: 'Sales', horizon: 'Monthly', metric, targetValue: 0 }) as TeamKPI;
  const figure = (metric: KPIMetric) => {
    const t = targetFor(d.targets, metric, currentUser, 'Sales');
    return t ? { t, ...progress(t, d.records, d.today, d.workDays, d.bankHolidays) } : { t: null, done: achieved(team(metric), d.records, from, to), target: 0, state: 'unknown' as const, aDay: null };
  };
  const sales = figure('deals_closed'), value = figure('revenue_booked');
  const all = achieved(team('deals_closed'), d.records, from, to) ?? 0, dials = achieved(team('outbound_dials'), d.records, from, to) ?? 0, reached = achieved(team('decision_makers_spoken'), d.records, from, to) ?? 0;
  const talked = d.records.calls.filter((c) => c.direction === 'Outbound' && c.outcome === 'Spoke with DM' && c.durationSeconds > 0 && dayOf(c.timestamp) >= from && dayOf(c.timestamp) <= to);
  const minutes = talked.length ? talked.reduce((a, c) => a + c.durationSeconds, 0) / talked.length / 60 : 0;
  const states = [sales, value].filter((x) => x.t).map((x) => x.state);
  const badge = !states.length ? null : states.includes('behind') ? ['Behind target', 'bg-rose-500/20 text-rose-300 border-rose-500/40'] : states.every((s) => s === 'met') ? ['Target reached', 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'] : ['On track', 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'];
  const whose = (t: TeamKPI | null) => (t?.targetScope === 'Individual' ? 'yours' : 'the team’s');
  const need = (f: typeof sales, say: (n: number) => string) => (!f.t ? 'No target set' : f.state === 'met' ? 'Target reached' : f.aDay ? `${say(f.aDay)} a working day to get there` : 'No working days left');
  const tile = (label: string, big: string, small: string) => (
    <div className="rounded-xl border border-slate-800/80 bg-slate-950 p-3"><dt className="text-[11px] text-slate-400">{label}</dt><dd className="mt-0.5 text-base font-bold text-white tabular-nums">{big}</dd><dd className="mt-1 text-[11px] text-slate-400">{small}</dd></div>
  );
  return (
    <section aria-label="Sales this month" className="mb-4 rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-white"><TrendingUp className="h-4 w-4 text-amber-400" /> Sales this month
          {badge ? <span className={`rounded border px-2 py-0.5 text-[10px] ${badge[1]}`}>{badge[0]}</span> : <span className="rounded border border-slate-700 px-2 py-0.5 text-[10px] font-normal text-slate-400">No monthly target. A manager can set one in Management → KPIs &amp; targets.</span>}</h3>
        <p className="text-xs text-slate-400">{pace.left} working {pace.left === 1 ? 'day' : 'days'} left of {pace.all}, counting today</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 pt-3 lg:grid-cols-4">
        {tile('Sales won', `${sales.done ?? 0}${sales.t ? ` of ${sales.target}, ${whose(sales.t)}` : ''}`, need(sales, few))}
        {tile(`Worth, before ${taxWord()}`, `${gbp(value.done ?? 0)}${value.t ? ` of ${gbp(value.target)}, ${whose(value.t)}` : ''}`, need(value, gbp))}
        {tile('Calls made', String(dials), all && dials ? `${few(dials / all)} for each sale` : 'By the sales team')}
        {tile('Reached a decision maker', dials ? `${reached} (${Math.round((reached / dials) * 100)}%)` : '0', minutes ? `${few(minutes)} minutes each on average` : 'None timed yet')}
      </dl>
    </section>
  );
}
