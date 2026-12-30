'use client';

// Jobs you're thinking of adding, and what they'd cost (plannedJobs.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { BUDGET_KEY, Budgets, NO_BUDGETS, yearStart } from '../packages/storage/src/budgets';
import { dayHere, locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { home, homeUnit, ukTax } from '../packages/storage/src/homeCurrency';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { costIn, deleteJob, fullYear, JOB_STATE, JobState, makeVacancy, PlannedJob, plannedTotals, saveJob, setJobState } from '../packages/storage/src/plannedJobs';
import { addChange, addPlan, monthAfter } from '../packages/storage/src/whatIf';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const DEPARTMENTS = ['Sales', 'Operations', 'Procurement', 'Customer Services', 'HR', 'Marketing', 'IT', 'Finance'];
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
const text = (n?: number) => (n == null ? '' : String(n));

export default function PlannedJobs({ by, onVacancy }: { by: string; onVacancy: () => void }) {
  const [d, setD] = useState<{ jobs: PlannedJob[]; start: number; vacancies: string[] } | null>(null), [form, setForm] = useState<PlannedJob | 'new' | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => { const [jobs, b, v] = await Promise.all([db.plannedJobs.toArray(), db.settings.get(BUDGET_KEY), db.vacancies.toArray()]); return { jobs, start: { ...NO_BUDGETS, ...((b?.value as Budgets) ?? {}) }.startMonth ?? NO_BUDGETS.startMonth, vacancies: v.map((x) => x.id) }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'Planned jobs couldn’t be opened. Reload the page to try again.' }) });
    return () => s.unsubscribe();
  }, []);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const from = yearStart(dayHere(), d.start), t = plannedTotals(d.jobs, from), ORDER: JobState[] = ['idea', 'agreed', 'filled', 'dropped'];
  const list = [...d.jobs].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.from.localeCompare(b.from));
  const act = async (f: () => Promise<string>) => { setMsg(null); try { setMsg({ ok: true, text: await f() }); } catch (e) { setMsg({ ok: false, text: said(e) }); } };
  const tryIt = (j: PlannedJob) => act(async () => { const id = await addPlan(`Take on: ${j.title}`.slice(0, 60)); await addChange(id, { kind: 'person', from: j.from, amount: j.pay, ...(j.extra ? { extra: j.extra } : {}), what: j.title }); if (j.once) await addChange(id, { kind: 'once_out', from: j.from, amount: j.once, what: 'Finding them, and kit' }); return 'It’s in Money, under What if.'; });
  return (
    <section aria-label="Planned jobs" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-bold">Planned jobs</h3><p className="flex max-w-2xl gap-2 text-xs text-slate-300"><Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" /> What a new job would cost, before you advertise it. It says what somebody would be paid, so it stays on this computer and in its backups. Team sync never shares it.</p></div>
        {!form && <button className={main} onClick={() => { setMsg(null); setForm('new'); }}><Plus className="h-4 w-4" /> Add a job</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {form && <Form key={form === 'new' ? 'new' : form.id} j={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
      {(t.idea.jobs > 0 || t.agreed.jobs > 0) && <div className="grid gap-3 sm:grid-cols-2">{(['agreed', 'idea'] as const).map((k) => <div key={k} className={card}><h4 className="text-xs text-slate-300">{JOB_STATE[k]}: {t[k].jobs}</h4><p className="text-xl font-extrabold tabular-nums">{gbp(t[k].thisYear)}</p><p className="text-xs text-slate-400">this business year, from {ukDate(from)}. {gbp(t[k].fullYear)} in a full one.</p></div>)}</div>}
      {!list.length ? !form && <p className={`${card} text-sm text-slate-400`}>No jobs planned yet.</p> : (
        <ul className="space-y-2">{list.map((j) => (
          <li key={j.id} className={`${card} space-y-2`}>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{j.title}</h4><p className="text-xs text-slate-400">{[j.department, `from ${month(j.from)}`, JOB_STATE[j.state] + (j.agreedBy ? ` by ${j.agreedBy}` : '')].filter(Boolean).join(', ')}</p>{j.why && <p className="mt-1 text-xs text-slate-300 [overflow-wrap:anywhere]">{j.why}</p>}</div><p className="text-right text-xs text-slate-400"><b className="block text-base tabular-nums text-slate-100">{gbp(fullYear(j))} a year</b>{gbp(costIn(j, from))} this year{j.once ? `, with ${gbp(j.once)} to start` : ''}{j.extra == null && <span className="block text-amber-300">No tax or pension added</span>}</p></div>
            <div className="flex flex-wrap gap-2">
              {j.state === 'idea' && <button className={main} onClick={() => act(async () => { await setJobState(j.id, 'agreed', by); return `${j.title} is agreed.`; })}>Agree it</button>}
              {j.state === 'agreed' && (!j.vacancyId || !d.vacancies.includes(j.vacancyId) ? <button className={main} onClick={() => act(async () => { await makeVacancy(j.id, (await loadInvoiceSettings()).company.name || ''); onVacancy(); return 'There’s a vacancy to fill in.'; })}>Make a vacancy</button> : <button className={quiet} onClick={onVacancy}>See its vacancy</button>)}
              {j.state === 'agreed' && <button className={quiet} onClick={() => act(async () => { await setJobState(j.id, 'filled', by); return 'Marked as filled. It’s in your wages now, so it isn’t counted here.'; })}>It’s filled</button>}
              {(j.state === 'idea' || j.state === 'agreed') && <><button className={quiet} onClick={() => tryIt(j)}>Try it in What if</button><button className={quiet} onClick={() => { setMsg(null); setForm(j); }}>Change</button><button className={quiet} onClick={() => act(async () => { await setJobState(j.id, 'dropped', by); return `${j.title} isn’t going ahead.`; })}>Not going ahead</button></>}
              {(j.state === 'dropped' || j.state === 'filled') && <><button className={quiet} onClick={() => act(async () => { await setJobState(j.id, 'idea', by); return 'Back on the list.'; })}>Put it back</button><button className={quiet} aria-label={`Delete ${j.title}`} onClick={() => { if (confirm(`Delete ${j.title}?`)) void act(async () => { await deleteJob(j.id); return 'Deleted.'; }); }}><Trash2 className="h-3.5 w-3.5" /></button></>}
            </div>
          </li>
        ))}</ul>
      )}
    </section>
  );
}

function Form({ j, onClose }: { j?: PlannedJob; onClose: () => void }) {
  const [f, setF] = useState({ title: j?.title ?? '', department: j?.department ?? DEPARTMENTS[0], from: j?.from ?? monthAfter(dayHere().slice(0, 7)), pay: text(j?.pay), extra: text(j?.extra), once: text(j?.once), why: j?.why ?? '' }), [problem, setProblem] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }), num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await saveJob({ title: f.title, department: f.department, from: f.from, pay: num(f.pay) ?? NaN, extra: num(f.extra), once: num(f.once), why: f.why }, j?.id); onClose(); } catch (err) { setProblem(said(err)); } };
  return (
    <form onSubmit={save} aria-label={j ? 'Change the job' : 'New job'} className={`${card} grid items-start gap-3 sm:grid-cols-3`}>
      <label className={label}>What’s the job?<input className={input} maxLength={100} value={f.title} onChange={set('title')} /></label>
      <label className={label}>Department<select className={input} value={f.department} onChange={set('department')}>{DEPARTMENTS.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className={label}>Starts in<input type="month" className={input} value={f.from} onChange={set('from')} /></label>
      <label className={label}>Pay a year, before tax ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.pay} onChange={set('pay')} /></label>
      <label className={label}>On top of pay, a year ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.extra} onChange={set('extra')} /><span className="block text-slate-400">{ukTax() ? 'Employer’s National Insurance and pension. Ask your payroll software or accountant.' : 'Payroll tax, insurance and pension.'}</span></label>
      <label className={label}>Once, to start ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.once} onChange={set('once')} /><span className="block text-slate-400">Finding them, and a laptop or tools.</span></label>
      <label className={`${label} sm:col-span-3`}>Why you need them (optional)<input className={input} maxLength={300} value={f.why} onChange={set('why')} /></label>
      <div className="space-y-2 sm:col-span-3">{problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}{j?.state === 'agreed' && <p className="text-xs text-slate-400">Changing the money or the month means it has to be agreed again.</p>}<div className="flex gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div></div>
    </form>
  );
}
