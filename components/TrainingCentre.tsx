'use client';

// The training area in the Employee Hub.
// Everyone: their assigned training, with the material, an optional quiz and completion.
// Team leaders and above: assign modules to their team and see progress.
// Managers, directors and HR: write modules (text or a link, XP, renewal, audience, quiz).

import { dayHere } from '../packages/storage/src/country';
import { webLink } from '../lib/webLink';
import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, ExternalLink, GraduationCap, Plus, Trash2, Users } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { scopeOf, TIERS, Tier } from '../packages/storage/src/progression';
import { AssignmentState, canAssign, canWriteModules, MAX_TRAINING_XP, QuizQuestion, stateOf, TrainingAssignment, TrainingModule } from '../packages/storage/src/training';
import { assign, complete, reopen, saveModule, startFrom, tidyPics, unassign } from '../packages/storage/src/trainingStore';
import { dueACheck, gaps, lessonsDone } from '../packages/storage/src/courses';
import { STARTER_COURSES } from '../packages/storage/src/starterCourses';
import { CertificateButton, CoursePlayer, EarlierTimes, FillIn, LessonsEditor, newQuestion, OriginNote, QuestionEditor } from './Courses';
import { ukDate } from '../packages/storage/src/invoicing';
import { useSyncRefresh } from '../packages/storage/src/useSyncRefresh';

const DEPARTMENTS = ['Sales', 'Customer Services', 'Operations', 'Procurement', 'Finance', 'Marketing', 'HR', 'IT', 'MD'];
const STATE_STYLE: Record<AssignmentState, string> = {
  due: 'text-sky-300 border-sky-500/30', overdue: 'text-rose-300 border-rose-500/30', done: 'text-emerald-300 border-emerald-500/30',
  expiring: 'text-amber-300 border-amber-500/30', expired: 'text-rose-300 border-rose-500/30',
};
const STATE_LABEL: Record<AssignmentState, string> = { due: 'To do', overdue: 'Overdue', done: 'Done', expiring: 'Renew soon', expired: 'Expired' };

type Draft = Omit<TrainingModule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
const blank = (by: string): Draft => ({ title: '', summary: '', body: '', link: '', xp: 50, audience: {}, status: 'draft', createdBy: by, passMark: 80, quiz: [] });

const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-hidden focus:border-amber-400';
const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold';

export default function TrainingCentre({ me, roster, onChanged }: { me: EmployeeProfile; roster: EmployeeProfile[]; onChanged?: () => void }) {
  const [modules, setModules] = useState<TrainingModule[]>([]);
  const [rows, setRows] = useState<TrainingAssignment[]>([]);
  const [view, setView] = useState<'mine' | 'team' | 'modules'>('mine');
  const [openId, setOpenId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [picFor, setPicFor] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [looking, setLooking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [assigning, setAssigning] = useState<{ moduleId: string; people: number[]; dueOn: string } | null>(null);

  const today = dayHere();
  const writer = canWriteModules(me);
  const assigner = canAssign(me);
  const team = useMemo(() => (me.department === 'HR' && !scopeOf(me, roster).length ? roster.filter((p) => p.id !== me.id) : scopeOf(me, roster)), [me, roster]);

  const load = async () => {
    const [m, a] = await Promise.all([db.trainingModules.toArray(), db.trainingAssignments.toArray()]);
    setModules(m.sort((x, y) => x.title.localeCompare(y.title)));
    setRows(a);
  };
  useEffect(() => { load(); }, [me.id]);
  useSyncRefresh(load);

  const byId = (id: string) => modules.find((m) => m.id === id);
  const mine = rows.filter((r) => r.employeeId === me.id && (byId(r.moduleId)?.status ?? 'archived') !== 'archived');
  const order: AssignmentState[] = ['overdue', 'expired', 'due', 'expiring', 'done'];
  mine.sort((a, b) => order.indexOf(stateOf(a, today)) - order.indexOf(stateOf(b, today)));
  const open = mine.find((r) => r.id === openId);
  const openModule = open ? byId(open.moduleId) : undefined;

  const finish = async () => {
    if (!open) return;
    setMsg(null);
    try {
      const r = await complete(open.id, answers);
      setMsg(r.passed ? `Done${openModule?.quiz?.length ? `: you scored ${r.score}%` : ''}.${openModule?.xp ? ` +${openModule.xp} XP.` : ''}` : `You scored ${r.score}%; you need ${r.passMark}%. Have another look and try again.`);
      if (r.passed) { setOpenId(null); onChanged?.(); }
      setAnswers([]);
      await load();
    } catch (e: any) { setMsg(e?.message || 'Could not save that.'); }
  };

  const save = async (status?: TrainingModule['status']) => {
    if (!draft) return;
    if (picFor && status !== 'archived') { setMsg(`Finish adding the picture in lesson ${picFor} first: say what’s in it and press Use it, or press Cancel.`); return; }
    setMsg(null);
    try {
      const saved = await saveModule({ ...draft, status: status || draft.status, xp: Number(draft.xp) || 0, renewMonths: draft.renewMonths ? Number(draft.renewMonths) : undefined, minutes: draft.minutes ? Number(draft.minutes) : undefined });
      await tidyPics(saved.id);
      // A new course stays open, so pictures can go in.
      setDraft(!draft.id && saved.lessons?.length && status !== 'published' ? { ...saved } : null);
      setMsg(status === 'published' ? 'Published. Anyone in its audience now has it on their list.' : 'Saved.');
      await load();
    } catch (e: any) { setMsg(e?.message || 'Could not save the module.'); }
  };

  const doAssign = async () => {
    if (!assigning) return;
    const m = byId(assigning.moduleId);
    if (!m) return;
    try {
      const n = await assign(m, roster.filter((p) => assigning.people.includes(p.id!)), me.name, assigning.dueOn || undefined);
      setMsg(n ? `Assigned to ${n} ${n === 1 ? 'person' : 'people'}.` : 'Everyone chosen already has it.');
      setAssigning(null);
      await load();
    } catch (e: any) { setMsg(e?.message || 'Could not assign.'); }
  };

  const setQuiz = (q: QuizQuestion[]) => draft && setDraft({ ...draft, quiz: q });
  const toggle = <T,>(list: T[] | undefined, v: T) => (list || []).includes(v) ? (list || []).filter((x) => x !== v) : [...(list || []), v];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 border border-slate-800 rounded-2xl p-4">
        <div>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2"><GraduationCap className="w-4 h-4 text-amber-400" /> Training</h3>
          <p className="text-xs text-slate-400">Your training, with renewals tracked in HR compliance. Finished modules earn XP.</p>
        </div>
        <div className="flex bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-xs" role="tablist">
          {(['mine', ...(assigner ? ['team'] : []), ...(writer ? ['modules'] : [])] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => { setView(v as any); setMsg(null); }}
              className={`px-3 py-1 rounded-md font-semibold ${view === v ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>
              {v === 'mine' ? `My training (${mine.filter((r) => stateOf(r, today) !== 'done').length})` : v === 'team' ? 'My team' : 'Courses and modules'}
            </button>
          ))}
        </div>
      </div>
      {msg && <p role="status" className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">{msg}</p>}

      {view === 'mine' && !open && (
        <div className="grid md:grid-cols-2 gap-3">
          {mine.length === 0 && <p className="text-xs text-slate-500">Nothing assigned to you yet.</p>}
          {mine.map((r) => {
            const m = byId(r.moduleId)!; const st = stateOf(r, today);
            return (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-100">{m.title}</h4>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full border ${STATE_STYLE[st]}`}>{STATE_LABEL[st]}</span>
                </div>
                {m.summary && <p className="text-[11px] text-slate-400">{m.summary}</p>}
                <p className="text-[10px] text-slate-500">
                  {[m.lessons?.length && `${r.status === 'completed' ? m.lessons.length : `${lessonsDone(m, r)} of ${m.lessons.length}`} lessons`, m.minutes && `${m.minutes} min`, m.xp && `+${m.xp} XP`, r.status !== 'completed' && r.dueOn && `due ${ukDate(r.dueOn)}`, r.status === 'completed' && r.completedOn && `done ${ukDate(r.completedOn)}`, r.status === 'completed' && r.expiresOn && `renew by ${ukDate(r.expiresOn)}`].filter(Boolean).join(' · ')}
                </p>
                <div className="flex gap-2 pt-1">
                  {r.status !== 'completed' && <button onClick={() => { setOpenId(r.id); setAnswers([]); setMsg(null); }} className={`${btn} bg-amber-500 text-slate-950`}><BookOpen className="w-3.5 h-3.5" /> {r.done?.length ? 'Carry on' : 'Start'}</button>}
                  {r.status === 'completed' && <CertificateButton a={r} title={m.title} />}
                  {(st === 'expiring' || st === 'expired') && <button onClick={async () => { await reopen(r.id); await load(); }} className={`${btn} border border-slate-700 text-slate-200`}>Redo now</button>}
                </div>
                <EarlierTimes a={r} />
              </div>
            );
          })}
        </div>
      )}

      {view === 'mine' && open && !!openModule?.lessons?.length && <CoursePlayer key={open.id} m={openModule} a={open} onBack={() => setOpenId(null)} onChanged={(finished) => { void load(); if (finished) onChanged?.(); }} />}
      {view === 'mine' && open && openModule && !openModule.lessons?.length && (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-100">{openModule.title}</h4>
            <button onClick={() => setOpenId(null)} className="text-xs text-slate-400 hover:text-slate-200">Back</button>
          </div>
          {openModule.body && <div className="text-xs text-slate-300 leading-relaxed space-y-2">{openModule.body.split(/\n{2,}/).map((para, i) => <p key={i} className="whitespace-pre-line">{para}</p>)}</div>}
          {webLink(openModule.link) && <a href={webLink(openModule.link)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline">Open the course <ExternalLink className="w-3 h-3" /></a>}
          {!!openModule.quiz?.length && (
            <fieldset className="space-y-3 pt-2 border-t border-slate-800">
              <legend className="text-xs font-semibold text-slate-200">Quiz: {openModule.passMark ?? 80}% to pass</legend>
              {openModule.quiz.map((q, qi) => (
                <div key={qi} className="space-y-1">
                  <p className="text-xs text-slate-200">{qi + 1}. {q.q}</p>
                  {q.options.map((o, oi) => o && (
                    <label key={oi} className="flex items-center gap-2 text-[11px] text-slate-300">
                      <input type="radio" name={`q${qi}`} checked={answers[qi] === oi} onChange={() => { const a = [...answers]; a[qi] = oi; setAnswers(a); }} /> {o}
                    </label>
                  ))}
                </div>
              ))}
            </fieldset>
          )}
          <button onClick={finish} disabled={!!openModule.quiz?.length && openModule.quiz.some((_, i) => answers[i] == null)}
            className={`${btn} bg-emerald-500 text-slate-950 disabled:opacity-40`}><CheckCircle2 className="w-3.5 h-3.5" /> {openModule.quiz?.length ? 'Submit answers' : "I've completed this"}</button>
        </div>
      )}

      {view === 'team' && assigner && (
        <div className="space-y-3">
          {team.length === 0 ? <p className="text-xs text-slate-500">Nobody reports to you on the roster yet. Set managers in Employee Hub → People.</p> : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-[11px]">
                <thead className="bg-slate-900 text-slate-400"><tr><th className="text-left px-3 py-2">Person</th>{modules.filter((m) => m.status === 'published').map((m) => <th key={m.id} className="text-left px-3 py-2">{m.title}</th>)}</tr></thead>
                <tbody>
                  {team.map((p) => (
                    <tr key={p.id} className="border-t border-slate-800">
                      <td className="px-3 py-2 text-slate-200">{p.name}<span className="text-slate-500"> · {p.tier}</span></td>
                      {modules.filter((m) => m.status === 'published').map((m) => {
                        const a = rows.find((r) => r.moduleId === m.id && r.employeeId === p.id);
                        if (!a) return <td key={m.id} className="px-3 py-2 text-slate-600">—</td>;
                        const st = stateOf(a, today);
                        return <td key={m.id} className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full border ${STATE_STYLE[st]}`}>{a.status !== 'completed' && m.lessons?.length && a.done?.length ? `${lessonsDone(m, a)} of ${m.lessons.length} lessons` : STATE_LABEL[st]}</span>
                          {a.status === 'completed' && <span className="ml-1 inline-block"><CertificateButton a={a} title={m.title} /></span>}
                          {a.status !== 'completed' && <button aria-label={`Remove ${m.title} from ${p.name}`} onClick={async () => { await unassign(a.id); await load(); }} className="ml-1 text-slate-600 hover:text-rose-300"><Trash2 className="w-3 h-3 inline" /></button>}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {modules.some((m) => m.status === 'published') && team.length > 0 && (
            assigning ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2">
                <select aria-label="Module" value={assigning.moduleId} onChange={(e) => setAssigning({ ...assigning, moduleId: e.target.value })} className={input}>
                  {modules.filter((m) => m.status === 'published').map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                </select>
                <div className="flex flex-wrap gap-2">
                  {team.map((p) => (
                    <label key={p.id} className="flex items-center gap-1 text-[11px] text-slate-300">
                      <input type="checkbox" checked={assigning.people.includes(p.id!)} onChange={() => setAssigning({ ...assigning, people: toggle(assigning.people, p.id!) })} /> {p.name}
                    </label>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-400">Due by <input type="date" value={assigning.dueOn} onChange={(e) => setAssigning({ ...assigning, dueOn: e.target.value })} className="bg-slate-950 border border-slate-800 rounded-md px-2 py-1 text-slate-200" /></label>
                <div className="flex gap-2"><button onClick={doAssign} disabled={!assigning.people.length} className={`${btn} bg-amber-500 text-slate-950 disabled:opacity-40`}>Assign</button><button onClick={() => setAssigning(null)} className={`${btn} text-slate-400`}>Cancel</button></div>
              </div>
            ) : (
              <button onClick={() => setAssigning({ moduleId: modules.find((m) => m.status === 'published')!.id, people: [], dueOn: '' })} className={`${btn} bg-amber-500/10 text-amber-300 border border-amber-500/30`}><Users className="w-3.5 h-3.5" /> Assign training</button>
            )
          )}
        </div>
      )}

      {view === 'modules' && writer && !draft && (
        <div className="space-y-2">
          <button onClick={() => setDraft(blank(me.name))} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="w-3.5 h-3.5" /> New module</button>
          <button onClick={() => setDraft({ ...blank(me.name), lessons: [{ id: crypto.randomUUID(), title: '', body: '' }] })} className={`${btn} ml-2 bg-amber-500 text-slate-950`}><Plus className="w-3.5 h-3.5" /> New course</button>
          <button aria-expanded={starting} onClick={() => setStarting(!starting)} className={`${btn} ml-2 border border-slate-700 text-slate-200`}>Start from a ready-made one</button>
          {starting && <ul className="grid gap-2 md:grid-cols-2">{STARTER_COURSES.map((c) => { const had = modules.find((m) => m.origin?.id === c.id && m.status !== 'archived'); return <li key={c.id} className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"><h4 className="text-sm font-semibold text-slate-100">{c.title}</h4><p className="text-xs text-slate-400">{c.summary} {c.lessons.length} lessons and a quiz.</p>{c.caution && <p className="text-xs text-amber-200">{c.caution}</p>}{had ? <p className="text-xs text-slate-400">You have this one already.</p> : <button className={`${btn} bg-amber-500 text-slate-950`} onClick={async () => { setMsg(null); try { const m = await startFrom(c, me.name); setStarting(false); setDraft({ ...m }); await load(); setMsg('It’s a draft, so nobody else has it yet. Fill in the gaps, read it through, then publish it.'); } catch (e: any) { setMsg(e?.message || 'Could not add that.'); } }}>Use this</button>}</li>; })}</ul>}
          {modules.length === 0 && <p className="text-xs text-slate-500">No modules yet. Write your own (inductions, fire safety, how you do things) or link to an outside course.</p>}
          {modules.map((m) => {
            const done = rows.filter((r) => r.moduleId === m.id && r.status === 'completed').length;
            const total = rows.filter((r) => r.moduleId === m.id).length;
            return (
              <div key={m.id} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-semibold text-slate-100">{m.title} <span className="text-[10px] text-slate-500 font-normal">· {m.status}{m.renewMonths ? ` · renew every ${m.renewMonths} months` : ''}</span></p>
                  <p className="text-[10px] text-slate-500">{done}/{total} completed · +{m.xp} XP{m.lessons?.length ? ` · ${m.lessons.length} lessons` : ''}{m.quiz?.length ? ` · ${m.quiz.length}-question quiz` : ''}{m.status === 'draft' && m.origin && gaps(m).length ? ` · ${gaps(m).length} things to fill in` : ''}{m.origin?.sources.length && dueACheck(m.origin, today) ? <span className="text-amber-300"> · facts need checking again</span> : ''}</p>
                </div>
                <button onClick={() => setDraft({ ...m })} className={`${btn} border border-slate-700 text-slate-200`}>Edit</button>
              </div>
            );
          })}
        </div>
      )}

      {view === 'modules' && writer && draft && looking && <CoursePlayer m={draft as TrainingModule} onBack={() => setLooking(false)} />}
      {view === 'modules' && writer && draft && !looking && (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-5 space-y-3">
          <FillIn draft={draft} onChange={(d) => { setDraft(d); setMsg(null); }} />
          <OriginNote draft={draft} today={today} onChange={setDraft} />
          <div className="grid md:grid-cols-2 gap-3">
            <label className="text-[11px] text-slate-400 space-y-1">Title<input aria-label="Module title" className={input} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
            <label className="text-[11px] text-slate-400 space-y-1">One-line summary<input className={input} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} /></label>
          </div>
          {draft.lessons?.length ? <LessonsEditor draft={draft} onChange={setDraft} onWaiting={setPicFor} /> : <label className="block text-[11px] text-slate-400 space-y-1">The training itself (leave a blank line between paragraphs)<textarea aria-label="Module material" rows={6} className={input} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>}
          <div className="grid md:grid-cols-4 gap-3">
            {!draft.lessons?.length && <label className="text-[11px] text-slate-400 space-y-1">Or a link to a course<input className={input} placeholder="https://" value={draft.link || ''} onChange={(e) => setDraft({ ...draft, link: e.target.value })} /></label>}
            <label className="text-[11px] text-slate-400 space-y-1">Minutes<input type="number" min={1} className={input} value={draft.minutes ?? ''} onChange={(e) => setDraft({ ...draft, minutes: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label className="text-[11px] text-slate-400 space-y-1">XP for finishing (max {MAX_TRAINING_XP})<input aria-label="XP for finishing" type="number" min={0} max={MAX_TRAINING_XP} className={input} value={draft.xp} onChange={(e) => setDraft({ ...draft, xp: Number(e.target.value) })} /></label>
            <label className="text-[11px] text-slate-400 space-y-1">Renew every (months, blank = once)<input type="number" min={1} max={120} className={input} value={draft.renewMonths ?? ''} onChange={(e) => setDraft({ ...draft, renewMonths: e.target.value ? Number(e.target.value) : undefined })} /></label>
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] text-slate-400">Give it automatically to</legend>
            <label className="flex items-center gap-1 text-[11px] text-slate-300"><input type="checkbox" checked={!!draft.audience.everyone} onChange={(e) => setDraft({ ...draft, audience: { ...draft.audience, everyone: e.target.checked } })} /> Everyone</label>
            <div className="flex flex-wrap gap-2">{DEPARTMENTS.map((d) => <label key={d} className="flex items-center gap-1 text-[11px] text-slate-300"><input type="checkbox" checked={!!draft.audience.departments?.includes(d)} onChange={() => setDraft({ ...draft, audience: { ...draft.audience, departments: toggle(draft.audience.departments, d) } })} /> {d}</label>)}</div>
            <div className="flex flex-wrap gap-2">{TIERS.map((t) => <label key={t} className="flex items-center gap-1 text-[11px] text-slate-300"><input type="checkbox" checked={!!draft.audience.tiers?.includes(t)} onChange={() => setDraft({ ...draft, audience: { ...draft.audience, tiers: toggle<Tier>(draft.audience.tiers, t) } })} /> {t}s</label>)}</div>
            <p className="text-[10px] text-slate-500">Leave all unticked to assign it by hand from My team.</p>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-[11px] text-slate-400">Quiz (optional) · pass mark <input aria-label="Pass mark, as a percentage" type="number" min={1} max={100} value={draft.passMark ?? 80} onChange={(e) => setDraft({ ...draft, passMark: Number(e.target.value) })} className="w-14 bg-slate-950 border border-slate-800 rounded-md px-1 text-slate-200" />%</legend>
            {(draft.quiz || []).map((q, qi) => <QuestionEditor key={qi} q={q} name={`Question ${qi + 1}`} onChange={(x) => setQuiz(draft.quiz!.map((y, i) => (i === qi ? x : y)))} onRemove={() => setQuiz(draft.quiz!.filter((_, i) => i !== qi))} />)}
            <button onClick={() => setQuiz([...(draft.quiz || []), newQuestion()])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Add question</button>
          </fieldset>
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
            <button onClick={() => save('published')} className={`${btn} bg-emerald-500 text-slate-950`}>Publish</button>
            <button onClick={() => save(draft.status === 'published' ? 'published' : 'draft')} className={`${btn} border border-slate-700 text-slate-200`}>Save</button>
            {!!draft.lessons?.length && <button onClick={() => setLooking(true)} className={`${btn} border border-slate-700 text-slate-200`}>See it as staff will</button>}
            {draft.id && draft.status !== 'archived' && <button onClick={() => save('archived')} className={`${btn} text-slate-400`}>Archive</button>}
            <button onClick={() => { if (draft.id) void tidyPics(draft.id); setDraft(null); }} className={`${btn} text-slate-400`}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
