'use client';

// Courses: doing one, a lesson at a time, and writing one. Rules in
// packages/storage/src/courses.ts; the list around them is TrainingCentre.tsx.

import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ExternalLink, ImagePlus, Lock, Plus, Printer, Trash2 } from 'lucide-react';
import { Listen } from './ReadingTools';
import { webLink } from '../lib/webLink';
import { printHtml } from '../lib/printWindow';
import { canOpen, certificateHtml, dueACheck, fillGaps, gaps, Lesson, lessonsDone, nextLesson, TrainingPic } from '../packages/storage/src/courses';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { db } from '../packages/storage/src/db';
import { renderBody } from '../packages/storage/src/helpArticles';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { grade, QuizQuestion, TrainingAssignment, TrainingModule } from '../packages/storage/src/training';
import { complete, finishLesson, savePic } from '../packages/storage/src/trainingStore';

const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-hidden focus:border-amber-400';
const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold disabled:opacity-40';
const quiet = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A colleague wrote it, so it's made safe first: renderBody escapes everything and only adds its own tags. */
const Words = ({ text }: { text: string }) => <div className="space-y-3 text-sm leading-relaxed text-slate-200 [&_a]:text-sky-300 [&_a]:underline [&_h2]:pt-2 [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-white [&_li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [overflow-wrap:anywhere]" dangerouslySetInnerHTML={{ __html: renderBody(text).replace(/<a /g, '<a target="_blank" ') }} />;

function Picture({ id }: { id: string }) {
  const [p, setP] = useState<TrainingPic | null | undefined>();
  useEffect(() => { let on = true; db.trainingPics.get(id).then((x) => on && setP(x ?? null)).catch(() => on && setP(null)); return () => { on = false; }; }, [id]);
  if (p === null) return <p className="text-xs text-slate-400">There’s a picture here that hasn’t reached this computer yet.</p>;
  // Shared by a colleague's computer, so only ever a picture.
  return p && /^data:image\/jpeg;base64,/.test(p.data) ? <img src={p.data} alt={p.alt} className="max-h-96 rounded-xl border border-slate-800" /> : null;
}

function Choices({ q, name, value, onChange, disabled }: { q: QuizQuestion; name: string; value?: number; onChange: (n: number) => void; disabled?: boolean }) {
  return <fieldset disabled={disabled} className="min-w-0 space-y-2"><legend className="mb-2 text-sm font-semibold text-slate-100">{q.q}</legend>{q.options.map((o, i) => o && <label key={i} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm ${value === i ? 'border-amber-400 bg-amber-500/10 text-white' : 'border-slate-800 text-slate-300'}`}><input type="radio" name={name} className="mt-0.5" checked={value === i} onChange={() => onChange(i)} />{o}</label>)}</fieldset>;
}

export async function printCertificate(x: { name: string; course: string; on: string; score?: number; expiresOn?: string }) {
  const { company } = await loadInvoiceSettings();
  printHtml(certificateHtml({ ...x, business: company.name }));
}

/** With no assignment, it's the writer looking at it: nothing is saved and every lesson opens. */
export function CoursePlayer({ m, a, onBack, onChanged }: { m: TrainingModule; a?: TrainingAssignment; onBack: () => void; onChanged?: (finished: boolean) => void }) {
  const lessons = m.lessons ?? [], look = !a, all = lessons.length;
  const [at, setAt] = useState<string>(() => (a && nextLesson(m, a)?.id) || (a && all ? 'quiz' : lessons[0]?.id ?? 'quiz'));
  const [answer, setAnswer] = useState<number | undefined>(), [said, setSaid] = useState<{ right: boolean; why?: string } | null>(null), [answers, setAnswers] = useState<number[]>([]), [marked, setMarked] = useState<{ score: number; passMark: number; wrong: number[] } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const top = useRef<HTMLHeadingElement>(null), lesson = useRef<HTMLDivElement>(null);
  const l = lessons.find((x) => x.id === at), n = lessons.findIndex((x) => x.id === at), done = a ? lessonsDone(m, a) : 0, ready = look || done === all, been = !!l && !!a?.done?.includes(l.id);
  const move = (to: string) => { setAt(to); setAnswer(undefined); setSaid(null); setError(''); setTimeout(() => { top.current?.focus(); top.current?.scrollIntoView({ block: 'nearest' }); }, 0); };
  const next = () => move(lessons[n + 1]?.id ?? 'quiz');
  const check = async () => {
    if (!l) return; setBusy(true); setError('');
    try {
      const r = a ? await finishLesson(a.id, l.id, answer) : { right: !l.check || answer === l.check.answer, why: l.check?.why };
      if (r.right && a) onChanged?.(false);
      if (r.right && !l.check) next(); else setSaid(r);
    } catch (e) { setError(why(e)); } finally { setBusy(false); }
  };
  const finish = async () => {
    setBusy(true); setError('');
    try {
      const r = a ? await complete(a.id, answers) : { ...grade(m, answers), passMark: m.passMark ?? 80, wrong: (m.quiz ?? []).flatMap((q, i) => (answers[i] === q.answer ? [] : [i])) };
      setMarked(r); if (r.passed) { if (a) onChanged?.(true); }
      setTimeout(() => top.current?.focus(), 0);
    } catch (e) { setError(why(e)); } finally { setBusy(false); }
  };
  const passed = marked && marked.score >= marked.passMark;
  return (
    <section aria-label={m.title} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><button className={quiet} onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> Back</button>{look && <p className="text-xs text-amber-200">This is how staff will see it. Nothing is saved.</p>}</div>
      <div><h3 className="text-lg font-bold text-white">{m.title}</h3>{!look && <p className="text-xs text-slate-400">{done} of {all} lessons done{m.minutes ? `, about ${m.minutes} minutes in all` : ''}. It keeps your place.</p>}
        {!look && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full bg-emerald-500" style={{ width: `${all ? (done / all) * 100 : 0}%` }} /></div>}</div>
      <div className="grid items-start gap-4 md:grid-cols-[14rem_1fr]">
        <ol className="space-y-1 text-xs">{lessons.map((x, i) => { const open = look || (a && canOpen(m, a, x.id)), fin = !!a?.done?.includes(x.id); return <li key={x.id}><button disabled={!open} aria-current={at === x.id ? 'step' : undefined} onClick={() => move(x.id)} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left disabled:text-slate-500 ${at === x.id ? 'bg-slate-800 font-semibold text-white' : 'text-slate-300 enabled:hover:bg-slate-900'}`}><span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px] ${fin ? 'border-emerald-500 bg-emerald-500 text-slate-950' : 'border-slate-600'}`}>{fin ? <Check className="h-3 w-3" aria-label="Done" /> : open ? i + 1 : <Lock className="h-2.5 w-2.5" aria-label="Locked" />}</span>{x.title}</button></li>; })}
          <li><button disabled={!ready} aria-current={at === 'quiz' ? 'step' : undefined} onClick={() => move('quiz')} className={`w-full rounded-lg px-2.5 py-2 text-left disabled:text-slate-500 ${at === 'quiz' ? 'bg-slate-800 font-semibold text-white' : 'text-slate-300 enabled:hover:bg-slate-900'}`}>{m.quiz?.length ? 'Quiz' : 'Finish'}</button></li></ol>
        <div className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-5">
          {l ? <>
            <h4 ref={top} tabIndex={-1} className="text-base font-bold text-white focus:outline-hidden">{n + 1}. {l.title}</h4>
            {l.picId && <Picture id={l.picId} />}
            <Listen target={lesson} name="this lesson" />
            <div ref={lesson}><Words text={l.body} /></div>
            {webLink(l.link) && <a href={webLink(l.link)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-sky-300 underline">Open the video or page <ExternalLink className="h-3.5 w-3.5" /></a>}
            {l.check && !been && <div className="border-t border-slate-800 pt-4"><Choices q={l.check} name={l.id} value={answer} disabled={!!said?.right} onChange={(x) => { setAnswer(x); setSaid(null); }} /></div>}
            {said && <p role="status" className={`text-sm ${said.right ? 'text-emerald-300' : 'text-amber-200'}`}>{said.right ? 'That’s right. ' : 'Not quite. '}{said.why}{!said.right && ' Have another go.'}</p>}
            {been || said?.right ? <button className={go} onClick={next}>{n + 1 < all ? 'Next lesson' : m.quiz?.length ? 'On to the quiz' : 'Finish'}</button> : <button className={go} disabled={busy || (!!l.check && answer === undefined)} onClick={check}>{l.check ? 'Check my answer' : 'I’ve read this'}</button>}
          </> : passed ? <div className="space-y-3"><h4 ref={top} tabIndex={-1} className="text-base font-bold text-emerald-300 focus:outline-hidden">Finished{m.quiz?.length ? `, with ${marked.score}%` : ''}. Well done.</h4>{marked.wrong.length > 0 && <Missed m={m} wrong={marked.wrong} />}<button className={go} onClick={onBack}>Back to my training</button></div>
          : <>
            <h4 ref={top} tabIndex={-1} className="text-base font-bold text-white focus:outline-hidden">{m.quiz?.length ? `Quiz: ${m.passMark ?? 80}% to pass` : 'That’s all the lessons'}</h4>
            {marked && <div role="status" className="space-y-2"><p className="text-sm text-amber-200">You got {marked.score}%, and need {marked.passMark}%. Look at these, then try again.</p><Missed m={m} wrong={marked.wrong} /></div>}
            {marked ? <button className={go} onClick={() => { setMarked(null); setAnswers([]); }}>Try again</button> : <>
              {(m.quiz ?? []).map((q, i) => <Choices key={i} q={q} name={`quiz${i}`} value={answers[i]} onChange={(x) => { const to = [...answers]; to[i] = x; setAnswers(to); }} />)}
              <button className={go} disabled={busy || (m.quiz ?? []).some((_, i) => answers[i] === undefined)} onClick={finish}>{m.quiz?.length ? 'Send my answers' : 'I’ve finished this course'}</button></>}
          </>}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        </div>
      </div>
      {m.origin && m.origin.sources.length > 0 && <details className="text-xs text-slate-400"><summary className="cursor-pointer">Where this comes from</summary><p className="mt-2">Facts last looked up on {ukDate(m.origin.checked)}.</p><ul className="mt-1 list-disc pl-5">{m.origin.sources.map((s) => webLink(s.url) && <li key={s.url}><a className="underline" href={webLink(s.url)} target="_blank" rel="noopener noreferrer">{s.name}</a></li>)}</ul></details>}
    </section>
  );
}
/** What the wrong ones were about, without giving the answer away. */
const Missed = ({ m, wrong }: { m: TrainingModule; wrong: number[] }) => <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">{wrong.map((i) => m.quiz?.[i] && <li key={i}>{m.quiz[i].q}{m.quiz[i].why ? <span className="block text-slate-400">{m.quiz[i].why}</span> : ''}</li>)}</ul>;

// --------------------------------------------------------------- writing one

type Draft = Omit<TrainingModule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };

/** A ready-made course asks for these before it can go to anyone. */
export function FillIn({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const left = gaps(draft), [say, setSay] = useState<Record<string, string>>({});
  if (!draft.origin || !left.length) return null;
  const some = left.some((g) => say[g]?.trim());
  return (
    <div role="group" aria-label="For you to fill in" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <p className="text-sm font-semibold text-amber-200">{left.length} {left.length === 1 ? 'thing' : 'things'} to fill in before you publish it</p>
      <div className="grid gap-3 md:grid-cols-2">{left.map((g) => <label key={g} className={label}>{g[0].toUpperCase() + g.slice(1)}<input className={input} value={say[g] ?? ''} maxLength={500} onChange={(e) => setSay({ ...say, [g]: e.target.value })} /></label>)}</div>
      <button type="button" className={go} disabled={!some} onClick={() => { onChange(fillGaps(draft, say)); setSay({}); }}>Put these in the course</button>
      <p className="text-xs text-slate-400">If one doesn’t apply to you, take that line out of the lesson instead.</p>
    </div>
  );
}

export function OriginNote({ draft, today, onChange }: { draft: Draft; today: string; onChange: (d: Draft) => void }) {
  const o = draft.origin;
  if (!o?.sources.length) return null;
  return <div className="space-y-1 rounded-xl border border-slate-800 p-3 text-xs text-slate-300"><p>Facts last looked up on <b>{ukDate(o.checked)}</b>, from {o.sources.map((s, i) => <React.Fragment key={s.url}>{i > 0 && ', '}{webLink(s.url) ? <a className="underline" href={webLink(s.url)} target="_blank" rel="noopener noreferrer">{s.name}</a> : s.name}</React.Fragment>)}. Read it yourself before you rely on it: it isn’t legal advice.</p>{dueACheck(o, today) && <p className="text-amber-200">That’s over a year ago. Rules change, so check these pages again. <button type="button" className="underline" onClick={() => onChange({ ...draft, origin: { ...o, checked: today } })}>I’ve checked them today</button></p>}</div>;
}

export async function shrink(file: File): Promise<string> {
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That picture couldn’t be opened. Try a JPEG or PNG.'); });
  const scale = Math.min(1, 1600 / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(pic.width * scale)); c.height = Math.max(1, Math.round(pic.height * scale));
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height);
  // Drawn again, so where and when it was taken aren't in it.
  for (const quality of [0.8, 0.6, 0.45]) { const d = c.toDataURL('image/jpeg', quality); if (d.length < 700_000 || quality === 0.45) return d; }
  return '';
}

export function QuestionEditor({ q, name, onChange, onRemove }: { q: QuizQuestion; name: string; onChange: (q: QuizQuestion) => void; onRemove: () => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-slate-800 p-3">
      <div className="flex gap-2"><input aria-label={name} className={input} placeholder={name} value={q.q} onChange={(e) => onChange({ ...q, q: e.target.value })} /><button type="button" aria-label={`Delete ${name.toLowerCase()}`} onClick={onRemove} className="text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div>
      {q.options.map((o, i) => <div key={i} className="flex items-center gap-2"><input type="radio" name={name} checked={q.answer === i} onChange={() => onChange({ ...q, answer: i })} aria-label={`${name}: answer ${i + 1} is right`} /><input aria-label={`${name}: answer ${i + 1}`} className={input} placeholder={`Answer ${i + 1}`} value={o} onChange={(e) => onChange({ ...q, options: q.options.map((x, k) => (k === i ? e.target.value : x)) })} /></div>)}
      <input aria-label={`${name}: why`} className={input} placeholder="Why that’s right (shown after they answer)" value={q.why ?? ''} onChange={(e) => onChange({ ...q, why: e.target.value })} />
    </div>
  );
}
export const newQuestion = (): QuizQuestion => ({ q: '', options: ['', '', ''], answer: 0 });

export function LessonsEditor({ draft, onChange, onWaiting }: { draft: Draft; onChange: (d: Draft) => void; onWaiting: (lesson: string | null) => void }) {
  const lessons = draft.lessons ?? [], [open, setOpen] = useState<string | null>(null), [pic, setPic] = useState<{ lesson: string; data: string; alt: string } | null>(null), [error, setError] = useState('');
  // A picture chosen but not put in yet would be lost if the course were saved now.
  const waiting = pic ? `${lessons.findIndex((l) => l.id === pic.lesson) + 1}` : null;
  useEffect(() => { onWaiting(waiting); return () => onWaiting(null); }, [waiting, onWaiting]);
  const put = (to: Lesson[]) => onChange({ ...draft, lessons: to }), set = (id: string, x: Partial<Lesson>) => put(lessons.map((l) => (l.id === id ? { ...l, ...x } : l)));
  const shift = (i: number, by: number) => { const to = [...lessons]; [to[i], to[i + by]] = [to[i + by], to[i]]; put(to); };
  return (
    <fieldset className="min-w-0 space-y-2"><legend className="text-sm font-semibold text-slate-100">Lessons</legend>
      <p className="text-xs text-slate-400">People do these in order, and it keeps their place.</p>
      {lessons.map((l, i) => <div key={l.id} className="rounded-xl border border-slate-800">
        <div className="flex items-center gap-1 p-2"><button type="button" aria-expanded={open === l.id} className="min-w-0 flex-1 truncate px-1 py-1 text-left text-sm text-slate-100" onClick={() => setOpen(open === l.id ? null : l.id)}>{i + 1}. {l.title || 'No title yet'}{gaps({ ...draft, title: '', summary: '', body: '', quiz: [], lessons: [l] }).length > 0 && draft.origin ? <span className="ml-2 text-xs text-amber-300">to fill in</span> : ''}</button>
          <button type="button" className="p-2 text-slate-400 disabled:opacity-30" disabled={!i} aria-label={`Move ${l.title || `lesson ${i + 1}`} up`} onClick={() => shift(i, -1)}><ArrowUp className="h-4 w-4" /></button><button type="button" className="p-2 text-slate-400 disabled:opacity-30" disabled={i === lessons.length - 1} aria-label={`Move ${l.title || `lesson ${i + 1}`} down`} onClick={() => shift(i, 1)}><ArrowDown className="h-4 w-4" /></button>
          <button type="button" className="p-2 text-slate-400 hover:text-rose-300" aria-label={`Delete ${l.title || `lesson ${i + 1}`}`} onClick={() => { if (!l.body.trim() || window.confirm(`Take “${l.title}” out of the course?`)) { put(lessons.filter((x) => x.id !== l.id)); if (pic?.lesson === l.id) setPic(null); } }}><Trash2 className="h-4 w-4" /></button></div>
        {open === l.id && <div className="space-y-3 border-t border-slate-800 p-3">
          <label className={label}>Title<input className={input} maxLength={150} value={l.title} onChange={(e) => set(l.id, { title: e.target.value })} /></label>
          <label className={label}>The lesson<textarea rows={12} className={input} value={l.body} onChange={(e) => set(l.id, { body: e.target.value })} /><span className="block text-slate-400">Leave a blank line between paragraphs. ## starts a heading, - a bullet, 1. a step, and ** goes either side of bold words.</span></label>
          <label className={label}>A video or page to look at (optional)<input className={input} placeholder="https://" value={l.link ?? ''} onChange={(e) => set(l.id, { link: e.target.value })} /></label>
          {l.picId ? <div className="space-y-2"><Picture id={l.picId} /><button type="button" className={quiet} onClick={() => set(l.id, { picId: undefined })}>Take the picture out</button></div>
            : pic?.lesson === l.id ? <div className="space-y-2"><img src={pic.data} alt="" className="max-h-48 rounded-lg" /><label className={label}>What’s in the picture? (for people who can’t see it)<input autoFocus className={input} value={pic.alt} onChange={(e) => setPic({ ...pic, alt: e.target.value })} /></label><div className="flex gap-2"><button type="button" className={go} disabled={!pic.alt.trim()} onClick={async () => { setError(''); try { set(l.id, { picId: await savePic(draft.id!, pic.data, pic.alt) }); setPic(null); } catch (e) { setError(why(e)); } }}>Use it</button><button type="button" className={quiet} onClick={() => setPic(null)}>Cancel</button></div></div>
            : draft.id ? <label className={`${quiet} cursor-pointer`}><ImagePlus className="h-4 w-4" /> Add a picture<input type="file" accept="image/*" className="sr-only" aria-label={`Picture for ${l.title}`} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setError(''); try { setPic({ lesson: l.id, data: await shrink(f), alt: '' }); } catch (x) { setError(why(x)); } }} /></label> : <p className="text-xs text-slate-400">Save the course once, then you can add pictures.</p>}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          {l.check ? <QuestionEditor q={l.check} name="Question before moving on" onChange={(check) => set(l.id, { check })} onRemove={() => set(l.id, { check: undefined })} /> : <button type="button" className={quiet} onClick={() => set(l.id, { check: newQuestion() })}><Plus className="h-3.5 w-3.5" /> Ask a question before they move on</button>}
        </div>}
      </div>)}
      <button type="button" className={quiet} onClick={() => { const id = newRecordId(); put([...lessons, { id, title: '', body: '' }]); setOpen(id); }}><Plus className="h-3.5 w-3.5" /> Add a lesson</button>
    </fieldset>
  );
}

export const EarlierTimes = ({ a }: { a: TrainingAssignment }) => (a.before?.length ? <details className="mt-1 text-xs text-slate-400"><summary className="cursor-pointer">Earlier times ({a.before.length})</summary><ul className="mt-1 space-y-1">{a.before.map((b, i) => <li key={i}>{b.title}, {ukDate(b.on)} <button className="text-sky-300 underline" aria-label={`Certificate for ${b.title}, ${ukDate(b.on)}`} onClick={() => void printCertificate({ name: a.employeeName, course: b.title, on: b.on, score: b.score, expiresOn: b.expiresOn })}>Certificate</button></li>)}</ul></details> : null);
export const CertificateButton = ({ a, title }: { a: TrainingAssignment; title: string }) => (a.completedOn ? <button className={quiet} aria-label={`Certificate for ${a.doneTitle ?? title}`} onClick={() => void printCertificate({ name: a.employeeName, course: a.doneTitle ?? title, on: a.completedOn!, score: a.score, expiresOn: a.expiresOn })}><Printer className="h-3.5 w-3.5" /> Certificate</button> : null);
