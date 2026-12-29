'use client';

// Who on the team can do what, and what's about to run out. Under Workload.

import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { EmployeeProfile } from '../packages/storage/src/db';
import { canSetSkills, Held, MAX_NAME, removeSkill, saveSkill, WARN_DAYS } from '../packages/storage/src/skills';

const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const uk = (d: string) => d.split('-').reverse().join('/');

export default function SkillsPanel({ me, team, people, held, names, today }: { me: EmployeeProfile; team: EmployeeProfile[]; people: EmployeeProfile[]; held: (id?: number) => Held[]; names: string[]; today: string }) {
  const [form, setForm] = useState({ person: '', name: '', until: '' });
  const [error, setError] = useState('');
  const soon = new Date(Date.parse(today) + WARN_DAYS * 86400000).toISOString().slice(0, 10);
  const can = team.filter((p) => canSetSkills(me, p.id!, people));
  const run = async (f: () => Promise<void>) => { setError(''); try { await f(); return true; } catch (e: any) { setError(e?.message || 'That couldn’t be saved.'); return false; } };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.person) { setError('Choose who it’s for.'); return; }
    if (await run(() => saveSkill(me, Number(form.person), form.name, form.until || undefined))) setForm({ person: form.person, name: '', until: '' });
  };
  // Renewed by either route, it isn't running out.
  const ending = team.flatMap((p) => { const all = held(p.id); return all.filter((h) => h.until && h.until <= soon && !all.some((x) => x.key === h.key && (!x.until || x.until > soon))).map((h) => ({ p, h })); }).sort((a, b) => a.h.until!.localeCompare(b.h.until!));
  return (
    <section aria-label="Skills and qualifications" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div><h3 className="text-sm font-bold text-slate-100">Skills and qualifications</h3><p className="text-xs text-slate-400">What each person can do. Training they’ve passed in Biscuit CRM is added by itself. With team sync on, everyone in the space gets these, so leave out health and other private details.</p></div>
      {ending.length > 0 && <div className="flex items-start gap-1.5 text-xs text-amber-200"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><ul>{ending.map(({ p, h }) => <li key={`${p.id}${h.key}${h.from}`}>{p.name}: {h.name} {h.until! < today ? 'ran out' : 'runs out'} on {uk(h.until!)}</li>)}</ul></div>}
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 text-xs text-slate-300">
        <label className="space-y-1"><span className="block">Person</span><select className={input} value={form.person} onChange={(e) => setForm({ ...form, person: e.target.value })}><option value="">Choose…</option>{can.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="space-y-1"><span className="block">Can do</span><input list="skill-names" maxLength={MAX_NAME} placeholder="e.g. Gas Safe" className={`${input} w-52`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <datalist id="skill-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <label className="space-y-1"><span className="block">Runs out on (optional)</span><input type="date" className={input} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label>
        <button className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950">Save</button>
      </form>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <ul className="divide-y divide-slate-800">
        {team.map((p) => { const mine = held(p.id); return (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm"><span className="w-full font-semibold text-slate-100 sm:w-44">{p.name}</span>
            {!mine.length && <span className="text-xs text-slate-500">Nothing yet</span>}
            {mine.map((h) => { const gone = !!h.until && h.until < today, near = !gone && !!h.until && h.until <= soon; const text = `${h.name}${h.until ? `, ${gone ? 'ran out' : 'until'} ${uk(h.until)}` : ''}`; return (
              <span key={h.key + h.from} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${gone ? 'border-rose-500/40 text-rose-300' : near ? 'border-amber-500/40 text-amber-200' : 'border-slate-700 text-slate-200'}`}>
                {h.from === 'training' ? <span>{text} (training)</span> : <><button type="button" title="Change the date" onClick={() => setForm({ person: String(p.id), name: h.name, until: h.until ?? '' })} className="hover:text-amber-300">{text}</button><button type="button" aria-label={`Remove ${h.name} from ${p.name}`} onClick={() => run(() => removeSkill(me, p.id!, h.name))} className="text-slate-500 hover:text-rose-300"><X className="h-3 w-3" /></button></>}
              </span>); })}
          </li>); })}
      </ul>
    </section>
  );
}
