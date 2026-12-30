'use client';

// Marketing → Courses: write a course for customers, put it in the business's
// own members' area, say who can open it, and see how far they've got.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, ArrowDown, ArrowUp, BookOpen, Check, Laptop, Mail, Pencil, Plus, RefreshCw, Trash2, Users, X, ImagePlus, Paperclip, Printer } from 'lucide-react';
import { dayAt } from '../packages/storage/src/booking';
import { locale } from '../packages/storage/src/country';
import { MAX_LESSON, MAX_LESSONS } from '../packages/storage/src/courses';
import { Contact, db } from '../packages/storage/src/db';
import { isEmail, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { changesIn, connectMembers, type CourseAccess, type CourseAsk, type CourseEmail, type CourseGrant, deleteCourse, disconnectMembers, doneAsk, endCourse, endOfDay, bringPics, fromStaffCourse, giveCourse, keepMembers, live, loadMembers, membersRun, newCourse, newLesson, type OwnCourse, publishCourse, putRight, readyCourse, removeCourseAccess, saveCourse, sendCourseLink, setUntil, type Stranger, takeDownCourse } from '../packages/storage/src/memberClient';
import type { SoldCourse } from '../packages/storage/src/courseMoney';
import { buyHtml, LIVE_SALES } from '../packages/storage/src/courseSale';
import { ACCEPT } from '../packages/storage/src/documents';
import { addCourseFile, addCoursePic, picData } from '../packages/storage/src/courseFiles';
import { certificateBody, courseHtml, lessonHtml, MAX_LESSON_FILES, type CustomerCourse, type CustomerLesson } from '../packages/storage/src/memberCourse';
import { sameEmail } from '../packages/storage/src/portalClient';
import { pageHtml } from '../packages/storage/src/portalPage';
import { LINK_LIFE, MAX_ACCESS } from '../packages/storage/src/portalStore';
import type { TrainingModule } from '../packages/storage/src/training';
import { PriceEditor, Sold, TEST_ONLY } from './CourseSales';
import { CopyButton } from './WebForms';
import { newQuestion, QuestionEditor, shrink } from './Courses';
import { printHtml } from '../lib/printWindow';
import { sayer, placeHere } from '../packages/storage/src/portalHtml';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const quiet = `${btn} bg-slate-800 text-slate-200`;
const main = `${btn} bg-rose-600 hover:bg-rose-500 text-white`;
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const label = 'block space-y-1 text-xs text-slate-300';
const GUIDE = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/docs/courses-for-customers.md';
const day = (t: number | string) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = (c?: Contact) => (c && !c.isDeleted ? c.company || c.name : 'Someone who’s no longer in your customers');
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The day somebody loses it, less a moment, so it reads as the last day they have. */
const lastDay = (until: number | null) => (until === null ? 'for good' : `until ${day(until - 1)}`);
const ENDED = {
  email: 'Their email address was changed, so they were signed out. Before sending a new link, ring them on a number you already had.',
  gone: 'The customer was deleted, so they were signed out.',
  over: 'They signed out, or it ran out.',
};
type Note = { ok: boolean; text: string } | null;
const NoteBox = ({ note }: { note: Note }) => (note ? <p role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</p> : null);
function useAct() {
  const [note, setNote] = useState<Note>(null), [busy, setBusy] = useState(false);
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { const text = await f(); if (text) setNote({ ok: true, text }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  return { note, busy, act };
}

function Connect({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState(''), [token, setToken] = useState(''), { note, busy, act } = useAct();
  return (
    <form onSubmit={(e) => { e.preventDefault(); act(async () => { await connectMembers(url, token); onDone(); return ''; }); }} className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <h3 className="text-sm font-bold text-amber-100">Connect your members’ area</h3>
      <p className="text-xs text-amber-100/90">It’s where customers read your courses, and it runs on your own free Cloudflare account. Setting it up takes someone who’s comfortable with a command line about 15 minutes: <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="underline">set-up steps</a>. You can write courses without it.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input required aria-label="Members’ area address" className={input} placeholder="https://….workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input required aria-label="PUBLISH_TOKEN" type="password" autoComplete="off" className={input} placeholder="PUBLISH_TOKEN" value={token} onChange={(e) => setToken(e.target.value)} />
      </div>
      <NoteBox note={note} />
      <button disabled={busy} className={`${btn} bg-amber-500 text-slate-950`}>Connect</button>
    </form>
  );
}

// ------------------------------------------------------------- writing one

/** Its picture, files and question: the parts not every lesson has. */
function Extras({ l, name, onChange }: { l: CustomerLesson; name: string; onChange: (x: Partial<CustomerLesson>) => void }) {
  const [pic, setPic] = useState<string | null>(null), { note, busy, act } = useAct();
  useEffect(() => { let on = true; setPic(null); if (l.pic) picData(l.pic.id).then((d) => { if (on) setPic(d ?? ''); }).catch(() => {}); return () => { on = false; }; }, [l.pic?.id]);
  const chosen = (e: React.ChangeEvent<HTMLInputElement>, f: (file: File) => Promise<string>) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) act(() => f(file)); };
  return (
    <div className="space-y-3">
      {l.pic ? <div className="space-y-2">{pic === '' ? <p className="text-xs text-amber-200">Its picture hasn’t reached this computer yet.</p> : pic && <img src={pic} alt="" className="max-h-40 rounded-lg" />}
        <label className={label}>What’s in the picture? (for people who can’t see it)<input className={input} maxLength={1000} value={l.pic.alt} onChange={(e) => onChange({ pic: { ...l.pic!, alt: e.target.value } })} /></label>
        <button type="button" className={quiet} onClick={() => onChange({ pic: undefined })}>Take the picture out</button></div>
        : <label className={`${quiet} cursor-pointer focus-within:ring-2`}><ImagePlus className="h-3 w-3" /> Add a picture<input type="file" accept="image/*" disabled={busy} className="sr-only" aria-label={`Picture for ${name}`} onChange={(e) => chosen(e, async (f) => { onChange({ pic: { id: await addCoursePic(await shrink(f)), alt: '' } }); return ''; })} /></label>}
      {l.files && <ul className="space-y-1 text-xs text-slate-300">{l.files.map((f) => <li key={f.id} className="flex items-center gap-2"><Paperclip className="h-3 w-3 shrink-0" /><span className="min-w-0 flex-1 break-words">{f.name}</span><button type="button" aria-label={`Take ${f.name} out`} className="p-1 text-slate-400 hover:text-rose-300" onClick={() => { const left = l.files!.filter((x) => x.id !== f.id); onChange({ files: left.length ? left : undefined }); }}><X className="h-3 w-3" /></button></li>)}</ul>}
      {(l.files?.length ?? 0) < MAX_LESSON_FILES && <label className={`${quiet} cursor-pointer focus-within:ring-2`}><Paperclip className="h-3 w-3" /> Add a file, up to 5 MB<input type="file" accept={ACCEPT} disabled={busy} className="sr-only" aria-label={`File for ${name}`} onChange={(e) => chosen(e, async (f) => { const x = await addCourseFile(new Uint8Array(await f.arrayBuffer()), f.name); if (!l.files?.some((y) => y.id === x.id)) onChange({ files: [...(l.files ?? []), x] }); return ''; })} /></label>}
      <NoteBox note={note} />
      {l.check ? <QuestionEditor q={l.check} name="Question before moving on" onChange={(q) => onChange({ check: { ...q, why: q.why ?? '' } })} onRemove={() => onChange({ check: undefined })} /> : <button type="button" className={quiet} onClick={() => onChange({ check: { ...newQuestion(), why: '' } })}><Plus className="h-3 w-3" /> Ask a question before they move on</button>}
    </div>
  );
}

function Editor({ first, people, on, by, onClose }: { first: OwnCourse; people: number; on: boolean; by?: string; onClose: (said?: string) => void }) {
  const [c, setC] = useState(first), [at, setAt] = useState<string | null>(first.lessons[0]?.id ?? null), [ready, setReady] = useState<{ course: CustomerCourse; problems: string[] } | null>(null);
  const { note, busy, act } = useAct();
  useEffect(() => { let here = true; readyCourse(c).then((r) => here && setReady(r)).catch(() => {}); return () => { here = false; }; }, [c]);
  const set = (x: Partial<OwnCourse>) => setC({ ...c, ...x }), lesson = (id: string, x: Partial<OwnCourse['lessons'][number]>) => set({ lessons: c.lessons.map((l) => (l.id === id ? { ...l, ...x } : l)) });
  const shift = (i: number, n: number) => { const to = [...c.lessons]; [to[i], to[i + n]] = [to[i + n], to[i]]; set({ lessons: to }); };
  const changes = ready ? changesIn(ready.course, c.live?.course) : [], shown = ready?.course.lessons.find((l) => l.id === at), [shownPic, setShownPic] = useState('');
  const picId = shown?.pic?.id;
  useEffect(() => { let on = true; setShownPic(''); if (picId) picData(picId).then((d) => { if (on) setShownPic(d ?? ''); }).catch(() => {}); return () => { on = false; }; }, [picId]);
  const close = () => { if (c === first || confirm('Close without saving? What you’ve changed will be lost.')) onClose(); };
  const publish = () => {
    if (!confirm(`${c.live ? 'Publish these changes?' : 'Publish this course?'}\n\n${changes.map((x) => `• ${x}`).join('\n')}\n\n${people ? `${count(people, 'person', 'people')} can open it, and will see this straight away.` : c.sale ? 'Anyone with its link can buy it.' : 'Nobody can open it until you add them.'} Everyone who has it sees the same words, so check there are no customers’ details in it.`)) return;
    act(async () => { const p = await publishCourse(c, by); if (p.sale && !LIVE_SALES) { onClose(`“${c.title.trim()}” is published, for test sales only.`); return ''; } onClose(`“${c.title.trim()}” is published.`); return ''; });
  };
  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Course">
      <div className="mx-auto mt-4 w-full max-w-6xl space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-white">{c.title.trim() || 'New course'}</h2><button onClick={close} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <label className={label}>Title<input className={input} maxLength={140} value={c.title} onChange={(e) => set({ title: e.target.value })} /></label>
            <label className={label}>What it’s about<textarea rows={3} className={input} maxLength={1500} value={c.about} onChange={(e) => set({ about: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={c.inOrder} onChange={(e) => set({ inOrder: e.target.checked })} /> Each lesson opens when they’ve finished the one before</label>
            <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={!!c.certificate} onChange={(e) => set({ certificate: e.target.checked || undefined })} /> They can make a certificate at the end</label>
            <PriceEditor sale={c.sale} onChange={(sale) => set({ sale })} />
            <fieldset className="min-w-0 space-y-2"><legend className="mb-1 text-xs font-bold text-white">Lessons</legend>
              {c.lessons.map((l, i) => { const name = l.title || `lesson ${i + 1}`; return (
                <div key={l.id} className="rounded-lg border border-slate-800">
                  <div className="flex items-center gap-1 p-1.5">
                    <button type="button" aria-expanded={at === l.id} onClick={() => setAt(at === l.id ? null : l.id)} className="min-w-0 flex-1 truncate px-1 text-left text-xs text-slate-100">{i + 1}. {l.title || 'No title yet'}</button>
                    <button type="button" disabled={!i} aria-label={`Move ${name} up`} onClick={() => shift(i, -1)} className="p-1.5 text-slate-400 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                    <button type="button" disabled={i === c.lessons.length - 1} aria-label={`Move ${name} down`} onClick={() => shift(i, 1)} className="p-1.5 text-slate-400 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label={`Delete ${name}`} onClick={() => { if (!(l.title + l.body).trim() || confirm(`Take “${name}” out of the course?`)) set({ lessons: c.lessons.filter((x) => x.id !== l.id) }); }} className="p-1.5 text-slate-400 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  {at === l.id && <div className="space-y-2 border-t border-slate-800 p-2.5">
                    <label className={label}>Lesson title<input className={input} maxLength={140} value={l.title} onChange={(e) => lesson(l.id, { title: e.target.value })} /></label>
                    <label className={label}>The lesson<textarea rows={10} className={input} maxLength={MAX_LESSON} value={l.body} onChange={(e) => lesson(l.id, { body: e.target.value })} /><span className="block text-slate-400">Leave a blank line between paragraphs. ## starts a heading, - a bullet, 1. a step, and ** goes either side of bold words.</span></label>
                    <label className={label}>A video or page to look at (optional)<input className={input} placeholder="https://" value={l.link ?? ''} onChange={(e) => lesson(l.id, { link: e.target.value || undefined })} /><span className="block text-slate-400">It opens in a new tab. Anyone who’s sent this link can watch, whether or not they have the course.</span></label>
                    <Extras l={l} name={name} onChange={(x) => setC((was) => ({ ...was, lessons: was.lessons.map((y) => (y.id === l.id ? { ...y, ...x } : y)) }))} />
                  </div>}
                </div>); })}
              <button type="button" disabled={c.lessons.length >= MAX_LESSONS} onClick={() => { const l = newLesson(); set({ lessons: [...c.lessons, l] }); setAt(l.id); }} className={quiet}><Plus className="h-3 w-3" /> Add a lesson</button>
            </fieldset>
          </div>
          <div className="min-w-0 space-y-3">
            <h3 className="text-xs font-bold text-white">What they’ll see</h3>
            {ready && <iframe title="What they’ll see" sandbox="" className="h-[50vh] w-full rounded-xl border border-slate-700 bg-white" srcDoc={shown ? pageHtml(shown.title || 'No title yet', lessonHtml('x', ready.course, shown, [], { token: '', ask: '', src: (f) => (f === shown.pic?.id ? shownPic : '#') })) : pageHtml(ready.course.title || 'No title yet', ready.course.sale ? buyHtml({ ...ready.course, sale: ready.course.sale }, '') : courseHtml('x', ready.course, []))} />}
            <p className="text-[11px] text-slate-400">{at ? `Close the lesson on the left to see ${c.sale ? 'the page where people buy it' : 'the course’s first page'}.` : 'Open a lesson on the left to see that instead.'}</p>
            {ready && ready.problems.length > 0 ? <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100"><p className="font-bold">Before you can publish</p><ul className="list-disc pl-4">{ready.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
              : c.live && <div className="rounded-lg border border-slate-800 p-2.5 text-xs text-slate-300">{changes.length ? <><p className="font-bold text-white">Not published yet</p><ul className="list-disc pl-4">{changes.map((x) => <li key={x}>{x}</li>)}</ul></> : 'This is exactly what’s published.'}</div>}
          </div>
        </div>
        <NoteBox note={note} />
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !on || !ready || ready.problems.length > 0 || !changes.length} onClick={publish} className={main}>{c.live ? 'Publish the changes' : 'Publish'}</button>
          <button disabled={busy} onClick={() => act(async () => { await saveCourse(c); onClose('Saved. Nobody else can see it until you publish.'); return ''; })} className={quiet}>Save for later</button>
          {!on && <p className="self-center text-xs text-slate-400">Connect your members’ area to publish.</p>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- who has it

function useSender() {
  const [canSend, setCanSend] = useState(false);
  useEffect(() => { mailStatus().then((m) => setCanSend(m.canSend)).catch(() => {}); }, []);
  return async (m: CourseEmail) => {
    if (!canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return `An email to ${m.to} has opened in your mail app. Press send there, or they won’t know.`; }
    try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); } catch (e) { await m.undo().catch(() => {}); throw e; }
    return `Email sent to ${m.to}.`;
  };
}
function UntilPicker({ value, onChange, name }: { value: string; onChange: (d: string) => void; name: string }) {
  const today = dayAt(Date.now());
  return <span className="inline-flex flex-wrap items-center gap-2"><select aria-label={`How long ${name}`} className={`${input} w-auto`} value={value ? 'day' : ''} onChange={(e) => onChange(e.target.value ? `${Number(today.slice(0, 4)) + 1}${today.slice(4) === '-02-29' ? '-02-28' : today.slice(4)}` : '')}><option value="">For good</option><option value="day">Until the end of…</option></select>{value && <input type="date" aria-label={`Last day ${name}`} min={today} required className={`${input} w-auto`} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />}</span>;
}
const untilOf = (d: string) => (d ? endOfDay(d) : null);

function Person({ g, contact, course, access, by }: { g: CourseGrant; contact?: Contact; course: OwnCourse; access: CourseAccess[]; by?: string }) {
  const { note, busy, act } = useAct(), send = useSender(), [when, setWhen] = useState<string | null>(null);
  const lessons = course.live?.course.lessons ?? course.lessons, done = lessons.filter((l) => g.done?.includes(l.id)).length, inUse = access.filter((a) => !a.ended), name = nameOf(contact), email = String(contact?.email || '').trim(), on = live(g);
  return (
    <li className="space-y-2 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 break-words font-bold text-slate-100">{name}</p><p className={on ? 'text-slate-400' : 'text-amber-200'}>{on ? `Can open it ${lastDay(g.until)}` : `Ran out ${day(g.until!)}`}</p></div>
      <details><summary className="cursor-pointer text-slate-300">{done} of {count(lessons.length, 'lesson')} finished</summary><ul className="mt-1 space-y-0.5 pl-1 text-slate-400">{lessons.map((l) => <li key={l.id} className="flex items-center gap-1.5">{g.done?.includes(l.id) ? <Check className="h-3 w-3 text-emerald-400" aria-label="Finished:" /> : <span className="w-3" />}{l.title}</li>)}</ul></details>
      <ul className="space-y-1">{access.map((a) => <li key={a.id} className={`flex items-start justify-between gap-2 ${a.ended ? 'text-amber-200' : 'text-slate-400'}`}>
        <span className="flex min-w-0 gap-1.5">{a.entered ? <Laptop className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" />}<span className="min-w-0 break-words">{a.ended ? `${a.email}: ${ENDED[a.ended]}${a.cleared ? '' : ' The members’ area hasn’t been told yet, so it may still work. Biscuit CRM keeps trying.'}` : a.entered ? `Signed in ${day(a.entered)}, last used ${day(a.seen || a.entered)}` : `Link sent to ${a.email} ${day(a.madeAt)}, not used yet. It works until ${day(Date.parse(a.madeAt) + LINK_LIFE)}`}</span></span>
        <button disabled={busy} aria-label={a.ended ? `Dismiss the message about ${a.email}` : `Remove this ${a.entered ? 'device' : 'link'}`} onClick={() => act(async () => { await removeCourseAccess(a.id); return a.ended ? '' : 'Removed. It can’t be used any more.'; })} className="shrink-0 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button>
      </li>)}</ul>
      <NoteBox note={note} />
      {when !== null ? <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => { await setUntil(g.id, untilOf(when)); setWhen(null); return `They can open it ${lastDay(untilOf(when))}.`; }); }}><UntilPicker name={`${name} has it`} value={when} onChange={setWhen} /><button disabled={busy} className={main}>Save</button><button type="button" onClick={() => setWhen(null)} className={quiet}>Cancel</button></form> : <div className="flex flex-wrap gap-1.5">
        {contact && !contact.isDeleted && course.live && done === lessons.length && <button className={quiet} onClick={() => { const s = sayer(placeHere()), c = course.live!.course; printHtml(pageHtml('Certificate', certificateBody({ name: contact.name || nameOf(contact), title: c.title, business: c.business, on: s.date(s.day(Date.now())) }), '', s.lang)); }}><Printer className="h-3 w-3" /> Print a certificate</button>}
        {contact && !contact.isDeleted && on && <button disabled={busy || !isEmail(email) || inUse.length >= MAX_ACCESS} onClick={() => { if (confirm(`Email a sign-in link to ${email}?\n\nWhoever uses it first gets every course ${name} has. Check the address is right.`)) act(async () => send(await sendCourseLink(contact.id!, by))); }} className={quiet}><Mail className="h-3 w-3" /> Send another link</button>}
        <button disabled={busy} onClick={() => setWhen(g.until && on ? dayAt(g.until - 1) : '')} className={quiet}>Change how long</button>
        <button disabled={busy} onClick={() => { if (confirm(`Take “${course.title}” away from ${name}?\n\nThey can’t open it from now on. They aren’t told.`)) act(async () => { await endCourse(g.id); return ''; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take it away</button>
      </div>}
      {inUse.length >= MAX_ACCESS && <p className="text-slate-500">They have {MAX_ACCESS} links and devices, which is the most. Remove one to send another.</p>}
    </li>
  );
}

function People({ course, grants, access, contacts, by }: { course: OwnCourse; grants: CourseGrant[]; access: CourseAccess[]; contacts: Contact[]; by?: string }) {
  const [who, setWho] = useState(''), [until, setUntilDay] = useState(''), { note, busy, act } = useAct(), send = useSender();
  const people = contacts.filter((c) => c.id != null && !grants.some((g) => g.contactId === c.id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b))), chosen = people.find((c) => String(c.id) === who), email = String(chosen?.email || '').trim();
  return (
    <div className="space-y-3 border-t border-slate-800 pt-3">
      <form aria-label="Add someone" className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (chosen && confirm(`Let ${nameOf(chosen)} open “${course.title}” ${lastDay(untilOf(until))}, and email ${email} to tell them?\n\nCheck the address is right: whoever uses the link first gets the course.`)) act(async () => { const said = await send(await giveCourse(chosen.id!, course.id, untilOf(until), by)); setWho(''); return `${nameOf(chosen)} can open it. ${said}`; }); }}>
        <div className="flex flex-wrap items-center gap-2">
          <select required aria-label="Customer" className={`${input} max-w-xs`} value={chosen ? who : ''} onChange={(e) => setWho(e.target.value)}><option value="">Choose a customer…</option>{people.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select>
          <UntilPicker name="they have it" value={until} onChange={setUntilDay} />
          <button disabled={busy || !course.live || !chosen || !isEmail(email)} className={main}>Let them in</button>
        </div>
        {!course.live ? <p className="text-xs text-slate-400">Publish it before you add anyone.</p> : chosen && !isEmail(email) && <p className="text-xs text-amber-200">Add their email address to their record first.</p>}
      </form>
      <NoteBox note={note} />
      {grants.length ? <ul className="divide-y divide-slate-800">{grants.map((g) => <Person key={g.id} g={g} course={course} contact={contacts.find((c) => c.id === g.contactId)} access={access.filter((a) => a.memberId === g.memberId)} by={by} />)}</ul> : <p className="text-xs text-slate-400">Nobody has this course yet.</p>}
    </div>
  );
}

/** Somebody typed an email address and asked for a link. Anyone can type any address. */
function Asked({ a, contacts, grants, by }: { a: CourseAsk; contacts: Contact[]; grants: CourseGrant[]; by?: string }) {
  const { note, busy, act } = useAct(), send = useSender(), who = contacts.filter((c) => sameEmail(c.email, a.email)), have = who.filter((c) => grants.some((g) => g.contactId === c.id && live(g)));
  return (
    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/60 p-3 text-xs">
      <p className="break-words text-slate-100">Someone typed <b>{a.email}</b> on {day(a.at)} and asked for a new link to their courses.</p>
      <p className="text-slate-400">{have.length ? 'A link only ever goes to the address on their record.' : who.length ? `That’s ${who.map(nameOf).join(' and ')}, who has no course to open.` : 'No customer has that address. Don’t add it to one because of this: if someone says it’s theirs, ring them on a number you already have.'}</p>
      <NoteBox note={note} />
      <div className="flex flex-wrap gap-1.5">{have.map((c) => <button key={c.id} disabled={busy} onClick={() => act(async () => { const said = await send(await sendCourseLink(c.id!, by)); await doneAsk(a.id); return said; })} className={main}><Mail className="h-3 w-3" /> Send {nameOf(c)} a link</button>)}<button disabled={busy} onClick={() => act(async () => { await doneAsk(a.id); return ''; })} className={quiet}>Dismiss</button></div>
    </div>
  );
}

function Odd({ x, courses, contacts, grants, access }: { x: Stranger; courses: OwnCourse[]; contacts: Contact[]; grants: CourseGrant[]; access: CourseAccess[] }) {
  const { note, busy, act } = useAct(), course = courses.find((c) => c.id === x.id), who = x.kind === 'changed' ? '' : nameOf(contacts.find((c) => c.id === [...grants, ...access].find((g) => g.memberId === x.memberId)?.contactId));
  const said = x.kind === 'access' ? `${who} has a link or device that isn’t in your records.` : x.kind === 'course' ? `${who} can open ${course ? `“${course.title}”` : 'a course'} for longer than your records say.` : course?.live ? `“${course.title}” isn’t what you published. It’s been changed or taken down.` : course ? `“${course.title}” is in your members’ area, but you haven’t published it.` : 'There’s a course in your members’ area that isn’t in your records.';
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-100">
      <p className="flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> <span>{said} If a colleague didn’t just do it, someone else may have your publishing token: put this right, then change the token.</span></p>
      <NoteBox note={note} />
      <button disabled={busy} onClick={() => act(async () => { await putRight(x); return ''; })} className={`${btn} bg-rose-600 text-white`}>{x.kind === 'access' ? 'Remove it' : x.kind === 'changed' && !course?.live ? 'Take it down' : 'Put it right'}</button>
    </div>
  );
}

// ------------------------------------------------------------- the tab

interface Data { courses: OwnCourse[]; grants: CourseGrant[]; access: CourseAccess[]; asks: CourseAsk[]; staff: TrainingModule[]; sales: SoldCourse[]; /** Read here, because somebody who's just bought one is a new customer. */ contacts: Contact[] }
export default function CustomerCourses({ by, seesMoney = false }: { by?: string; seesMoney?: boolean }) {
  const [d, setD] = useState<Data | null>(null), [failed, setFailed] = useState(false), [on, setOn] = useState(() => !!loadMembers()), [run, setRun] = useState(membersRun);
  const [editing, setEditing] = useState<OwnCourse | null>(null), [open, setOpen] = useState<string | null>(null), { note, busy, act } = useAct();
  useEffect(() => {
    const s = liveQuery(async () => {
      const [courses, grants, access, asks, staff, sales, contacts] = await Promise.all([db.customerCourses.toArray(), db.courseGrants.toArray(), db.courseAccess.toArray(), db.courseAsks.filter((a) => !a.done).toArray(), db.trainingModules.toArray(), db.courseSales.toArray(), db.contacts.filter((c) => !c.isDeleted).toArray()]);
      return { courses: courses.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), grants, access, asks, sales, contacts, staff: staff.filter((m) => m.status !== 'archived').sort((a, b) => a.title.localeCompare(b.title)) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  useEffect(() => { const f = () => setRun(membersRun()); window.addEventListener('biscuit-members', f); return () => window.removeEventListener('biscuit-members', f); }, []);
  if (failed) return <p role="alert" className="text-xs text-rose-300">Courses couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading courses…</p>;
  const { contacts } = d;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-xs text-slate-400">Write a course or a guide, choose which customers can open it, and see how far each of them has got. They read it on a private page and sign in with a link you email them, so there’s no password. {LIVE_SALES ? 'You can sell them too.' : 'You can try selling one, in Stripe’s test mode.'} <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="underline">How it works</a></p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setEditing(newCourse())} className={main}><Plus className="h-3.5 w-3.5" /> New course</button>
          {d.staff.length > 0 && <select aria-label="Start from a staff course" className={`${input} w-auto max-w-[14rem]`} value="" onChange={(e) => { const m = d.staff.find((x) => x.id === e.target.value); if (m) act(async () => { const { course, missing } = await bringPics(fromStaffCourse(m), m); setEditing(course); return [missing && `${count(missing, 'picture')} didn’t come across, because ${missing === 1 ? 'it hasn’t' : 'they haven’t'} reached this computer.`, m.quiz?.length && 'The quiz at the end didn’t come across. You can put a question in any lesson instead.'].filter(Boolean).join(' '); }); }}><option value="">Start from a staff course…</option>{d.staff.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select>}
        </div>
      </div>
      <p role="note" className="flex max-w-2xl gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100"><AlertTriangle className="h-4 w-4 shrink-0" /> Experimental. Nobody outside the project has tried to break in yet, so don’t put anything in a course that would matter if it got out.</p>
      <NoteBox note={note} />
      {!on ? <Connect onDone={() => setOn(true)} /> : (
        <div className={`${card} flex flex-wrap items-center gap-2 text-xs`}>
          <span className={`mr-auto ${run?.error ? 'text-rose-300' : 'text-slate-300'}`}>{run?.error ?? (run ? `Checked at ${new Date(run.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}. Progress is looked up once an hour.` : 'Your members’ area is connected. Progress is looked up once an hour.')}</span>
          <button disabled={busy} onClick={() => act(async () => { await keepMembers(true); const odd = membersRun()?.strangers.length ?? 0; if (odd) throw new Error(`${count(odd, 'thing')} in your members’ area ${odd === 1 ? 'doesn’t' : 'don’t'} match your records. ${odd === 1 ? 'It’s' : 'They’re'} below.`); return 'Everything’s up to date.'; })} className={quiet}><RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Check now</button>
          <button disabled={busy} onClick={() => { if (confirm('Disconnect this computer? People keep their courses, but you can’t change anything from here until you connect again.')) { disconnectMembers(); setOn(false); } }} className={quiet}>Disconnect</button>
        </div>
      )}
      {on && run?.strangers.map((x) => <Odd key={`${x.kind}${'memberId' in x ? x.memberId : ''}${x.id}`} x={x} courses={d.courses} contacts={contacts} grants={d.grants} access={d.access} />)}
      {d.asks.length > 0 && <section aria-label="Asking for a link" className="space-y-2">{d.asks.map((a) => <Asked key={a.id} a={a} contacts={contacts} grants={d.grants} by={by} />)}</section>}
      {on && <Sold sales={d.sales} contacts={contacts} selling={d.courses.some((c) => c.live?.course.sale)} seesMoney={seesMoney} />}
      {d.courses.length === 0 && <div className={`${card} text-center text-xs text-slate-400`}><BookOpen className="mx-auto mb-2 h-5 w-5" />No courses yet. A good first one is a short guide for customers after a job, such as how to look after what you fitted.</div>}
      {d.courses.map((c) => { const grants = d.grants.filter((g) => g.courseId === c.id).sort((a, b) => b.givenAt.localeCompare(a.givenAt)), now = grants.filter((g) => live(g)).length; return (
        <article key={c.id} aria-label={c.title} className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0"><h3 className="break-words text-sm font-bold text-white">{c.title}</h3><p className="text-xs text-slate-400">{c.live ? `Published ${day(c.live.at)}` : 'Not published'} · {count(c.lessons.length, 'lesson')} · {count(now, 'person', 'people')} can open it</p></div>
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setEditing(c)} className={quiet}><Pencil className="h-3 w-3" /> Edit</button>
              <button aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)} className={quiet}><Users className="h-3 w-3" /> Who has it</button>
              {c.live ? <button disabled={busy || !on} onClick={() => { if (confirm(`Take “${c.title}” down?\n\n${now ? `${count(now, 'person', 'people')} won’t be able to open it. ` : ''}It’s kept here, and publishing it again gives it back to them.`)) act(async () => { const { stillOpen } = await takeDownCourse(c.id); return stillOpen ? `“${c.title}” is down. Its payment page couldn’t be switched off, so press Check for sales on a computer with Stripe connected.` : `“${c.title}” is down.`; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take down</button>
                : <button disabled={busy || (!on && grants.length > 0)} onClick={() => { if (confirm(`Delete “${c.title}”?\n\nThis can’t be undone.`)) act(async () => { await deleteCourse(c.id); return 'Deleted.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Delete</button>}
            </div>
          </div>
          {c.live?.course.sale && loadMembers() && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300"><span className="min-w-0 break-all">On sale at {loadMembers()!.url}/buy/{c.id}</span><CopyButton text={`${loadMembers()!.url}/buy/${c.id}`} label="Copy the link" />{!LIVE_SALES && <span className="text-amber-200" title={TEST_ONLY}>Test sales only</span>}</div>}
          {open === c.id && (on ? <People course={c} grants={grants} access={d.access} contacts={contacts} by={by} /> : <p className="border-t border-slate-800 pt-3 text-xs text-slate-400">Connect this computer to your members’ area to see and change who has it.</p>)}
        </article>); })}
      {editing && <Editor key={editing.id} first={editing} people={d.grants.filter((g) => g.courseId === editing.id && live(g)).length} on={on} by={by} onClose={(said) => { setEditing(null); if (said) act(async () => said); }} />}
    </div>
  );
}
