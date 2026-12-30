'use client';

// Apps people make out of their boards (ownApps.ts): an app's own page with a
// tab for each board, and the form for making or changing one. The boards
// themselves are drawn by WorkBoards.tsx.

import React, { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookOpen, Boxes, CalendarDays, ChevronLeft, CircleCheck, ClipboardList, CodeXml, Download, Eye, EyeOff, Hammer, Handshake, House, KeyRound, Laptop, Leaf, Lock, Plus, Settings2, ShieldCheck, Star, Trash2, Truck, Users, Utensils, Wrench, X } from 'lucide-react';
import { EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { sumFields } from '../packages/storage/src/dashboards';
import { canChangeApp, hideApp, removeApp, saveApp, saveAppFile, saveFront } from '../packages/storage/src/ownAppStore';
import { APP_ICONS, AppIcon, appOf, Counting, COUNTING, FrontTile, justMe, MAX_APP_BOARDS, MAX_FRONT, showTile, WorkApp } from '../packages/storage/src/ownApps';
import { scopeLabel } from '../packages/storage/src/whiteboard';
import { deadlineField, statusFields, TEMPLATES, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { canApprove } from '../packages/storage/src/workBoardStore';
import { downloadText } from '../lib/downloadText';
import { ChartPicker, Show } from './Dashboards';
import { isLocked, ownGroups } from '../packages/storage/src/privateApps';
import { ClashNote, Padlock, WhoReads } from './PrivateApps';
import { AppForms } from './TeamForms';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Loaded = { board: WorkBoard; items: WorkItem[] };

const ICON: Record<AppIcon, [typeof Boxes, string]> = {
  boxes: [Boxes, 'Boxes'], truck: [Truck, 'Lorry'], house: [House, 'House'], hammer: [Hammer, 'Hammer'], wrench: [Wrench, 'Spanner'], people: [Users, 'People'], calendar: [CalendarDays, 'Calendar'], code: [CodeXml, 'Code'], key: [KeyRound, 'Key'],
  shield: [ShieldCheck, 'Shield'], tick: [CircleCheck, 'Tick'], clipboard: [ClipboardList, 'Clipboard'], handshake: [Handshake, 'Handshake'], star: [Star, 'Star'], laptop: [Laptop, 'Laptop'], leaf: [Leaf, 'Leaf'], food: [Utensils, 'Knife and fork'], book: [BookOpen, 'Book'],
};
export function AppPic({ icon, className = 'h-4 w-4' }: { icon: AppIcon; className?: string }) { const I = ICON[icon][0]; return <I aria-hidden="true" className={className} />; }

export function IconPicker({ value, onChange }: { value: AppIcon; onChange: (i: AppIcon) => void }) {
  return (
    <fieldset><legend className="mb-1 text-xs text-slate-300">Picture</legend>
      <div className="flex flex-wrap gap-1.5">{APP_ICONS.map((i) => <button key={i} type="button" aria-label={ICON[i][1]} title={ICON[i][1]} aria-pressed={i === value} onClick={() => onChange(i)} className={`rounded-lg border p-2 ${i === value ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'}`}><AppPic icon={i} /></button>)}</div>
    </fieldset>
  );
}

// ---------------------------------------------------------------- one app

/** An app's page: its front page, or whichever of its boards is open (`children`). */
export function AppPage({ me, app, boards, people, hidden, open, said, onOpen, onBack, onChange, onCopy, children }: { me: EmployeeProfile; app: WorkApp; boards: Loaded[]; people: EmployeeProfile[]; /** Not in this person's menu. */ hidden: boolean; open: string | null; said?: React.ReactNode; onOpen: (boardId: string | null) => void; onBack: () => void; onChange: () => void; /** Makes a private copy. */ onCopy: () => void; children?: React.ReactNode }) {
  const [error, setError] = useState(''), [file, setFile] = useState<string[] | null>(null);
  const mine = app.boards.flatMap((id) => boards.find((b) => b.board.id === id) ?? []), can = canChangeApp(app, me);
  const act = async (f: () => Promise<unknown>) => { setError(''); try { await f(); return true; } catch (e) { setError(why(e)); return false; } };
  const remove = async () => { if (confirm(`Remove “${app.name}”${justMe(app) ? '' : isLocked(app.scope) ? ', for everyone in the group' : ', for everyone'}? Its boards, and everything on them, stay under Apps and boards.`) && await act(() => removeApp(me, app.id))) onBack(); };
  const save = () => act(async () => { setFile(null); const f = await saveAppFile(me, app.id); downloadText(f.text, f.name); setFile(f.left); });
  const tab = (on: boolean) => `${btn} ${on ? 'bg-slate-200 text-slate-950' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'}`;
  return (
    <section aria-label={app.name} className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <button onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> Apps and boards</button>
          <h2 className="flex items-center gap-2 text-lg font-bold"><span className="text-amber-300"><AppPic icon={app.icon} className="h-5 w-5" /></span> <span className="min-w-0 break-words">{app.name}</span>{isLocked(app.scope) && <Padlock />}</h2>
          <p className="text-xs text-slate-400">{app.about ? `${app.about} ` : ''}{scopeLabel(app.scope, people)}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => act(() => hideApp(app.id, !hidden))} className={quiet}>{hidden ? <><Eye className="h-3.5 w-3.5" /> Show in my menu</> : <><EyeOff className="h-3.5 w-3.5" /> Hide from my menu</>}</button>
          {can && <button onClick={onChange} className={quiet}><Settings2 className="h-3.5 w-3.5" /> Change app</button>}
          {can && mine.length > 0 && <button onClick={save} className={quiet}><Download className="h-3.5 w-3.5" /> Save as a file</button>}
          {can && mine.length > 0 && !isLocked(app.scope) && <button onClick={onCopy} className={quiet}><Lock className="h-3.5 w-3.5" /> Private copy</button>}
          {can && <button aria-label="Remove app" onClick={remove} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      </div>
      {said}
      {file && <div role="status" className={`${card} space-y-1 text-xs text-slate-300`}><p><b>Saved as a file.</b> It holds the design: boards, columns, forms, automations and the front page. Nothing that’s on the boards is in it. Someone else can open it under Apps and boards, with New app. Read the names and questions before you send it, because those go as they are.</p>{file.length > 0 && <><p className="font-bold text-amber-200">Left out</p><ul className="list-disc pl-5">{file.map((l) => <li key={l}>{l}</li>)}</ul></>}</div>}
      {isLocked(app.scope) && <ClashNote id={app.id} />}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <nav aria-label={`${app.name}: pages`} className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        <button aria-current={!open ? 'page' : undefined} onClick={() => onOpen(null)} className={tab(!open)}>Front page</button>
        {mine.map(({ board }) => <button key={board.id} aria-current={open === board.id ? 'page' : undefined} onClick={() => onOpen(board.id)} className={tab(open === board.id)}>{board.name}</button>)}
      </nav>
      {open ? children : !mine.length ? <div className={`${card} space-y-3 text-sm`}><p>There’s nothing in this app yet.</p>{can && <button onClick={onChange} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> Add a board</button>}</div>
        : <><Front app={app} boards={mine} can={can} save={(front) => act(() => saveFront(me, app.id, front))} onOpen={onOpen} /><AppForms me={me} boards={app.boards} /></>}
    </section>
  );
}

function Front({ app, boards, can, save, onOpen }: { app: WorkApp; boards: Loaded[]; can: boolean; save: (f: FrontTile[]) => Promise<boolean>; onOpen: (boardId: string) => void }) {
  const [editing, setEditing] = useState(false);
  const today = new Date().toLocaleDateString('sv-SE'), tiles = app.front;
  const move = (n: number, by: number) => { const next = [...tiles]; const [t] = next.splice(n, 1); next.splice(n + by, 0, t); save(next); };
  // Something about a board this person can't open isn't theirs to wonder about. Whoever can change the page is told.
  const drawn = tiles.map((t, n) => ({ t, n, made: showTile(t, boards, today) })).filter((x) => x.made || (can && editing));
  return (
    <div className="space-y-3">
      {can && <div className="flex justify-end"><button aria-pressed={editing} onClick={() => setEditing(!editing)} className={editing ? `${btn} bg-emerald-500 text-slate-950` : quiet}><Settings2 className="h-3.5 w-3.5" /> {editing ? 'Done' : 'Change front page'}</button></div>}
      {editing && <div className={`${card} space-y-4`}>{tiles.length >= MAX_FRONT ? <p className="text-xs text-slate-400">The front page is full. Remove something to make room.</p> : <><FigurePicker boards={boards} onAdd={(figure) => save([...tiles, { id: newRecordId(), figure }])} /><ChartPicker title="Or add a chart" boards={boards} onAdd={(chart) => save([...tiles, { id: newRecordId(), chart }])} /></>}</div>}
      {!drawn.length && <p className={`${card} text-sm text-slate-400`}>Nothing on the front page yet. {can ? 'Press Change front page to add figures and charts.' : 'Choose a board above.'}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {drawn.map(({ t, n, made }) => {
          const title = made?.title ?? 'Can’t be shown', on = (t.figure ?? t.chart)?.boardId;
          return (
            <article key={t.id} aria-label={title} className={`min-w-0 space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 ${made?.shown.kind === 'figure' ? '' : 'sm:col-span-2'}`}>
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 break-words text-xs font-semibold text-slate-300">{made && !editing ? <button onClick={() => onOpen(on!)} className="text-left hover:text-white hover:underline">{title}</button> : title}</h3>
                {editing && <span className="flex shrink-0 gap-1">
                  <button aria-label={`Move ${title} back`} disabled={!n} onClick={() => move(n, -1)} className="rounded p-1.5 text-slate-400 hover:text-white disabled:opacity-30"><ArrowLeft className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Move ${title} on`} disabled={n === tiles.length - 1} onClick={() => move(n, 1)} className="rounded p-1.5 text-slate-400 hover:text-white disabled:opacity-30"><ArrowRight className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Remove ${title}`} onClick={() => save(tiles.filter((x) => x.id !== t.id))} className="rounded p-1.5 text-slate-400 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
                </span>}
              </div>
              {made ? <Show s={made.shown} /> : <p className="text-xs text-slate-400">{t.figure || t.chart ? 'The board or a column this used has gone, or isn’t shared with you.' : 'This was added by a newer version of Biscuit CRM.'}</p>}
            </article>
          );
        })}
      </div>
    </div>
  );
}

function FigurePicker({ boards, onAdd }: { boards: Loaded[]; onAdd: (f: NonNullable<FrontTile['figure']>) => void }) {
  const [id, setId] = useState(''), [what, setWhat] = useState<Counting>('open'), [sum, setSum] = useState('');
  const board = boards.find((b) => b.board.id === id)?.board;
  const kinds = (Object.keys(COUNTING) as Counting[]).filter((k) => !board || k === 'all' || (k === 'late' ? !!deadlineField(board) : statusFields(board).some((f) => f.options?.some((o) => o.done))));
  const now = kinds.includes(what) ? what : 'all';
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold">Add a figure</h3>
      <div className="grid items-end gap-3 sm:grid-cols-4">
        <label className={label}>Figure from<select className={input} value={id} onChange={(e) => { setId(e.target.value); setSum(''); }}><option value="">Choose…</option>{boards.map((b) => <option key={b.board.id} value={b.board.id}>{b.board.name}</option>)}</select></label>
        {board && <>
          <label className={label}>Which items<select className={input} value={now} onChange={(e) => setWhat(e.target.value as Counting)}>{kinds.map((k) => <option key={k} value={k}>{COUNTING[k]}</option>)}</select></label>
          <label className={label}>Figure showing<select className={input} value={sum} onChange={(e) => setSum(e.target.value)}><option value="">How many items</option>{sumFields(board).map((f) => <option key={f.id} value={f.id}>Total {f.name.toLowerCase()}</option>)}</select></label>
          <button onClick={() => { onAdd({ boardId: id, what: now, ...(sum ? { sum } : {}) }); setId(''); setSum(''); }} className={`${btn} bg-amber-500 text-slate-950`}>Add figure</button>
        </>}
      </div>
    </div>
  );
}

// ------------------------------------------------------- making or changing one

type Row = { key: string; id?: string; name: string; template?: string };

export function AppEditor({ me, app, start, apps, taken, boards, people, scopes, onClose }: { me: EmployeeProfile; app?: WorkApp; /** Boards to begin with. */ start?: { name: string; boards: string[]; scope: string }; apps: WorkApp[]; /** Boards in any app for the team. */ taken: string[]; boards: Loaded[]; people: EmployeeProfile[]; scopes: string[]; onClose: (id?: string) => void }) {
  const [name, setName] = useState(app?.name ?? start?.name ?? ''), [about, setAbout] = useState(app?.about ?? ''), [icon, setIcon] = useState<AppIcon>(app?.icon ?? 'boxes');
  const groups = app && isLocked(app.scope) ? [app.scope] : [...new Set([...(app ? [app.scope] : []), ...appScopes(me, scopes).filter((s) => !app || (!isLocked(s) && (justMe(app) || !s.startsWith('personal:'))))])];
  const [scope, setScope] = useState(app?.scope ?? (start && groups.includes(start.scope) ? start.scope : groups[0]));
  const [rows, setRows] = useState<Row[]>(() => (app?.boards ?? start?.boards ?? []).flatMap((id) => { const b = boards.find((x) => x.board.id === id); return b ? [{ key: id, id, name: b.board.name }] : []; }));
  const [fresh, setFresh] = useState(''), [template, setTemplate] = useState('blank');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const mine = justMe({ scope }), full = rows.length >= MAX_APP_BOARDS;
  const free = boards.filter((b) => (isLocked(scope) ? b.board.scope === scope : !isLocked(b.board.scope))).filter((b) => { const at = appOf(b.board.id, apps, mine); return !rows.some((r) => r.id === b.board.id) && (at ? at.id === app?.id : mine || !taken.includes(b.board.id)); });
  const move = (n: number, by: number) => { const next = [...rows]; const [r] = next.splice(n, 1); next.splice(n + by, 0, r); setRows(next); };
  const addNew = () => { if (!fresh.trim()) return; setError(''); setRows([...rows, { key: newRecordId(), name: fresh.trim(), template }]); setFresh(''); setTemplate('blank'); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (fresh.trim()) return setError(`Press Add to put “${fresh.trim()}” in the app, or clear its name.`);
    const own = mine ? [] : rows.filter((r) => { const b = boards.find((x) => x.board.id === r.id)?.board; return !!b && justMe(b); });
    if (own.length && !confirm(`${own.map((r) => `“${r.name}”`).join(' and ')}: only you can see ${own.length === 1 ? 'this' : 'these'} now. Share ${own.length === 1 ? 'it' : 'them'}, and what’s on ${own.length === 1 ? 'it' : 'them'}, with ${scopeLabel(scope, people).toLowerCase()}? This can’t be taken back.`)) return;
    setBusy(true);
    try { onClose((await saveApp(me, { name, about, icon, scope, share: own.length > 0, boards: rows.map((r) => (r.id ? { id: r.id } : { name: r.name, template: r.template! })) }, app?.id)).id); } catch (err) { setError(why(err)); setBusy(false); }
  };
  return (
    <form onSubmit={save} aria-label={app ? 'Change the app' : 'New app'} className="max-w-3xl space-y-4 text-slate-100">
      <div><h2 className="text-lg font-bold">{app ? `Change ${app.name}` : 'New app'}</h2><p className="text-xs text-slate-400">A few boards that work together, with a page of their own.</p></div>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Name<input className={input} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Workshop" /></label>
        <WhoFor me={me} people={people} groups={groups} scope={scope} onChange={setScope} />
        <label className={`${label} sm:col-span-2`}>What it’s for (optional)<input className={input} maxLength={300} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <div className="sm:col-span-2"><IconPicker value={icon} onChange={setIcon} /></div>
      </div>
      <div className={`${card} space-y-3`}>
        <div><h3 className="text-sm font-bold">Boards in it</h3><p className="text-xs text-slate-400">Each has its own tab, in this order. {isLocked(scope) ? 'They’re locked with the app.' : 'Who can open a board is set on the board.'}</p></div>
        {!rows.length && <p className="text-xs text-slate-400">None yet.</p>}
        <ol className="space-y-2">{rows.map((r, n) => <li key={r.key} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/50 p-2.5"><span className="min-w-0 flex-1 break-words text-sm font-semibold">{r.name}{!r.id && <span className="font-normal text-slate-400"> (new)</span>}</span>
          <button type="button" aria-label={`Move ${r.name} up`} disabled={!n} onClick={() => move(n, -1)} className={quiet}><ArrowUp className="h-3.5 w-3.5" /></button>
          <button type="button" aria-label={`Move ${r.name} down`} disabled={n === rows.length - 1} onClick={() => move(n, 1)} className={quiet}><ArrowDown className="h-3.5 w-3.5" /></button>
          <button type="button" aria-label={`Take ${r.name} out`} onClick={() => setRows(rows.filter((x) => x !== r))} className={quiet}><X className="h-3.5 w-3.5" /></button></li>)}</ol>
        {full ? <p className="text-xs text-slate-400">That’s as many as an app holds.</p> : <div className="grid gap-3 sm:grid-cols-2">
          {free.length > 0 && <label className={label}>Add a board you have<select className={input} value="" onChange={(e) => { const b = free.find((x) => x.board.id === e.target.value); if (b) setRows([...rows, { key: b.board.id, id: b.board.id, name: b.board.name }]); }}><option value="">Choose…</option>{free.map((b) => <option key={b.board.id} value={b.board.id}>{b.board.name}{justMe(b.board) ? ' (just me)' : ''}</option>)}</select></label>}
          <div className="space-y-2"><label className={label}>{free.length > 0 ? 'Or a new one, called' : 'Add a new board, called'}<input className={input} maxLength={80} value={fresh} onChange={(e) => setFresh(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNew(); } }} /></label>
            {fresh.trim() && <div className="flex gap-2"><label className="flex-1"><span className="sr-only">Start it from</span><select aria-label="Start it from" className={input} value={template} onChange={(e) => setTemplate(e.target.value)}>{TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.id === 'blank' ? 'Blank, with a status' : `Like ${t.name}`}</option>)}</select></label><button type="button" onClick={addNew} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> Add</button></div>}</div>
        </div>}
        {app && <p className="text-xs text-slate-500">Taking a board out leaves it, and everything on it, under Apps and boards.</p>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>{app ? 'Save changes' : 'Make the app'}</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}

/** Groups someone can make an app for: their own, or anybody's if they manage people. */
export const appScopes = (me: EmployeeProfile, scopes: string[]) => [...scopes.filter((s) => canApprove(me) || s.startsWith('personal:')), ...ownGroups(me)];

export function WhoFor({ me, people, groups, scope, choose, onChange }: { me: EmployeeProfile; people: EmployeeProfile[]; groups: string[]; scope: string; /** Nothing's picked until they do. */ choose?: boolean; onChange: (s: string) => void }) {
  return (
    <div className="space-y-1">
      <label className={label}>Who it’s for<select className={input} value={scope} onChange={(e) => onChange(e.target.value)}>{choose && <option value="">Choose…</option>}{groups.map((s) => <option key={s} value={s}>{scopeLabel(s, people)}</option>)}</select></label>
      <div className="text-xs text-slate-400">{isLocked(scope) ? <><WhoReads scope={scope} /> New, so don’t rely on it yet for anything that would do real harm if it got out.</> : !canApprove(me) ? 'Someone who manages people can make one for others.' : scope && !scope.startsWith('personal:') ? 'This isn’t a lock. With team sync on, everyone in your shared space receives the records. To keep it to a few people, make a group first, under Management, Who can see what. In the simple view, More, then Show everything, brings up Management.' : ''}</div>
    </div>
  );
}
