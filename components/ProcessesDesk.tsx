'use client';

// Employee Hub → How work flows: write the steps, and Biscuit draws them
// (processes.ts). The drawing has the same steps as a list under it, for anybody
// who can't see it.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, Plus, Trash2, Workflow } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { ukDate } from '../packages/storage/src/invoicing';
import { addAfter, BOX, checkDue, cleanSteps, deleteProcess, drawProcess, MAX_WAYS, mayWrite, newSteps, Process, processFacts, processProblems, removeStep, saveProcess, Step, StepKind, stillRight, wrapWords } from '../packages/storage/src/processes';
import { rank } from '../packages/storage/src/progression';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;
const long = (m: number) => { const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), r = Math.round(m % 60); return [d && `${d} ${d === 1 ? 'day' : 'days'}`, h && `${h} ${h === 1 ? 'hour' : 'hours'}`, r && `${r} min`].filter(Boolean).join(' ') || '0 min'; };
const each = (s: Pick<Step, 'minutes' | 'waitHours'>) => [s.minutes && long(s.minutes), s.waitHours && `then wait ${long(s.waitHours * 60)}`].filter(Boolean).join(', ');
const KINDS: Record<StepKind, string> = { do: 'Somebody does something', choice: 'A choice', end: 'The end' };

export default function ProcessesDesk({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<{ all: Process[]; people: EmployeeProfile[] } | null>(null), [open, setOpen] = useState<string | null>(null), [edit, setEdit] = useState<Process | 'new' | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [sure, setSure] = useState(false);
  useEffect(() => { const s = liveQuery(async () => { const [all, people] = await Promise.all([db.processes.toArray(), db.employees.toArray()]); return { all, people }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'These couldn’t be opened. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, []);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const who = d.people.find((p) => p.id === me.id) ?? me, today = dayHere(), act: Act = async (f, ok) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  const all = [...d.all].sort((a, b) => a.name.localeCompare(b.name)), p = all.find((x) => x.id === open), note = msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>;
  if (edit) return <Editor x={edit === 'new' ? undefined : edit} me={who} people={d.people} onClose={(saved) => { setEdit(null); if (saved) { setOpen(saved.id); setMsg({ ok: true, text: 'Saved. Your team can see it.' }); } }} />;
  if (p) { const bad = processProblems(p.name, p.steps), due = checkDue(p), can = mayWrite(who, p); return (
    <section aria-label={p.name} className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 max-w-2xl"><button className="text-xs text-indigo-300 underline" onClick={() => { setOpen(null); setMsg(null); setSure(false); }}>All of them</button><h2 className="mt-1 text-base font-bold [overflow-wrap:anywhere]">{p.name}</h2>{p.about && <p className="mt-1 whitespace-pre-line text-sm text-slate-300 [overflow-wrap:anywhere]">{p.about}</p>}<p className="mt-1 text-xs text-slate-400">{p.ownerName ? `Looked after by ${p.ownerName}. ` : ''}Last changed by {p.updatedBy}, {ukDate(p.updatedAt.slice(0, 10))}.{p.checkedOn ? ` ${p.checkedBy} checked it was still right on ${ukDate(p.checkedOn)}.` : ''}</p></div>
        <div className="flex flex-wrap gap-2">{can && <button className={main} onClick={() => { setMsg(null); setEdit(p); }}>Change it</button>}{can && <button className={quiet} onClick={() => act(() => stillRight(who, p.id, today), 'Noted: it’s still right.')}>It’s still right</button>}{can && (sure ? <button className={`${btn} bg-rose-600 text-white`} onClick={async () => { if (await act(() => deleteProcess(who, p.id), `Deleted ${p.name}.`)) { setOpen(null); setSure(false); } }}>Yes, delete it</button> : <button className={quiet} onClick={() => setSure(true)}>Delete</button>)}</div></div>
      {note}
      {due && due < today && <p className="text-sm text-amber-300">Somebody was due to check this is still right on {ukDate(due)}.</p>}
      {bad.length > 0 && <div className="rounded-xl border border-amber-500/40 p-3 text-xs text-amber-300"><b>It isn’t finished</b><ul className="mt-1 list-inside list-disc">{bad.map((b) => <li key={b}>{b}</li>)}</ul></div>}
      <Picture name={p.name} steps={p.steps} />
    </section>
  ); }
  return (
    <section aria-label="How work flows" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="max-w-2xl"><h2 className="flex items-center gap-2 text-sm font-bold"><Workflow className="h-4 w-4 text-amber-400" /> How work flows</h2><p className="mt-1 text-xs text-slate-300">What happens, in order, and who does it: a new order, a complaint, somebody starting. Write the steps and Biscuit CRM draws them.</p></div>{rank(who.tier) >= 1 && <button className={main} onClick={() => { setMsg(null); setEdit('new'); }}><Plus className="h-4 w-4" /> Draw one</button>}</div>
      {note}
      {!all.length ? <p className={`${card} text-sm text-slate-400`}>None yet.{rank(who.tier) >= 1 ? ' Start with the thing people ask you about most.' : ' A team leader or above adds them.'}</p> : <ul className="grid gap-3 md:grid-cols-2">{all.map((x) => { const due = checkDue(x), bad = processProblems(x.name, x.steps).length > 0; return <li key={x.id}><button className={`${card} h-full w-full text-left hover:border-slate-600`} onClick={() => { setMsg(null); setSure(false); setOpen(x.id); }}><b className="block text-sm [overflow-wrap:anywhere]">{x.name}</b><span className="block text-xs text-slate-400">{x.steps.length} steps{x.ownerName ? `, looked after by ${x.ownerName}` : ''}</span>{bad && <span className="block text-xs text-amber-300">Not finished</span>}{due && due < today && <span className="block text-xs text-amber-300">Check it’s still right</span>}</button></li>; })}</ul>}
    </section>
  );
}

/** Fixed colours on white, so it's the same on every theme, on paper and in the file. */
function Picture({ name, steps }: { name: string; steps: Step[] }) {
  const svg = useRef<SVGSVGElement>(null), d = useMemo(() => drawProcess(steps), [steps]), f = processFacts(steps), n = new Map(d.boxes.map((b) => [b.step.id, b.n]));
  const save = () => { const url = URL.createObjectURL(new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg.current!)}`], { type: 'image/svg+xml' })), a = document.createElement('a'); a.href = url; a.download = `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'How work flows'}.svg`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); };
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-200">{f.slowest ? <>{f.quickest === f.slowest ? <>It takes {long(f.slowest)}</> : <>It takes from {long(f.quickest)} to {long(f.slowest)}</>}{f.waiting > 0 && `, and ${long(f.waiting)} of ${f.quickest === f.slowest ? 'that' : 'the longest way'} is waiting`}. </> : ''}{f.handovers > 0 ? `It changes hands up to ${f.handovers} ${f.handovers === 1 ? 'time' : 'times'}.` : 'It never changes hands.'}{f.blank > 0 && <span className="text-slate-400"> {f.blank} {f.blank === 1 ? 'step has' : 'steps have'} no time on {f.blank === 1 ? 'it' : 'them'}, so it’s longer than that.</span>}{f.back && <span className="text-slate-400"> Going back and doing something again isn’t counted.</span>}</p>
      <div className="overflow-x-auto rounded-xl border border-slate-700 bg-white" tabIndex={0} role="group" aria-label={`Drawing of ${name}`}>
        <svg ref={svg} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`${name}. The same steps are listed below.`} width={d.w} height={d.h} viewBox={`0 0 ${d.w} ${d.h}`} fontFamily="system-ui, sans-serif" style={{ maxWidth: 'none' }}>
          <rect width={d.w} height={d.h} fill="#ffffff" />
          <defs><marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#475569" /></marker></defs>
          {d.lanes.map((l, i) => <g key={l.who}><rect x={0} y={l.y} width={d.w} height={l.h} fill={i % 2 ? '#ffffff' : '#f1f5f9'} />{wrapWords(l.who, 14, 3).map((t, j) => <text key={j} x={10} y={l.y + 30 + j * 15} fontSize={12} fontWeight={700} fill="#0f172a">{t}</text>)}</g>)}
          {d.lines.map((l, i) => <polyline key={i} points={l.points.map((p) => p.join(',')).join(' ')} fill="none" stroke="#475569" strokeWidth={1.5} strokeDasharray={l.back ? '5 4' : undefined} markerEnd="url(#flow-arrow)" />)}
          {d.boxes.map((b) => { const k = b.step.kind, took = k === 'end' ? '' : each(b.step), lines = wrapWords(`${b.n}. ${b.step.text || 'Nothing written yet'}`, 25, 3); return <g key={b.step.id}><title>{b.step.text}</title><rect x={b.x} y={b.y} width={BOX.w} height={BOX.h} rx={k === 'end' ? BOX.h / 2 : 8} fill={k === 'choice' ? '#fef3c7' : k === 'end' ? '#dcfce7' : '#e0e7ff'} stroke={k === 'choice' ? '#b45309' : k === 'end' ? '#15803d' : '#4338ca'} strokeWidth={k === 'choice' ? 2.5 : 1.5} />{lines.map((t, j) => <text key={j} x={b.x + BOX.w / 2} y={b.y + (BOX.h - (took ? 16 : 0)) / 2 + 4 + (j - (lines.length - 1) / 2) * 14} fontSize={12} textAnchor="middle" fill="#0f172a">{t}</text>)}{took && <text x={b.x + BOX.w / 2} y={b.y + BOX.h - 8} fontSize={10} textAnchor="middle" fill="#334155">{took}</text>}</g>; })}
          {d.lines.map((l, i) => l.when && <text key={i} x={l.label[0]} y={l.label[1]} fontSize={11} fontWeight={600} fill="#0f172a" stroke="#ffffff" strokeWidth={3} paintOrder="stroke">{wrapWords(l.when, 13, 1)[0]}<title>{l.when}</title></text>)}
        </svg>
      </div>
      <button className={quiet} onClick={save}><Download className="h-3.5 w-3.5" /> Save the picture</button>
      <div><h3 className="text-sm font-bold">Step by step</h3><ol className="mt-2 space-y-2 text-sm">{d.boxes.map((b) => <li key={b.step.id} className="[overflow-wrap:anywhere]"><b>{b.n}. {b.step.text || 'Nothing written yet'}</b>{b.step.kind !== 'end' && <span className="text-slate-300"> {b.step.who || 'Nobody yet'}{each(b.step) && `, ${each(b.step)}`}.</span>}{b.step.kind === 'end' ? <span className="text-slate-300"> The end.</span> : <span className="text-slate-400"> {b.step.next.map((w) => `${w.when ? `${w.when}: go` : 'Go'} to ${n.get(w.to)}.`).join(' ')}</span>}</li>)}</ol></div>
    </div>
  );
}

function Editor({ x, me, people, onClose }: { x?: Process; me: EmployeeProfile; people: EmployeeProfile[]; onClose: (saved?: Process) => void }) {
  const [f, setF] = useState({ name: x?.name ?? '', about: x?.about ?? '', owner: x ? String(x.ownerId ?? '') : String(me.id ?? ''), months: x ? (x.everyMonths ? String(x.everyMonths) : '') : '12' }), [steps, setSteps] = useState<Step[]>(() => (x?.steps.length ? x.steps : newSteps())), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), [fresh, setFresh] = useState('');
  const box = useRef<HTMLOListElement>(null), clean = useMemo(() => cleanSteps(steps), [steps]), wrong = processProblems(f.name, clean);
  useEffect(() => { if (fresh) box.current?.querySelector<HTMLInputElement>(`[data-step="${fresh}"] input`)?.focus(); }, [fresh]);
  const put = (id: string, p: Partial<Step>) => setSteps(steps.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const kind = (s: Step, k: StepKind) => put(s.id, { kind: k, next: k === 'end' ? [] : k === 'choice' ? (s.next.length > 1 ? s.next : [{ to: s.next[0]?.to ?? '', when: 'Yes' }, { to: '', when: 'No' }]) : s.next.slice(0, 1) });
  const say = (s: Step) => { const i = steps.indexOf(s) + 1; return `${i}. ${s.text.trim() || (s.kind === 'end' ? 'The end' : 'Not written yet')}`; }, names = [...new Set([...people.map((p) => p.department), ...people.map((p) => p.name), 'Customer', 'Supplier', ...steps.map((s) => s.who.trim())])].filter(Boolean).sort();
  const save = async () => { setBusy(true); setBad(''); try { onClose(await saveProcess(me, { name: f.name, about: f.about, ownerId: f.owner ? Number(f.owner) : undefined, everyMonths: f.months.trim() ? Number(f.months) : undefined, steps }, x?.id, x?.updatedAt)); } catch (e) { setBad(said(e)); setBusy(false); } };
  const to = (s: Step, value: string, set: (v: string) => void, name: string) => <select aria-label={name} className={input} value={value} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{steps.filter((o) => o.id !== s.id).map((o) => <option key={o.id} value={o.id}>{say(o)}</option>)}</select>;
  return (
    <section aria-label={x ? `Change ${x.name}` : 'Draw how something works'} className="space-y-4 text-slate-100">
      <div className={`${card} grid items-start gap-3 sm:grid-cols-2`}>
        <label className={label}>What it is<input maxLength={120} placeholder="A new order, from phone call to delivery" className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className={label}>Who looks after it<select className={input} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">Nobody yet</option>{people.filter((p) => p.status !== 'Dormant' || String(p.id) === f.owner).sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className={label}>Anything to know (optional)<textarea rows={2} maxLength={1000} className={input} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></label>
        <label className={label}>Check it’s still right every so many months<input type="number" min={1} max={60} className={input} value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /><span className="block text-slate-400">Leave it empty for never.</span></label>
      </div>
      <datalist id="process-who">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <ol ref={box} className="space-y-3">{steps.map((s, i) => (
        <li key={s.id} data-step={s.id}><fieldset className={`${card} space-y-3`}><legend className="sr-only">Step {i + 1}</legend>
          <div className="flex items-center justify-between gap-2"><b aria-hidden className="text-sm">{i ? `Step ${i + 1}` : 'It starts here'}</b>{steps.length > 2 && i > 0 && <button type="button" className={quiet} aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(removeStep(steps, s.id))}><Trash2 className="h-3.5 w-3.5" /></button>}</div>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <label className={label}>{s.kind === 'choice' ? 'The question' : 'What happens'}<input maxLength={200} placeholder={s.kind === 'choice' ? 'Is it in stock?' : 'Take the order'} className={input} value={s.text} onChange={(e) => put(s.id, { text: e.target.value })} /></label>
            {i > 0 && <label className={label}>Kind of step<select className={input} value={s.kind} onChange={(e) => kind(s, e.target.value as StepKind)}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
            {s.kind !== 'end' && <><label className={label}>Who does it<input list="process-who" maxLength={60} className={input} value={s.who} onChange={(e) => put(s.id, { who: e.target.value })} /></label>
              <div className="grid grid-cols-2 gap-3"><label className={label}>Minutes it takes<input type="number" min={0} className={input} value={s.minutes ?? ''} onChange={(e) => put(s.id, { minutes: e.target.value === '' ? undefined : Number(e.target.value) })} /></label><label className={label}>Hours it then waits<input type="number" min={0} step="any" className={input} value={s.waitHours ?? ''} onChange={(e) => put(s.id, { waitHours: e.target.value === '' ? undefined : Number(e.target.value) })} /></label></div></>}
          </div>
          {s.kind === 'do' && <label className={label}>What’s next{to(s, s.next[0]?.to ?? '', (v) => put(s.id, { next: v ? [{ to: v }] : [] }), `What’s next after step ${i + 1}`)}</label>}
          {s.kind === 'choice' && <div className="space-y-2">{s.next.map((w, j) => { const at = (p: Partial<typeof w>) => put(s.id, { next: s.next.map((o, k) => (k === j ? { ...o, ...p } : o)) }); return <div key={j} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end gap-2"><label className={label}>If it’s<input maxLength={40} aria-label={`Answer ${j + 1} to step ${i + 1}`} className={input} value={w.when ?? ''} onChange={(e) => at({ when: e.target.value })} /></label><label className={label}>Go to{to(s, w.to, (v) => at({ to: v }), `Where answer ${j + 1} to step ${i + 1} goes`)}</label><button type="button" className={quiet} disabled={s.next.length <= 2} aria-label={`Remove answer ${j + 1} to step ${i + 1}`} onClick={() => put(s.id, { next: s.next.filter((_, k) => k !== j) })}><Trash2 className="h-3.5 w-3.5" /></button></div>; })}{s.next.length < MAX_WAYS && <button type="button" className={quiet} onClick={() => put(s.id, { next: [...s.next, { to: '', when: '' }] })}>Add an answer</button>}</div>}
          {s.kind !== 'end' && <button type="button" className={quiet} aria-label={`Add a step after step ${i + 1}`} onClick={() => { const r = addAfter(steps, s.id); setSteps(r.steps); setFresh(r.added); }}><Plus className="h-3.5 w-3.5" /> Add a step after</button>}
        </fieldset></li>
      ))}</ol>
      {wrong.length > 0 && <div className="rounded-xl border border-slate-700 p-3 text-xs text-slate-300"><b>Still to do</b><ul className="mt-1 list-inside list-disc">{wrong.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      <Picture name={f.name || 'It'} steps={clean} />
      {bad && <p role="alert" className="text-sm text-rose-300">{bad}</p>}
      <div className="flex gap-2"><button className={main} disabled={busy} onClick={save}>{wrong.length ? 'Save it unfinished' : 'Save'}</button><button className={quiet} onClick={() => onClose()}>Cancel</button></div>
    </section>
  );
}
