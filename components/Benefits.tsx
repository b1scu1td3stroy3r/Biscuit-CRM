'use client';

// Staff benefits (benefits.ts). OurBenefits is what everybody reads, under the
// handbook. The rest is for whoever looks after them: who has what, and the cost.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Gift, Lock, Plus } from 'lucide-react';
import { Benefit, benefitSums, deleteBenefit, endBenefit, giveBenefit, has, Held, leftWith, safeLink, saveBenefit, setStopped } from '../packages/storage/src/benefits';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';
import { ukDate } from '../packages/storage/src/invoicing';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
const byName = (a: Benefit, b: Benefit) => Number(!!a.stopped) - Number(!!b.stopped) || a.name.localeCompare(b.name);
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;

const About = ({ b }: { b: Benefit }) => <><p className="whitespace-pre-line text-xs text-slate-300 [overflow-wrap:anywhere]">{b.what}</p>{b.who && <p className="text-xs text-slate-400"><b>Who can have it:</b> {b.who}</p>}{b.how && <p className="text-xs text-slate-400"><b>How to get it:</b> {b.how}</p>}{safeLink(b.link) && <a className="text-xs text-sky-300 underline [overflow-wrap:anywhere]" href={safeLink(b.link)} target="_blank" rel="noopener noreferrer">Find out more</a>}</>;

/** Nothing at all until something's offered. */
export function OurBenefits() {
  const [list, setList] = useState<Benefit[]>([]);
  useEffect(() => { const s = liveQuery(() => db.benefits.toArray()).subscribe({ next: setList, error: () => {} }); return () => s.unsubscribe(); }, []);
  const on = list.filter((b) => !b.stopped).sort(byName);
  if (!on.length) return null;
  return <section aria-label="What you get besides your pay" className={`${card} mt-4 space-y-3 text-slate-100`}><h3 className="flex items-center gap-2 text-sm font-bold"><Gift className="h-4 w-4 text-amber-300" /> What you get besides your pay</h3><ul className="grid gap-4 sm:grid-cols-2">{on.map((b) => <li key={b.id} className="space-y-1"><h4 className="text-sm font-semibold [overflow-wrap:anywhere]">{b.name}</h4><About b={b} /></li>)}</ul></section>;
}

export default function Benefits() {
  const [d, setD] = useState<{ list: Benefit[]; held: Held[]; people: EmployeeProfile[] } | null>(null), [form, setForm] = useState<Benefit | 'new' | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { const s = liveQuery(async () => { const [list, held, people] = await Promise.all([db.benefits.toArray(), db.benefitsHeld.toArray(), db.employees.toArray()]); return { list, held, people }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'Benefits couldn’t be opened. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, []);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const today = dayHere(), sum = benefitSums(d.held, today), left = leftWith(d.held, d.people, today), named = (id: string) => d.list.find((b) => b.id === id)?.name ?? 'A benefit';
  const act: Act = async (f, ok) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  return (
    <section aria-label="Benefits" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-base font-bold">Benefits</h3><p className="max-w-2xl text-xs text-slate-300">What you offer goes under the handbook, for everybody to read.</p><p className="mt-1 flex max-w-2xl gap-2 text-xs text-slate-300"><Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" /> Who has what, and what it costs, stays on this computer and in its backups. Team sync never shares it.</p></div>
        {!form && <button className={main} onClick={() => { setMsg(null); setForm('new'); }}><Plus className="h-4 w-4" /> Add a benefit</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {form && <Form key={form === 'new' ? 'new' : form.id} b={form === 'new' ? undefined : form} onClose={() => setForm(null)} />}
      {sum.people > 0 && <p className="text-sm">{sum.people} {sum.people === 1 ? 'person has' : 'people have'} at least one. They cost you <b className="tabular-nums">{gbp(sum.cost)}</b> a month.{sum.missing > 0 && <span className="text-amber-300"> {sum.missing} {sum.missing === 1 ? 'has' : 'have'} no cost filled in.</span>}</p>}
      {left.length > 0 && <div role="note" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100"><p className="font-bold">People who’ve left, and still have something</p><ul>{left.map((h) => <li key={h.id}>{h.employeeName}: {named(h.benefitId)}</li>)}</ul></div>}
      {!d.list.length ? !form && <p className={`${card} text-sm text-slate-400`}>None yet. Start with ones you already give, such as a pension or free parking.</p> : <ul className="space-y-2">{[...d.list].sort(byName).map((b) => <One key={b.id} b={b} held={d.held.filter((h) => h.benefitId === b.id)} people={d.people} today={today} act={act} onEdit={() => { setMsg(null); setForm(b); }} />)}</ul>}
      <p className="text-xs text-slate-400">Some benefits are taxed, or have to be reported. Biscuit CRM doesn’t work that out, so ask your accountant.</p>
    </section>
  );
}

function One({ b, held, people, today, act, onEdit }: { b: Benefit; held: Held[]; people: EmployeeProfile[]; today: string; act: Act; onEdit: () => void }) {
  const [adding, setAdding] = useState(false), blank = { who: '', since: today, cost: '', theirs: '' }, [f, setF] = useState(blank), [ending, setEnding] = useState<{ id: string; on: string } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }), num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const on = held.filter((h) => !h.until || h.until >= today), free = people.filter((p) => p.status !== 'Dormant' && !on.some((h) => h.employeeId === p.id)).sort((a, c) => a.name.localeCompare(c.name));
  const give = async (e: React.FormEvent) => { e.preventDefault(); const p = people.find((x) => String(x.id) === f.who); if (await act(async () => { if (!p) throw new Error('Choose who.'); await giveBenefit({ benefitId: b.id, employeeId: p.id!, employeeName: p.name, since: f.since, cost: num(f.cost), theirs: num(f.theirs) }); }, 'Saved.')) { setF({ ...f, who: '' }); setAdding(false); } };
  return (
    <li className={`${card} space-y-2`}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1 space-y-1"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{b.name}{b.stopped && <span className="font-normal text-slate-400"> (not offered now)</span>}</h4><About b={b} /></div>
        <div className="flex flex-wrap gap-2">{!b.stopped && !adding && <button className={quiet} aria-label={`Give somebody this: ${b.name}`} onClick={() => setAdding(true)}>Give somebody this</button>}<button className={quiet} aria-label={`Change ${b.name}`} onClick={onEdit}>Change</button><button className={quiet} onClick={() => act(() => setStopped(b.id, !b.stopped), b.stopped ? 'Offered again.' : 'Not offered any more. People who have it keep it.')}>{b.stopped ? 'Offer it again' : 'Stop offering it'}</button>{!held.length && <button className={quiet} onClick={() => act(() => deleteBenefit(b.id), 'Deleted.')}>Delete</button>}</div></div>
      {adding && <form onSubmit={give} aria-label={`Give somebody ${b.name}`} className="grid items-end gap-3 sm:grid-cols-4"><label className={label}>Who<select className={input} value={f.who} onChange={set('who')}><option value="">Choose…</option>{free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className={label}>From<input type="date" className={input} value={f.since} onChange={set('since')} /></label><label className={label}>Costs you a month ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.cost} onChange={set('cost')} /></label><label className={label}>They pay a month ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.theirs} onChange={set('theirs')} /></label><div className="flex gap-2 sm:col-span-4"><button className={main}>Save</button><button type="button" className={quiet} onClick={() => setAdding(false)}>Cancel</button></div></form>}
      {on.length > 0 && <ul className="divide-y divide-slate-800 text-xs">{on.map((h) => <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-2"><span>{h.employeeName}<span className="text-slate-400">, {has(h, today) ? 'since' : 'from'} {ukDate(h.since)}{h.until ? `, until ${ukDate(h.until)}` : ''}</span></span><span className="flex flex-wrap items-center gap-3 tabular-nums"><span>{h.cost === undefined ? <span className="text-amber-300">No cost</span> : `${gbp(h.cost)} a month`}{h.theirs ? `, they pay ${gbp(h.theirs)}` : ''}</span>{ending?.id === h.id ? <><input type="date" aria-label={`Last day for ${h.employeeName}`} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100" value={ending.on} onChange={(e) => setEnding({ id: h.id, on: e.target.value })} /><button className={quiet} onClick={async () => { if (await act(() => endBenefit(h.id, ending.on), 'Saved.')) setEnding(null); }}>Save</button></> : <button className={quiet} aria-label={`End ${b.name} for ${h.employeeName}`} onClick={() => setEnding({ id: h.id, on: today })}>End</button>}</span></li>)}</ul>}
    </li>
  );
}

function Form({ b, onClose }: { b?: Benefit; onClose: () => void }) {
  const [f, setF] = useState({ name: b?.name ?? '', what: b?.what ?? '', who: b?.who ?? '', how: b?.how ?? '', link: b?.link ?? '' }), [problem, setProblem] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await saveBenefit(f, b?.id); onClose(); } catch (err) { setProblem(said(err)); } };
  return (
    <form onSubmit={save} aria-label={b ? 'Change the benefit' : 'New benefit'} className={`${card} grid items-start gap-3 sm:grid-cols-2`}>
      <label className={label}>What’s it called?<input className={input} maxLength={80} placeholder="Free parking" value={f.name} onChange={set('name')} /></label>
      <label className={label}>Who can have it (optional)<input className={input} maxLength={200} placeholder="Everybody, after 3 months" value={f.who} onChange={set('who')} /></label>
      <label className={`${label} sm:col-span-2`}>What is it?<textarea rows={3} className={input} maxLength={1000} value={f.what} onChange={set('what')} /></label>
      <label className={label}>How to get it (optional)<input className={input} maxLength={300} value={f.how} onChange={set('how')} /></label>
      <label className={label}>Link (optional)<input className={input} maxLength={300} placeholder="https://" value={f.link} onChange={set('link')} /></label>
      <div className="space-y-2 sm:col-span-2">{problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}<p className="text-xs text-slate-400">Everybody in your team can read all of this.</p><div className="flex gap-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div></div>
    </form>
  );
}
