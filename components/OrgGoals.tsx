'use client';

// Employee Hub → My goals: the company's goals, each team's under them, and
// where people's own fit in (orgGoals.ts).

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Flag, Plus } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addDays, ukDate } from '../packages/storage/src/invoicing';
import type { Goal } from '../packages/storage/src/management';
import { Branch, endOrgGoal, Feeling, FEELINGS, GoalCheck, goalTree, maySay, maySet, OrgGoal, putUnder, saveOrgGoal, sayHow } from '../packages/storage/src/orgGoals';
import { rank } from '../packages/storage/src/progression';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const amount = (n: number, unit: string) => { const s = n.toLocaleString(locale(), { maximumFractionDigits: 2 }); return !unit ? s : unit === '%' ? `${s}%` : /^\p{Sc}$/u.test(unit) ? `${unit}${s}` : `${s} ${unit}`; };
interface Data { goals: OrgGoal[]; checks: GoalCheck[]; own: Goal[]; people: EmployeeProfile[] }

/** On somebody's own goal: which bigger one it helps with. Nothing until there is one. */
export function HelpsWith({ me, goal, goals, onSaved }: { me: EmployeeProfile; goal: Goal; goals: OrgGoal[]; onSaved: () => void }) {
  const [bad, setBad] = useState(''), on = goals.filter((g) => g.status === 'active' || g.id === goal.under);
  if (!on.length) return null;
  return <div><label className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">Helps with<select className="min-w-0 max-w-full flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100" value={goal.under ?? ''} onChange={async (e) => { setBad(''); try { await putUnder(me, goal.id, e.target.value || undefined); onSaved(); } catch (x) { setBad(said(x)); } }}><option value="">Nothing bigger</option>{on.map((g) => <option key={g.id} value={g.id}>{g.title} ({g.department ?? 'the company'}{g.status === 'active' ? '' : ', ended'})</option>)}</select></label>{bad && <p role="alert" className="text-[11px] text-rose-300">{bad}</p>}</div>;
}
export function useOrgGoals(): OrgGoal[] {
  const [g, setG] = useState<OrgGoal[]>([]);
  useEffect(() => { const s = liveQuery(() => db.orgGoals.toArray()).subscribe({ next: setG, error: () => {} }); return () => s.unsubscribe(); }, []);
  return g;
}

export default function OrgGoals({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<Data | null>(null), [form, setForm] = useState<{ g?: OrgGoal; under?: string } | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { const s = liveQuery(async () => { const [goals, checks, own, people] = await Promise.all([db.orgGoals.toArray(), db.goalChecks.toArray(), db.goals.toArray(), db.employees.toArray()]); return { goals, checks, own, people }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'The goals couldn’t be opened. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, []);
  const who = d?.people.find((p) => p.id === me.id) ?? me, today = dayHere(), t = useMemo(() => (d ? goalTree(d, who, today) : null), [d, who, today]);
  if (!d || !t) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const act: Act = async (f, ok) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  const sets = rank(who.tier) >= 2, edit = (g?: OrgGoal, under?: string) => { setMsg(null); setForm({ g, under }); };
  const show = (b: Branch) => <Node key={b.goal.id} b={b} me={who} act={act} onEdit={edit} />;
  return (
    <section aria-label="Company and team goals" className={`${card} mb-4 space-y-4 text-slate-100`}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="max-w-2xl"><h3 className="flex items-center gap-2 text-sm font-bold"><Flag className="h-4 w-4 text-amber-400" /> Company and team goals</h3><p className="mt-1 text-xs text-slate-300">What everybody’s working towards. Each has its own number: it’s never worked out from the ones under it.</p></div>{sets && !form && <button className={main} onClick={() => edit()}><Plus className="h-4 w-4" /> Add a goal</button>}</div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {form && <Form key={form.g?.id ?? form.under ?? 'new'} x={form.g} under={form.under} d={d} me={who} act={act} onClose={() => setForm(null)} />}
      {!t.company.length && !t.loose.length && !form && <p className="text-sm text-slate-400">None yet.{sets ? '' : ' A director or manager adds them.'}</p>}
      {t.company.length > 0 && <ul className="space-y-3">{t.company.map(show)}</ul>}
      {t.loose.length > 0 && <div className="space-y-2">{t.company.length > 0 && <h4 className="text-xs font-bold text-slate-300">Teams’ goals that aren’t under one of the company’s</h4>}<ul className="space-y-3">{t.loose.map(show)}</ul></div>}
      {t.ended.length > 0 && <details><summary className="cursor-pointer text-xs font-bold text-slate-300">Ended ({t.ended.length})</summary><ul className="mt-2 divide-y divide-slate-800">{t.ended.map((b) => <li key={b.goal.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span className="min-w-0 [overflow-wrap:anywhere]"><b>{b.goal.title}</b> ({b.goal.department ?? 'the company'}). {b.goal.status === 'done' ? 'Finished' : 'Given up'} at {amount(b.value, b.goal.unit)}, of {amount(b.goal.target, b.goal.unit)}.{b.goal.ended && ` ${b.goal.ended}`}</span>{maySet(who, b.goal.department) && <button className={quiet} aria-label={`Start again: ${b.goal.title}`} onClick={() => act(() => endOrgGoal(who, b.goal.id, 'active'), 'Started again.')}>Start again</button>}</li>)}</ul></details>}
    </section>
  );
}

function Node({ b, me, act, onEdit }: { b: Branch; me: EmployeeProfile; act: Act; onEdit: (g?: OrgGoal, under?: string) => void }) {
  const g = b.goal, [doing, setDoing] = useState<'' | 'say' | 'done' | 'dropped'>(''), [why, setWhy] = useState(''), can = maySet(me, g.department);
  return (
    <li className={g.department ? '' : `${card} bg-slate-950/40`}><article aria-label={g.title} className={`space-y-2 ${g.department ? 'border-l-2 border-slate-700 pl-3' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{g.title}</h4><p className="text-xs text-slate-400">{g.department ?? 'The company'}{g.ownerName ? `, looked after by ${g.ownerName}` : ''}. Due {ukDate(g.dueOn)}.</p></div><p className="text-right text-xs text-slate-400"><b className="block text-base tabular-nums text-slate-100">{amount(b.value, g.unit)}</b>to get to {amount(g.target, g.unit)}</p></div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={b.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`Progress on ${g.title}`}><div className="h-full bg-amber-500" style={{ width: `${b.percent}%` }} /></div>
      <p className="text-xs text-slate-300">{b.percent}% of the way there, with {b.time}% of the time gone. Started at {amount(g.from, g.unit)}.</p>
      {b.look.length > 0 && <ul className="list-inside list-disc text-xs text-amber-300">{b.look.map((l) => <li key={l} className="[overflow-wrap:anywhere]">{l}</li>)}</ul>}
      {(g.why || b.checks.length > 0) && <details><summary className="cursor-pointer text-xs font-bold text-slate-300">Why, and how it’s gone</summary>{g.why && <p className="mt-2 whitespace-pre-line text-xs text-slate-300 [overflow-wrap:anywhere]">{g.why}</p>}<ul className="mt-2 space-y-1 text-xs text-slate-300">{b.checks.slice(0, 20).map((c) => <li key={c.id} className="[overflow-wrap:anywhere]">{ukDate(c.at.slice(0, 10))}: {amount(c.value, g.unit)}. {FEELINGS[c.feeling]}.{c.note && ` ${c.note}`} ({c.by})</li>)}</ul></details>}
      <div className="flex flex-wrap gap-2">
        {maySay(me, g) && <button className={quiet} aria-expanded={doing === 'say'} aria-label={`Say how it’s going: ${g.title}`} onClick={() => setDoing(doing === 'say' ? '' : 'say')}>Say how it’s going</button>}
        {!g.department && rank(me.tier) >= 2 && <button className={quiet} aria-label={`Add a team’s goal under ${g.title}`} onClick={() => onEdit(undefined, g.id)}>Add a team’s goal</button>}
        {can && <><button className={quiet} aria-label={`Change ${g.title}`} onClick={() => onEdit(g)}>Change</button><button className={quiet} aria-label={`Finish ${g.title}`} onClick={() => { setWhy(''); setDoing('done'); }}>Finish</button><button className={quiet} aria-label={`Give up ${g.title}`} onClick={() => { setWhy(''); setDoing('dropped'); }}>Give up</button></>}
      </div>
      {doing === 'say' && <Say b={b} me={me} act={act} onClose={() => setDoing('')} />}
      {(doing === 'done' || doing === 'dropped') && <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => endOrgGoal(me, g.id, doing, why), doing === 'done' ? 'Finished. It’s under Ended.' : 'Given up. It’s under Ended.')) setDoing(''); }}><label className={`${label} min-w-0 flex-1 basis-56`}>{doing === 'done' ? 'What made the difference (optional)' : 'Why'}<input maxLength={500} className={input} value={why} onChange={(e) => setWhy(e.target.value)} /></label><button className={main}>{doing === 'done' ? 'It’s finished' : 'We’ve given it up'}</button><button type="button" className={quiet} onClick={() => setDoing('')}>Cancel</button></form>}
      {b.teams.length > 0 && <ul className="space-y-3 pt-2">{b.teams.map((t) => <Node key={t.goal.id} b={t} me={me} act={act} onEdit={onEdit} />)}</ul>}
      {(b.people.length > 0 || b.others > 0) && <div className="text-xs text-slate-300"><h5 className="font-bold">People’s own goals that help</h5><ul className="mt-1 space-y-0.5">{b.people.map((p) => <li key={p.goal.id} className="[overflow-wrap:anywhere]">{p.name}: {p.goal.title}, {p.goal.status === 'done' ? 'done' : `${p.goal.progress}%`}</li>)}{b.others > 0 && <li className="text-slate-400">{b.others} {b.people.length ? 'more' : b.others === 1 ? 'person’s goal' : 'people’s goals'}, which only they and their managers can see here.</li>}</ul></div>}
    </article></li>
  );
}

function Say({ b, me, act, onClose }: { b: Branch; me: EmployeeProfile; act: Act; onClose: () => void }) {
  const [f, setF] = useState({ value: String(b.value), feeling: 'fine' as Feeling, note: '' });
  return (
    <form aria-label="How it’s going" className="grid items-end gap-3 sm:grid-cols-3" onSubmit={async (e) => { e.preventDefault(); if (await act(() => sayHow(me, b.goal.id, { value: num(f.value), feeling: f.feeling, note: f.note }), 'Saved. Everybody can see it.')) onClose(); }}>
      <label className={label}>Where it is now{b.goal.unit ? ` (${b.goal.unit})` : ''}<input type="number" step="any" className={input} value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
      <label className={label}>How it feels<select className={input} value={f.feeling} onChange={(e) => setF({ ...f, feeling: e.target.value as Feeling })}>{Object.entries(FEELINGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className={label}>{f.feeling === 'fine' ? 'Anything to say (optional)' : 'What’s in the way'}<input maxLength={500} className={input} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <div className="flex gap-2 sm:col-span-3"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}

function Form({ x, under, d, me, act, onClose }: { x?: OrgGoal; under?: string; d: Data; me: EmployeeProfile; act: Act; onClose: () => void }) {
  const boss = maySet(me), today = dayHere(), up = d.goals.find((g) => g.id === (x?.under ?? under)), teams = boss ? [...new Set(d.people.map((p) => p.department).filter(Boolean))].sort() : [me.department];
  const [f, setF] = useState({ department: x ? x.department ?? '' : under ? teams[0] ?? '' : boss ? '' : me.department, title: x?.title ?? '', why: x?.why ?? '', unit: x?.unit ?? '', from: x ? String(x.from) : '0', target: x ? String(x.target) : '', owner: x ? String(x.ownerId ?? '') : String(me.id ?? ''), startOn: x?.startOn ?? today, dueOn: x?.dueOn ?? up?.dueOn ?? addDays(today, 90), under: x?.under ?? under ?? '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => saveOrgGoal(me, { department: f.department || undefined, title: f.title, why: f.why, unit: f.unit, from: num(f.from), target: num(f.target), ownerId: f.owner ? Number(f.owner) : undefined, startOn: f.startOn, dueOn: f.dueOn, under: f.department ? f.under || undefined : undefined }, x?.id), 'Saved. Everybody can see it.')) onClose(); };
  return (
    <form onSubmit={save} aria-label={x ? 'Change the goal' : 'New goal'} className="grid items-start gap-3 rounded-xl border border-slate-700 p-4 sm:grid-cols-2">
      <label className={label}>Whose it is<select className={input} value={f.department} onChange={set('department')}>{boss && <option value="">The whole company</option>}{teams.map((t) => <option key={t}>{t}</option>)}</select></label>
      {f.department ? <label className={label}>The company goal it helps with<select className={input} value={f.under} onChange={set('under')}><option value="">None of them</option>{d.goals.filter((g) => !g.department && (g.status === 'active' || g.id === f.under)).map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select></label> : <span className="hidden sm:block" />}
      <label className={`${label} sm:col-span-2`}>The goal<input maxLength={200} placeholder="Win 40 new customers" className={input} value={f.title} onChange={set('title')} /></label>
      <label className={label}>What’s being counted<input maxLength={40} placeholder="customers, or %" className={input} value={f.unit} onChange={set('unit')} /></label>
      <div className="grid grid-cols-2 gap-3"><label className={label}>From<input type="number" step="any" className={input} value={f.from} onChange={set('from')} /></label><label className={label}>To<input type="number" step="any" className={input} value={f.target} onChange={set('target')} /></label></div>
      <label className={label}>Starts<input type="date" className={input} value={f.startOn} onChange={set('startOn')} /></label>
      <label className={label}>Due<input type="date" className={input} value={f.dueOn} onChange={set('dueOn')} /></label>
      <label className={label}>Who looks after it<select className={input} value={f.owner} onChange={set('owner')}><option value="">Nobody yet</option>{d.people.filter((p) => p.status !== 'Dormant' || String(p.id) === f.owner).sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className={`${label} sm:col-span-2`}>Why it matters (optional)<textarea rows={2} maxLength={1000} className={input} value={f.why} onChange={set('why')} /></label>
      <div className="flex gap-2 sm:col-span-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}
