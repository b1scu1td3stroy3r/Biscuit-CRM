'use client';

// Management → Appraisals. Written by a manager, for the people in their team.
// They stay on this computer: see packages/storage/src/appraisals.ts.

import React, { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, Download, Lock, Plus, Trash2, Upload } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { addNote, Appraisal, appraisalPeople, appraisalRows, deleteAppraisal, Draft, finishAppraisal, Handed, handOver, matchPerson, MAX_HANDOVER, missing, OVERALL, Overall, readHandover, Result, RESULTS, Row, saveDraft, shareGoal, startAppraisal, takeHandover, ukToday } from '../packages/storage/src/appraisals';
import { appraisalFileName, appraisalPdf, parts } from '../packages/storage/src/appraisalPdf';
import { loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { ukDate } from '../packages/storage/src/invoicing';
import { newCode } from '../packages/storage/src/lockedFile';
import { downloadPdf } from '../packages/storage/src/sendDocument';
import { downloadText } from '../lib/downloadText';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PROMPTS = {
  wentWell: ['What went well', 'Work you’d like to see more of, with an example'],
  improve: ['What to work on', 'One or two things, and what good would look like'],
  support: ['Training and support', 'What you’ll do to help'],
  summary: ['Summary', 'The year in a few lines'],
  theirs: ['Their comments', 'What they’d like on the record, in their words'],
} as const;
const draftOf = (a: Appraisal): Draft => ({ from: a.from, to: a.to, metOn: a.metOn, nextDue: a.nextDue, past: a.past, next: a.next, overall: a.overall, wentWell: a.wentWell, improve: a.improve, support: a.support, summary: a.summary, theirs: a.theirs });

const savePdf = async (a: Appraisal) => downloadPdf(await appraisalPdf(a, (await loadInvoiceSettings()).company.name || ''), appraisalFileName(a));

export default function AppraisalsDesk({ me }: { me: EmployeeProfile }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [taking, setTaking] = useState(false);
  useEffect(() => {
    const s = liveQuery(() => appraisalRows(me)).subscribe({ next: setRows, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me.id, me.tier, me.department]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">Appraisals couldn’t be loaded. Reload the page to try again.</p>;
  if (!rows) return <p className="text-sm text-slate-400">Loading…</p>;
  const a = open ? rows.flatMap((r) => r.all).find((x) => x.id === open) : undefined;
  if (a) return a.status === 'draft' ? <Write key={a.id} me={me} was={a} onBack={() => setOpen(null)} /> : <Read key={a.id} me={me} a={a} onBack={() => setOpen(null)} />;
  const today = ukToday();
  const start = async (id: number) => { setError(''); try { setOpen((await startAppraisal(me, id)).id); } catch (e) { setError(why(e)); } };
  return (
    <section aria-label="Appraisals" className="space-y-4 text-slate-100">
      <p className="flex gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300"><Lock className="h-4 w-4 shrink-0 text-emerald-300" /> <span>These stay on this computer. Team sync never shares them. They’re in your backups, so lock those with a passphrase (Backups → Encrypt my backups), and give each person their own copy as a PDF.</span></p>
      <div className="flex justify-end"><button aria-expanded={taking} onClick={() => setTaking(!taking)} className={quiet}><Upload className="h-4 w-4" /> Open ones handed to you</button></div>
      {taking && <Take me={me} onClose={() => setTaking(false)} />}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {!rows.length && <p className={`${card} text-sm text-slate-400`}>Nobody is in your team on the roster yet. Set each person’s manager in Org Roster.</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.employeeId} className={card}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-52">
                <h3 className="break-words text-sm font-semibold">{r.name}</h3>
                <p className={`text-xs ${r.due && r.due < today ? 'text-rose-300' : 'text-slate-400'}`}>{!r.inTeam ? 'Not in your team now' : r.due ? `${r.due < today ? 'Was due' : 'Next due'} ${ukDate(r.due)}` : r.last ? 'No date set for the next one' : 'None yet'}</p>
              </div>
              {r.draft ? <button onClick={() => setOpen(r.draft!.id)} className={main}>Carry on with the draft</button> : r.inTeam && <button onClick={() => start(r.employeeId)} aria-label={`Start an appraisal for ${r.name}`} className={quiet}><Plus className="h-4 w-4" /> Start one</button>}
            </div>
            {r.last && <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
              <ul className="flex flex-wrap gap-2">{r.all.filter((x) => x.status === 'done').map((x) => <li key={x.id}><button onClick={() => setOpen(x.id)} className="text-xs text-amber-300 underline">{ukDate(x.from)} to {ukDate(x.to)}</button></li>)}</ul>
              <Give me={me} r={r} />
            </div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Saves someone's finished ones in a locked file for their next manager. */
function Give({ me, r }: { me: EmployeeProfile; r: Row }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try { const c = newCode(); downloadText(await handOver(me, r.employeeId, c), `Appraisals ${r.name.replace(/[^\p{L}\d _.-]/gu, '').trim()}.biscuit`); setCode(c); } catch (e) { setError(why(e)); }
  };
  return (
    <div className="text-xs text-slate-300">
      <button onClick={save} className="text-slate-400 underline hover:text-slate-200">Hand them to a new manager</button>
      {code && <p role="status" className="mt-2 rounded-lg border border-slate-700 bg-slate-950 p-2.5">Saved a locked file. The code is <code className="select-all break-all font-mono text-sm text-slate-100">{code}</code>. Send the file and the code separately, such as the file by email and the code by phone. The code isn’t kept, so write it down now. Once they’ve opened it, delete your copies.</p>}
      {error && <p role="alert" className="mt-1 text-rose-300">{error}</p>}
    </div>
  );
}

function Take({ me, onClose }: { me: EmployeeProfile; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [code, setCode] = useState('');
  const [got, setGot] = useState<Handed | null>(null);
  const [people, setPeople] = useState<EmployeeProfile[]>([]);
  const [who, setWho] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const read = async () => {
    setMsg(null);
    try {
      if (!file) throw new Error('Choose the file first.');
      if (file.size > MAX_HANDOVER) throw new Error('That file is too big to be one of Biscuit CRM’s.');
      const h = await readHandover(await file.text(), code), team = appraisalPeople(me, await db.employees.toArray());
      setPeople(team); setGot(h); setWho(String(matchPerson(h, team)?.id ?? ''));
    } catch (e) { setMsg({ ok: false, text: why(e) }); }
  };
  const add = async () => {
    try { const n = await takeHandover(me, got!, Number(who)); setGot(null); setFile(null); setCode(''); setMsg({ ok: true, text: n ? `Added ${n}.` : 'You already have all of these.' }); } catch (e) { setMsg({ ok: false, text: why(e) }); }
  };
  return (
    <div className={`${card} max-w-xl space-y-3`}>
      <h3 className="text-sm font-bold">Open ones handed to you</h3>
      {!got ? <>
        <label className={label}><span>The file</span><input type="file" accept=".biscuit" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={input} /></label>
        <label className={label}><span>Its code</span><input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} className={`${input} font-mono`} /></label>
        <div className="flex gap-2"><button onClick={read} className={main}>Open it</button><button onClick={onClose} className={quiet}>Close</button></div>
      </> : <>
        <p className="text-xs text-slate-300">{got.appraisals.length} for {got.name}, written by {[...new Set(got.appraisals.map((a) => a.managerName))].join(', ')}.</p>
        <label className={label}><span>Who are they about?</span><select value={who} onChange={(e) => setWho(e.target.value)} className={input}><option value="">Choose someone in your team</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <div className="flex gap-2"><button disabled={!who} onClick={add} className={main}>Add them</button><button onClick={() => setGot(null)} className={quiet}>Cancel</button></div>
      </>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
    </div>
  );
}

function Write({ me, was, onBack }: { me: EmployeeProfile; was: Appraisal; onBack: () => void }) {
  const [f, setF] = useState<Draft>(() => draftOf(was));
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // What's typed is saved a moment later, one save at a time, and when this closes.
  const latest = useRef(f), dirty = useRef(false), seen = useRef(was.updatedAt), queue = useRef<Promise<unknown>>(Promise.resolve()), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    return (queue.current = queue.current.catch(() => {}).then(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      try { seen.current = (await saveDraft(me, was.id, latest.current, seen.current)).updatedAt; setState(dirty.current ? 'saving' : 'saved'); setError(''); }
      catch (e) { dirty.current = true; setState('failed'); setError(why(e)); throw e; }
    }));
  };
  const set = (c: Partial<Draft>) => { latest.current = { ...latest.current, ...c }; dirty.current = true; setF(latest.current); setState('saving'); clearTimeout(timer.current); timer.current = setTimeout(() => { flush().catch(() => {}); }, 600); };
  useEffect(() => () => { flush().catch(() => {}); }, []);
  const run = async (job: () => Promise<unknown>) => { setBusy(true); setError(''); try { await flush(); await job(); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const row = <K extends 'past' | 'next'>(k: K, i: number, c: Partial<Draft[K][number]>) => set({ [k]: f[k].map((x, j) => (j === i ? { ...x, ...c } : x)) } as Partial<Draft>);
  const drop = (k: 'past' | 'next', i: number) => set({ [k]: f[k].filter((_, j) => j !== i) } as Partial<Draft>);
  const words = (k: keyof typeof PROMPTS) => <label className={label}><span className="text-sm font-semibold text-slate-100">{PROMPTS[k][0]}</span><textarea rows={4} maxLength={5000} value={f[k]} placeholder={PROMPTS[k][1]} onChange={(e) => set({ [k]: e.target.value })} className={input} /></label>;
  const gap = missing(f);
  return (
    <section aria-label={`Appraisal for ${was.employeeName}`} className="max-w-3xl space-y-5 text-slate-100">
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={() => run(async () => onBack())} className={quiet}><ArrowLeft className="h-4 w-4" /> Back</button>
        <h3 className="min-w-0 flex-1 break-words text-base font-bold">{was.employeeName}</h3>
        <span role="status" className={`text-xs ${state === 'failed' ? 'text-rose-300' : 'text-slate-400'}`}>{state === 'saved' ? 'Saved on this computer' : state === 'saving' ? 'Saving…' : 'Not saved'}</span>
      </div>
      <p className="text-xs text-slate-400">Write it as if they’re reading it, because they will: everything here goes in their copy, and they can ask to see what’s kept about them. Leave out health details.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}><span>Covers from</span><input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} className={input} /></label>
        <label className={label}><span>To</span><input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} className={input} /></label>
        <label className={label}><span>Day you talked it through</span><input type="date" value={f.metOn ?? ''} onChange={(e) => set({ metOn: e.target.value || undefined })} className={input} /></label>
        <label className={label}><span>Next one due (optional)</span><input type="date" value={f.nextDue ?? ''} onChange={(e) => set({ nextDue: e.target.value || undefined })} className={input} /></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">Goals from last time</legend>
        {f.past.map((p, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-slate-800 p-2.5 sm:grid-cols-[1fr_10rem_auto]">
            <input aria-label={`Goal ${i + 1}`} maxLength={500} value={p.text} onChange={(e) => row('past', i, { text: e.target.value })} className={input} />
            <select aria-label={`How goal ${i + 1} went`} value={p.result ?? ''} onChange={(e) => row('past', i, { result: (e.target.value || undefined) as Result | undefined })} className={input}><option value="">How did it go?</option>{Object.entries(RESULTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button aria-label={`Remove goal ${i + 1}`} onClick={() => drop('past', i)} className={quiet}><Trash2 className="h-4 w-4" /></button>
            <input aria-label={`Note on goal ${i + 1}`} placeholder="Note (optional)" maxLength={1000} value={p.note ?? ''} onChange={(e) => row('past', i, { note: e.target.value })} className={`${input} sm:col-span-3`} />
          </div>
        ))}
        <button disabled={f.past.length >= 30} onClick={() => set({ past: [...f.past, { text: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Goal</button>
      </fieldset>
      {words('wentWell')}{words('improve')}{words('support')}
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">Goals for next time</legend>
        {f.next.map((n, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-slate-800 p-2.5 sm:grid-cols-[1fr_1fr_9rem_auto]">
            <input aria-label={`Next goal ${i + 1}`} placeholder="Goal" maxLength={500} value={n.text} onChange={(e) => row('next', i, { text: e.target.value })} className={input} />
            <input aria-label={`How you’ll know next goal ${i + 1} is met`} placeholder="How you’ll both know it’s met" maxLength={500} value={n.measure ?? ''} onChange={(e) => row('next', i, { measure: e.target.value })} className={input} />
            <input aria-label={`Date for next goal ${i + 1}`} type="date" value={n.by ?? ''} onChange={(e) => row('next', i, { by: e.target.value || undefined })} className={input} />
            <button aria-label={`Remove next goal ${i + 1}`} onClick={() => drop('next', i)} className={quiet}><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button disabled={f.next.length >= 30} onClick={() => set({ next: [...f.next, { text: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Goal</button>
      </fieldset>
      {words('summary')}
      <label className={label}><span className="text-sm font-semibold text-slate-100">Overall (optional)</span><select value={f.overall ?? ''} onChange={(e) => set({ overall: (e.target.value || undefined) as Overall | undefined })} className={input}><option value="">Leave it out</option>{Object.entries(OVERALL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {words('theirs')}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={busy || !!gap} onClick={() => run(async () => { if (window.confirm(`Finish ${was.employeeName}’s appraisal? You can add notes after this, but not change it.`)) await finishAppraisal(me, was.id, seen.current); })} className={main}>Finish it</button>
        <button disabled={busy} onClick={() => run(async () => { const a = await db.appraisals.get(was.id); if (a) await savePdf(a); })} className={quiet}><Download className="h-4 w-4" /> Draft as a PDF</button>
        <button disabled={busy} onClick={() => run(async () => { if (window.confirm('Delete this draft for good?')) { await deleteAppraisal(me, was.id); onBack(); } })} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button>
        {gap && <span className="text-xs text-slate-400">{gap}</span>}
      </div>
    </section>
  );
}

function Read({ me, a, onBack }: { me: EmployeeProfile; a: Appraisal; onBack: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>) => { setBusy(true); setError(''); try { await job(); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  return (
    <section aria-label={`Appraisal for ${a.employeeName}`} className="max-w-3xl space-y-4 text-slate-100">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className={quiet}><ArrowLeft className="h-4 w-4" /> Back</button>
        <h3 className="min-w-0 flex-1 break-words text-base font-bold">{a.employeeName}</h3>
        <button disabled={busy} onClick={() => run(() => savePdf(a))} className={main}><Download className="h-4 w-4" /> Their copy (PDF)</button>
      </div>
      <p className="text-xs text-slate-400">{ukDate(a.from)} to {ukDate(a.to)}{a.metOn ? `, talked through on ${ukDate(a.metOn)}` : ''}, with {a.managerName}. {a.nextDue ? `Next one due ${ukDate(a.nextDue)}.` : ''}</p>
      <div className={`${card} space-y-4`}>{parts(a).map((p) => <div key={p.heading}><h4 className="text-xs font-bold text-slate-400">{p.heading}</h4>{p.body.map((b, i) => <p key={i} className="min-h-3 break-words text-sm">{b}</p>)}</div>)}</div>
      {a.next.length > 0 && <div className={`${card} space-y-2`}>
        <h4 className="text-sm font-semibold">Put a goal on their list</h4>
        <p className="text-xs text-slate-400">They’ll see it in Employee Hub → My goals. With team sync on, so can anyone who can open the shared space. The rest of the appraisal stays here.</p>
        <ul className="space-y-1">{a.next.map((n, i) => <li key={i} className="flex flex-wrap items-center gap-2 text-sm"><span className="min-w-0 flex-1 break-words">{n.text}</span>{n.goalId ? <span className="text-xs text-emerald-300">On their list</span> : <button disabled={busy} aria-label={`Add to their goals: ${n.text}`} onClick={() => run(() => shareGoal(me, a.id, i))} className={quiet}>Add to their goals</button>}</li>)}</ul>
      </div>}
      <label className={label}><span>Add a note, such as something they said once they’d read it</span><textarea rows={3} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} className={input} /></label>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !note.trim()} onClick={() => run(async () => { await addNote(me, a.id, note); setNote(''); })} className={quiet}>Add the note</button>
        <button disabled={busy} onClick={() => run(async () => { if (window.confirm(`Delete this appraisal of ${a.employeeName} for good? It’ll still be in older backups.`)) { await deleteAppraisal(me, a.id); onBack(); } })} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button>
      </div>
    </section>
  );
}
