'use client';

// Asking staff how things are, without knowing who said what (staffSurveys.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { db } from '../packages/storage/src/db';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { closeStaffSurvey, deleteStaffSurvey, FEWEST, lastDay, newStaffSurvey, openResults, publishStaffSurvey, Results, resultsOf, saveStaffSurvey, StaffAnswer, StaffSurvey } from '../packages/storage/src/staffSurveys';
import { MAX_QUESTIONS, renderSurvey, SurveyQuestion } from '../packages/storage/src/surveys';
import { ConnectRelay } from './WebForms';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be done. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;

export default function StaffSurveys() {
  const [d, setD] = useState<{ list: StaffSurvey[]; answers: StaffAnswer[]; staff: number; business: string } | null>(null), [editing, setEditing] = useState<StaffSurvey | null>(null), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false), [relay, setRelay] = useState(() => !!loadRelaySettings());
  useEffect(() => { const s = liveQuery(async () => { const [list, answers, people] = await Promise.all([db.staffSurveys.toArray(), db.staffAnswers.toArray(), db.employees.toArray()]); return { list, answers, staff: people.filter((p) => p.status !== 'Dormant').length, business: (await loadInvoiceSettings()).company.name || '' }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'Staff surveys couldn’t be opened. Reload the page to try again.' }) }); return () => s.unsubscribe(); }, []);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const act: Act = async (f, ok) => { setBusy(true); setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } finally { setBusy(false); } };
  return (
    <section aria-label="Staff surveys" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1"><h3 className="text-base font-bold">Staff surveys</h3><p className="text-xs text-slate-300">Ask how things are, without knowing who said what. Everybody uses the same link, and no names or times are kept. You see the results once it’s closed and at least {FEWEST} have answered.</p></div>
        {!editing && <button className={main} onClick={() => { setMsg(null); setEditing(newStaffSurvey(d.business, d.staff)); }}><Plus className="h-4 w-4" /> New survey</button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {editing && <Editor key={editing.id} was={editing} act={act} onClose={() => setEditing(null)} />}
      {!relay && <div className="space-y-2"><p className="text-sm text-slate-300">To send one, connect your webhook relay. It’s the same one website forms use.</p><ConnectRelay onDone={() => setRelay(true)} /></div>}
      {!d.list.length ? !editing && <p className={`${card} text-sm text-slate-400`}>No surveys yet.</p> : <ul className="space-y-3">{[...d.list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((s) => <One key={s.id} s={s} answers={d.answers} relay={relay} busy={busy} act={act} onEdit={() => { setMsg(null); setEditing(s); }} />)}</ul>}
    </section>
  );
}

function One({ s, answers, relay, busy, act, onEdit }: { s: StaffSurvey; answers: StaffAnswer[]; relay: boolean; busy: boolean; act: Act; onEdit: () => void }) {
  const [sure, setSure] = useState(false), count = answers.filter((a) => a.surveyId === s.id).length, r = resultsOf(s, answers);
  return (
    <li className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{s.title}</h4><p className="text-xs text-slate-400">{s.publishedAt ? `Open since ${ukDate(s.publishedAt.slice(0, 10))}. The link works until ${ukDate(lastDay(s)!)}.` : s.closedAt ? `Closed on ${ukDate(s.closedAt.slice(0, 10))}.` : 'Not sent yet.'}{(s.publishedAt || s.closedAt) && ` ${count} ${count === 1 ? 'answer' : 'answers'}, from ${s.asked} people.`}</p></div>
        <div className="flex flex-wrap gap-2">
          {!s.publishedAt && !s.closedAt && <><button className={main} disabled={busy || !relay} onClick={() => act(() => publishStaffSurvey(s.id), 'It’s open. Copy the link and send it to everybody.')}>Open it</button><button className={quiet} onClick={onEdit}>Change</button></>}
          {s.publishedAt && s.link && <><button className={main} onClick={() => act(() => navigator.clipboard.writeText(s.link!), 'Copied. Send it to everybody in one message, so nobody’s singled out.')}><Copy className="h-3.5 w-3.5" /> Copy the link</button><button className={quiet} disabled={busy} onClick={() => act(() => closeStaffSurvey(s.id), 'Closed.')}>Close it</button></>}
          {typeof r !== 'string' && !s.openedAt && <button className={main} onClick={() => act(() => openResults(s.id), 'Here’s what people said.')}>See the results</button>}
          {!s.publishedAt && <button className={quiet} aria-label={`Delete ${s.title}`} onClick={() => setSure(true)}><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      </div>
      {sure && <div className="flex flex-wrap items-center gap-2 text-sm"><span>Delete this survey and every answer to it?</span><button className={`${btn} bg-rose-600 text-white`} onClick={() => act(() => deleteStaffSurvey(s.id), 'Deleted.')}>Delete it</button><button className={quiet} onClick={() => setSure(false)}>Keep it</button></div>}
      {s.publishedAt && count > s.asked && <p className="text-xs text-amber-300">There are more answers than people, so somebody has answered more than once or passed the link on.</p>}
      {r === 'few' && <p role="note" className="text-xs text-amber-300">Fewer than {FEWEST} people have answered, so what they said stays hidden: it wouldn’t be hard to work out who said what. If you’ve only just closed it, wait a minute for the last ones to arrive.</p>}
      {typeof r !== 'string' && s.openedAt && <Answers s={s} r={r} />}
    </li>
  );
}

function Bar({ name, n, of }: { name: string; n: number; of: number }) {
  return <li className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_2rem] items-center gap-3 text-xs"><span className="[overflow-wrap:anywhere]">{name}</span><span aria-hidden className="h-2 overflow-hidden rounded-full bg-slate-800"><span className="block h-full rounded-full bg-amber-400" style={{ width: `${of ? (n / of) * 100 : 0}%` }} /></span><span className="text-right tabular-nums">{n}</span></li>;
}
function Answers({ s, r }: { s: StaffSurvey; r: Results }) {
  const low = s.asked > 0 && r.count / s.asked < 0.5;
  return (
    <div className="space-y-4 border-t border-slate-800 pt-3">
      <div className="space-y-2"><h5 className="text-sm font-semibold">{s.question}</h5><p className="text-sm"><b className="text-xl tabular-nums">{r.average}</b> out of 5, on average</p><ul className="space-y-1">{r.spread.map((n, i) => <Bar key={i} name={`${i + 1}${i === 0 && s.low ? `, ${s.low.toLowerCase()}` : i === 4 && s.high ? `, ${s.high.toLowerCase()}` : ''}`} n={n} of={r.count} />)}</ul></div>
      {r.questions.map((q) => <div key={q.label} className="space-y-2"><h5 className="text-sm font-semibold [overflow-wrap:anywhere]">{q.label}</h5>{q.choices ? <ul className="space-y-1">{q.choices.map((c) => <Bar key={c.label} name={c.label} n={c.count} of={r.count} />)}</ul> : q.said!.length ? <ul className="space-y-2">{q.said!.map((t, i) => <li key={i} className="whitespace-pre-line rounded-lg bg-slate-950/60 p-2.5 text-xs [overflow-wrap:anywhere]">{t}</li>)}</ul> : <p className="text-xs text-slate-400">Nobody wrote anything.</p>}</div>)}
      <p className="max-w-2xl text-xs text-slate-400">{low ? 'Less than half answered, so this may not be what most people think. ' : ''}What people wrote is in alphabetical order, and each question is on its own, so nobody’s answers can be put together. Please don’t try to work out who wrote what. If you do, nobody will be honest next time.</p>
    </div>
  );
}

function Editor({ was, act, onClose }: { was: StaffSurvey; act: Act; onClose: () => void }) {
  const [s, setS] = useState(was), [look, setLook] = useState(false), [choices, setChoices] = useState<Record<string, string>>(() => Object.fromEntries(was.questions.map((q) => [q.key, (q.options ?? []).join(', ')])));
  const set = (p: Partial<StaffSurvey>) => setS((x) => ({ ...x, ...p })), change = (key: string, p: Partial<SurveyQuestion>) => set({ questions: s.questions.map((q) => (q.key === key ? { ...q, ...p } : q)) });
  const whole = (): StaffSurvey => ({ ...s, questions: s.questions.map((q) => (q.type === 'choice' ? { ...q, options: (choices[q.key] ?? '').split(',').map((o) => o.trim()).filter(Boolean) } : { key: q.key, label: q.label, type: 'long' })) });
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => saveStaffSurvey(whole()), 'Saved. Nobody’s been asked yet.')) onClose(); };
  return (
    <form onSubmit={save} aria-label="Staff survey" className={`${card} space-y-3`}>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <label className={label}>Heading<input className={input} maxLength={120} value={s.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={label}>Your business’s name<input className={input} maxLength={120} value={s.business} onChange={(e) => set({ business: e.target.value })} /></label>
        <label className={label}>How many people you’re asking<input type="number" min="1" className={input} value={s.asked || ''} onChange={(e) => set({ asked: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /><span className="block text-slate-400">At least {FEWEST}, or you’d know who said what.</span></label>
        <label className={label}>Scored from 1 to 5<input className={input} maxLength={160} value={s.question} onChange={(e) => set({ question: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>A line to start with<input className={input} maxLength={300} value={s.intro} onChange={(e) => set({ intro: e.target.value })} /></label>
      </div>
      <fieldset className="space-y-2"><legend className="text-xs font-bold text-slate-200">Other questions. People can skip any of them.</legend>
        {s.questions.map((q, i) => (
          <div key={q.key} className="grid items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_auto]">
            <label className={label}>Question {i + 1}<input className={input} maxLength={160} value={q.label} onChange={(e) => change(q.key, { label: e.target.value })} /></label>
            <label className={label}>Answered by<select className={input} value={q.type} onChange={(e) => change(q.key, { type: e.target.value as SurveyQuestion['type'] })}><option value="long">Writing</option><option value="choice">Choosing one</option></select></label>
            {q.type === 'choice' ? <label className={label}>Choices, with commas between<input className={input} value={choices[q.key] ?? ''} onChange={(e) => setChoices({ ...choices, [q.key]: e.target.value })} /></label> : <span />}
            <button type="button" className={quiet} aria-label={`Remove question ${i + 1}`} onClick={() => set({ questions: s.questions.filter((x) => x.key !== q.key) })}><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        ))}
        {s.questions.length < MAX_QUESTIONS && <button type="button" className={quiet} onClick={() => set({ questions: [...s.questions, { key: newRecordId().replace(/-/g, '').slice(-12), label: '', type: 'long' }] })}><Plus className="h-3.5 w-3.5" /> Add a question</button>}
      </fieldset>
      <p className="text-xs text-slate-400">Don’t ask for anything that would say who somebody is, such as their department in a small team. Once it’s open it can’t be changed.</p>
      <div className="flex flex-wrap gap-2"><button className={main}>Save</button><button type="button" className={quiet} aria-pressed={look} onClick={() => setLook(!look)}>What they’ll see</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
      {look && <iframe title="What they’ll see" sandbox="" className="h-[32rem] w-full rounded-lg border border-slate-700 bg-white" srcDoc={renderSurvey(whole())} />}
    </form>
  );
}
