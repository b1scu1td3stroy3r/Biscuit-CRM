'use client';

// Call Intelligence: calls that were written down, how they went, and what
// to work on. Everything's worked out on this computer (packages/storage/src/callReview.ts).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, BookOpen, FileText, ListChecks, Lock, Plus, ShieldAlert, Star, Trash2, Upload, Users } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { CallLog, Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { CallRules, Criterion, Imported, Line, MAX_TRANSCRIPT, readTranscript, Result, RESULTS, RISK_LABEL, Scorecard, showTime, SIGNALS, STARTER_CARDS, toLines } from '../packages/storage/src/callReview';
import {
  askAiAbout, CallExample, CallReview, CallScore, canSetUp, deleteCard, deleteExample, deleteReview, draftExample, dropSignal, GOOD_CALL, keepLonger, loadCards, loadRules, makeTask, mayMark, myReviews, myScores,
  reviewCoaching, reviewRisk, reviewScore, saveCard, saveExample, saveReview, saveRules, setChecked, setMark, setNote, setSharing, setSpeaker, Sharing, sideName, trainingFrom, useCard as markOn,
} from '../packages/storage/src/callReviewStore';
import { transcribeFile } from '../packages/storage/src/callTranscriber';
import { AiState, aiState, getAi } from '../packages/storage/src/askAi';
import { isOpenLead } from '../packages/storage/src/leadScore';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { saveGoal } from '../packages/storage/src/management';
import { rank, scopeOf } from '../packages/storage/src/progression';
import { SpeechNote, useSpeech } from './SpeechSetup';
import TeamCalls from './TeamCalls';
import CallUpdates from './CallUpdates';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (d: string) => d.split('-').reverse().join('/');
const nextWorkingDay = (closed?: Set<string>) => { const d = new Date(), iso = () => d.toLocaleDateString('en-CA'); do d.setDate(d.getDate() + 1); while ([0, 6].includes(d.getDay()) || closed?.has(iso())); return iso(); };

type Tab = 'calls' | 'deals' | 'team' | 'best' | 'setup';
interface Everything { reviews: CallReview[]; scores: CallScore[]; examples: CallExample[]; cards: Scorecard[]; rules: CallRules; people: EmployeeProfile[] }

export function Score({ score, checked }: { score: number | null; checked?: boolean }) {
  if (score === null) return <span className="text-xs text-slate-400">Too short to score</span>;
  const look = score >= GOOD_CALL ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : score >= 45 ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200';
  return <span title={checked ? 'Checked by a person' : 'Worked out from the words. Nobody has checked it yet.'} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-bold ${look}`}>{score}/100{!checked && <span className="font-normal opacity-80">unchecked</span>}</span>;
}

export default function CallIntelligence({ me, contacts, openId, onOpenContact }: { me: EmployeeProfile | null; contacts: Contact[]; openId?: string | null; onOpenContact: (c: Contact) => void }) {
  const [all, setAll] = useState<Everything | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('calls');
  const [open, setOpen] = useState<string | null>(openId ?? null);
  useEffect(() => { if (openId) { setOpen(openId); setTab('calls'); } }, [openId]);
  useEffect(() => {
    if (me?.id == null) return;
    const s = liveQuery(async (): Promise<Everything> => {
      const [reviews, scores, examples, cards, rules, people] = await Promise.all([myReviews(me), myScores(me), db.callExamples.toArray(), loadCards(), loadRules(), db.employees.toArray()]);
      return { reviews, scores, cards, rules, people, examples: examples.filter((e) => typeof e?.title === 'string' && Array.isArray(e.lines)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) };
    }).subscribe({ next: setAll, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me?.id, me?.tier, me?.department]);

  if (failed) return <p role="alert" className="text-sm text-rose-300">Your calls couldn’t be loaded. Reload the page to try again.</p>;
  if (me?.id == null || !all) return <p className="text-sm text-slate-400">Loading…</p>;
  const mine = all.people.find((p) => p.id === me.id) ?? me, leads = mine.department === 'MD' || (rank(mine.tier) >= 1 && scopeOf(mine, all.people).length > 0);
  const review = open ? all.reviews.find((r) => r.id === open) : undefined;
  if (review) return <Review key={review.id} me={mine} r={review} all={all} onBack={() => setOpen(null)} onMoved={setOpen} onOpenContact={(id) => { const c = contacts.find((x) => x.id === id); if (c) onOpenContact(c); }} contact={contacts.find((c) => c.id === review.contactId)} />;
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'calls', label: 'Calls', icon: <FileText className="h-4 w-4" /> },
    { id: 'deals', label: 'Deals at risk', icon: <ShieldAlert className="h-4 w-4" /> },
    ...(leads ? [{ id: 'team' as Tab, label: 'Team', icon: <Users className="h-4 w-4" /> }] : []),
    { id: 'best', label: 'Best calls', icon: <Star className="h-4 w-4" /> },
    { id: 'setup', label: 'Scorecards', icon: <ListChecks className="h-4 w-4" /> },
  ];
  return (
    <section aria-labelledby="intelligence-title" className="space-y-4 text-slate-100">
      <div>
        <h2 id="intelligence-title" className="text-lg font-bold">Call Intelligence</h2>
        <p className="text-sm text-slate-400">See how calls went, what to try next time, and which deals need you.</p>
        <p className="mt-1 text-xs text-slate-400">Marks can be wrong. Before you use them on staff, tell people, and check whether you need a <a href="https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/employment/monitoring-workers/data-protection-and-monitoring-workers/" target="_blank" rel="noopener noreferrer" className="underline">data protection impact assessment</a>. A person should make any decision about someone’s job.</p>
      </div>
      <div role="tablist" aria-label="Call Intelligence" className="flex flex-wrap gap-1.5">
        {tabs.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`${btn} ${tab === t.id ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'}`}>{t.icon}{t.label}</button>)}
      </div>
      {tab === 'calls' && <Calls me={mine} all={all} contacts={contacts} onOpen={setOpen} />}
      {tab === 'deals' && <Deals contacts={contacts} onOpenContact={onOpenContact} />}
      {tab === 'team' && leads && <TeamCalls scores={all.scores} contacts={contacts} />}
      {tab === 'best' && <Best me={mine} all={all} />}
      {tab === 'setup' && <SetUp me={mine} all={all} />}
    </section>
  );
}

// ------------------------------------------------------------------ the list

function Calls({ me, all, contacts, onOpen }: { me: EmployeeProfile; all: Everything; contacts: Contact[]; onOpen: (id: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  const shown = all.reviews.filter((r) => !find || `${r.contactName} ${r.employeeName} ${r.lines.map((l) => l.text).join(' ')}`.toLowerCase().includes(find.toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search calls" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search names and what was said" className={`${input} min-w-0 flex-1 basis-60`} />
        <button aria-expanded={adding} onClick={() => setAdding(!adding)} className={main}><Plus className="h-4 w-4" /> Add a call</button>
      </div>
      {adding && <Add me={me} all={all} contacts={contacts} onDone={(id) => { setAdding(false); onOpen(id); }} onClose={() => setAdding(false)} />}
      {!all.reviews.length && !adding && (
        <div className={`${card} space-y-2 text-sm text-slate-300`}>
          <p className="font-semibold text-slate-100">No calls yet</p>
          <p>On your next call from Calls, tick “Write down what’s said”. Or choose Add a call to use a transcript from Teams, Zoom or your phone system, or a recording.</p>
        </div>
      )}
      {!!all.reviews.length && !shown.length && <p className="text-sm text-slate-400">Nothing matches that.</p>}
      <ul className="space-y-2">
        {shown.map((r) => {
          const risk = reviewRisk(r);
          return (
            <li key={r.id}>
              <button onClick={() => onOpen(r.id)} className={`${card} flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-left hover:border-slate-600`}>
                <span className="min-w-0 flex-1 basis-56">
                  <span className="block break-words text-sm font-semibold">{r.contactName || 'No customer chosen'}</span>
                  <span className="block text-xs text-slate-400">{r.employeeName}, {when(r.at)}{r.figures.seconds ? `, ${showTime(r.figures.seconds)}` : ''}</span>
                </span>
                {risk.level === 'high' && <span className="text-xs font-semibold text-rose-300">Deal at risk</span>}
                {r.shared !== 'no' && <span className="text-xs text-slate-400">{r.shared === 'all' ? 'Shared' : 'Score shared'}</span>}
                <Score score={reviewScore(r)} checked={!!r.checkedBy} />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="flex gap-2 text-xs text-slate-400"><Lock className="h-4 w-4 shrink-0 text-emerald-300" /> What’s said on a call stays on this computer unless you share it, and is deleted after {all.rules.keepDays} days.</p>
    </div>
  );
}

function Add({ me, all, contacts, onDone, onClose }: { me: EmployeeProfile; all: Everything; contacts: Contact[]; onDone: (id: string) => void; onClose: () => void }) {
  const [how, setHow] = useState<'text' | 'sound'>('text');
  const [text, setText] = useState('');
  const [got, setGot] = useState<Imported | null>(null);
  const [ours, setOurs] = useState<string[]>([]);
  const [who, setWho] = useState('');
  const [employee, setEmployee] = useState(String(me.id));
  const [cardId, setCardId] = useState(all.cards[0].id);
  const [at, setAt] = useState(() => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
  const [told, setTold] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<{ at: number; of: number; words: string } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const speech = useSpeech();
  useEffect(() => () => stop.current?.abort(), []);
  const staff = [me, ...(me.department === 'MD' ? all.people.filter((p) => p.id !== me.id) : scopeOf(me, all.people))].filter((p) => p.status !== 'Dormant' || p.id === me.id);
  const people = useMemo(() => contacts.filter((c) => c.id != null && !c.isDeleted).sort((a, b) => a.name.localeCompare(b.name)), [contacts]);

  const read = (raw: string) => {
    setError('');
    try {
      const t = readTranscript(raw), first = me.name.split(' ')[0].toLowerCase();
      setGot(t); setOurs(t.names.filter((n) => n.toLowerCase().includes(first)).slice(0, 1));
    } catch (e) { setError(why(e)); }
  };
  const pick = async (f?: File) => { if (!f) return; if (f.size > MAX_TRANSCRIPT) { setError('That file’s too big to be one call’s transcript.'); return; } const t = await f.text(); setText(t); read(t); };
  const save = async (lines: Line[], source: CallReview['source'], more: { spans?: any; seconds?: number; names?: string[] } = {}) => {
    const person = staff.find((p) => String(p.id) === employee) ?? me, c = people.find((x) => String(x.id) === who);
    const time = new Date(at);
    const r = await saveReview({ lines, source, employee: person, madeById: me.id, contactId: c?.id, contactName: c?.name, cardId, at: Number.isNaN(time.getTime()) ? undefined : time.toISOString(), ...more });
    onDone(r.id);
  };
  const listen = async () => {
    if (!file) { setError('Choose the recording first.'); return; }
    setError('');
    const c = (stop.current = new AbortController());
    setProgress({ at: 0, of: 0, words: '' });
    try {
      const t = await transcribeFile(file, { signal: c.signal, onLines: (ls) => setProgress((p) => p && { ...p, words: ls.at(-1)?.text ?? '' }), onProgress: (a, of) => setProgress((p) => p && { ...p, at: a, of }) });
      if (stop.current === c) await save(t.lines, 'recording', { spans: t.spans, seconds: t.seconds });
    } catch (e) { setError(why(e)); } finally { setProgress(null); }
  };
  const busy = !!progress;
  return (
    <div className={`${card} space-y-4`}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className={label}><span>Customer (optional)</span><select value={who} onChange={(e) => setWho(e.target.value)} className={input}><option value="">Not one of our customers yet</option>{people.map((c) => <option key={c.id} value={c.id}>{c.name}{c.company ? ` (${c.company})` : ''}</option>)}</select></label>
        <label className={label}><span>When it was</span><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={input} /></label>
        {staff.length > 1 && <label className={label}><span>Who took it</span><select value={employee} onChange={(e) => setEmployee(e.target.value)} className={input}>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <label className={label}><span>Mark it on</span><select value={cardId} onChange={(e) => setCardId(e.target.value)} className={input}>{all.cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </fieldset>
      <div role="group" aria-label="What you have" className="flex flex-wrap gap-2">
        {([['text', 'A transcript'], ['sound', 'A recording']] as const).map(([k, l]) => <button key={k} disabled={busy} aria-pressed={how === k} onClick={() => { setHow(k); setError(''); }} className={`${btn} ${how === k ? 'bg-slate-200 text-slate-950' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'}`}>{l}</button>)}
      </div>
      {how === 'text' ? (!got ? <>
        <label className={label}><span>The file from Teams, Zoom or your phone system (.vtt, .srt or .txt)</span><input type="file" accept=".vtt,.srt,.txt,text/plain,text/vtt" onChange={(e) => pick(e.target.files?.[0])} className={input} /></label>
        <label className={label}><span>Or paste it here, with a name before each line</span><textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Sam: What are you looking for?\nPriya: Two signs for the front.'} className={input} /></label>
        <button disabled={!text.trim()} onClick={() => read(text)} className={main}>Read it</button>
      </> : <>
        {got.names.length ? <fieldset className="space-y-1.5"><legend className="mb-1 text-sm font-semibold">Who was on your side?</legend>{got.names.map((n) => <label key={n} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ours.includes(n)} onChange={(e) => setOurs(e.target.checked ? [...ours, n] : ours.filter((x) => x !== n))} /> {n}</label>)}</fieldset>
          : <p className="text-xs text-amber-300">There are no names in this, so Biscuit CRM can’t tell who said what. You can say who’s who on the next screen.</p>}
        <div className="flex gap-2"><button disabled={!!got.names.length && !ours.length} onClick={() => save(toLines(got, ours), 'transcript', { names: got.names }).catch((e) => setError(why(e)))} className={main}>Go through it</button><button onClick={() => setGot(null)} className={quiet}>Use something else</button></div>
      </>) : speech.support?.state !== 'ready' ? (speech.support ? <SpeechNote speech={speech} /> : <p className="text-xs text-slate-400">Checking this browser…</p>) : <>
        <label className={label}><span>The recording</span><input type="file" accept="audio/*,video/webm,video/mp4" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={input} /></label>
        <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={told} disabled={busy} onChange={(e) => setTold(e.target.checked)} className="mt-0.5" /> The people on it were told it was recorded, and that calls are used for training.</label>
        {!progress ? <><button disabled={!told || !file} onClick={listen} className={main}><Upload className="h-4 w-4" /> Write it down</button><p className="text-xs text-slate-400">Your browser listens to it on this computer, which takes as long as the call did. Keep this page open.</p></> : (
          <div className="space-y-2" role="status">
            <p className="text-sm">Listening: {showTime(progress.at)}{progress.of ? ` of ${showTime(progress.of)}` : ''}</p>
            <progress max={progress.of || 1} value={progress.at} className="h-2 w-full" aria-label="How far through the recording" />
            <p className="break-words text-xs text-slate-400">{progress.words || 'No words yet.'}</p>
            <button onClick={() => stop.current?.abort()} className={quiet}>Stop, and use what there is</button>
          </div>
        )}
      </>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {!busy && <button onClick={onClose} className="text-xs text-slate-400 underline hover:text-slate-200">Close</button>}
    </div>
  );
}

// ------------------------------------------------------------------ one call

function Review({ me, r, all, contact, onBack, onMoved, onOpenContact }: { me: EmployeeProfile; r: CallReview; all: Everything; contact?: Contact; onBack: () => void; onMoved: (id: string) => void; onOpenContact: (id: number) => void }) {
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [lit, setLit] = useState<number | null>(null);
  const [due, setDue] = useState(() => nextWorkingDay()), [nextDay, setNextDay] = useState(due);
  const [coachNote, setCoachNote] = useState(r.coachNote ?? '');
  const [theirNote, setTheirNote] = useState(r.theirNote ?? '');
  const [picking, setPicking] = useState<{ from?: number; to?: number } | null>(null);
  const [ai, setAi] = useState<AiState>('none');
  const [aiBusy, setAiBusy] = useState('');
  const stop = useRef<AbortController | null>(null);
  const lines = useRef<HTMLOListElement>(null);
  useEffect(() => { ourBankHolidays().then((h) => { setDue(nextWorkingDay(h)); setNextDay(nextWorkingDay(h)); }).catch(() => {}); }, []);
  useEffect(() => { aiState().then(setAi).catch(() => {}); return () => stop.current?.abort(); }, []);
  const run = async (job: () => Promise<unknown>, ok = '') => { setBusy(true); setError(''); setSaid(''); try { await job(); setSaid(ok); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const jump = (i: number) => { setLit(i); lines.current?.children[i]?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  const At = ({ line }: { line?: number }) => (line === undefined ? null : <button onClick={() => jump(line)} className="whitespace-nowrap text-xs text-amber-300 underline">{r.lines[line].at !== undefined ? showTime(r.lines[line].at) : `Line ${line + 1}`}</button>);
  const score = reviewScore(r), c = reviewCoaching(r), risk = reviewRisk(r), f = r.figures, marks = mayMark(me, all.people, r), own = r.employeeId === me.id;
  const askAi = () => run(async () => {
    const s = (stop.current = new AbortController());
    try {
      if (ai === 'needs_download') { setAiBusy('Downloading the browser’s AI…'); await getAi((p) => setAiBusy(`Downloading the browser’s AI: ${Math.round(p * 100)}%`)); setAi('ready'); }
      setAiBusy('Reading the call…');
      await askAiAbout(me, r.id, { signal: s.signal, onProgress: (n, of) => setAiBusy(of > 1 ? `Reading the call: part ${Math.min(n + 1, of)} of ${of}` : 'Reading the call…') });
    } finally { setAiBusy(''); }
  }, 'The AI has read it. Check what it says before you rely on it.');
  const unsure = r.lines.filter((l) => l.who === 'unknown').length > r.lines.length / 2;
  const figures: [string, string][] = [
    ...(f.share !== undefined ? [['Your side talked', `${f.share}%${f.basis === 'words' ? ' (by words)' : ''}`] as [string, string], ['Questions asked', `about ${f.questions}`] as [string, string]] : []),
    ...(f.longest !== undefined ? [['Longest without a break', showTime(f.longest)] as [string, string]] : []),
    ...(f.interruptions !== undefined ? [['Talked over them', `${f.interruptions}`] as [string, string], ['They talked over you', `${f.interrupted ?? 0}`] as [string, string]] : []),
    ...(f.wordsPerMinute ? [['Speed', `${f.wordsPerMinute} words a minute`] as [string, string]] : []),
  ];
  return (
    <section aria-label={`Call with ${r.contactName || 'someone'}`} className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className={quiet}><ArrowLeft className="h-4 w-4" /> All calls</button>
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="break-words text-base font-bold">{contact ? <button onClick={() => onOpenContact(contact.id!)} className="text-left underline decoration-slate-600 underline-offset-4 hover:decoration-slate-300">{r.contactName || contact.name}</button> : r.contactName || 'No customer chosen'}</h2>
          <p className="text-xs text-slate-400">{r.employeeName}, {when(r.at)}{f.seconds ? `, ${showTime(f.seconds)}` : ''}{r.recordingUrl && <>. <a href={r.recordingUrl} target="_blank" rel="noopener noreferrer" className="text-amber-300 underline">Listen to the recording</a></>}</p>
        </div>
        <Score score={score} checked={!!r.checkedBy} />
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">{error}</p>}
      {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}
      {unsure && <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs text-amber-200">Biscuit CRM can’t tell who said what here. In the transcript, press “Someone” beside a line to say who it was. The marks get better as you do.</p>}

      <CallUpdates key={r.id} me={me} r={r} nextDay={nextDay} onJump={jump} />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-bold">Summary</h3>
            <p className="break-words text-sm text-slate-200">{r.summary}</p>
            {r.ai && <p className="text-xs text-slate-400">Written by the AI in this browser. It can be wrong{r.ai.partial ? ', and the call was too long for it to read all of it' : ''}.</p>}
            {ai !== 'none' && (aiBusy ? <div className="flex flex-wrap items-center gap-3"><p role="status" className="text-xs text-slate-300">{aiBusy}</p><button onClick={() => stop.current?.abort()} className="text-xs text-slate-400 underline">Stop</button></div>
              : <button disabled={busy} onClick={askAi} className={quiet}>{ai === 'needs_download' ? 'Get the browser’s AI to read it (a download of several GB)' : r.ai ? 'Ask the AI again' : 'Ask the browser’s AI to read it'}</button>)}
          </div>

          <div className={`${card} space-y-3`}>
            <div className="flex flex-wrap items-center gap-2"><h3 className="flex-1 text-sm font-bold">Scorecard</h3><select aria-label="Scorecard" disabled={busy} value={all.cards.some((x) => x.id === r.card.id) ? r.card.id : ''} onChange={(e) => run(() => markOn(me, r.id, e.target.value))} className="max-w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs">{!all.cards.some((x) => x.id === r.card.id) && <option value="">{r.card.name}</option>}{all.cards.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
            <ul className="divide-y divide-slate-800">
              {r.card.criteria.map((k) => { const m = r.marks.find((x) => x.id === k.id); return m && (
                <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="min-w-0 flex-1 basis-44 break-words">{k.label} <span className="text-xs text-slate-500">{k.points}</span>{m.note && <span className="block text-xs text-slate-400">{m.note}</span>}</span>
                  <At line={m.line} />
                  {marks ? <select aria-label={`Mark for ${k.label}`} disabled={busy} value={m.result} onChange={(e) => run(() => setMark(me, r.id, k.id, e.target.value as Result))} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs">{Object.entries(RESULTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                    : <span className={`text-xs font-semibold ${m.result === 'yes' ? 'text-emerald-300' : m.result === 'partly' ? 'text-amber-300' : 'text-slate-300'}`}>{RESULTS[m.result]}</span>}
                </li>
              ); })}
            </ul>
            <p className="text-xs text-slate-400">{r.checkedBy ? `Checked by ${r.checkedBy}.` : 'These come from the words that were heard, which can be wrong. Someone should check them before they count for anything.'}</p>
            {marks && <button disabled={busy} onClick={() => run(() => setChecked(me, r.id, !r.checkedBy))} className={r.checkedBy ? quiet : main}>{r.checkedBy ? 'Not checked after all' : 'I’ve checked these'}</button>}
          </div>

          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-bold">Coaching</h3>
            {(c.good.length > 0 || !!r.ai?.good.length) && <div><h4 className="mb-1 text-xs font-bold text-emerald-300">What went well</h4><ul className="space-y-1 text-sm">{c.good.map((g) => <li key={g.text} className="flex gap-2"><span className="min-w-0 flex-1">{g.text}</span><At line={g.line} /></li>)}{r.ai?.good.map((g) => <li key={g}>{g} <span className="text-xs text-slate-500">(AI)</span></li>)}</ul></div>}
            {(c.improve.length > 0 || !!r.ai?.improve.length) && <div><h4 className="mb-1 text-xs font-bold text-amber-300">What to try next time</h4><ul className="space-y-2 text-sm">
              {c.improve.map((g) => <li key={g.text} className="flex flex-wrap gap-x-2"><span className="min-w-0 flex-1 basis-48">{g.text}{g.tip && <span className="block text-xs text-slate-300">Try: {g.tip}</span>}</span><At line={g.line} />{(own || marks) && r.employeeId != null && <button disabled={busy} aria-label={`Make a goal of: ${g.text}`} onClick={() => run(() => saveGoal(me, { employeeId: r.employeeId!, title: `On calls: ${g.text.split(':')[0]}`, measure: g.tip, progress: 0, status: 'active' }), 'It’s on their goals, which the team’s shared space can see.')} className="text-xs text-slate-400 underline hover:text-slate-200">Make it a goal</button>}</li>)}
              {r.ai?.improve.map((g) => <li key={g}>{g} <span className="text-xs text-slate-500">(AI)</span></li>)}
            </ul></div>}
            {c.moments.length > 0 && <div><h4 className="mb-1 text-xs font-bold text-slate-300">Worth another look</h4><ul className="space-y-1 text-sm">{c.moments.map((m) => <li key={m.line + m.why} className="flex gap-2"><span className="min-w-0 flex-1">{m.why}</span><At line={m.line} /></li>)}</ul></div>}
            {!c.good.length && !c.improve.length && <p className="text-sm text-slate-400">There isn’t enough here to say.</p>}
          </div>

          {figures.length > 0 && <div className={card}><h3 className="mb-2 text-sm font-bold">How the talking went</h3><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{figures.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="text-sm font-semibold">{v}</dd></div>)}</dl></div>}

          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-bold">The deal</h3>
            <p className={`text-sm ${risk.level === 'high' ? 'text-rose-300' : 'text-slate-200'}`}>{risk.level === 'high' ? 'At risk' : risk.level === 'some' ? 'Keep an eye on it' : 'Nothing worrying was heard'}{risk.reasons.length ? `: ${risk.reasons.map((x) => x.toLowerCase()).join(', ')}.` : '.'}</p>
            <ul className="space-y-1 text-sm">{r.signals.map((s, i) => <li key={i} className="flex items-center gap-2"><span className="min-w-0 flex-1">{SIGNALS[s.kind].label}{s.word ? ` (${s.word})` : ''}</span><At line={s.line} /><button disabled={busy} aria-label={`${SIGNALS[s.kind].label} is wrong, take it off`} onClick={() => run(() => dropSignal(me, r.id, i))} className="text-xs text-slate-400 underline hover:text-slate-200">Not right</button></li>)}</ul>
            {r.actions.length > 0 && <>
              <div className="flex flex-wrap items-center gap-2"><h4 className="flex-1 text-xs font-bold text-slate-300">Who said they’d do what</h4><label className="flex items-center gap-1.5 text-xs text-slate-400">Due <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200" /></label></div>
              <ul className="space-y-2 text-sm">{r.actions.map((a, i) => <li key={i} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48 break-words"><strong className="text-xs text-slate-400">{sideName(a.by)}</strong> {a.text}</span><At line={a.line} />{a.taskId ? <span className="text-xs text-emerald-300">On the task board</span> : <button disabled={busy} aria-label={`Make a task: ${a.text}`} onClick={() => run(() => makeTask(me, r.id, i, due))} className={quiet}>Make a task</button>}</li>)}</ul>
            </>}
          </div>

          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-bold">Notes</h3>
            {marks && !(own && all.people.length <= 1) ? <><label className={label}><span>From the coach</span><textarea rows={3} maxLength={5000} value={coachNote} onChange={(e) => setCoachNote(e.target.value)} className={input} /></label><button disabled={busy || coachNote === (r.coachNote ?? '')} onClick={() => run(() => setNote(me, r.id, 'coach', coachNote), 'Saved.')} className={quiet}>Save</button></> : r.coachNote && <p className="whitespace-pre-wrap break-words text-sm"><span className="block text-xs text-slate-400">From the coach</span>{r.coachNote}</p>}
            {own ? <><label className={label}><span>Your side of it</span><textarea rows={3} maxLength={5000} value={theirNote} onChange={(e) => setTheirNote(e.target.value)} placeholder="Anything the words don’t show, or a mark you don’t agree with" className={input} /></label><button disabled={busy || theirNote === (r.theirNote ?? '')} onClick={() => run(() => setNote(me, r.id, 'theirs', theirNote), 'Saved.')} className={quiet}>Save</button></> : r.theirNote && <p className="whitespace-pre-wrap break-words text-sm"><span className="block text-xs text-slate-400">From {r.employeeName}</span>{r.theirNote}</p>}
          </div>

          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-bold">Who can see this</h3>
            {r.madeById === me.id ? <label className={label}><span>Share with the team’s space</span><select disabled={busy} value={r.shared} onChange={(e) => run(async () => { const v = e.target.value as Sharing; if (v === 'all' && !window.confirm('Share everything that was said on this call? Anyone who can open the team’s shared space can read it, not just your manager.\n\nYou can stop sharing later. That takes it off their Biscuit CRM, but the files already in the space keep what was said.')) return; onMoved((await setSharing(me, r.id, v)).id); })} className={input}><option value="no">Nobody else: it stays on this computer</option><option value="score">The score and marks, but not what was said</option><option value="all">Everything, including what was said</option></select></label> : <p className="text-sm text-slate-300">Shared with you by the person who made it.</p>}
            <p className="text-xs text-slate-400">Biscuit CRM shows a shared call to {own ? 'you' : r.employeeName} and whoever manages {own ? 'you' : 'them'}, but the files in the shared space can be opened by anyone with access to it.{r.wasShared && r.shared !== 'all' ? ' This was shared in full before, so the files there still hold what was said.' : ''}</p>
            <p className="text-xs text-slate-300">What was said is deleted from Biscuit CRM after {day(r.keepUntil)}{r.shared === 'all' || r.wasShared ? ', but not from the files in the shared space' : ''}. <button disabled={busy} onClick={() => run(() => keepLonger(me, r.id))} className="text-amber-300 underline">Keep it {all.rules.keepDays} days from today</button></p>
            <button disabled={busy} onClick={() => run(async () => { if (window.confirm('Delete this call’s words and marks for good? The call log and any recording stay where they are.')) { await deleteReview(me, r.id); onBack(); } })} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button>
          </div>
        </div>

        <div className={`${card} min-w-0 self-start lg:sticky lg:top-4`}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-sm font-bold">What was said</h3>
            <button disabled={busy} onClick={() => run(() => setSpeaker(me, r.id))} className="text-xs text-slate-300 underline">Swap sides</button>
            <button onClick={() => setPicking(picking ? null : {})} aria-pressed={!!picking} className="text-xs text-amber-300 underline">{picking ? 'Cancel' : 'Save a bit as a best call'}</button>
          </div>
          {picking && <p className="mb-2 text-xs text-slate-300">{picking.from === undefined ? 'Press the first line you want.' : picking.to === undefined ? 'Now press the last one.' : 'Check it below, then save it.'}</p>}
          {picking?.to !== undefined && <Example me={me} r={r} from={picking.from!} to={picking.to} onDone={(ok) => { setPicking(null); if (ok) setSaid('Saved in Best calls.'); }} />}
          <ol ref={lines} className="max-h-[75vh] space-y-1 overflow-y-auto pr-1">
            {r.lines.map((l, i) => {
              const inside = picking?.from !== undefined && i >= picking.from && i <= (picking.to ?? picking.from);
              return (
                <li key={i} className={`flex gap-2 rounded-lg p-2 text-sm ${lit === i ? 'bg-amber-500/15 ring-1 ring-amber-500/50' : inside ? 'bg-sky-500/10' : ''}`}>
                  <span className="w-20 shrink-0">
                    <button disabled={busy} title="Change who said this" onClick={() => run(() => setSpeaker(me, r.id, i, l.who === 'us' ? 'them' : 'us'))} className={`text-xs font-bold ${l.who === 'us' ? 'text-sky-300' : l.who === 'them' ? 'text-emerald-300' : 'text-slate-400 underline'}`}>{sideName(l.who)}</button>
                    {l.at !== undefined && <span className="block font-mono text-[11px] text-slate-500">{showTime(l.at)}</span>}
                  </span>
                  {picking ? <button onClick={() => setPicking(picking.from === undefined || picking.to !== undefined ? { from: i } : { from: Math.min(picking.from, i), to: Math.max(picking.from, i) })} className="min-w-0 flex-1 break-words text-left hover:text-white">{l.text}</button> : <span className="min-w-0 flex-1 break-words">{l.text}</span>}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}

function Example({ me, r, from, to, onDone }: { me: EmployeeProfile; r: CallReview; from: number; to: number; onDone: (saved: boolean) => void }) {
  const [lines, setLines] = useState<CallExample['lines']>([]);
  const [f, setF] = useState({ title: '', topic: '', why: '' });
  const [error, setError] = useState('');
  useEffect(() => { draftExample(r, from, to).then(setLines).catch((e) => setError(why(e))); }, [r.id, from, to]);
  return (
    <div className="mb-3 space-y-2 rounded-xl border border-sky-500/40 bg-slate-950 p-3">
      <p className="text-xs text-slate-300">The whole team can read this one. Biscuit CRM has taken out the names and numbers it knows about, so check for anything else that says who the customer is.</p>
      <label className={label}><span>Title</span><input value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Asking about budget without it being awkward" className={input} /></label>
      <label className={label}><span>What it’s an example of (optional)</span><input value={f.topic} maxLength={60} list="call-topics" onChange={(e) => setF({ ...f, topic: e.target.value })} className={input} /></label>
      <datalist id="call-topics">{r.card.criteria.map((c) => <option key={c.id} value={c.label} />)}</datalist>
      <label className={label}><span>Why it’s good (optional)</span><textarea rows={2} value={f.why} maxLength={1000} onChange={(e) => setF({ ...f, why: e.target.value })} className={input} /></label>
      {lines.map((l, i) => <label key={i} className={label}><span>{sideName(l.who)}</span><textarea rows={2} value={l.text} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className={input} /></label>)}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex gap-2"><button onClick={() => saveExample(me, { ...f, lines }).then(() => onDone(true), (e) => setError(why(e)))} className={main}>Save it for the team</button><button onClick={() => onDone(false)} className={quiet}>Cancel</button></div>
    </div>
  );
}

// --------------------------------------------------------------- deals at risk

function Deals({ contacts, onOpenContact }: { contacts: Contact[]; onOpenContact: (c: Contact) => void }) {
  const [calls, setCalls] = useState<CallLog[]>([]);
  useEffect(() => { const s = liveQuery(() => db.callLogs.toArray()).subscribe({ next: setCalls, error: () => {} }); return () => s.unsubscribe(); }, []);
  const rows = useMemo(() => {
    const last = new Map<number, CallLog>();
    for (const k of calls) if (k.outcome === 'Spoke with DM' && String(k.timestamp) > String(last.get(k.contactId)?.timestamp ?? '')) last.set(k.contactId, k);
    return contacts.filter((c) => c.id != null && isOpenLead(c)).flatMap((c) => { const k = last.get(c.id!), risks = (Array.isArray(k?.risks) ? k.risks : []).filter((x) => Object.hasOwn(RISK_LABEL, x)); return k && risks.length ? [{ c, k, risks }] : []; }).sort((a, b) => b.risks.length - a.risks.length || (Number(b.c.dealValue) || 0) - (Number(a.c.dealValue) || 0));
  }, [calls, contacts]);
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-400">Open leads where something came up the last time you spoke. It lowers their lead score too, until you speak to them again.</p>
      {!rows.length && <p className={`${card} text-sm text-slate-300`}>None at the moment. Only calls that were written down and linked to a customer are counted.</p>}
      <ul className="space-y-2">{rows.map(({ c, k, risks }) => <li key={c.id}><button onClick={() => onOpenContact(c)} className={`${card} flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-left hover:border-slate-600`}><span className="min-w-0 flex-1 basis-56"><span className="block break-words text-sm font-semibold">{c.name}{c.company ? ` (${c.company})` : ''}</span><span className="block text-xs text-slate-400">Spoke {new Date(k.timestamp).toLocaleDateString(locale())}, {k.callerName}</span></span><span className="text-xs text-rose-200">{risks.map((x) => RISK_LABEL[x]).join(', ')}</span></button></li>)}</ul>
    </div>
  );
}

// ------------------------------------------------------------------ best calls

function Best({ me, all }: { me: EmployeeProfile; all: Everything }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const teach = me.department === 'MD' || rank(me.tier) >= 1;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-400">Good moments from real calls, with the customer’s details taken out. Everyone on the team can read them.</p>
      {!all.examples.length && <p className={`${card} text-sm text-slate-300`}>None yet. Open a call and choose “Save a bit as a best call”.</p>}
      <ul className="space-y-2">{all.examples.map((e) => (
        <li key={e.id} className={card}>
          <div className="flex flex-wrap items-start gap-3">
            {teach && <input type="checkbox" aria-label={`Use “${e.title}” in training`} checked={picked.includes(e.id)} onChange={(x) => setPicked(x.target.checked ? [...picked, e.id] : picked.filter((p) => p !== e.id))} className="mt-1" />}
            <div className="min-w-0 flex-1 basis-56"><h3 className="break-words text-sm font-semibold">{e.title}</h3><p className="text-xs text-slate-400">{[e.topic, `saved by ${e.by}`].filter(Boolean).join(', ')}</p>{e.why && <p className="mt-1 break-words text-sm text-slate-300">{String(e.why)}</p>}</div>
            {(teach || e.by === me.name) && <button aria-label={`Delete ${e.title}`} onClick={() => { if (window.confirm('Delete this example for everyone?')) deleteExample(e.id); }} className={quiet}><Trash2 className="h-4 w-4" /></button>}
          </div>
          <details className="mt-2"><summary className="cursor-pointer text-xs text-amber-300">Read it</summary><ol className="mt-2 space-y-1.5 text-sm">{e.lines.filter((l) => typeof l?.text === 'string').map((l, i) => <li key={i} className="flex gap-2"><span className={`w-20 shrink-0 text-xs font-bold ${l.who === 'us' ? 'text-sky-300' : 'text-emerald-300'}`}>{sideName(l.who)}</span><span className="min-w-0 flex-1 break-words">{l.text}</span></li>)}</ol></details>
        </li>
      ))}</ul>
      {teach && picked.length > 0 && <div className={`${card} flex flex-wrap items-end gap-2`}><label className={`${label} min-w-0 flex-1 basis-56`}><span>Make training from {picked.length === 1 ? 'this one' : `these ${picked.length}`}</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Learning from good calls" className={input} /></label><button onClick={() => trainingFrom(me, title, all.examples.filter((e) => picked.includes(e.id))).then(() => { setPicked([]); setTitle(''); setMsg({ ok: true, text: 'Saved as a draft in Employee Hub → Training. Add a quiz if you like, then publish it.' }); }, (e) => setMsg({ ok: false, text: why(e) }))} className={main}><BookOpen className="h-4 w-4" /> Make a draft</button></div>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ scorecards

function SetUp({ me, all }: { me: EmployeeProfile; all: Everything }) {
  const may = canSetUp(me, all.people);
  const [edit, setEdit] = useState<(Pick<Scorecard, 'name' | 'criteria'> & { id?: string }) | null>(null);
  const [rules, setRules] = useState({ keep: String(all.rules.keepDays), names: all.rules.competitors.join('\n') });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (job: () => Promise<unknown>, ok: string) => { setMsg(null); try { await job(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: why(e) }); return false; } };
  const row = (i: number, c: Partial<Criterion>) => setEdit((e) => e && { ...e, criteria: e.criteria.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const note = msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>;
  if (edit) return (
    <div className="max-w-3xl space-y-4">
      <label className={label}><span className="text-sm font-semibold text-slate-100">Name</span><input value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className={input} /></label>
      {edit.criteria.map((k, i) => (
        <fieldset key={k.id || i} className={`${card} space-y-3`}>
          <div className="flex items-end gap-2">
            <label className={`${label} min-w-0 flex-1`}><span>What to look for</span><input value={k.label} maxLength={120} onChange={(e) => row(i, { label: e.target.value })} className={input} /></label>
            <label className={`${label} w-20`}><span>Points</span><input type="number" min={1} max={100} value={k.points || ''} onChange={(e) => row(i, { points: Number(e.target.value) })} className={input} /></label>
            <button aria-label={`Remove ${k.label || `number ${i + 1}`}`} onClick={() => setEdit({ ...edit, criteria: edit.criteria.filter((_, j) => j !== i) })} className={quiet}><Trash2 className="h-4 w-4" /></button>
          </div>
          <label className={label}><span>Words to listen for, one on each line. Use * for up to four words in between.</span><textarea rows={4} value={k.phrases.join('\n')} onChange={(e) => row(i, { phrases: e.target.value.split('\n') })} className={`${input} font-mono text-xs`} /></label>
          <label className={label}><span>What to suggest when it’s missed</span><input value={k.tip} maxLength={300} onChange={(e) => row(i, { tip: e.target.value })} className={input} /></label>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={k.side === 'either'} onChange={(e) => row(i, { side: e.target.checked ? 'either' : 'us' })} /> Counts if the customer says it</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!k.needsWhen} onChange={(e) => row(i, { needsWhen: e.target.checked })} /> Needs a day or time</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!k.ifObjection} onChange={(e) => row(i, { ifObjection: e.target.checked })} /> Only if they had doubts</label>
          </div>
        </fieldset>
      ))}
      <button disabled={edit.criteria.length >= 20} onClick={() => setEdit({ ...edit, criteria: [...edit.criteria, { id: crypto.randomUUID(), label: '', points: 10, side: 'us', phrases: [], tip: '' }] })} className={quiet}><Plus className="h-4 w-4" /> Something else to look for</button>
      {note}
      <div className="flex gap-2"><button onClick={async () => { if (await run(() => saveCard(me, edit), 'Saved. It’s used for calls from now on.')) setEdit(null); }} className={main}>Save</button><button onClick={() => { setEdit(null); setMsg(null); }} className={quiet}>Cancel</button></div>
    </div>
  );
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-slate-400">What calls are marked on. Changing one doesn’t change calls already marked.{!may && ' Managers can edit these.'}</p>
      <ul className="space-y-2">{all.cards.map((c) => { const starter = STARTER_CARDS.some((s) => s.id === c.id), changed = starter && !STARTER_CARDS.includes(c); return (
        <li key={c.id} className={`${card} flex flex-wrap items-center gap-3`}>
          <div className="min-w-0 flex-1 basis-56"><h3 className="break-words text-sm font-semibold">{c.name}</h3><p className="break-words text-xs text-slate-400">{c.criteria.map((k) => k.label).join(', ')}</p></div>
          {may && <button aria-label={`Edit ${c.name}`} onClick={() => { setMsg(null); setEdit({ id: c.id, name: c.name, criteria: c.criteria }); }} className={quiet}>Edit</button>}
          {may && (changed || !starter) && <button onClick={() => { if (window.confirm(changed ? 'Put this one back to how Biscuit CRM had it?' : 'Delete this scorecard?')) run(() => deleteCard(me, c.id), changed ? 'Put back.' : 'Deleted.'); }} className={quiet}>{changed ? 'Put it back' : 'Delete'}</button>}
        </li>
      ); })}</ul>
      {may && <button onClick={() => { setMsg(null); setEdit({ name: '', criteria: [] }); }} className={quiet}><Plus className="h-4 w-4" /> New scorecard</button>}
      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-bold">For every call</h3>
        <label className={label}><span>Competitors to notice, one on each line</span><textarea disabled={!may} rows={4} value={rules.names} onChange={(e) => setRules({ ...rules, names: e.target.value })} className={input} /></label>
        <label className={`${label} max-w-60`}><span>Delete what was said after (days)</span><input disabled={!may} type="number" min={1} max={730} value={rules.keep} onChange={(e) => setRules({ ...rules, keep: e.target.value })} className={input} /></label>
        <p className="text-xs text-slate-400">Keep it only as long as you need it. A shorter time also applies to calls already here. Scores go after a year. Recordings in your Google Drive or OneDrive aren’t deleted by this.</p>
        {may && <button onClick={() => run(() => saveRules(me, { keepDays: Number(rules.keep), competitors: rules.names.split('\n') }), 'Saved.')} className={main}>Save</button>}
      </div>
      {note}
    </div>
  );
}
