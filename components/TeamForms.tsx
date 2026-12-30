'use client';

// Forms for the team: fill one in, agree what's been sent, and see how your own
// are getting on. FormEditor makes them, from a board. Rules in
// packages/storage/src/teamForms.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, ChevronLeft, ClipboardList, Plus, Trash2, X } from 'lucide-react';
import type { ApprovalRequest } from '../packages/storage/src/approvals';
import { decideApproval } from '../packages/storage/src/approvals';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { asking, askOf, canAskOutside, canCount, formProblem, inTheWay, MAX_STEPS, Question, RANK_LABEL, readAnswers, sayWho, Step, TeamForm, Who } from '../packages/storage/src/teamForms';
import { deleteTeamForm, FormHere, FormsData, loadForms, formOn, saveTeamForm, sendForm, Standing, standing, takeBack } from '../packages/storage/src/teamFormStore';
import { runBoardRules } from '../packages/storage/src/boardRules';
import { canApprove, refTo } from '../packages/storage/src/workBoardStore';
import { Field, Ref, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';

import { inGroup, isLocked } from '../packages/storage/src/privateApps';
import { canOpenForms, OpenForm, sendOutside } from '../packages/storage/src/outsideFormStore';
import { ClashNote, Padlock } from './PrivateApps';
import { Photos } from './BoardPhotos';
import { cleanPics, picsIn } from '../packages/storage/src/boardPics';
import { dropPics } from '../packages/storage/src/boardPicStore';
import { isLinkType, LinkType } from '../packages/storage/src/boardLinks';
import { refToRow } from '../packages/storage/src/boardLinkStore';
import { BoardScope, scopeLabel } from '../packages/storage/src/whiteboard';
import { syncSoon } from '../packages/storage/src/sync/teamSync';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 focus:border-amber-400 focus:outline-hidden sm:text-sm';
const small = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const uk = (at: string) => at.slice(0, 10).split('-').reverse().join('/');
const names = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
const TONE: Record<Standing['state'], string> = { none: 'text-slate-400', waiting: 'text-amber-300', agreed: 'text-emerald-300', refused: 'text-rose-300', back: 'text-slate-400' };

export default function TeamForms({ me, onBoards }: { me: EmployeeProfile | null; onBoards: () => void }) {
  const [d, setD] = useState<FormsData | null>(null), [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null), [said, setSaid] = useState('');
  useEffect(() => { if (!me) return; const s = liveQuery(() => loadForms(me)).subscribe({ next: setD, error: () => setFailed(true) }); return () => s.unsubscribe(); }, [me]);
  if (!me) return <p className="text-sm text-slate-400">Forms need your name on the team list first. Add yourself under your profile, then come back.</p>;
  if (failed) return <p role="alert" className="text-sm text-rose-300">Forms couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading forms…</p>;
  const here = d.forms.find((f) => f.form.id === open);
  if (here) return <Fill key={here.form.id} me={me} h={here} people={d.people} onClose={(t) => { setOpen(null); setSaid(t ?? ''); }} />;
  const out = d.open.find((f) => f.key === open);
  if (out) return <Fill key={out.key} me={me} h={{ form: out.form, board: out.board, problem: null, lists: {} }} outside={out} people={d.people} onClose={(t) => { setOpen(null); setSaid(t ?? ''); }} />;
  return (
    <section aria-label="Forms" className="max-w-3xl space-y-5 text-slate-100">
      <div><h1 className="text-xl font-bold">Forms</h1><p className="text-xs text-slate-400">Checks, requests and reports for your team.</p></div>
      {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
      {d.waiting.length > 0 && <div className="space-y-2"><h2 className="text-sm font-bold">Waiting for you to agree</h2>{d.waiting.map((r) => <Agree key={r.id} r={r} me={me} />)}</div>}
      <div className="space-y-2">
        {d.forms.length > 0 && <h2 className="text-sm font-bold">Fill one in</h2>}
        <ul className="grid gap-2 sm:grid-cols-2">{d.forms.map(({ form, problem }) => <li key={form.id}><button disabled={!!problem} onClick={() => { setSaid(''); setOpen(form.id); }} className={`${card} flex h-full w-full items-start gap-3 text-left enabled:hover:border-amber-400 disabled:opacity-60`}><ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" /><span><span className="block text-sm font-bold">{form.name}{isLocked(form.scope) && <> <Padlock /></>}</span>{form.about && <span className="block text-xs text-slate-400">{form.about}</span>}{problem && <span className="block text-xs text-amber-300">Needs putting right on its board first.</span>}</span></button></li>)}</ul>
        {!d.forms.length && !d.open.length && <div className={`${card} space-y-3 text-sm`}><p>No forms yet. Make one from a board: open it, press <b>Forms</b>, and choose what to ask. Each one sent becomes an item there.</p><button onClick={onBoards} className={`${btn} bg-amber-500 text-slate-950`}>Go to Boards</button></div>}
      </div>
      {d.open.length > 0 && <div className="space-y-2">
        <h2 className="text-sm font-bold">Send in private</h2>
        <p className="text-xs text-slate-400">These go to a few people. Nobody else can read what you send.</p>
        <ul className="grid gap-2 sm:grid-cols-2">{d.open.map((f) => <li key={f.key}><button onClick={() => { setSaid(''); setOpen(f.key); }} className={`${card} flex h-full w-full items-start gap-3 text-left hover:border-amber-400`}><ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" /><span className="min-w-0"><span className="block break-words text-sm font-bold">{f.form.name} <Padlock /></span>{f.form.about && <span className="block break-words text-xs text-slate-400">{f.form.about}</span>}<span className="block break-words text-xs text-slate-400">Read by {names(f.readers)}</span></span></button></li>)}</ul>
      </div>}
      {d.uncollected.length > 0 && <p className="text-xs text-slate-400">Sent in private and not collected yet: {d.uncollected.length}, sent {[...new Set(d.uncollected.map(uk))].join(', ')}. It’s collected when someone who can read it next opens Biscuit CRM. Open Biscuit CRM here now and then until this has gone, in case it needs sending again.</p>}
      {d.sent.length > 0 && <div className={card}><h2 className="text-sm font-bold">What you’ve sent</h2><ul className="mt-1 divide-y divide-slate-800 text-sm">{d.sent.map((s) => <Sent key={s.item.id} s={s} me={me} />)}</ul></div>}
    </section>
  );
}

/** The forms for an app's boards, to fill in on its front page. Nothing if there aren't any. */
export function AppForms({ me, boards }: { me: EmployeeProfile; boards: string[] }) {
  const [d, setD] = useState<FormsData | null>(null), [open, setOpen] = useState<string | null>(null), [said, setSaid] = useState('');
  useEffect(() => { const s = liveQuery(() => loadForms(me)).subscribe({ next: setD, error: () => setD(null) }); return () => s.unsubscribe(); }, [me]);
  const mine = d?.forms.filter((f) => boards.includes(f.form.boardId) && !f.problem) ?? [], here = mine.find((f) => f.form.id === open);
  if (!d || !mine.length) return null;
  return (
    <div className={`${card} space-y-3`}>
      {here ? <Fill key={here.form.id} me={me} h={here} people={d.people} onClose={(t) => { setOpen(null); setSaid(t ?? ''); }} /> : <>
        <h3 className="text-sm font-bold">Fill in a form</h3>
        {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
        <div className="flex flex-wrap gap-2">{mine.map(({ form }) => <button key={form.id} onClick={() => { setSaid(''); setOpen(form.id); }} className={quiet}><ClipboardList className="h-3.5 w-3.5" /> {form.name}</button>)}</div>
      </>}
    </div>
  );
}

function Sent({ s, me }: { s: FormsData['sent'][number]; me: EmployeeProfile }) {
  const [error, setError] = useState('');
  return <li className="flex flex-wrap items-center justify-between gap-2 py-2.5"><span className="min-w-0"><span className="block break-words font-semibold">{s.item.name}</span><span className="text-xs text-slate-400">{s.form}, {uk(s.item.createdAt)}</span>{error && <span role="alert" className="block text-xs text-rose-300">{error}</span>}</span><span className="flex items-center gap-3 text-xs"><span className={TONE[s.standing.state]}>{s.standing.text || 'Sent'}</span>{s.standing.state === 'waiting' && <button className="underline" onClick={() => { if (confirm('Take this back? What you sent stays on the board.')) takeBack(me, s.item.id).catch((e) => setError(why(e))); }}>Take back</button>}</span></li>;
}

/** The photos that were sent, for whoever's agreeing: the words only say how many. */
function Sees({ r }: { r: ApprovalRequest }) {
  const [item, setItem] = useState<WorkItem | null>(null);
  useEffect(() => { const s = liveQuery(() => db.workItems.get(r.ref)).subscribe({ next: (i) => setItem(i ?? null), error: () => {} }); return () => s.unsubscribe(); }, [r.ref]);
  // Only what was asked on the form. The board may have photos of its own that aren't theirs to see.
  const sets = r.kind === 'form' ? (r.asked ?? []).map((f) => cleanPics(item?.values?.[f])).filter(Boolean) : [];
  return <>{sets.map((p, n) => <Photos key={n} value={p} name={sets.length > 1 ? `Photos sent, set ${n + 1}` : 'Photos sent'} />)}</>;
}

/** What someone sent, in words, with yes and no. */
export function Agree({ r, me, onDone }: { r: ApprovalRequest; me: EmployeeProfile; onDone?: () => void }) {
  const [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const decide = async (yes: boolean) => { setBusy(true); setError(''); try { await decideApproval(r.id, me, yes, note); runBoardRules(me).catch(() => {}); onDone?.(); } catch (e) { setError(why(e)); setBusy(false); } };
  return (
    <article aria-label={r.title} className={`${card} space-y-3`}>
      <div><h3 className="break-words text-sm font-bold">{r.title}{r.locked && <> <Padlock /></>}</h3><p className="text-xs text-slate-400">From {r.requestedBy}, {uk(r.createdAt)}. {r.reasons.join(' ')}</p></div>
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">{(Array.isArray(r.said) ? r.said : []).map((x, n) => <div key={n} className="min-w-0"><dt className="text-xs text-slate-400">{String(x?.q ?? '')}</dt><dd className="whitespace-pre-line break-words">{String(x?.a ?? '')}</dd></div>)}</dl>
      <Sees r={r} />
      <input aria-label="Note" className={input} maxLength={1000} placeholder="Note (needed to turn it down)" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} onClick={() => decide(true)} className={`${btn} bg-emerald-500 text-slate-950`}>Agree</button><button disabled={busy} onClick={() => decide(false)} className={`${btn} border border-slate-700 text-rose-300`}>Turn down</button></div>
    </article>
  );
}

/** On an item's panel: who's agreed it, and whether it's been changed since. */
export function ItemStanding({ item, me, people }: { item: WorkItem; me: EmployeeProfile; people: EmployeeProfile[] }) {
  const [rs, setRs] = useState<ApprovalRequest[]>([]);
  useEffect(() => { const s = liveQuery(() => db.approvals.where('ref').equals(item.id).toArray()).subscribe({ next: setRs, error: () => {} }); return () => s.unsubscribe(); }, [item.id]);
  const s = standing(item, rs, people), mine = rs.find((r) => r.kind === 'form' && r.status === 'pending' && r.approverIds.includes(me.id!) && !inTheWay(r, rs, me));
  if (s.state === 'none') return item.form ? <p className="text-xs text-slate-400">Sent on {item.form.name}.</p> : null;
  return <div className="space-y-2"><p className={`text-sm ${TONE[s.state]}`}>{s.text}</p>{s.changed && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-xs text-rose-200">The answers have been changed since this was {s.state === 'agreed' ? 'agreed' : 'sent'}. Check them against what was {s.state === 'agreed' ? 'agreed' : 'sent'}: {(rs.find((r) => r.kind === 'form')?.said ?? []).map((x) => `${x.q}: ${x.a}`).join('; ')}.</p>}{mine && <Agree r={mine} me={me} />}</div>;
}

// ------------------------------------------------------------- filling it in

function Fill({ me, h, outside, people, onClose }: { me: EmployeeProfile; h: FormHere; /** In a private app this person isn't in. */ outside?: OpenForm; people: EmployeeProfile[]; onClose: (said?: string) => void }) {
  const [id] = useState(newRecordId);
  const [title, setTitle] = useState(''), [a, setA] = useState<Record<string, unknown>>({}), [tried, setTried] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const { form, board } = h, shown = asking(form, board, a), bad = new Map(readAnswers(form, board, a).problems.map((p) => [p.field, p.why]));
  const wantsCustomers = board.fields.some((f) => f.type === 'customer' && form.questions.some((q) => q.field === f.id));
  useEffect(() => { if (wantsCustomers) db.contacts.toArray().then((l) => setContacts(l.filter((c) => !c.isDeleted).sort((x, y) => (x.company || x.name).localeCompare(y.company || y.name)))); }, [wantsCustomers]);
  const put = (f: string, v: unknown) => { setError(''); setA((x) => ({ ...x, [f]: v })); };
  const leave = () => { if (!(title || Object.keys(a).length) || confirm('Leave without sending? What you’ve filled in will be lost.')) { dropPics(picsIn(a)).catch(() => {}); onClose(); } };
  const send = async () => {
    setTried(true); setError('');
    if (bad.size || (form.title && !title.trim())) return setError('Some answers still need looking at.');
    setBusy(true);
    if (outside) { try { await sendOutside(outside.key, title, a); syncSoon(0); onClose('Sent, and locked. You can’t open it again from here, so if you need a record, keep your own.'); } catch (e) { setError(why(e)); setBusy(false); } return; }
    try { await sendForm(me, { id, formId: form.id, title, answers: a }); runBoardRules(me).catch(() => {}); onClose(form.steps.length ? 'Sent. You can see who’s agreed it below.' : 'Sent. Thank you.'); } catch (e) { setError(why(e)); setBusy(false); }
  };
  const ask = (text: string, need?: boolean) => <>{text}{need && <span className="text-slate-400"> (needed)</span>}</>;
  return (
    <form aria-label={form.name} noValidate onSubmit={(e) => { e.preventDefault(); send(); }} className="max-w-xl space-y-5 text-slate-100">
      <button type="button" onClick={leave} className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> All forms</button>
      <div><h1 className="text-xl font-bold">{form.name}</h1>{form.about && <p className="text-sm text-slate-400">{form.about}</p>}</div>
      {outside && <WhoGets f={outside} />}
      {form.title && <label className="block space-y-1.5 text-sm font-semibold">{ask(form.title, true)}<input className={input} maxLength={200} value={title} onChange={(e) => { setError(''); setTitle(e.target.value); }} />{tried && !title.trim() && <span className="block text-xs font-normal text-rose-300">This one’s needed.</span>}</label>}
      {shown.map(({ q, f }) => <Answer key={f.id} f={f} text={ask(askOf(q, f), q.must)} name={askOf(q, f)} help={q.help} v={a[f.id]} put={(v) => put(f.id, v)} people={people} contacts={contacts} list={h.lists[f.id]} bad={tried ? bad.get(f.id) : undefined} onError={setError} />)}
      {form.steps.length > 0 && <p className="text-xs text-slate-400">Goes to {form.steps.map((s) => sayWho(s.who).replace(/^(Their|A) /, (x) => (x === 'Their ' ? 'your ' : 'a '))).join(', then ')} to agree{form.steps.some((s) => s.over) ? ', depending on your answers' : ''}.</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} !px-6 !py-3 !text-sm bg-emerald-500 text-slate-950`}>Send</button><button type="button" onClick={leave} className={quiet}>Cancel</button></div>
    </form>
  );
}

/** What someone needs to know before they write anything. */
function WhoGets({ f }: { f: OpenForm }) {
  return (
    <section aria-label="Who can read this" className="space-y-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs text-slate-300">
      <p><b className="text-emerald-200">Only {names(f.readers)} can read what you send.</b> They’ll see it’s from you. {f.by} made this form.</p>
      <p>It’s locked before it leaves this computer. Someone who looks in your team’s shared folder could tell that you’ve sent something, and when, but not what it says or who it’s for. They might guess.</p>
      {!f.sure && <p className="text-amber-200">Your shared folder can’t prove who anyone is. If it matters, ask {f.by} in person whether they made this form.</p>}
    </section>
  );
}

function Answer({ f, text, name, help, v, put, people, contacts, list, bad, onError }: { f: Field; text: React.ReactNode; name: string; help?: string; v: unknown; put: (v: unknown) => void; people: EmployeeProfile[]; contacts: Contact[]; list?: Ref[]; bad?: string; onError: (t: string) => void }) {
  const under = <>{help && <span className="block text-xs font-normal text-slate-400">{help}</span>}</>, wrong = bad && <span role="alert" className="block text-xs font-normal text-rose-300">{bad}</span>;
  const options = f.options?.filter((o) => !o.manager) ?? [];
  // Stock gets the ID every computer shares when it's picked, so the list may know it by another for a moment.
  const [picked, setPicked] = useState('');
  if (f.type === 'tick') return <div className="space-y-1"><label className="flex items-start gap-3 text-sm font-semibold"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500" checked={v === true} onChange={(e) => put(e.target.checked || undefined)} /><span>{text}{under}</span></label>{wrong}</div>;
  if (f.type === 'status' && options.length <= 5) return <fieldset className="space-y-1.5"><legend className="text-sm font-semibold">{text}{under}</legend><div className="flex flex-wrap gap-2">{options.map((o) => <label key={o.id} className={`cursor-pointer rounded-lg border px-4 py-2.5 text-sm font-semibold focus-within:ring-2 focus-within:ring-amber-400 ${v === o.id ? 'border-amber-400 bg-amber-500/20 text-amber-100' : 'border-slate-700 text-slate-300'}`}><input type="radio" className="sr-only" name={f.id} checked={v === o.id} onChange={() => put(o.id)} />{o.label}</label>)}</div>{wrong}</fieldset>;
  if (f.type === 'photo') return <div className="space-y-1.5 text-sm font-semibold"><span className="block">{text}{under}</span><Photos value={v} name={name} save={(x) => { const kept = new Set(x?.map((p) => p.id)); dropPics((cleanPics(v) ?? []).filter((p) => !kept.has(p.id))).catch(() => {}); put(x); return true; }} />{wrong}</div>;
  const ref = v as Ref | undefined;
  const pick = (kind: 'person' | 'customer', id: string) => (id ? refTo(kind, Number(id)).then(put, (e) => onError(why(e))) : put(undefined));
  const rows: any[] = f.type === 'person' ? people : contacts, chosen = rows.find((r) => r.syncId === ref?.id || (Array.isArray(r.syncAliases) && r.syncAliases.includes(ref?.id)));
  const box = f.type === 'status' ? <select className={input} value={String(v ?? '')} onChange={(e) => put(e.target.value || undefined)}><option value="">Choose…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
    : f.type === 'person' || f.type === 'customer' ? <select className={input} value={chosen ? String(chosen.id) : ''} onChange={(e) => pick(f.type as 'person', e.target.value)}><option value="">Choose…</option>{rows.map((r) => <option key={r.id} value={String(r.id)}>{f.type === 'customer' ? r.company || r.name : r.name}</option>)}</select>
    : isLinkType(f.type) ? <select className={input} value={ref ? list?.find((x) => x.id === ref.id || x.id === picked)?.id ?? '' : ''} onChange={(e) => { const x = list?.find((y) => y.id === e.target.value); setPicked(e.target.value); if (!x) put(undefined); else refToRow(f.type as LinkType, { key: x.id, also: [], id: x.id.replace('local:', ''), name: x.name, label: x.name }).then(put, (err) => onError(why(err))); }}><option value="">Choose…</option>{list?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    : f.type === 'item' ? <select className={input} value={ref?.id ?? ''} onChange={(e) => put(list?.find((x) => x.id === e.target.value))}><option value="">Choose…</option>{list?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    : f.type === 'notes' ? <textarea rows={4} maxLength={5000} className={input} value={String(v ?? '')} onChange={(e) => put(e.target.value)} />
    : <input className={input} type={f.type === 'date' ? 'date' : 'text'} inputMode={canCount(f) || f.type === 'percent' ? 'decimal' : f.type === 'link' ? 'url' : undefined} maxLength={f.type === 'link' ? 500 : 200} value={String(v ?? '')} onChange={(e) => put(e.target.value)} />;
  return <label className="block space-y-1.5 text-sm font-semibold"><span>{text}{f.type === 'money' ? ` (${homeUnit()})` : ''}{under}</span>{React.cloneElement(box as React.ReactElement<any>, { 'aria-label': name })}{wrong}</label>;
}

// ---------------------------------------------------------------- making one

/** The forms for one board, and making or changing them. */
export function BoardForms({ me, board, people, scopes }: { me: EmployeeProfile; board: WorkBoard; people: EmployeeProfile[]; scopes: BoardScope[] }) {
  const [forms, setForms] = useState<TeamForm[]>([]), [edit, setEdit] = useState<TeamForm | null>(null), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => db.teamForms.where('boardId').equals(board.id).toArray()).subscribe({ next: (l) => setForms(l.filter((f) => formOn(f, board))), error: () => {} }); return () => s.unsubscribe(); }, [board.id, board.scope]); // eslint-disable-line react-hooks/exhaustive-deps
  if (board.scope.startsWith('personal:')) return <p className={`${card} text-sm text-slate-300`}>This board is only yours. Share it first, under Columns, and then you can make a form for it.</p>;
  if (edit) return <FormEditor me={me} board={board} people={people} scopes={scopes} start={edit} onClose={() => setEdit(null)} />;
  const fresh = (): TeamForm => ({ id: newRecordId(), boardId: board.id, name: '', scope: board.scope, questions: [], steps: [], updatedAt: '', updatedBy: '' });
  return (
    <section aria-label="Forms for this board" className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-bold">Forms</h3><p className="text-xs text-slate-400">{isLocked(board.scope) ? 'A quick way to add to this board. This app is private, so only its group can fill them in, unless you let other people send one.' : 'A quick way for people to add to this board, even if they can’t open it. They fill them in under Forms, which works well on a phone.'}</p></div><button onClick={() => setEdit(fresh())} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> New form</button></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <ul className="divide-y divide-slate-800 text-sm">{forms.map((f) => { const bad = formProblem(f, board); return <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><b>{f.name}</b>{isLocked(board.scope) && <ClashNote id={f.id} />}<span className="block text-xs text-slate-400">{f.questions.length} {f.questions.length === 1 ? 'question' : 'questions'}, {f.open ? 'and people outside can send it, ' : ''}for {scopeLabel(f.scope, people)}{f.steps.length ? `. Agreed by ${f.steps.map((s) => sayWho(s.who).toLowerCase()).join(', then ')}` : ''}</span>{bad && <span className="block text-xs text-amber-300">{bad}</span>}</span><span className="flex gap-2"><button onClick={() => setEdit(f)} className={quiet}>Change</button><button aria-label={`Delete ${f.name}`} onClick={() => { if (confirm(`Delete “${f.name}”? What’s been sent stays on the board.`)) deleteTeamForm(me, f.id).catch((e) => setError(why(e))); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button></span></li>; })}</ul>
    </section>
  );
}

function FormEditor({ me, board, people: everyone, scopes, start, onClose }: { me: EmployeeProfile; board: WorkBoard; people: EmployeeProfile[]; scopes: BoardScope[]; start: TeamForm; onClose: () => void }) {
  const [f, setF] = useState(start), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const people = isLocked(board.scope) ? everyone.filter((p) => inGroup(board.scope, p)) : everyone;
  const set = (p: Partial<TeamForm>) => setF((x) => ({ ...x, ...p })), field = (id: string) => board.fields.find((x) => x.id === id);
  const setQ = (id: string, p: Partial<Question>) => set({ questions: f.questions.map((q) => (q.field === id ? { ...q, ...p } : q)) }), setS = (id: string, p: Partial<Step>) => set({ steps: f.steps.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  const move = (n: number, by: number) => { const l = [...f.questions]; [l[n], l[n + by]] = [l[n + by], l[n]]; set({ questions: l }); };
  const asked = f.questions.filter((q) => field(q.field)), spare = board.fields.filter((x) => !f.questions.some((q) => q.field === x.id) && x.id !== f.outcome?.field), numbers = asked.map((q) => field(q.field)!).filter(canCount), choices = board.fields.filter((x) => x.type === 'status' && (x.options?.length ?? 0) > 1 && !f.questions.some((q) => q.field === x.id));
  const save = async () => { setBusy(true); try { await saveTeamForm(me, f); onClose(); } catch (e) { setError(why(e)); setBusy(false); } };
  const person = async (id: string, who: string) => { try { setS(id, { who: { kind: 'person', person: await refTo('person', Number(who)) } }); } catch (e) { setError(why(e)); } };
  const pid = (w: Who) => (w.kind === 'person' ? people.find((p: any) => p.syncId === w.person.id || (Array.isArray(p.syncAliases) && p.syncAliases.includes(w.person.id)))?.id : undefined);
  const guess = (x: Field) => { const o = x.options!, by = (r: RegExp) => o.find((y) => r.test(y.label)); const yes = by(/^(approved|agreed|yes|accepted)/i) ?? o[1]; return { field: x.id, yes: yes.id, no: (by(/^(declin|reject|refus|no\b|turned|not )/i) ?? o.find((y) => y.id !== yes.id)!).id }; };
  return (
    <form aria-label="Form" onSubmit={(e) => { e.preventDefault(); save(); }} className={`${card} space-y-4`}>
      <h3 className="text-sm font-bold">{start.name ? `Change ${start.name}` : 'New form'}</h3>
      <div className="grid gap-3 text-xs text-slate-300 sm:grid-cols-2">
        <label className="space-y-1">Name<input className={small} maxLength={80} placeholder="Daily van check" value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="space-y-1">Who can fill it in<select className={small} value={f.scope} onChange={(e) => set({ scope: e.target.value })}>{(isLocked(board.scope) ? [board.scope] : [...new Set([f.scope, ...scopes.filter((s) => !s.startsWith('personal:'))])]).map((s) => <option key={s} value={s}>{scopeLabel(s, people)}</option>)}</select></label>
        <label className="space-y-1">What it’s for (optional)<input className={small} maxLength={300} value={f.about ?? ''} onChange={(e) => set({ about: e.target.value })} /></label>
        <label className="space-y-1">Ask for a title (optional)<input className={small} maxLength={100} placeholder="What do you need? Empty uses their name and the day" value={f.title ?? ''} onChange={(e) => set({ title: e.target.value })} /></label>
      </div>
      {(canOpenForms(board.scope, me) || f.open) && <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
        <label className="flex min-h-6 items-center gap-2 font-bold"><input type="checkbox" className="h-4 w-4" disabled={!canOpenForms(board.scope, me)} checked={!!f.open} onChange={(e) => set({ open: e.target.checked || (start.open === undefined ? undefined : false) })} /> Let people outside the group send this</label>
        <p className="text-slate-400">They can send it, but can’t read anything, including what they’ve sent. Good for “Report a concern”.</p>
        {f.open && <p className="text-amber-200">Everyone in the business will see the form’s name, what it’s for, its questions and who’s in the group. Read them through before you save.{asked.some((q) => !canAskOutside(field(q.field)!)) ? ` People outside won’t be asked: ${asked.filter((q) => !canAskOutside(field(q.field)!)).map((q) => askOf(q, field(q.field)!)).join(', ')}.` : ''}</p>}
      </div>}
      <div className="space-y-2">
        <h4 className="text-xs font-bold">Questions</h4>
        <ol className="space-y-2">{asked.map((q, n) => { const x = field(q.field)!, before = asked.slice(0, n).map((y) => field(y.field)!).filter((y) => y.type === 'tick' || (y.type === 'status' && y.options?.length)), on = q.when && field(q.when.field), at = `Question ${n + 1}`; return (
          <li key={q.field} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2"><input aria-label={at} maxLength={200} className={`${small} !w-auto min-w-40 flex-1`} placeholder={x.name} value={q.ask ?? ''} onChange={(e) => setQ(q.field, { ask: e.target.value || undefined })} /><span className="text-slate-500">goes in {x.name}</span><button type="button" aria-label={`Move ${at} up`} disabled={!n} onClick={() => move(f.questions.indexOf(q), f.questions.indexOf(asked[n - 1]) - f.questions.indexOf(q))} className="p-1 text-slate-400 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button><button type="button" aria-label={`Move ${at} down`} disabled={n === asked.length - 1} onClick={() => move(f.questions.indexOf(q), f.questions.indexOf(asked[n + 1]) - f.questions.indexOf(q))} className="p-1 text-slate-400 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button><button type="button" aria-label={`Remove ${at}`} onClick={() => set({ questions: f.questions.filter((y) => y !== q) })} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button></div>
            <input aria-label={`${at}: help`} maxLength={300} className={small} placeholder="Help, shown underneath (optional)" value={q.help ?? ''} onChange={(e) => setQ(q.field, { help: e.target.value || undefined })} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><label className="flex items-center gap-1.5"><input type="checkbox" checked={!!q.must} onChange={(e) => setQ(q.field, { must: e.target.checked || undefined })} /> {x.type === 'tick' ? 'Has to be ticked' : 'They must answer'}</label>
              {before.length > 0 && <label className="flex flex-wrap items-center gap-1.5">Ask <select aria-label={`${at}: when to ask`} className={`${small} !w-auto`} value={q.when?.field ?? ''} onChange={(e) => { const y = field(e.target.value); setQ(q.field, { when: y ? { field: y.id, is: y.type === 'tick' ? 'yes' : y.options![0].id } : undefined }); }}><option value="">always</option>{before.map((y) => <option key={y.id} value={y.id}>if “{y.name}” is</option>)}</select>{on && <select aria-label={`${at}: which answer`} className={`${small} !w-auto`} value={q.when!.is} onChange={(e) => setQ(q.field, { when: { field: on.id, is: e.target.value } })}>{on.type === 'tick' ? <><option value="yes">ticked</option><option value="no">not ticked</option></> : on.options?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</label>}
            </div>
            {isLinkType(x.type) && <p className="text-slate-500">They choose from your {x.type === 'stock' ? 'stock' : `${x.type}s`}, by name, even if they don’t have that screen.</p>}
            {x.type === 'item' && <p className="text-slate-500">They choose from the names on the board it points at, even if they can’t open it.</p>}
            {x.options?.some((o) => o.manager) && <p className="text-slate-500">Choices only a manager can make aren’t offered.</p>}
          </li>); })}</ol>
        {spare.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">Add: {spare.map((x) => <button key={x.id} type="button" onClick={() => set({ questions: [...f.questions, { field: x.id }] })} className={`${quiet} !px-2.5 !py-1.5`}>{x.name}</button>)}</div>}
      </div>
      <div className="space-y-2 border-t border-slate-800 pt-3 text-xs">
        <h4 className="font-bold">Who has to agree it (optional)</h4>
        <p className="text-slate-400">One after another, each a different person, and never whoever sent it.{isLocked(board.scope) ? ' Only people in the group can be asked.' : ''}</p>
        {f.steps.map((s, n) => <div key={s.id} className="flex flex-wrap items-center gap-2"><span className="w-4 text-slate-500">{n + 1}.</span>
          <select aria-label={`Step ${n + 1}: who`} className={`${small} !w-auto`} value={s.who.kind === 'rank' ? `rank${s.who.rank}` : s.who.kind} onChange={(e) => { const k = e.target.value; if (k === 'manager') setS(s.id, { who: { kind: 'manager' } }); else if (k.startsWith('rank')) setS(s.id, { who: { kind: 'rank', rank: Number(k.slice(4)) as 1 } }); else if (people[0]) person(s.id, String(people[0].id)); }}><option value="manager">Their manager</option>{([1, 2, 3] as const).map((r) => <option key={r} value={`rank${r}`}>{RANK_LABEL[r]}</option>)}<option value="person">Someone in particular</option></select>
          {s.who.kind === 'person' && <select aria-label={`Step ${n + 1}: person`} className={`${small} !w-auto`} value={String(pid(s.who) ?? '')} onChange={(e) => person(s.id, e.target.value)}>{pid(s.who) == null && <option value="">{s.who.person.name} (left)</option>}{people.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}</select>}
          {numbers.length > 0 && <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!s.over} onChange={(e) => setS(s.id, { over: e.target.checked ? { field: numbers[0].id, amount: 500 } : undefined })} /> only if</label>}
          {s.over && <><select aria-label={`Step ${n + 1}: which number`} className={`${small} !w-auto`} value={s.over.field} onChange={(e) => setS(s.id, { over: { ...s.over!, field: e.target.value } })}>{!numbers.some((x) => x.id === s.over!.field) && <option value={s.over.field}>Choose…</option>}{numbers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> is over <input aria-label={`Step ${n + 1}: how much`} type="number" step="any" className={`${small} !w-24`} value={Number.isFinite(s.over.amount) ? s.over.amount : ''} onChange={(e) => setS(s.id, { over: { ...s.over!, amount: e.target.value === '' ? NaN : Number(e.target.value) } })} /></>}
          <button type="button" aria-label={`Remove step ${n + 1}`} onClick={() => { const steps = f.steps.filter((x) => x.id !== s.id); set({ steps, ...(steps.length ? {} : { outcome: undefined }) }); }} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button></div>)}
        {f.steps.length < MAX_STEPS && <button type="button" onClick={() => set({ steps: [...f.steps, { id: newRecordId(), who: f.steps.length ? { kind: 'rank', rank: 3 } : { kind: 'manager' } }], ...(!f.outcome && !f.steps.length && choices[0] ? { outcome: guess(choices[0]) } : {}) })} className={quiet}><Plus className="h-3.5 w-3.5" /> {f.steps.length ? 'Then someone else' : 'Add someone'}</button>}
        {f.steps.length > 0 && <div className="flex flex-wrap items-center gap-2">Afterwards, set <select aria-label="What to set afterwards" className={`${small} !w-auto`} value={f.outcome?.field ?? ''} onChange={(e) => { const x = field(e.target.value); set({ outcome: x ? guess(x) : undefined }); }}><option value="">nothing on the board</option>{[...choices, ...(f.outcome && !choices.some((c) => c.id === f.outcome!.field) && field(f.outcome.field) ? [field(f.outcome.field)!] : [])].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {f.outcome && field(f.outcome.field) && (['yes', 'no'] as const).map((k) => <label key={k} className="flex items-center gap-1.5">{k === 'yes' ? 'to' : 'if agreed, or'} <select aria-label={k === 'yes' ? 'If agreed' : 'If turned down'} className={`${small} !w-auto`} value={f.outcome![k]} onChange={(e) => set({ outcome: { ...f.outcome!, [k]: e.target.value } })}>{field(f.outcome!.field)!.options!.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>{k === 'no' && 'if turned down'}</label>)}</div>}
        {f.steps.length > 0 && !canApprove(me) && <p className="text-slate-500">If the choice needs a manager, a manager has to save this form.</p>}
      </div>
      {(error || (f.name && formProblem(f, board))) && <p role="alert" className="text-sm text-rose-300">{error || formProblem(f, board)}</p>}
      <div className="flex gap-2"><button disabled={busy || !!formProblem(f, board)} className={`${btn} bg-emerald-500 text-slate-950`}>Save form</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}
