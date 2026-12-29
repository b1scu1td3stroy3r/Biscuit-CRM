'use client';

// Management → KPIs & targets: set a target for a person, a department or the
// whole business, and see how it's going. Counted from records in targets.ts.

import React, { useState } from 'react';
import { Plus, Target, Trash2 } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db, DepartmentRole, EmployeeProfile, KPIHorizon, KPIMetric, TeamKPI } from '../packages/storage/src/db';
import { rank } from '../packages/storage/src/progression';
import { METRICS, Progress, progress, targetsOn, WHOLE_BUSINESS } from '../packages/storage/src/targets';
import { TargetData, useTargets } from './useTargets';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const DEPARTMENTS: DepartmentRole[] = ['Sales', 'Marketing', 'Customer Services', 'Operations', 'Procurement', 'Finance', 'HR', 'IT'];
const EVERY: Record<KPIHorizon, string> = { Daily: 'day', Weekly: 'week', Monthly: 'month' };
const field = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const label = 'block space-y-1 text-xs text-slate-300';
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
const says = (k: TeamKPI, n: number) => (METRICS[k.metric]?.money ? n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 }) : `${n.toLocaleString(locale())} ${METRICS[k.metric]?.unit ?? k.unit}`.trim());
const whose = (k: TeamKPI, d: TargetData) => (k.targetScope === 'Individual' ? d.records.people.find((p) => p.id === k.targetEmployeeId)?.name || k.targetEmployeeName || 'Someone who’s left' : k.department === WHOLE_BUSINESS ? 'Whole business' : k.department);
const STATE: Record<Progress['state'], [string, string]> = { met: ['Reached', 'text-emerald-300'], on_track: ['On track', 'text-emerald-300'], behind: ['Behind', 'text-rose-300'], unknown: ['', ''] };

function TargetCard({ k, d, onDelete }: { k: TeamKPI; d: TargetData; onDelete?: () => void }) {
  const p = progress(k, d.records, d.today, d.workDays, d.bankHolidays);
  return (
    <article className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h4 className="break-words text-xs font-bold text-slate-100">{k.title || METRICS[k.metric]?.label || 'Target'}</h4>
        <p className="text-[11px] text-slate-400">{whose(k, d)} · {k.title && METRICS[k.metric] ? `${METRICS[k.metric]!.label}, ` : ''}each {EVERY[k.horizon]} · {p.from === p.to ? day(p.from) : `${day(p.from)} to ${day(p.to)}`}</p></div>
        {onDelete && <button aria-label={`Delete ${k.title || 'target'} for ${whose(k, d)}`} onClick={onDelete} className="text-slate-500 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>}</div>
      {p.done === null ? <p className="text-xs text-amber-200">Target: {says(k, p.target)}. Biscuit CRM can’t count this one.</p> : <>
        <p className="flex justify-between gap-2 text-xs text-slate-200"><span className="tabular-nums">{says(k, p.done)} of {says(k, p.target)}</span><span className={STATE[p.state][1]}>{STATE[p.state][0]}</span></p>
        <div className="h-2 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={k.title || 'Target'} aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100}><div className={`h-full ${p.state === 'met' ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${p.pct}%` }} /></div>
      </>}
      {k.notes && <p className="whitespace-pre-line break-words text-[11px] text-slate-400">{k.notes}</p>}
    </article>
  );
}

/** In the Employee Hub, for whoever's signed in. Nothing if they have no targets. */
export function MyTargets({ me }: { me: EmployeeProfile }) {
  const d = useTargets();
  const mine = d ? targetsOn(d.targets, me) : [];
  if (!d || !mine.length) return null;
  return <section aria-label="My targets" className="mb-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4"><h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-100"><Target className="h-4 w-4 text-amber-400" /> My targets</h3>
    <div className="grid gap-3 md:grid-cols-2">{mine.map((k) => <TargetCard key={k.id} k={k} d={d} />)}</div></section>;
}

export default function ManagementHub({ currentProfile: me }: { currentProfile: EmployeeProfile | null }) {
  const d = useTargets();
  const [form, setForm] = useState<{ who: string; metric: KPIMetric; horizon: KPIHorizon; value: string; title: string; notes: string } | null>(null);
  const [said, setSaid] = useState('');
  if (!d || !me) return <p className="text-xs text-slate-400">Loading targets…</p>;
  const everyone = me.department === 'MD' || rank(me.tier) >= 3;
  const people = d.records.people.filter((p) => p.status !== 'Dormant' && (everyone || p.primaryManagerId === me.id || p.department === me.department)).sort((a, b) => a.name.localeCompare(b.name));
  const mayChange = (k: TeamKPI) => everyone || k.managerId === me.id || (k.targetScope === 'Individual' ? people.some((p) => p.id === k.targetEmployeeId) : k.department === me.department);
  const shown = d.targets.filter((k) => mayChange(k) || targetsOn([k], me).length);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const value = Number(form.value), person = form.who.startsWith('p:') ? people.find((p) => p.id === Number(form.who.slice(2))) : undefined;
    if (!(value > 0)) return setSaid('The target must be more than nothing.');
    if (form.who.startsWith('p:') && !person) return setSaid('Choose who it’s for.');
    const now = new Date().toISOString();
    try {
      await db.teamKpis.add({
        managerId: me.id!, managerName: me.name, targetScope: person ? 'Individual' : 'Team', targetEmployeeId: person?.id, targetEmployeeName: person?.name,
        department: person ? person.department : (form.who.slice(2) as DepartmentRole), horizon: form.horizon, metric: form.metric, title: form.title.trim(),
        targetValue: value, unit: METRICS[form.metric]!.unit, startDate: now, endDate: '', createdAt: now, notes: form.notes.trim() || undefined,
      });
      setForm(null); setSaid('');
    } catch (x) { setSaid(`The target couldn’t be saved: ${x instanceof Error ? x.message : x}`); }
  };
  return (
    <section aria-label="Targets" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-xs text-slate-400">Counted from what’s recorded in Biscuit CRM, and started again each day, week or month. A sale counts once, on the day the quote was accepted, the order was raised or, with neither, the invoice was sent. It’s credited to the customer’s account manager.</p>
        {!form && <button onClick={() => { setSaid(''); setForm({ who: everyone ? 'd:Sales' : `d:${me.department}`, metric: 'deals_closed', horizon: 'Monthly', value: '', title: '', notes: '' }); }} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950"><Plus className="h-3.5 w-3.5" /> New target</button>}
      </div>
      {form && (
        <form onSubmit={save} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={label}>Who it’s for<select className={field} value={form.who} onChange={(e) => setForm({ ...form, who: e.target.value })}>
              {everyone && <option value={`d:${WHOLE_BUSINESS}`}>Whole business</option>}
              <optgroup label="Department">{(everyone ? DEPARTMENTS : [me.department]).map((x) => <option key={x} value={`d:${x}`}>{x}</option>)}</optgroup>
              <optgroup label="One person">{people.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup></select></label>
            <label className={label}>What to count<select className={field} value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value as KPIMetric })}>{(Object.keys(METRICS) as KPIMetric[]).map((m) => <option key={m} value={m}>{METRICS[m]!.label}</option>)}</select></label>
            <label className={label}>Every<select className={field} value={form.horizon} onChange={(e) => setForm({ ...form, horizon: e.target.value as KPIHorizon })}>{(Object.keys(EVERY) as KPIHorizon[]).map((h) => <option key={h} value={h}>{EVERY[h]}</option>)}</select></label>
            <label className={label}>Target{METRICS[form.metric]!.money ? ` (${homeUnit()})` : ''}<input type="number" min={0} step="any" required className={field} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Name (optional)<input maxLength={120} className={field} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className={label}>Notes (optional)<input maxLength={400} className={field} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          </div>
          <div className="flex gap-2"><button className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950">Save target</button><button type="button" onClick={() => { setForm(null); setSaid(''); }} className="px-3 py-1.5 text-xs text-slate-400">Cancel</button></div>
        </form>
      )}
      {said && <p role="alert" className="text-xs text-rose-300">{said}</p>}
      {shown.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map((k) => <TargetCard key={k.id} k={k} d={d} onDelete={mayChange(k) ? () => { if (confirm('Delete this target?')) db.teamKpis.delete(k.id!).catch((x) => setSaid(`It couldn’t be deleted: ${x}`)); } : undefined} />)}</div>
        : !form && <p className="text-xs text-slate-400">No targets yet.</p>}
    </section>
  );
}
