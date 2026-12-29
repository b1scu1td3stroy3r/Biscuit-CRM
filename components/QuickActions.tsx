'use client';

// Quick actions: the library, writing one, the lists they pick from, and how
// often each is used. Typing them is QuickType.tsx.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, Download, Plus, Trash2 } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { actionProblem, blank, factLabel, FACTS, MAX_BOXES, MAX_COLUMNS, MAX_QUESTIONS, MAX_ROWS, MAX_THEN, nameKey, prepare, QuickAction, QuickList, Question, QUESTION_TYPES, QuestionType, startAnswers, STOCK_LIST, unknownNames, Values } from '../packages/storage/src/quickActions';
import { deleteAction, deleteList, lastMonths, loadActions, loadLists, myFacts, newAction, newList, QuickUse, saveAction, saveList, usage } from '../packages/storage/src/quickActionStore';
import { draftTemplate, reword, WAYS } from '../packages/storage/src/quickAi';
import BrowserAi from './BrowserAi';
import { Ask } from './QuickType';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const small = 'rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const rows = 'divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const bin = 'p-2 text-slate-400 hover:text-rose-300';
const back = 'inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white';

interface Data { actions: QuickAction[]; lists: QuickList[]; uses: QuickUse[] }
type Tab = 'actions' | 'lists' | 'usage' | 'elsewhere';

export default function QuickActions({ me, manages }: { me: EmployeeProfile | null; manages: boolean }) {
  const [d, setD] = useState<Data | null>(null), [tab, setTab] = useState<Tab>('actions'), [edit, setEdit] = useState<QuickAction | null>(null), [list, setList] = useState<QuickList | null>(null), [find, setFind] = useState(''), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(async () => ({ actions: await loadActions(), lists: await loadLists(), uses: await db.quickUses.toArray() })).subscribe({ next: setD, error: (e) => setError(why(e)) }); return () => s.unsubscribe(); }, []);
  if (!d) return error ? <p role="alert" className="text-sm text-rose-300">{error}</p> : <p className="text-sm text-slate-400">Loading quick actions…</p>;
  const by = { manages, name: me?.name || '' };
  if (edit) return <ActionForm key={edit.id} was={edit} d={d} by={by} me={me} onClose={() => setEdit(null)} />;
  if (list) return <ListForm was={list} onClose={() => setList(null)} />;
  const run = (f: () => Promise<unknown>) => { setError(''); f().catch((e) => setError(why(e))); };
  const mayChange = (a: QuickAction) => manages || a.scope === 'mine' || (!!a.suggestedBy && a.suggestedBy === by.name);
  const w = find.trim().toLowerCase().replace(/^\//, ''), shown = d.actions.filter((a) => !w || `${a.shortcut} ${a.name} ${a.folder} ${a.text}`.toLowerCase().includes(w));
  const waiting = shown.filter((a) => a.suggestedBy && (manages || a.suggestedBy === by.name)), live = shown.filter((a) => !a.suggestedBy);
  const folders = [...new Set(live.map((a) => (a.scope === 'mine' ? '' : a.folder || 'Everything else')))].sort((a, b) => (a ? 1 : 0) - (b ? 1 : 0) || (a === 'Everything else' ? 1 : b === 'Everything else' ? -1 : a.localeCompare(b)));
  const item = (a: QuickAction) => (
    <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
      <div className="min-w-0 flex-1 basis-60"><p className="text-sm font-semibold"><span className="text-amber-300">/{a.shortcut}</span> {a.name}{a.suggestedBy ? <span className="text-xs font-normal text-slate-400"> Put forward by {a.suggestedBy}</span> : ''}</p><p className="truncate text-xs text-slate-400">{(a.text || a.boxes.map((b) => b.box).join(', ')).replace(/\s+/g, ' ').slice(0, 160)}</p></div>
      <div className="flex gap-2">
        {a.suggestedBy && manages && <button onClick={() => run(() => saveAction({ ...a, suggestedBy: undefined }, by))} className={main}>Use it</button>}
        {mayChange(a) ? <button onClick={() => setEdit(a)} className={quiet}>Change</button> : <button onClick={() => setEdit({ ...a, id: newRecordId(), scope: 'mine', suggestedBy: undefined })} className={quiet}>Make my own copy</button>}
        {mayChange(a) && <button aria-label={`Delete ${a.name}`} onClick={() => { if (window.confirm(`Delete /${a.shortcut}${a.scope === 'team' && !a.suggestedBy ? ' for everyone' : ''}?`)) run(() => deleteAction(a)); }} className={bin}><Trash2 className="h-4 w-4" /></button>}
      </div>
    </li>
  );
  const tabs: [Tab, string][] = [['actions', 'Quick actions'], ['lists', 'Lists'], ...(manages ? [['usage', 'What’s used'] as [Tab, string]] : []), ['elsewhere', 'On other websites']];
  return (
    <section aria-label="Quick actions" className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="max-w-2xl"><h2 className="text-xl font-bold">Quick actions</h2><p className="text-sm text-slate-400">In any box in Biscuit CRM, type <b className="text-amber-300">/</b> and a word, then press Enter. It writes the text for you with the customer’s details in it.</p></div>{tab === 'actions' && <button onClick={() => setEdit(newAction(manages ? 'team' : 'mine'))} className={main}><Plus className="h-4 w-4" /> New quick action</button>}{tab === 'lists' && manages && <button onClick={() => setList(newList())} className={main}><Plus className="h-4 w-4" /> New list</button>}</div>
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1">{tabs.map(([id, name]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-2 text-sm ${tab === id ? 'bg-slate-700 font-semibold text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{name}</button>)}</div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {tab === 'actions' && <>
        <input type="search" aria-label="Find a quick action" placeholder="Find one" className={`${input} max-w-sm`} value={find} onChange={(e) => setFind(e.target.value)} />
        {waiting.length > 0 && <div className="space-y-2"><h3 className="font-bold">Waiting for a manager</h3><ul className={rows}>{waiting.map(item)}</ul></div>}
        {folders.map((f) => <div key={f} className="space-y-2"><h3 className="font-bold">{f || 'Just mine'}</h3><ul className={rows}>{live.filter((a) => (a.scope === 'mine' ? '' : a.folder || 'Everything else') === f).sort((a, b) => a.shortcut.localeCompare(b.shortcut)).map(item)}</ul></div>)}
        {!shown.length && <p className={`${card} text-sm text-slate-400`}>{w ? 'Nothing matches that.' : 'None yet.'}</p>}
      </>}
      {tab === 'lists' && <>
        <p className="text-sm text-slate-400">Prices, answers, areas, policies: anything a quick action should offer as a choice. It can then use every column of the row that’s picked.{manages ? '' : ' Only managers can change them.'}</p>
        <ul className={rows}>{d.lists.map((l) => <li key={l.id} className="flex flex-wrap items-center gap-3 p-3"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{l.name}</p><p className="truncate text-xs text-slate-400">{l.rows.length} {l.rows.length === 1 ? 'row' : 'rows'} · {l.columns.join(', ')}</p></div>{l.id === STOCK_LIST ? <span className="text-xs text-slate-400">Kept up to date from your stock</span> : manages && <div className="flex gap-2"><button onClick={() => setList(l)} className={quiet}>Change</button><button aria-label={`Delete ${l.name}`} onClick={() => { if (window.confirm(`Delete the list ${l.name}?`)) run(async () => { const no = await deleteList(l.id); if (no) throw new Error(no); }); }} className={bin}><Trash2 className="h-4 w-4" /></button></div>}</li>)}</ul>
      </>}
      {tab === 'usage' && manages && <Used d={d} />}
      {tab === 'elsewhere' && <Elsewhere />}
    </section>
  );
}

function Used({ d }: { d: Data }) {
  const got = usage(d.actions, d.uses, lastMonths(3));
  return (
    <div className="space-y-3"><p className="text-sm text-slate-400">This month and the two before. It counts the text, not the people: nobody’s name is kept. One that’s often rewritten before it’s sent could do with changing.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-slate-400"><tr><th className="py-2 pr-3 font-semibold">Quick action</th><th className="px-3 text-right font-semibold">Used</th><th className="px-3 text-right font-semibold">Emailed</th><th className="pl-3 text-right font-semibold">Rewritten first</th></tr></thead>
        <tbody className="divide-y divide-slate-800">{got.map((u) => <tr key={u.action.id}><td className="py-2 pr-3"><b className="text-amber-300">/{u.action.shortcut}</b> {u.action.name}</td><td className="px-3 text-right">{u.uses || <span className="text-slate-400">Never</span>}</td><td className="px-3 text-right">{u.emails || ''}</td><td className="pl-3 text-right">{u.emails ? `${u.rewritten} (${Math.round((u.rewritten / u.emails) * 100)}%)` : ''}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function Elsewhere() {
  return (
    <div className={`${card} max-w-2xl space-y-4 text-sm text-slate-300`}>
      <p>The Biscuit CRM extension for Chrome and Edge lets you use your quick actions in Gmail, Outlook on the web, a supplier’s order form or any other website. It’s free.</p>
      <ol className="list-decimal space-y-2 pl-5">
        <li><a href="/biscuit-quick-actions.zip" download className="inline-flex items-center gap-1 font-semibold text-amber-300 underline"><Download className="h-4 w-4" /> Download it</a>, and unzip it into a folder you’ll keep.</li>
        <li>Open <b>chrome://extensions</b> (in Edge, <b>edge://extensions</b>) and switch on <b>Developer mode</b>.</li>
        <li>Press <b>Load unpacked</b> and choose the folder.</li>
        <li>Come back to Biscuit CRM, press the extension’s button, then <b>Get my quick actions</b>. Do that again whenever they change.</li>
        <li>On another website, press the button and choose <b>Use / on this site</b>.</li>
      </ol>
      <p className="text-slate-400">It can only see websites you’ve said yes to. It takes your quick actions and, if you have one open, that one customer’s details. It never presses a button on a page, so you always check and send yourself.</p>
    </div>
  );
}

// ---------------------------------------------------------------- writing one

const EXAMPLE: Values = { first_name: 'Sam', full_name: 'Sam Jones', company: 'Jones Joinery', customer: 'Jones Joinery', email: 'sam@example.com', phone: '01632 960123', address: '1 High Street, Exampleton', account_number: 'ACC-10001', stage: 'Sales', deal_value: { money: 2450, currency: home() }, account_manager: 'Alex Reed', quote_number: 'Q-1042', quote_total: { money: 2450, currency: home() }, quote_valid_until: { day: '2099-01-31' }, quote_sent: { day: '2026-12-01' }, invoice_number: 'INV-0042', invoice_total: { money: 600, currency: home() }, invoice_owed: { money: 480, currency: home() }, invoice_due: { day: '2026-12-01' }, days_overdue: 12 };

function ActionForm({ was, d, by, me, onClose }: { was: QuickAction; d: Data; by: { manages: boolean; name: string }; me: EmployeeProfile | null; onClose: () => void }) {
  const [a, setA] = useState(was), [error, setError] = useState(''), [busy, setBusy] = useState(false), [try_, setTry] = useState<Record<string, string>>({}), [mine, setMine] = useState<Values>({}), [about, setAbout] = useState('');
  const text = useRef<HTMLTextAreaElement>(null), isNew = !d.actions.some((x) => x.id === was.id);
  const set = (p: Partial<QuickAction>) => { setA((x) => ({ ...x, ...p })); setError(''); };
  useEffect(() => { myFacts(me).then(setMine).catch(() => {}); }, [me]);
  const put = (s: string) => { const el = text.current, at = el?.selectionStart ?? a.text.length, to = el?.selectionEnd ?? at; set({ text: a.text.slice(0, at) + s + a.text.slice(to) }); setTimeout(() => { el?.focus(); el?.setSelectionRange(at + s.length, at + s.length); }, 0); };
  const ask = (name: string, type: QuestionType = 'text'): Question => ({ id: newRecordId(), label: name[0].toUpperCase() + name.slice(1), type });
  const setQ = (id: string, p: Partial<Question>) => set({ questions: a.questions.map((q) => (q.id === id ? { ...q, ...p } : q)) });
  const others = d.actions, unknown = unknownNames(a), problem = actionProblem({ ...a, name: a.name || 'x', shortcut: a.shortcut || 'x' }, d.lists);
  const starts = useMemo(() => startAnswers(a), [a]);
  const ready = prepare(a, { ...EXAMPLE, ...Object.fromEntries(Object.entries(mine).filter(([, v]) => v !== undefined)), ...(mine.my_name ? {} : { my_name: 'You' }), ...(mine.my_business ? {} : { my_business: 'Your business' }) }, { ...starts, ...try_ }, {}, d.lists);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await saveAction(a, by); onClose(); } catch (x) { setError(why(x)); setBusy(false); } };
  const folders = [...new Set(others.map((x) => x.folder).filter(Boolean))].sort();
  return (
    <form onSubmit={save} data-no-quick className="max-w-4xl space-y-5" aria-label={isNew ? 'New quick action' : 'Change quick action'}>
      <div><button type="button" onClick={onClose} className={back}><ChevronLeft className="h-4 w-4" /> Quick actions</button><h2 className="mt-2 text-xl font-bold">{isNew ? 'New quick action' : a.name || 'Quick action'}</h2></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Name<input className={input} maxLength={120} placeholder="Follow up a quote" value={a.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className={label}>Shortcut<span className="flex items-center gap-1"><b className="text-base text-amber-300">/</b><input className={input} maxLength={30} placeholder="followup" value={a.shortcut} onChange={(e) => set({ shortcut: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /></span></label>
        <label className={label}>Who’s it for?<select className={input} value={a.scope} disabled={!isNew && was.scope === 'team' && !was.suggestedBy} onChange={(e) => set({ scope: e.target.value as QuickAction['scope'] })}><option value="mine">Just me, on this computer</option><option value="team">{by.manages ? 'The whole team' : 'The whole team, once a manager agrees'}</option></select></label>
        {a.scope === 'team' && <label className={label}>Folder (optional)<input className={input} maxLength={60} list="quick-folders" value={a.folder} onChange={(e) => set({ folder: e.target.value })} /><datalist id="quick-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist></label>}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="font-bold">What it writes</h3>
        <BrowserAi what="Describe it, and get a first draft.">{(run, writing) => (
          <div className="space-y-2">
            <div className="flex gap-2"><input aria-label="What should it be for?" className={input} placeholder="A friendly email saying their order is ready to collect" value={about} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /><button type="button" disabled={writing || !about.trim()} onClick={() => run(async (signal) => { const got = await draftTemplate(about, signal); setA((x) => ({ ...x, text: x.text.trim() ? `${x.text.trimEnd()}\n\n${got.text}` : got.text, subject: x.subject || got.subject, questions: [...x.questions, ...got.ask.filter((n) => !x.questions.some((q) => nameKey(q.label) === nameKey(n))).map((n) => ask(n))].slice(0, MAX_QUESTIONS) })); })} className={`${small} shrink-0`}>Draft it</button></div>
            {a.text.trim() && <div className="flex flex-wrap gap-2">{WAYS.map(([name, how]) => <button key={name} type="button" disabled={writing} onClick={() => run(async (signal) => { const before = a.text, got = await reword(before, how, signal); setA((x) => (x.text === before ? { ...x, text: got } : x)); })} className={small}>{name}</button>)}</div>}
          </div>
        )}</BrowserAi>
        <label className={label}>Subject, if it goes in an email (optional)<input className={input} maxLength={300} value={a.subject ?? ''} onChange={(e) => set({ subject: e.target.value })} /></label>
        <label className={label}>Text<textarea ref={text} rows={10} className={input} value={a.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <div className="flex flex-wrap gap-2 text-xs">
          <select aria-label="Put in something Biscuit CRM knows" value="" onChange={(e) => { if (e.target.value) put(blank(e.target.value)); }} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"><option value="">Put in something Biscuit CRM knows…</option>{FACTS.map((g) => <optgroup key={g.group} label={g.group}>{g.names.map(([n]) => <option key={n} value={n}>{n[0].toUpperCase() + n.slice(1)}</option>)}</optgroup>)}</select>
          {a.questions.some((q) => q.label.trim()) && <select aria-label="Put in an answer" value="" onChange={(e) => { if (e.target.value) put(e.target.value); }} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"><option value="">Put in an answer…</option>{a.questions.filter((q) => nameKey(q.label)).map((q) => { const l = q.type === 'list' && d.lists.find((x) => x.id === q.listId), b = blank(q.label); return l ? <optgroup key={q.id} label={q.label}>{l.columns.filter((c) => nameKey(c)).map((c) => <option key={c} value={`${b.slice(0, -2)}.${nameKey(c)}}}`}>{c}</option>)}</optgroup> : <option key={q.id} value={b}>{q.label}</option>; })}</select>}
          <button type="button" onClick={() => put('{{if deal value > 1000}}\n\n{{else}}\n\n{{end}}')} className={small}>Only say it if…</button>
          <button type="button" onClick={() => put('{{money(quantity * price)}}')} className={small}>A sum</button>
          <button type="button" onClick={() => put('{{stop if discount > 20: Ask a manager first}}')} className={small}>Stop if…</button>
        </div>
        {unknown.length > 0 && <div className="space-y-1.5 text-xs text-amber-200">{unknown.map((n) => <p key={n} className="flex flex-wrap items-center gap-2">Nothing fills in “{factLabel(n)}” yet. {a.questions.length < MAX_QUESTIONS && <button type="button" onClick={() => set({ questions: [...a.questions, ask(factLabel(n), /quantity|how many|discount|number of/.test(n) ? 'number' : /price|cost|amount/.test(n) ? 'money' : /\b(date|day)\b/.test(n) ? 'date' : 'text')] })} className={small}>Ask for it each time</button>}</p>)}</div>}
        {!unknown.length && problem && (a.text || a.boxes.length > 0) && <p className="text-xs text-amber-200">{problem}</p>}
      </div>

      <div className={`${card} space-y-3`}>
        <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold">What it asks you</h3><p className="text-xs text-slate-400">For anything Biscuit CRM can’t know. Use the answer in the text by its name.</p></div><button type="button" disabled={a.questions.length >= MAX_QUESTIONS} onClick={() => set({ questions: [...a.questions, { id: newRecordId(), label: '', type: 'text' }] })} className={`${quiet} shrink-0`}><Plus className="h-4 w-4" /> Add a question</button></div>
        {a.questions.map((q, i) => (
          <div key={q.id} className="grid gap-3 rounded-xl border border-slate-800 p-3 sm:grid-cols-[2fr_1fr_auto]">
            <label className={label}>Name<input className={input} maxLength={80} placeholder="Delivery date" value={q.label} onChange={(e) => setQ(q.id, { label: e.target.value })} /></label>
            <label className={label}>The answer is<select className={input} value={q.type} onChange={(e) => setQ(q.id, { type: e.target.value as QuestionType, start: undefined, ...(e.target.value === 'list' ? { listId: q.listId ?? d.lists[0]?.id } : {}) })}>{QUESTION_TYPES.map(([t, n]) => <option key={t} value={t}>{n}</option>)}</select></label>
            <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => set({ questions: a.questions.filter((x) => x.id !== q.id) })} className={`${bin} self-end`}><Trash2 className="h-4 w-4" /></button>
            {q.type === 'choice' && <label className={`${label} sm:col-span-3`}>Answers, one on each line<textarea rows={3} className={input} value={(q.options ?? []).join('\n')} onChange={(e) => setQ(q.id, { options: e.target.value.split('\n').slice(0, 50) })} onBlur={() => setQ(q.id, { options: [...new Set((q.options ?? []).map((o) => o.trim()).filter(Boolean))] })} /></label>}
            {q.type === 'list' && <label className={`${label} sm:col-span-3`}>List<select className={input} value={q.listId ?? ''} onChange={(e) => setQ(q.id, { listId: e.target.value })}>{d.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
            {(q.type === 'number' || q.type === 'money') && <div className="flex gap-3 sm:col-span-3">{(['min', 'max'] as const).map((k) => <label key={k} className={label}>{k === 'min' ? 'At least (optional)' : 'At most (optional)'}<input type="number" step="any" className={input} value={q[k] ?? ''} onChange={(e) => setQ(q.id, { [k]: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>)}</div>}
            {q.type !== 'yesno' && <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-3"><input type="checkbox" checked={!!q.optional} onChange={(e) => setQ(q.id, { optional: e.target.checked || undefined })} /> It can be left empty</label>}
          </div>
        ))}
      </div>

      <details className={card} open={a.boxes.length > 0 || undefined}><summary className="cursor-pointer font-bold">Fill in other boxes on the form</summary>
        <div className="mt-3 space-y-3"><p className="text-xs text-slate-400">Give each box’s label as it’s written on the screen. Boxes that already have something in them are left alone, and you press Save yourself.</p>
          {a.boxes.map((b, i) => <div key={b.id} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]"><label className={label}>Box<input className={input} maxLength={120} placeholder="Payment terms" value={b.box} onChange={(e) => set({ boxes: a.boxes.map((x) => (x.id === b.id ? { ...x, box: e.target.value } : x)) })} /></label><label className={label}>What goes in it<input className={input} maxLength={2000} placeholder="30 days" value={b.text} onChange={(e) => set({ boxes: a.boxes.map((x) => (x.id === b.id ? { ...x, text: e.target.value } : x)) })} /></label><button type="button" aria-label={`Remove box ${i + 1}`} onClick={() => set({ boxes: a.boxes.filter((x) => x.id !== b.id) })} className={`${bin} self-end`}><Trash2 className="h-4 w-4" /></button></div>)}
          <button type="button" disabled={a.boxes.length >= MAX_BOXES} onClick={() => set({ boxes: [...a.boxes, { id: newRecordId(), box: '', text: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Add a box</button></div>
      </details>

      <details className={card} open={a.then.length > 0 || undefined}><summary className="cursor-pointer font-bold">Then add a note or a task</summary>
        <div className="mt-3 space-y-3"><p className="text-xs text-slate-400">Offered with a tick each time, so you can leave one out.</p>
          {a.then.map((t, i) => <div key={t.id} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]"><div className="flex gap-2"><label className={`${label} flex-1`}>Add a<select className={input} value={t.kind} onChange={(e) => set({ then: a.then.map((x) => (x.id === t.id ? (e.target.value === 'task' ? { id: t.id, kind: 'task', text: t.text, days: 3 } : { id: t.id, kind: 'note', text: t.text }) : x)) })}><option value="note">Note</option><option value="task">Task</option></select></label>{t.kind === 'task' && <label className={`${label} w-20`}>In days<input type="number" min={0} max={365} className={input} value={t.days} onChange={(e) => set({ then: a.then.map((x) => (x.id === t.id && x.kind === 'task' ? { ...x, days: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) } : x)) })} /></label>}</div><label className={label}>What it says<input className={input} maxLength={300} placeholder="Call {{customer}} about {{quote number}}" value={t.text} onChange={(e) => set({ then: a.then.map((x) => (x.id === t.id ? { ...x, text: e.target.value } : x)) })} /></label><button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => set({ then: a.then.filter((x) => x.id !== t.id) })} className={`${bin} self-end`}><Trash2 className="h-4 w-4" /></button></div>)}
          <button type="button" disabled={a.then.length >= MAX_THEN} onClick={() => set({ then: [...a.then, { id: newRecordId(), kind: 'note', text: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Add a note or task</button></div>
      </details>

      {(a.text || a.subject) && <div className={`${card} space-y-3`}><h3 className="font-bold">Try it, with a made-up customer</h3>
        {a.questions.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{a.questions.map((q) => <Ask key={q.id} q={q} lists={d.lists} value={try_[q.id] ?? starts[q.id] ?? ''} onChange={(v) => setTry((x) => ({ ...x, [q.id]: v }))} />)}</div>}
        {ready.stops.map((s) => <p key={s} className="text-sm text-rose-300">Stops: {s}</p>)}
        <div className="whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-slate-200">{ready.error ? <span className="text-amber-200">{ready.error}</span> : <>{ready.subject && <p className="mb-2 border-b border-slate-800 pb-2 font-semibold">{ready.subject}</p>}{ready.text}</>}</div></div>}

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={main}>{!by.manages && a.scope === 'team' ? 'Put it forward' : 'Save'}</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

// ---------------------------------------------------------------- lists

/** Rows copied from a spreadsheet: tabs between columns, and quotes round a cell with a line break in it. */
export function pastedRows(s: string): string[][] {
  const out: string[][] = [[]];
  let cell = '', quoted = false;
  const end = () => { out.at(-1)!.push(cell.trim()); cell = ''; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === '\t') end();
    else if (c === '\n') { end(); out.push([]); }
    else if (c !== '\r') cell += c;
  }
  end();
  return out.filter((r) => r.some(Boolean));
}

function ListForm({ was, onClose }: { was: QuickList; onClose: () => void }) {
  const [l, setL] = useState(was), [paste, setPaste] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await saveList(l); onClose(); } catch (x) { setError(why(x)); setBusy(false); } };
  const take = () => {
    const got = pastedRows(paste);
    if (!got.length) return;
    const blankSoFar = l.rows.every((r) => r.cells.every((c) => !c.trim())), head = blankSoFar ? got.shift()! : l.columns;
    if (head.length > MAX_COLUMNS) return setError(`That has ${head.length} columns, and a list can have up to ${MAX_COLUMNS}.`);
    if (got.length + (blankSoFar ? 0 : l.rows.length) > MAX_ROWS) return setError(`A list can have up to ${MAX_ROWS.toLocaleString(locale())} rows.`);
    setL({ ...l, columns: head, rows: [...(blankSoFar ? [] : l.rows), ...got.map((cells) => ({ id: newRecordId(), cells: head.map((_, i) => cells[i] ?? '') }))] }); setPaste(''); setError('');
  };
  return (
    <form onSubmit={save} data-no-quick className="max-w-4xl space-y-4" aria-label="List">
      <div><button type="button" onClick={onClose} className={back}><ChevronLeft className="h-4 w-4" /> Quick actions</button><h2 className="mt-2 text-xl font-bold">{was.name || 'New list'}</h2><p className="text-xs text-slate-400">The first column is what people choose from. Write amounts with a {homeUnit()} so sums come out as money.</p></div>
      <label className={`${label} max-w-sm`}>Name<input className={input} maxLength={120} placeholder="Delivery areas" value={l.name} onChange={(e) => setL({ ...l, name: e.target.value })} /></label>
      <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead><tr>{l.columns.map((c, i) => <th key={i} className="min-w-36 p-1"><div className="flex items-center"><input aria-label={`Column ${i + 1} name`} className={`${input} font-bold`} maxLength={60} value={c} onChange={(e) => setL({ ...l, columns: l.columns.map((x, j) => (j === i ? e.target.value : x)) })} />{l.columns.length > 1 && <button type="button" aria-label={`Remove column ${c || i + 1}`} onClick={() => setL({ ...l, columns: l.columns.filter((_, j) => j !== i), rows: l.rows.map((r) => ({ ...r, cells: r.cells.filter((_, j) => j !== i) })) })} className={bin}><Trash2 className="h-3.5 w-3.5" /></button>}</div></th>)}<th><button type="button" disabled={l.columns.length >= MAX_COLUMNS} onClick={() => setL({ ...l, columns: [...l.columns, ''], rows: l.rows.map((r) => ({ ...r, cells: [...r.cells, ''] })) })} className={`${small} whitespace-nowrap`}>Add a column</button></th></tr></thead>
        <tbody>{l.rows.map((r, n) => <tr key={r.id}>{l.columns.map((c, i) => <td key={i} className="p-1"><input aria-label={`${c || `Column ${i + 1}`}, row ${n + 1}`} className={input} maxLength={2000} value={r.cells[i] ?? ''} onChange={(e) => setL({ ...l, rows: l.rows.map((x) => (x.id === r.id ? { ...x, cells: l.columns.map((_, j) => (j === i ? e.target.value : x.cells[j] ?? '')) } : x)) })} /></td>)}<td><button type="button" aria-label={`Remove row ${n + 1}`} onClick={() => setL({ ...l, rows: l.rows.filter((x) => x.id !== r.id) })} className={bin}><Trash2 className="h-4 w-4" /></button></td></tr>)}</tbody></table></div>
      <button type="button" disabled={l.rows.length >= MAX_ROWS} onClick={() => setL({ ...l, rows: [...l.rows, { id: newRecordId(), cells: l.columns.map(() => '') }] })} className={quiet}><Plus className="h-4 w-4" /> Add a row</button>
      <details className={card}><summary className="cursor-pointer text-sm font-bold">Paste from a spreadsheet</summary><div className="mt-3 space-y-2"><label className={label}>Copy the cells, then paste them here. In an empty list, the first row becomes the column names.<textarea rows={4} className={input} value={paste} onChange={(e) => setPaste(e.target.value)} /></label><button type="button" disabled={!paste.trim()} onClick={take} className={quiet}>Add them</button></div></details>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={main}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
