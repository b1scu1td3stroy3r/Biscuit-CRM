'use client';

// A board's automations: "when this happens, do that". They run on the
// computer that switches them on (boardRules.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Plus, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { nth, WEEKDAYS, BoardRule, cleanRules, newRule, removeRule, ruleProblem, ruleRunsHere, RULES_KEY, runBoardRules, saveRule, sayThen, sayWhen, settleRule, starters, switchRule, Then, When, Who } from '../packages/storage/src/boardRules';
import type { WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { canDesign, canOpen, refTo } from '../packages/storage/src/workBoardStore';

const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
type Loaded = { board: WorkBoard; items: WorkItem[] };
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function BoardRules({ me, board, boards, people }: { me: EmployeeProfile; board: WorkBoard; boards: Loaded[]; people: EmployeeProfile[] }) {
  const [rules, setRules] = useState<BoardRule[] | null>(null);
  const [editing, setEditing] = useState<BoardRule | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => db.settings.get(RULES_KEY)).subscribe({ next: (r) => setRules(cleanRules(r?.value).filter((x) => x.boardId === board.id)), error: () => setError('The automations couldn’t be loaded.') }); return () => s.unsubscribe(); }, [board.id]);
  const act = async (f: () => Promise<unknown>) => { setError(''); try { await f(); runBoardRules(me).catch(() => {}); return true; } catch (e) { setError(why(e)); return false; } };
  if (!rules) return null;
  return (
    <section aria-label="Automations" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-bold">Automations</h3><p className="max-w-2xl text-xs text-slate-400">They run on the computer that switches them on, while Biscuit CRM is open there, and catch up when it’s opened again. Each one starts with what happens next, not what’s already here.</p></div>{!editing && <button onClick={() => setEditing(newRule(board.id, { kind: 'added' }))} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-3.5 w-3.5" /> New automation</button>}</div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {editing && <Editor key={editing.id} me={me} start={editing} board={board} boards={boards} people={people} onClose={() => setEditing(null)} onSave={async (r) => { if (await act(async () => { await saveRule(r); await switchRule(me, r.id, true); })) setEditing(null); }} />}
      {!editing && !rules.length && starters(board).length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Try: {starters(board).map((s, n) => <button key={n} onClick={() => setEditing(newRule(board.id, s.when, s.then))} className={quiet}>{sayWhen(s.when, board)}, {sayThen(s.then[0], board, boards)}</button>)}</div>}
      <ul className="space-y-2">
        {rules.map((r) => { const here = ruleRunsHere(r); return (
          <li key={r.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-0"><b>{sayWhen(r.when, board)}</b>{r.then.length ? ', ' : ''}{r.then.map((t) => sayThen(t, board, boards)).join(', then ').replace(/[.!?]?$/, (end) => end || '.')}</p>
              <span className="flex flex-wrap items-center gap-2"><span className={`text-xs ${here ? 'text-emerald-300' : 'text-slate-400'}`}>{here ? 'On' : r.enabled ? 'Set up on another computer' : 'Off'}</span>
                <button onClick={() => act(() => switchRule(me, r.id, !here))} className={here ? quiet : `${btn} bg-emerald-500 text-slate-950`}>{here ? 'Switch off' : r.enabled ? 'Run it here' : 'Switch on'}</button>
                {!here && <button onClick={() => setEditing(r)} className={quiet}>Change</button>}
                <button aria-label="Delete automation" onClick={() => { if (confirm('Delete this automation? What it’s already done stays.')) act(() => removeRule(r.id)); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button></span>
            </div>
            {here && r.held.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs text-amber-100">{r.held.length} set this off at once, so nothing’s been done yet. <button onClick={() => act(() => settleRule(me, r.id, true))} className={`${btn} bg-amber-500 text-slate-950`}>Do all {r.held.length}</button><button onClick={() => act(() => settleRule(me, r.id, false))} className={quiet}>Leave them</button></div>}
            {r.log.length > 0 && <details open={!!r.log[0].bad} className="text-xs text-slate-400"><summary className="cursor-pointer">What it’s done</summary><ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">{r.log.map((l, n) => <li key={n} className={l.bad ? 'text-rose-300' : ''}>{new Date(l.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: {l.text}</li>)}</ul></details>}
          </li>); })}
      </ul>
    </section>
  );
}

function Editor({ me, start, board, boards, people, onClose, onSave }: { me: EmployeeProfile; start: BoardRule; board: WorkBoard; boards: Loaded[]; people: EmployeeProfile[]; onClose: () => void; onSave: (r: BoardRule) => Promise<void> }) {
  const [r, setR] = useState(start);
  const [error, setError] = useState('');
  const by = (type: string) => board.fields.filter((f) => f.type === type);
  const choices = by('status'), dates = by('date'), own = dates.filter((f) => !f.calc), persons = by('person');
  const targets = boards.filter((b) => b.board.id !== board.id || (r.when.kind !== 'added' && r.when.kind !== 'every'));
  const patch = (id: string, p: object) => setR({ ...r, then: r.then.map((t) => (t.id === id ? ({ ...t, ...p } as Then) : t)) });
  const setWhen = (kind: When['kind']) => setR({ ...r, when: kind === 'added' ? { kind } : kind === 'every' ? { kind, unit: 'week', on: 1, name: '', dueIn: 0 } : kind === 'becomes' ? { kind, field: choices[0].id, option: choices[0].options![0].id } : { kind, field: (dates.find((f) => f.deadline) ?? dates[0]).id, days: 3 } });
  const add = (kind: Then['kind']) => {
    const id = newRecordId(), who: Who | undefined = persons[0] ? { person: persons[0].id } : undefined;
    const t: Then = kind === 'task' ? { id, kind, title: '{{name}}', who, dueInDays: 1 } : kind === 'tell' ? { id, kind, text: '', who: who ?? { person: '' } } : kind === 'choose' ? { id, kind, field: choices[0].id, option: choices[0].options!.at(-1)!.id } : kind === 'date' ? { id, kind, field: own[0].id, days: 0 } : { id, kind, boardId: targets[0].board.id, name: '{{name}}' };
    setR({ ...r, then: [...r.then, t] });
  };
  const option = (field: string, value: string, name: string, set: (field: string, option: string) => void) => <><select aria-label={`${name} column`} className={input} value={field} onChange={(e) => set(e.target.value, choices.find((f) => f.id === e.target.value)!.options![0].id)}>{choices.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select><span>{name === 'When' ? 'becomes' : 'to'}</span><select aria-label={`${name} choice`} className={input} value={value} onChange={(e) => set(field, e.target.value)}>{choices.find((f) => f.id === field)?.options!.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></>;
  const staff = people.filter((p) => p.id != null && canOpen(board.scope, p, people)).sort((a, b) => a.name.localeCompare(b.name));
  const whoPick = (t: Extract<Then, { kind: 'task' | 'tell' }>) => <select aria-label="Who" className={input} value={!t.who ? '' : 'person' in t.who ? `c:${t.who.person}` : 's'} onChange={async (e) => { const v = e.target.value; if (v.startsWith('c:')) patch(t.id, { who: { person: v.slice(2) } }); else if (v.startsWith('p:')) { try { patch(t.id, { who: { staff: await refTo('person', Number(v.slice(2))) } }); } catch (err) { setError(why(err)); } } else if (!v) patch(t.id, { who: undefined }); }}>
    {t.kind === 'task' && <option value="">me</option>}{t.kind === 'tell' && t.who && 'person' in t.who && !t.who.person && <option value="c:">choose…</option>}{persons.map((f) => <option key={f.id} value={`c:${f.id}`}>whoever’s in {f.name}</option>)}{t.who && 'staff' in t.who && <option value="s">{t.who.staff.name}</option>}{staff.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</select>;
  const words = (name: string, value: string, set: (v: string) => void) => <span className="flex min-w-56 flex-1 gap-1"><input aria-label={name} className={`${input} w-full`} maxLength={500} value={value} onChange={(e) => set(e.target.value)} /><select aria-label={`Add a column to ${name.toLowerCase()}`} className={`${input} w-28 shrink-0`} value="" onChange={(e) => { if (e.target.value) set(`${value}${value && !/\s$/.test(value) ? ' ' : ''}{{${e.target.value}}}`); }}><option value="">Insert…</option><option value="name">Name</option>{board.fields.filter((f) => f.type !== 'notes').map((f) => <option key={f.id} value={f.name}>{f.name}</option>)}</select></span>;
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!canDesign(board, me)) return; const p = ruleProblem(r, board, boards); setError(p ?? ''); if (!p) await onSave(r); };
  return (
    <form onSubmit={save} aria-label="Automation" className="space-y-3 rounded-xl border border-amber-500/30 bg-slate-950/50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><b className="w-12">When</b>
        <select aria-label="What sets it off" className={input} value={r.when.kind} onChange={(e) => setWhen(e.target.value as When['kind'])}><option value="added">an item is added</option>{choices.length > 0 && <option value="becomes">a choice changes</option>}{dates.length > 0 && <option value="date">a date comes up</option>}<option value="every">it’s time to do it again</option></select>
        {r.when.kind === 'every' && (() => { const w = r.when; const put = (p: Partial<typeof w>) => setR({ ...r, when: { ...w, ...p } }); return <>
          <select aria-label="How often" className={input} value={w.unit} onChange={(e) => put({ unit: e.target.value as 'week' | 'month', on: 1 })}><option value="week">every week</option><option value="month">every month</option></select>
          <span>on</span><select aria-label="Which day" className={input} value={w.on} onChange={(e) => put({ on: Number(e.target.value) })}>{w.unit === 'week' ? [1, 2, 3, 4, 5, 6, 0].map((n) => <option key={n} value={n}>{WEEKDAYS[n]}</option>) : Array.from({ length: 31 }, (_, n) => <option key={n} value={n + 1}>the {nth(n + 1)}</option>)}</select>
          <span>add</span><input aria-label="What to add" placeholder="Van check, {{date}}" maxLength={200} className={`${input} min-w-48 flex-1`} value={w.name} onChange={(e) => put({ name: e.target.value })} />
          {board.fields.some((f) => f.deadline && !f.calc) && <><span>due in</span><input type="number" min="0" max="365" aria-label="Due in days" className={`${input} w-20`} value={w.dueIn ?? 0} onChange={(e) => put({ dueIn: Math.round(Number(e.target.value)) })} /><span>days</span></>}</>; })()}
        {r.when.kind === 'becomes' && option(r.when.field, r.when.option, 'When', (field, o) => setR({ ...r, when: { kind: 'becomes', field, option: o } }))}
        {r.when.kind === 'date' && (() => { const w = r.when; const way = w.days < 0 ? 'after' : w.days === 0 ? 'on' : 'before'; return <>
          {way !== 'on' && <><input type="number" min="1" max="365" aria-label="Days" className={`${input} w-20`} value={Math.abs(w.days)} onChange={(e) => { const n = Math.max(1, Math.round(Number(e.target.value)) || 1); setR({ ...r, when: { ...w, days: way === 'after' ? -n : n } }); }} /><span>days</span></>}
          <select aria-label="Before, on or after" className={input} value={way} onChange={(e) => setR({ ...r, when: { ...w, days: e.target.value === 'on' ? 0 : (Math.abs(w.days) || 1) * (e.target.value === 'after' ? -1 : 1) } })}><option value="before">before</option><option value="on">on the day of</option><option value="after">after</option></select>
          <select aria-label="Date" className={input} value={w.field} onChange={(e) => setR({ ...r, when: { ...w, field: e.target.value } })}>{dates.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select><span className="text-xs text-slate-400">if it isn’t finished</span></>; })()}
      </div>
      {r.then.map((t, n) => (
        <div key={t.id} className="flex flex-wrap items-center gap-2"><b className="w-12">{n ? 'then' : 'Do'}</b>
          {t.kind === 'task' && <><span>add a task for</span>{whoPick(t)}{words('Task', t.title, (title) => patch(t.id, { title }))}<span>due in</span><input type="number" min="0" max="365" aria-label="Task due in days" className={`${input} w-20`} value={t.dueInDays} onChange={(e) => patch(t.id, { dueInDays: Math.round(Number(e.target.value)) })} /><span>days</span></>}
          {t.kind === 'tell' && <><span>tell</span>{whoPick(t)}{words('Message', t.text, (text) => patch(t.id, { text }))}</>}
          {t.kind === 'choose' && <><span>set</span>{option(t.field, t.option, 'Set', (field, o) => patch(t.id, { field, option: o }))}</>}
          {t.kind === 'date' && <><span>set</span><select aria-label="Date to set" className={input} value={t.field} onChange={(e) => patch(t.id, { field: e.target.value })}>{own.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select><span>to</span><input type="number" min="0" max="365" aria-label="Days ahead" className={`${input} w-20`} value={t.days} onChange={(e) => patch(t.id, { days: Math.round(Number(e.target.value)) })} /><span>days from then</span></>}
          {t.kind === 'add' && <><span>add</span>{words('New item', t.name, (name) => patch(t.id, { name }))}<span>to</span><select aria-label="Board to add to" className={input} value={t.boardId} onChange={(e) => patch(t.id, { boardId: e.target.value })}>{targets.map((b) => <option key={b.board.id} value={b.board.id}>{b.board.name}</option>)}</select></>}
          <button type="button" aria-label={`Remove step ${n + 1}`} onClick={() => setR({ ...r, then: r.then.filter((x) => x.id !== t.id) })} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">{r.when.kind === 'every' ? 'And do this to it (optional):' : r.then.length ? 'And also:' : 'What should it do?'}
        <button type="button" onClick={() => add('tell')} className={quiet}>Tell someone</button><button type="button" onClick={() => add('task')} className={quiet}>Add a task</button>{choices.length > 0 && <button type="button" onClick={() => add('choose')} className={quiet}>Change a choice</button>}{own.length > 0 && <button type="button" onClick={() => add('date')} className={quiet}>Set a date</button>}{targets.length > 0 && <button type="button" onClick={() => add('add')} className={quiet}>Add to a board</button>}</div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save and switch on</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
