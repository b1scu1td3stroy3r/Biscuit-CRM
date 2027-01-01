'use client';

// Vacancies: a page to apply on, applications side by side, interviews, and
// hiring someone into the team.

import { inUK } from '../packages/storage/src/country';
import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, Copy, Download, ExternalLink, Lock, Plus, Trash2 } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import { downloadText } from '../lib/downloadText';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { isEmail, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { saveContract } from '../packages/storage/src/contractStore';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { cleanForm, renderForm } from '../packages/storage/src/webForms';
import { advert, Applicant, DECIDED, deleteOn, everythingAbout, inOrder, KEEP_MONTHS, Letter, letter, LETTERS, newVacancy, riskyWords, score, Stage, STAGES, Vacancy } from '../packages/storage/src/recruitment';
import { addApplicant, addInterview, addNote, closeVacancy, deleteApplicant, deleteVacancy, hire, publishVacancy, removeInterview, reopenVacancy, saveScores, saveVacancy, setHold, setKeepUntil, setStage } from '../packages/storage/src/recruitmentStore';
import { newField } from '../packages/storage/src/webFormStore';
import { readReceipt } from './ExpensesDesk';
import { homeSign } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const TONE: Record<Stage, string> = { new: 'text-sky-300', shortlist: 'text-amber-300', interview: 'text-amber-300', offer: 'text-emerald-300', hired: 'text-emerald-300', no: 'text-slate-400', withdrew: 'text-slate-400' };
const DEPARTMENTS = ['Sales', 'Operations', 'Procurement', 'Customer Services', 'HR', 'Marketing', 'IT', 'Finance'];
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Run = (f: () => Promise<string | void>) => Promise<void>;

export default function Recruitment({ by, canHire, canContract }: { by: string; canHire: boolean; canContract: boolean }) {
  const [d, setD] = useState<{ vacancies: Vacancy[]; people: Applicant[]; business: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null), [person, setPerson] = useState<string | null>(null), [editing, setEditing] = useState<Vacancy | null>(null);
  const [error, setError] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => ({ vacancies: await db.vacancies.toArray(), people: await db.applicants.toArray(), business: (await loadInvoiceSettings()).company.name || '' })).subscribe({ next: setD, error: (e) => setError(why(e)) });
    return () => s.unsubscribe();
  }, []);
  const run: Run = async (f) => { setBusy(true); setError(''); setSaid(''); try { setSaid((await f()) || ''); } catch (e) { setError(why(e)); } setBusy(false); };
  const go1 = (f: () => void) => { setError(''); setSaid(''); f(); };
  if (!d) return <p role={error ? 'alert' : undefined} className="text-sm text-slate-400">{error || 'Loading vacancies…'}</p>;
  const said1 = <>{error && <p role="alert" className="text-sm text-rose-300">{error}</p>}{said && <p role="status" className="text-sm text-emerald-300">{said}</p>}</>;
  if (editing) return <Editor was={editing} onClose={(id) => go1(() => { setEditing(null); if (id) setOpen(id); })} />;
  const v = d.vacancies.find((x) => x.id === open), a = d.people.find((x) => x.id === person);
  if (v && a) return <Person key={a.id} a={a} v={v} by={by} canHire={canHire} canContract={canContract} busy={busy} run={run} said={said1} onBack={() => go1(() => setPerson(null))} />;
  if (v) return <View v={v} people={d.people.filter((x) => x.vacancyId === v.id)} busy={busy} run={run} said={said1} onBack={() => go1(() => setOpen(null))} onEdit={() => setEditing(v)} onOpen={(id) => go1(() => setPerson(id))} />;
  const t = today(), soon = d.people.filter((x) => !DECIDED.includes(x.stage)).flatMap((x) => x.interviews.filter((i) => i.date >= t).map((i) => ({ x, i }))).sort((p, q) => (p.i.date + p.i.time).localeCompare(q.i.date + q.i.time));
  return (
    <section aria-label="Vacancies" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="flex max-w-2xl gap-2 text-xs text-slate-300"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" /> Applications stay on this computer and in its backups. Team sync never shares them, and each is deleted when its time is up.</p>
        <button onClick={() => setEditing(newVacancy(d.business))} className={main}><Plus className="h-4 w-4" /> New vacancy</button>
      </div>
      {said1}
      {soon.length > 0 && <div className={card}><h3 className="text-sm font-bold">Interviews coming up</h3><ul className="mt-1 divide-y divide-slate-800 text-sm">{soon.slice(0, 8).map(({ x, i }) => <li key={i.id}><button onClick={() => { setOpen(x.vacancyId); setPerson(x.id); }} className="w-full py-2 text-left hover:text-amber-300">{ukDate(i.date)} at {i.time}: <b>{x.name}</b>{i.where ? `, ${i.where}` : ''}</button></li>)}</ul></div>}
      {!d.vacancies.length && <p className={`${card} text-sm text-slate-400`}>No vacancies yet. Add one and you can take applications on a page of its own, or add people who apply by email.</p>}
      {d.vacancies.length > 0 && <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">
        {[...d.vacancies].sort((x, y) => x.status.localeCompare(y.status) * -1 || y.createdAt.localeCompare(x.createdAt)).map((x) => { const all = d.people.filter((p) => p.vacancyId === x.id), fresh = all.filter((p) => p.stage === 'new').length; return (
          <li key={x.id}><button onClick={() => go1(() => setOpen(x.id))} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50"><span className="min-w-0 flex-1 basis-52"><span className="block text-sm font-semibold">{x.title}</span><span className="block text-xs text-slate-400">{x.status === 'closed' ? 'Closed' : x.url ? 'Taking applications' : 'Not on the web'}{x.closes && x.status === 'open' ? ` · until ${ukDate(x.closes)}` : ''}</span></span><span className="text-xs text-slate-300">{all.length} {all.length === 1 ? 'person' : 'people'}{fresh ? <b className="text-sky-300">, {fresh} new</b> : ''}</span></button></li>
        ); })}
      </ul>}
    </section>
  );
}

const Risk = ({ text }: { text: string }) => { const w = riskyWords(text); return w.length ? <p className="text-xs text-amber-300">This looks like it’s about {w.join(' and ')}. Asking before you’ve offered someone the job, or choosing by it, can break equality law. {inUK() ? 'Check with Acas first.' : 'Check your own country’s rules first.'}</p> : null; };

function Editor({ was, onClose }: { was: Vacancy; onClose: (id?: string) => void }) {
  const [v, setV] = useState(was), [error, setError] = useState(''), [preview, setPreview] = useState(false);
  const set = (p: Partial<Vacancy>) => setV((x) => ({ ...x, ...p }));
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { onClose((await saveVacancy(v)).id); } catch (x) { setError(why(x)); } };
  return (
    <form onSubmit={save} aria-label="Vacancy" className="max-w-3xl space-y-4">
      <h2 className="text-lg font-bold">{was.title ? `Change ${was.title}` : 'New vacancy'}</h2>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={`${label} sm:col-span-2`}>Job title<input className={input} maxLength={120} value={v.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>What the job is, and who you’re looking for<textarea rows={7} maxLength={1200} className={input} value={v.about} onChange={(e) => set({ about: e.target.value })} /></label>
        <label className={label}>Where<input className={input} maxLength={140} value={v.place} onChange={(e) => set({ place: e.target.value })} /></label>
        <label className={label}>Hours<input className={input} maxLength={140} value={v.hours} onChange={(e) => set({ hours: e.target.value })} /></label>
        <label className={label}>Pay<input className={input} maxLength={140} placeholder={`${homeSign()}14.50 an hour`} value={v.pay} onChange={(e) => set({ pay: e.target.value })} /></label>
        <label className={label}>Last day to apply (optional)<input type="date" className={input} value={v.closes ?? ''} onChange={(e) => set({ closes: e.target.value || undefined })} /></label>
        <label className={label}>Your privacy notice’s address (optional)<input type="url" placeholder="https://" className={input} value={v.privacyUrl} onChange={(e) => set({ privacyUrl: e.target.value })} /></label>
        <label className={label}>Months to keep applications after a decision<input type="number" min="1" max="24" className={input} value={v.keepMonths || ''} onChange={(e) => set({ keepMonths: Number(e.target.value) })} /></label>
        <p className="text-xs text-slate-400 sm:col-span-2">Biscuit CRM starts at {KEEP_MONTHS} months{inUK() ? ': someone has six to make a tribunal claim, plus time with Acas. The law doesn’t set a figure, so choose one you can explain.' : '. Choose what your own country’s rules say, and that you can explain.'} Applicants see it on the page.</p>
      </div>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">Questions</legend><h3 className="text-sm font-bold">Extra questions</h3><p className="text-xs text-slate-400">Everyone gives their name, email and experience. Only ask what you need to choose.</p>
        {v.questions.map((q, i) => <div key={q.key} className="space-y-1"><div className="flex gap-2"><input aria-label={`Question ${i + 1}`} className={input} maxLength={120} placeholder="Do you have a driving licence?" value={q.label} onChange={(e) => set({ questions: v.questions.map((x) => (x.key === q.key ? { ...x, label: e.target.value } : x)) })} /><label className="flex items-center gap-1 text-xs text-slate-300"><input type="checkbox" checked={q.required} onChange={(e) => set({ questions: v.questions.map((x) => (x.key === q.key ? { ...x, required: e.target.checked } : x)) })} /> Must answer</label><button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => set({ questions: v.questions.filter((x) => x.key !== q.key) })} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div><Risk text={q.label} /></div>)}
        {v.questions.length < 5 && <button type="button" onClick={() => set({ questions: [...v.questions, newField('text')] })} className={quiet}><Plus className="h-4 w-4" /> Add a question</button>}
      </fieldset>
      <fieldset className={`${card} space-y-3`}><legend className="sr-only">Scoring</legend><h3 className="text-sm font-bold">What you’ll score everyone on</h3><p className="text-xs text-slate-400">Decide before you read any applications, and use the same for everyone. Applicants don’t see these.</p>
        {v.criteria.map((c, i) => <div key={c.id} className="space-y-1"><div className="flex gap-2"><input aria-label={`Score ${i + 1}`} className={input} maxLength={120} placeholder="Has fitted kitchens on their own" value={c.label} onChange={(e) => set({ criteria: v.criteria.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)) })} /><button type="button" aria-label={`Remove score ${i + 1}`} onClick={() => set({ criteria: v.criteria.filter((x) => x.id !== c.id) })} className="p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div><Risk text={c.label} /></div>)}
        {v.criteria.length < 8 && <button type="button" onClick={() => set({ criteria: [...v.criteria, { id: newRecordId(), label: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Add something to score</button>}
      </fieldset>
      {preview && <iframe title="How the page will look" sandbox="" srcDoc={renderForm(cleanForm(advert(v)).form)} className="h-[32rem] w-full rounded-2xl bg-white" />}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2"><button className={go}>Save</button><button type="button" onClick={() => setPreview(!preview)} className={quiet}>{preview ? 'Hide the page' : 'See the page'}</button><button type="button" onClick={() => onClose(was.title ? was.id : undefined)} className={quiet}>Cancel</button></div>
    </form>
  );
}

function View({ v, people, busy, run, said, onBack, onEdit, onOpen }: { v: Vacancy; people: Applicant[]; busy: boolean; run: Run; said: React.ReactNode; onBack: () => void; onEdit: () => void; onOpen: (id: string) => void }) {
  const [adding, setAdding] = useState(false), relay = !!loadRelaySettings(), live = !!v.url && v.status === 'open';
  return (
    <section aria-label={v.title} className="max-w-4xl space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All vacancies</button>
      <div className={`${card} space-y-3`}>
        <div><h2 className="text-lg font-bold">{v.title}</h2><p className="text-xs text-slate-400">{[v.status === 'closed' ? 'Closed' : live ? 'Taking applications' : 'Not on the web', v.place, v.hours, v.pay, v.closes && `apply by ${ukDate(v.closes)}`].filter(Boolean).join(' · ')}</p></div>
        <div className="flex flex-wrap gap-2">
          {v.status === 'open' && <button disabled={busy} onClick={() => run(async () => { await publishVacancy(v.id, today()); return live ? 'The page is up to date.' : 'It’s live. Share the link anywhere you like.'; })} className={live ? quiet : main}>{live ? 'Update the page' : 'Put it on the web'}</button>}
          {live && <><a href={v.url} target="_blank" rel="noopener noreferrer" className={quiet}><ExternalLink className="h-4 w-4" /> Open the page</a><button onClick={() => run(async () => { await navigator.clipboard.writeText(v.url!); return 'Link copied.'; })} className={quiet}><Copy className="h-4 w-4" /> Copy the link</button></>}
          <button onClick={() => setAdding(!adding)} className={quiet}><Plus className="h-4 w-4" /> Add someone</button>
          <button onClick={onEdit} className={quiet}>Change</button>
          {v.status === 'open' ? <button disabled={busy} onClick={() => { if (window.confirm(`Close ${v.title}? Its page comes down and nobody else can apply.`)) run(() => closeVacancy(v.id)); }} className={quiet}>Close it</button> : <button disabled={busy} onClick={() => run(() => reopenVacancy(v.id))} className={quiet}>Open it again</button>}
          {!people.length && <button disabled={busy} onClick={() => { if (window.confirm(`Delete ${v.title}?`)) run(async () => { await deleteVacancy(v.id); onBack(); }); }} className={quiet}>Delete</button>}
        </div>
        {!relay && v.status === 'open' && <p className="text-xs text-slate-400">The page runs on your own free Cloudflare account. Connect it under Marketing → Website forms. You can add people by hand without it.</p>}
        {live && <p className="text-xs text-slate-400">Applications wait, encrypted, for up to 7 days. Open Biscuit CRM on this computer at least once a week, or they’ll be lost.</p>}
        {said}
      </div>
      {adding && <Add onClose={() => setAdding(false)} onSave={(p) => run(async () => { await addApplicant(v.id, p); setAdding(false); return `${p.name} added.`; })} />}
      {people.length ? <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">{inOrder(people, v).map((a) => { const s = score(a, v); return <li key={a.id}><button onClick={() => onOpen(a.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50"><span className="min-w-0 flex-1 basis-48"><span className="block text-sm font-semibold">{a.name}</span><span className="block text-xs text-slate-400">Applied {ukDate(a.receivedAt.slice(0, 10))}</span></span><span className="text-xs text-slate-300">{s ? `${s.got} of ${s.outOf}` : v.criteria.length ? 'Not scored' : ''}</span><span className={`w-28 text-right text-xs font-semibold ${TONE[a.stage]}`}>{STAGES[a.stage]}</span></button></li>; })}</ul> : <p className={`${card} text-sm text-slate-400`}>Nobody has applied yet.</p>}
      {!!v.deleted && <p className="text-xs text-slate-400">{v.deleted} {v.deleted === 1 ? 'application has' : 'applications have'} been deleted.</p>}
    </section>
  );
}

function Add({ onSave, onClose }: { onSave: (p: { name: string; email: string; phone: string; about: string; file?: Applicant['file'] }) => void; onClose: () => void }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', about: '' }), [file, setFile] = useState<Applicant['file']>(), [error, setError] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...f, file }); }} aria-label="Add someone" className={`${card} grid gap-3 sm:grid-cols-3`}>
      {([['name', 'Name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel']] as const).map(([k, l, type]) => <label key={k} className={label}>{l}<input type={type} required={k === 'name'} autoComplete="off" className={input} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
      <label className={`${label} sm:col-span-3`}>What they sent<textarea rows={4} className={input} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></label>
      <label className={`${label} sm:col-span-3`}>Their CV: a photo, or a PDF under 1.5 MB (optional)<input type="file" accept="image/*,application/pdf" className={input} onChange={async (e) => { const x = e.target.files?.[0]; setFile(undefined); setError(''); if (x) try { setFile({ name: x.name.slice(0, 120), data: await readReceipt(x) }); } catch (y) { setError(why(y).replace('A photo of the receipt will do instead.', 'Try a smaller one.')); } }} /></label>
      {error && <p role="alert" className="text-sm text-rose-300 sm:col-span-3">{error}</p>}
      <div className="flex gap-2"><button className={go}>Add them</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

function Person({ a, v, by, canHire, canContract, busy, run, said, onBack }: { a: Applicant; v: Vacancy; by: string; canHire: boolean; canContract: boolean; busy: boolean; run: Run; said: React.ReactNode; onBack: () => void }) {
  const [panel, setPanel] = useState<'interview' | 'write' | 'no' | 'hire' | null>(null), [text, setText] = useState(''), [reason, setReason] = useState('');
  const [when, setWhen] = useState({ date: '', time: '10:00', where: '', who: by }), [job, setJob] = useState({ role: v.title, department: '', start: '' });
  const mine = a.scores[by || 'Someone'] ?? {}, [marks, setMarks] = useState<Record<string, number>>(mine);
  const s = score(a, v), over = DECIDED.includes(a.stage), gone = deleteOn(a, v), show = (p: typeof panel) => setPanel(panel === p ? null : p);
  const act = (f: () => Promise<string | void>) => run(async () => { const t = await f(); setPanel(null); return t; });
  return (
    <section aria-label={a.name} className="max-w-3xl space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> {v.title}</button>
      <div className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-lg font-bold">{a.name}</h2><p className="text-xs text-slate-300">{[a.email, a.phone].filter(Boolean).join(' · ')}</p></div><p className={`text-sm font-bold ${TONE[a.stage]}`}>{STAGES[a.stage]}</p></div>
        <div className="flex flex-wrap gap-2">
          {a.stage === 'new' && <button disabled={busy} onClick={() => act(() => setStage(a.id, 'shortlist', by))} className={main}>Shortlist</button>}
          {!over && <button onClick={() => show('interview')} className={quiet}>Arrange an interview</button>}
          {!over && a.stage !== 'offer' && <button disabled={busy} onClick={() => act(() => setStage(a.id, 'offer', by))} className={quiet}>Mark as offered</button>}
          {a.stage === 'offer' && canHire && <button onClick={() => show('hire')} className={main}>Hire</button>}
          {a.stage === 'offer' && canContract && <button disabled={busy} onClick={() => act(async () => { await saveContract({ title: `Offer of employment: ${v.title}`, side: 'staff', partyName: a.name, partyEmail: a.email, text: '' }, by); return 'There’s a draft in Contracts, for you to write the terms and have it signed.'; })} className={quiet}>Start their contract</button>}
          <button onClick={() => show('write')} className={quiet}>Write to them</button>
          {!over && <button onClick={() => show('no')} className={quiet}>Not this time</button>}
          {!over && <button disabled={busy} onClick={() => act(() => setStage(a.id, 'withdrew', by))} className={quiet}>They withdrew</button>}
          {(a.stage === 'no' || a.stage === 'withdrew') && <button disabled={busy} onClick={() => act(() => setStage(a.id, 'shortlist', by))} className={quiet}>Bring them back</button>}
        </div>
        {a.stage === 'offer' && !canHire && <p className="text-xs text-slate-400">Someone who manages the team list needs to add them to the team.</p>}
        {said}
        {panel === 'no' && <form onSubmit={(e) => { e.preventDefault(); act(async () => { await setStage(a.id, 'no', by, reason); return 'Saved. They haven’t been told yet: use Write to them.'; }); }} aria-label="Not this time" className="space-y-2 border-t border-slate-800 pt-3"><label className={label}>Why, in terms of the job. They can ask to see this.<input className={input} value={reason} onChange={(e) => setReason(e.target.value)} /></label><Risk text={reason} /><button className={go}>Save</button></form>}
        {panel === 'interview' && <form onSubmit={(e) => { e.preventDefault(); act(async () => { await addInterview(a.id, when, by); return 'Saved. Use Write to them to send the invitation.'; }); }} aria-label="Interview" className="grid gap-3 border-t border-slate-800 pt-3 sm:grid-cols-2"><label className={label}>Day<input type="date" required min={today()} className={input} value={when.date} onChange={(e) => setWhen({ ...when, date: e.target.value })} /></label><label className={label}>Time<input type="time" required className={input} value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} /></label><label className={label}>Where, or a link<input className={input} value={when.where} onChange={(e) => setWhen({ ...when, where: e.target.value })} /></label><label className={label}>Who’s meeting them<input className={input} value={when.who} onChange={(e) => setWhen({ ...when, who: e.target.value })} /></label><div><button className={go}>Save</button></div></form>}
        {panel === 'hire' && <form onSubmit={(e) => { e.preventDefault(); act(async () => { await hire(a.id, job, by); return `${a.name} is on your team, and their starter checklist is under Starters & leavers. Check they can work in the UK before day one.`; }); }} aria-label="Hire" className="grid gap-3 border-t border-slate-800 pt-3 sm:grid-cols-3"><label className={label}>Job title<input required className={input} value={job.role} onChange={(e) => setJob({ ...job, role: e.target.value })} /></label><label className={label}>Department<select required className={input} value={job.department} onChange={(e) => setJob({ ...job, department: e.target.value })}><option value="">Choose…</option>{DEPARTMENTS.map((x) => <option key={x}>{x}</option>)}</select></label><label className={label}>Starts<input type="date" required className={input} value={job.start} onChange={(e) => setJob({ ...job, start: e.target.value })} /></label><p className="text-xs text-slate-400 sm:col-span-3">Their name, email, job and department go on your team list, which is shared. Their application isn’t.</p><div><button disabled={busy} className={go}>Add them to the team</button></div></form>}
        {panel === 'write' && <Write a={a} v={v} by={by} run={act} busy={busy} />}
      </div>
      {a.interviews.length > 0 && <div className={card}><h3 className="text-sm font-bold">Interviews</h3><ul className="mt-1 divide-y divide-slate-800 text-sm">{a.interviews.map((i) => <li key={i.id} className="flex items-center justify-between gap-2 py-2"><span>{ukDate(i.date)} at {i.time}{i.where ? `, ${i.where}` : ''}{i.who ? <span className="text-xs text-slate-400"> · {i.who}</span> : ''}</span>{!over && <button aria-label="Remove this interview" onClick={() => run(() => removeInterview(a.id, i.id))} className="p-1 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>}</li>)}</ul></div>}
      <div className={`${card} space-y-3 text-sm`}><h3 className="font-bold">What they sent</h3>
        {a.answers.filter((x) => !['name', 'email', 'phone'].includes(x.key)).map((x) => <div key={x.key}><p className="text-xs text-slate-400">{x.label}</p><p className="whitespace-pre-wrap break-words">{x.value}</p></div>)}
        {a.file && <a href={a.file.data} download={a.file.name} className="inline-flex items-center gap-1.5 font-semibold text-amber-300 underline"><Download className="h-4 w-4" /> {a.file.name}</a>}
        {!a.file && a.answers.length === 0 && <p className="text-slate-400">Nothing added.</p>}
      </div>
      {v.criteria.length > 0 && <form onSubmit={(e) => { e.preventDefault(); run(async () => { await saveScores(a.id, by, marks); return 'Scores saved.'; }); }} aria-label="Scores" className={`${card} space-y-3`}>
        <div className="flex justify-between text-sm"><h3 className="font-bold">Your scores</h3>{s && <span>{s.got} of {s.outOf}{s.by > 1 ? `, from ${s.by} people` : ''}</span>}</div>
        {v.criteria.map((c) => <fieldset key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><legend className="sr-only">{c.label}</legend><span className="min-w-0 flex-1 basis-48">{c.label}</span><span className="flex gap-1">{[0, 1, 2, 3].map((n) => <label key={n} title={['No sign of it', 'A little', 'Good', 'Excellent'][n]} className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${marks[c.id] === n ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'} focus-within:ring-2 focus-within:ring-amber-300`}><input type="radio" className="sr-only" name={c.id} checked={marks[c.id] === n} onChange={() => setMarks({ ...marks, [c.id]: n })} aria-label={`${c.label}: ${n}`} />{n}</label>)}</span></fieldset>)}
        <p className="text-xs text-slate-400">0 is no sign of it, 3 is excellent.</p><button disabled={busy || v.criteria.some((c) => marks[c.id] == null)} className={go}>Save scores</button>
      </form>}
      <div className={`${card} space-y-3`}><h3 className="text-sm font-bold">Notes</h3>
        <form onSubmit={(e) => { e.preventDefault(); run(async () => { await addNote(a.id, by, text); setText(''); }); }} className="space-y-2"><textarea aria-label="Add a note" rows={2} className={input} placeholder="Stick to the job. They can ask to see this." value={text} onChange={(e) => setText(e.target.value)} /><Risk text={text} /><button className={quiet}>Add note</button></form>
        <ul className="divide-y divide-slate-800 text-xs">{[...a.notes].reverse().map((n, i) => <li key={i} className="py-2">{n.text}<span className="block text-slate-400">{n.by}, {ukDate(n.at.slice(0, 10))}</span></li>)}</ul>
      </div>
      <div className={`${card} space-y-3 text-sm`}><h3 className="font-bold">Their details</h3>
        <p className="text-slate-300">{gone ? `Deleted by itself on ${ukDate(gone)}.` : 'Being kept, because of a claim or a complaint.'}</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => downloadText(everythingAbout(a, v), `Application ${a.name.replace(/[^\p{L}\d ]/gu, '')}.txt`)} className={quiet}><Download className="h-4 w-4" /> Everything we hold, for them</button>
          <button disabled={busy} onClick={() => run(() => setHold(a.id, !a.hold, by))} className={quiet}>{a.hold ? 'No longer needed for a claim' : 'Keep: there’s a claim or complaint'}</button>
          {a.stage !== 'hired' && <button disabled={busy} onClick={() => { if (a.keepUntil) return run(() => setKeepUntil(a.id, undefined, by)); const y = new Date(); y.setFullYear(y.getFullYear() + 1); if (window.confirm('Have they said yes to being kept for other jobs?')) run(() => setKeepUntil(a.id, y.toLocaleDateString('sv-SE'), by)); }} className={quiet}>{a.keepUntil ? 'Stop keeping for other jobs' : 'Keep a year for other jobs'}</button>}
          <button disabled={busy || a.hold} onClick={() => { if (window.confirm(`Delete everything about ${a.name}? This can’t be undone.`)) run(async () => { await deleteApplicant(a.id); onBack(); }); }} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete now</button>
        </div>
      </div>
    </section>
  );
}

function Write({ a, v, by, run, busy }: { a: Applicant; v: Vacancy; by: string; run: Run; busy: boolean }) {
  const first: Letter = a.stage === 'no' ? 'no' : a.stage === 'offer' ? 'offer' : 'interview';
  const [m, setM] = useState(() => letter(first, a, v, by)), [kind, setKind] = useState<Letter>(first);
  const send = () => run(async () => {
    if (!isEmail(a.email)) throw new Error('There’s no email address saved for them.');
    if (m.text.includes('…')) throw new Error('Fill in the parts marked … first.');
    const mail = { to: [a.email], ...m };
    if ((await mailStatus()).canSend) { await sendMail(mail); await addNote(a.id, by, `Emailed: ${LETTERS[kind]}`); return `Sent to ${a.email}.`; }
    const link = document.createElement('a'); link.href = mailtoLink(mail); link.click();
    return 'It’s open in your mail app, ready to send.';
  });
  return (
    <div role="group" aria-label="Write to them" className="space-y-3 border-t border-slate-800 pt-3">
      <label className={`${label} max-w-sm`}>Start from<select className={input} value={kind} onChange={(e) => { const k = e.target.value as Letter; setKind(k); setM(letter(k, a, v, by)); }}>{Object.entries(LETTERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className={label}>Subject<input className={input} value={m.subject} onChange={(e) => setM({ ...m, subject: e.target.value })} /></label>
      <label className={label}>Message<textarea rows={10} className={input} value={m.text} onChange={(e) => setM({ ...m, text: e.target.value })} /></label>
      <button disabled={busy} onClick={send} className={go}>Send to {a.email || 'them'}</button>
    </div>
  );
}
