'use client';

// Boards people design themselves: pick a template or start blank, choose the
// columns, then work through the items as a table, as cards or by date.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, AtSign, Boxes, ChevronLeft, ClipboardList, Download, MessageSquare, Plus, Settings2, Trash2, X, Zap } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { downloadCsv } from '../packages/storage/src/csv';
import { scopeOf } from '../packages/storage/src/progression';
import { APPS, BoardApp, pointingAt, suggestApps } from '../packages/storage/src/boardApps';
import { isProjectBoard } from '../packages/storage/src/portfolio';
import { plannedOn } from '../packages/storage/src/estimates';
import { onOf, parseTime, saveTime, showTime, TimeEntry } from '../packages/storage/src/timeTracking';
import { hiddenApps, loadApps, taken } from '../packages/storage/src/ownAppStore';
import { AppIcon, WorkApp } from '../packages/storage/src/ownApps';
import { runBoardRules } from '../packages/storage/src/boardRules';
import { About, findRow, isLinkType, LINK_TYPES, LinkRow, LinkType } from '../packages/storage/src/boardLinks';
import { LinkRows, linkRows, refToRow } from '../packages/storage/src/boardLinkStore';
import { useOpenRecord } from './openRecord';
import { allWrong, Checks, NeedsMore, saySum, Sum, typed } from '../packages/storage/src/boardSums';
import BoardRules from './BoardRules';
import { CheckRow, SumsEditor } from './BoardSums';
import { AppFromFile, AppText, OpenAppFile } from './AppFromFile';
import { isLocked } from '../packages/storage/src/privateApps';
import { Photos } from './BoardPhotos';
import { ClashNote, Padlock, Strays } from './PrivateApps';
import { Copied, CopyMade, PrivateCopy } from './PrivateCopy';
import { AppEditor, AppPage, AppPic, appScopes, IconPicker, WhoFor } from './OwnApps';
import { BoardForms, ItemStanding } from './TeamForms';
import Portfolio from './Portfolio';
import { dateFields, endField, groupFields, roadmap, startField } from '../packages/storage/src/roadmap';
import { scopeLabel } from '../packages/storage/src/whiteboard';
import { addComment, canRemove, cleanComment, isMe, markSeen, MAX_COMMENT, removeComment, SEEN_KEY, waitingFor, WorkComment } from '../packages/storage/src/workComments';
import { arrange, byDate, cleanValue, deadlineField, dueOn, Field, FIELD_LABEL, FIELD_TYPES, FieldType, fromTemplate, isDone, isLate, Look, MAX_FIELDS, MAX_OPTIONS, optionOf, Ref, safeLink, showValue, statusFields, summarise, TEMPLATES, Tone, TONES, toRows, totals, WHEN_LABEL, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { addItem, canApprove, canDesign, canOpen, deleteItem, deleteWorkBoard, findRef, loadWorkBoards, makeApp, refTo, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const TONE: Record<Tone, string> = { grey: 'bg-slate-700 text-slate-100', blue: 'bg-sky-500/25 text-sky-200', amber: 'bg-amber-500/25 text-amber-200', green: 'bg-emerald-500/25 text-emerald-200', red: 'bg-rose-500/25 text-rose-200', purple: 'bg-violet-500/25 text-violet-200' };
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Loaded = { board: WorkBoard; items: WorkItem[] };
interface Data { boards: Loaded[]; /** Jobs, suppliers and stock, for boards that point at them. */ rows: LinkRows; /** Opens one, if this person has a screen for it. */ openRow?: (kind: About, id: string | number) => (() => void) | undefined; apps: WorkApp[]; /** Boards in an app for the team, whether or not this person can see that app. */ taken: string[]; /** Apps left out of this person's menu. */ hidden: string[]; people: EmployeeProfile[]; contacts: Contact[]; /** Only for items on boards this person can open. */ comments: WorkComment[]; seen: string[]; /** Can make the choices that need a manager. */ approver: boolean }
type Act = (f: () => Promise<unknown>) => Promise<boolean>;

export default function WorkBoards({ me, appId, onApp, openRow, dashboards }: { me: EmployeeProfile | null; openRow?: Data['openRow']; /** The app that's open, if one is. */ appId: string | null; onApp: (id: string | null) => void; /** Set if they have the Dashboards screen, so an app can come with one. */ dashboards?: { money: boolean; onOpen: (id: string) => void } }) {
  const [loaded, setD] = useState<Omit<Data, 'openRow'> | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  /** An item to go straight to, from a mention. */
  const [goto, setGoto] = useState<string | null>(null);
  const [design, setDesign] = useState<{ board?: WorkBoard; name?: string; about?: string; fields?: Field[] } | 'pick' | 'app' | null>(null);
  /** An item to go to once the app that's open has been left. */
  const next = useRef<{ board: string; item: string } | null>(null);
  const [editing, setEditing] = useState<{ app?: WorkApp; start?: { name: string; boards: string[]; scope: string } } | null>(null);
  const [copying, setCopying] = useState<WorkApp | null>(null), [copied, setCopied] = useState<Copied | null>(null);
  useEffect(() => { setOpen(null); setGoto(null); setEditing(null); setCopying(null); setFile(null); setDesign(null); setApp(null); setPortfolio(false); setError(''); if (next.current) { setGoto(next.current.item); setOpen(next.current.board); next.current = null; } }, [appId]);
  const [app, setApp] = useState<BoardApp | null>(null);
  /** An app somebody saved, being looked at before it's made. */
  const [file, setFile] = useState<AppText | null>(null);
  const [portfolio, setPortfolio] = useState(false);
  /** An app that's just been made. */
  const [made, setMade] = useState<{ id: string; count: number; dashboardId?: string } | null>(null);
  const [error, setError] = useState('');
  /** Something that needs more filling in before it can be saved. */
  const [ask, setAsk] = useState<{ need: NeedsMore; done: (ok: boolean) => void } | null>(null);
  useEffect(() => {
    if (!me) return;
    const s = liveQuery(async () => {
      const [boards, apps, held, hidden, people, contacts, said, seen] = await Promise.all([loadWorkBoards(me), loadApps(me), taken(), hiddenApps(), db.employees.toArray(), db.contacts.toArray(), db.workComments.toArray(), db.settings.get(SEEN_KEY)]);
      const mine = new Map(boards.flatMap((b) => b.items.map((i) => [i.id, i.locked] as const)));
      const comments = said.map(cleanComment).filter((c): c is WorkComment => !!c && mine.has(c.itemId) && c.locked === mine.get(c.itemId)).sort((a, b) => a.at.localeCompare(b.at));
      const rows = await linkRows(boards.map((b) => b.board));
      return { rows, approver: canApprove(me), comments, seen: Array.isArray(seen?.value) ? (seen!.value as string[]) : [], boards, apps, taken: held, hidden, people: people.filter((p) => p.status !== 'Dormant'), contacts: contacts.filter((c) => !c.isDeleted) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me]);
  /** From a customer, a job and so on: straight to the item, out of any app. */
  useOpenRecord('boardItem', (id) => {
    const [board, item] = id.split(':');
    if (appId) { next.current = { board, item }; return onApp(null); }
    setEditing(null); setCopying(null); setFile(null); setDesign(null); setApp(null); setPortfolio(false); setGoto(item); setOpen(board);
  });
  const act: Act = async (f) => { setError(''); try { await f(); if (me) runBoardRules(me).catch(() => {}); return true; } catch (e) { if (e instanceof NeedsMore) return new Promise<boolean>((done) => setAsk({ need: e, done })); setError(why(e)); return false; } };

  if (!me) return <p className="text-sm text-slate-400">Boards need your name on the team list first. Add yourself under your profile, then come back.</p>;
  if (failed) return <p role="alert" className="text-sm text-rose-300">Boards couldn’t be loaded. Reload the page to try again.</p>;
  if (!loaded) return <p className="text-sm text-slate-400">Loading boards…</p>;
  const d: Data = { ...loaded, openRow };

  const here = d.boards.find((b) => b.board.id === open);
  const inside = d.apps.find((a) => a.id === appId);
  if (design && design !== 'pick' && design !== 'app') {
    return <Designer me={me} people={d.people} boards={d.boards} start={design} onClose={(id) => { setDesign(null); if (id) setOpen(id); }} />;
  }
  if (app) return <AppSetup me={me} people={d.people} app={app} dashboards={dashboards} onClose={(r) => { setApp(null); if (r) { setDesign(null); setMade(r); onApp(r.id); } }} />;
  if (file) return <AppFromFile me={me} people={d.people} scopes={scopesFor(me, d.people)} from={file} onClose={(id) => { setFile(null); if (id) { setDesign(null); setMade(null); onApp(id); } }} />;
  if (editing) return <AppEditor me={me} {...editing} apps={d.apps} taken={d.taken} boards={d.boards} people={d.people} scopes={scopesFor(me, d.people)} onClose={(id) => { setEditing(null); if (id) { setDesign(null); setMade(null); onApp(id); } }} />;
  if (copying) return <PrivateCopy me={me} app={copying} people={d.people} onClose={(c) => { setCopying(null); if (c) { setDesign(null); setMade(null); setCopied(c); onApp(c.id); } }} />;
  const tab = !!here && !!inside?.boards.includes(here.board.id);
  const view = here && <BoardView key={here.board.id} me={me} d={d} {...here} first={goto} error={error} act={act} back={tab ? null : inside ? inside.name : portfolio ? 'All projects' : 'Apps and boards'} onBack={() => { setOpen(null); setGoto(null); setError(''); }} onDesign={() => { setError(''); setGoto(null); setDesign({ board: here.board }); }} onGo={(b, i) => { setGoto(i); setOpen(b); }} />;
  const asking = ask && <Ask key={ask.need.fields.join()} d={d} need={ask.need} onDone={(ok) => { ask.done(ok); setAsk(null); }} onMore={(need) => setAsk({ need, done: ask.done })} />;
  if (inside && (!here || tab)) return <><AppPage key={inside.id} me={me} app={inside} boards={d.boards} people={d.people} hidden={d.hidden.includes(inside.id)} open={here ? here.board.id : null} said={copied?.id === inside.id && !here ? <CopyMade c={copied} onOld={() => onApp(copied.from.id)} /> : made?.id === inside.id ? <Ready n={made.count} onDashboard={made.dashboardId && dashboards ? () => dashboards.onOpen(made.dashboardId!) : undefined} /> : undefined}
    onOpen={(id) => { setMade(null); setGoto(null); setError(''); setOpen(id); }} onBack={() => { setMade(null); onApp(null); }} onChange={() => setEditing({ app: inside })} onCopy={() => setCopying(inside)}>{view}</AppPage>{asking}<RowLists rows={d.rows} /></>;
  if (view) return <>{view}{asking}<RowLists rows={d.rows} /></>;

  if (portfolio) return <Portfolio boards={d.boards} people={d.people} onBack={() => setPortfolio(false)} onOpen={(b, i) => { setGoto(i); setOpen(b); }} />;

  const placed = new Set(d.apps.flatMap((a) => a.boards)), loose = d.boards.filter((b) => !placed.has(b.board.id));
  // Boards made together before apps had a page of their own. An app this person can't see isn't mentioned.
  const groupOf = (b: Loaded) => (d.taken.includes(b.board.id) ? '' : b.board.app ?? '');
  const waiting = waitingFor(d.people.find((p) => p.id === me.id) ?? me, d.comments, d.seen);
  return (
    <section aria-label="Boards" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold">Apps and boards</h2><p className="text-xs text-slate-400">Keep track of anything, with the columns your work needs. An app is a few boards that work together.</p></div>
        <div className="flex flex-wrap gap-2">{!design && d.boards.some((b) => b.items.length && isProjectBoard(b.board)) && <button onClick={() => { setMade(null); setPortfolio(true); }} className={quiet}>All projects</button>}
        {!design && d.boards.length > 0 && <><button onClick={() => setDesign('pick')} className={quiet}><Plus className="h-4 w-4" /> New board</button><button onClick={() => setDesign('app')} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> New app</button></>}</div>
      </div>
      {waiting.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><AtSign className="h-4 w-4 text-amber-300" /> People have mentioned you</h3>
          <ul className="space-y-1">{waiting.slice(0, 8).map((c) => {
            const b = d.boards.find((x) => x.board.id === c.boardId), i = b?.items.find((x) => x.id === c.itemId);
            return b && i && <li key={c.id}><button onClick={() => { setDesign(null); setGoto(i.id); setOpen(b.board.id); }} className="block w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-800/60"><b>{who(c.by, d)}</b> on {i.name} <span className="text-xs text-slate-400">({b.board.name})</span><span className="block truncate text-xs text-slate-300">{c.text}</span></button></li>;
          })}</ul>
          {waiting.length > 8 && <p className="text-xs text-slate-400">And {waiting.length - 8} more.</p>}
        </div>
      )}
      {(design || !d.boards.length) && (
        <div className={card}>
          <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-bold">{design === 'pick' ? 'What’s the board for?' : 'What do you need to keep track of?'}</h3>{d.boards.length > 0 && <button onClick={() => setDesign(null)} className={quiet}>Cancel</button>}</div>
          {design !== 'pick' && <AppPicker onPick={setApp} onEmpty={() => setEditing({})} />}
          {design !== 'pick' && <div className="mt-3"><OpenAppFile onOpen={setFile} /></div>}
          {!design && <h4 className="mb-2 mt-5 text-sm font-bold">Or just one board</h4>}
          {design !== 'app' &&
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TEMPLATES.map((t) => (
              <li key={t.id}><button onClick={() => setDesign({ name: t.id === 'blank' ? '' : t.name, about: t.id === 'blank' ? '' : t.about, fields: fromTemplate(t, newRecordId) })} className="h-full w-full rounded-xl border border-slate-700 p-3 text-left hover:border-amber-400">
                <span className="block text-sm font-semibold">{t.name}</span><span className="block text-xs text-slate-400">{t.about}</span>
              </button></li>
            ))}
          </ul>}
        </div>
      )}
      <Strays me={me} people={d.people} />
      {d.apps.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold">Apps</h3>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{d.apps.map((a) => {
            const late = d.boards.filter((b) => a.boards.includes(b.board.id)).reduce((n, b) => n + summarise(b.board, b.items, today()).late, 0);
            return <li key={a.id}><button onClick={() => onApp(a.id)} className={`${card} flex h-full w-full items-start gap-3 text-left hover:border-slate-600`}><span className="mt-0.5 text-amber-300"><AppPic icon={a.icon} className="h-5 w-5" /></span><span className="min-w-0 space-y-1"><span className="block break-words text-sm font-bold">{a.name}{isLocked(a.scope) && <> <Padlock /></>}</span>{a.about && <span className="block text-xs text-slate-400">{a.about}</span>}<span className="block text-xs text-slate-300">{a.boards.length} {a.boards.length === 1 ? 'board' : 'boards'}{late > 0 && <b className="text-rose-300">, {late} late</b>}</span><span className="block text-xs text-slate-500">{scopeLabel(a.scope, d.people)}{d.hidden.includes(a.id) ? '. Not in your menu' : ''}</span></span></button></li>;
          })}</ul>
        </div>
      )}
      {[...new Set(loose.map(groupOf))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b)).map((app) => (
        <div key={app} className="space-y-2">
          {app ? <div className="flex flex-wrap items-center gap-3"><h3 className="flex items-center gap-2 text-sm font-bold"><Boxes className="h-4 w-4 text-amber-300" /> {app}</h3><button onClick={() => { const its = loose.filter((b) => b.board.app === app); setEditing({ start: { name: app, boards: its.map((b) => b.board.id), scope: its[0].board.scope } }); }} className="text-xs text-amber-300 underline">Make this an app</button></div> : (d.apps.length > 0 || loose.some((b) => groupOf(b))) && <h3 className="text-sm font-bold">Other boards</h3>}
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {loose.filter((b) => groupOf(b) === app).map(({ board, items }) => {
              const s = summarise(board, items, today());
              return (
                <li key={board.id}><button onClick={() => { setDesign(null); setOpen(board.id); }} className={`${card} h-full w-full space-y-2 text-left hover:border-slate-600`}>
                  <span className="block text-sm font-bold">{board.name}</span>
                  {board.about && <span className="block text-xs text-slate-400">{board.about}</span>}
                  <span className="block text-xs text-slate-300">{s.items} {s.items === 1 ? 'item' : 'items'}{s.done ? `, ${s.done} finished` : ''}{s.dueSoon ? `, ${s.dueSoon} due this week` : ''}{s.late ? <b className="text-rose-300">, {s.late} late</b> : ''}</span>
                  {s.items > 0 && statusFields(board).some((f) => f.options?.some((o) => o.done)) && <span className="block h-1.5 overflow-hidden rounded-full bg-slate-800"><span className="block h-full bg-emerald-500" style={{ width: `${(s.done / s.items) * 100}%` }} /></span>}
                  <span className="block text-xs text-slate-500">{scopeLabel(board.scope, d.people)}</span>
                </button></li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- one board

type View = 'table' | 'cards' | 'dates' | 'roadmap';

function BoardView({ me, d, board, items, first, error, act, onBack, onDesign, onGo, back }: { /** What Back says, or nothing if it's a tab in an app. */ back: string | null; onGo: (boardId: string, itemId: string) => void; me: EmployeeProfile; d: Data; board: WorkBoard; items: WorkItem[]; first: string | null; error: string; act: Act; onBack: () => void; onDesign: () => void }) {
  const choices = statusFields(board), dates = board.fields.filter((f) => f.type === 'date');
  const [view, setView] = useState<View>(() => (window.innerWidth < 640 && choices.length ? 'cards' : 'table'));
  const [look, setLook] = useState<Look>({});
  const [group, setGroup] = useState(choices[0]?.id ?? '');
  const [dateId, setDateId] = useState(deadlineField(board)?.id ?? dates[0]?.id ?? '');
  const [itemId, setItemId] = useState<string | null>(first);
  const said = (id: string) => d.comments.filter((c) => c.itemId === id);
  const [name, setName] = useState('');
  const [rules, setRules] = useState(false);
  const [forms, setForms] = useState(false);
  const t = today();
  const wrong = useMemo(() => allWrong(board, items, showValue), [board, items]);
  const [onlyWrong, setOnlyWrong] = useState(false), narrowed = onlyWrong && wrong.size > 0;
  const shown = useMemo(() => arrange(board, narrowed ? items.filter((i) => wrong.has(i.id)) : items, look), [board, items, look, narrowed, wrong]);
  const sums = totals(board, shown);
  const inUse = new Map<string, string>();
  for (const f of board.fields) if (f.type === 'person') for (const i of items) { const r = i.values[f.id] as Ref | undefined; if (r) inUse.set(r.id, findRef(d.people, r)?.name ?? r.name); }
  const set = (i: WorkItem, field: string, value: unknown) => act(() => setItem(me, i.id, { field, value }));
  const by = choices.find((f) => f.id === group) ?? choices[0];
  const dateField = dates.find((f) => f.id === dateId) ?? dates[0];
  const item = items.find((i) => i.id === itemId);
  const views: [View, string][] = [['table', 'Table'], ...(choices.length ? [['cards', 'Cards'] as [View, string]] : []), ...(dates.length ? [['dates', 'Dates'] as [View, string], ['roadmap', 'Roadmap'] as [View, string]] : [])];
  const now = views.some(([v]) => v === view) ? view : 'table';
  const sort = (field: string) => setLook((l) => ({ ...l, sort: l.sort?.field === field ? (l.sort.down ? undefined : { field, down: true }) : { field, down: false } }));
  const head = (id: string, text: string) => {
    const on = look.sort?.field === id;
    return <button onClick={() => sort(id)} className="inline-flex items-center gap-1 font-semibold hover:text-white">{text}{on && (look.sort!.down ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}</button>;
  };

  return (
    <section aria-label={board.name} className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {back && <button onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> {back}</button>}
          <h2 className="text-lg font-bold">{board.name}{isLocked(board.scope) && <> <Padlock /></>}</h2>
          <p className="text-xs text-slate-400">{board.about ? `${board.about} ` : ''}{scopeLabel(board.scope, d.people)}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => downloadCsv(toRows(board, shown), `${board.name.replace(/[^\w -]/g, '').trim() || 'board'}.csv`)} className={quiet}><Download className="h-3.5 w-3.5" /> Spreadsheet</button>
          {canDesign(board, me) && <button aria-pressed={rules} onClick={() => setRules(!rules)} className={rules ? `${btn} bg-slate-200 text-slate-950` : quiet}><Zap className="h-3.5 w-3.5" /> Automations</button>}
          {canDesign(board, me) && <button aria-pressed={forms} onClick={() => setForms(!forms)} className={forms ? `${btn} bg-slate-200 text-slate-950` : quiet}><ClipboardList className="h-3.5 w-3.5" /> Forms</button>}
          {canDesign(board, me) && <button onClick={onDesign} className={quiet}><Settings2 className="h-3.5 w-3.5" /> Columns</button>}
          {canDesign(board, me) && <button aria-label="Delete board" onClick={async () => { if (confirm(`Delete “${board.name}” and its ${items.length} ${items.length === 1 ? 'item' : 'items'}${board.scope.startsWith('personal:') ? '' : isLocked(board.scope) ? ', for everyone in the group' : ', for everyone'}? This can’t be undone.`) && await act(() => deleteWorkBoard(me, board.id))) onBack(); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      </div>

      {isLocked(board.scope) && <ClashNote id={board.id} />}
      {forms && <BoardForms me={me} board={{ ...board, fields: typed(board) }} people={d.people} scopes={scopesFor(me, d.people)} />}
      {rules && <BoardRules me={me} board={board} boards={d.boards} people={d.people} />}

      <div className="flex flex-wrap items-center gap-2">
        {views.map(([v, l]) => <button key={v} aria-pressed={now === v} onClick={() => setView(v)} className={now === v ? `${btn} bg-slate-200 text-slate-950` : quiet}>{l}</button>)}
        <input type="search" aria-label="Search this board" placeholder="Search" value={look.search ?? ''} onChange={(e) => setLook({ ...look, search: e.target.value })} className={`${input} !w-40`} />
        {inUse.size > 0 && <select aria-label="Whose items" value={look.personId ?? ''} onChange={(e) => setLook({ ...look, personId: e.target.value || undefined })} className={`${input} !w-auto`}><option value="">Everyone</option>{[...inUse].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
        {now === 'cards' && choices.length > 1 && <select aria-label="Group cards by" value={by?.id} onChange={(e) => setGroup(e.target.value)} className={`${input} !w-auto`}>{choices.map((f) => <option key={f.id} value={f.id}>By {f.name.toLowerCase()}</option>)}</select>}
        {now === 'dates' && dates.length > 1 && <select aria-label="Which date" value={dateField?.id} onChange={(e) => setDateId(e.target.value)} className={`${input} !w-auto`}>{dates.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
        <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!look.open} onChange={(e) => setLook({ ...look, open: e.target.checked })} /> Hide finished</label>
      </div>

      <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => addItem(me, board.id, name))) setName(''); }} className="flex max-w-xl gap-2">
        <input aria-label="New item" className={input} maxLength={200} placeholder="Add an item" value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={!name.trim()} className={`${btn} bg-emerald-500 text-slate-950`}><Plus className="h-4 w-4" /> Add</button>
      </form>
      {error && !item && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {wrong.size > 0 && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm"><span>{wrong.size} {wrong.size === 1 ? 'item needs' : 'items need'} something putting right.</span><button aria-pressed={narrowed} onClick={() => setOnlyWrong(!narrowed)} className={quiet}>{narrowed ? 'Show everything' : `Show ${wrong.size === 1 ? 'it' : 'them'}`}</button></div>}
      {!shown.length && <p className={`${card} text-sm text-slate-400`}>{items.length ? 'Nothing matches.' : 'Nothing here yet. Add the first item above.'}</p>}

      {now === 'table' && shown.length > 0 && (
        <div className="relative overflow-x-auto rounded-2xl border border-slate-800">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-900 text-xs text-slate-400"><tr>
              <th scope="col" aria-sort={look.sort?.field === 'name' ? (look.sort.down ? 'descending' : 'ascending') : undefined} className="min-w-48 bg-slate-900 px-3 py-2 text-left sm:sticky sm:left-0 sm:z-10">{head('name', 'Name')}</th>
              {board.fields.map((f) => <th key={f.id} scope="col" aria-sort={look.sort?.field === f.id ? (look.sort.down ? 'descending' : 'ascending') : undefined} title={f.calc ? saySum(f.calc, board, d.boards) : undefined} className="whitespace-nowrap px-2 py-2 text-left">{head(f.id, f.name)}</th>)}
            </tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className="border-t border-slate-800">
                  <th scope="row" className="bg-slate-950 px-3 py-1 text-left font-semibold sm:sticky sm:left-0 sm:z-10"><button onClick={() => setItemId(i.id)} className="text-left hover:text-amber-300 hover:underline">{i.name}</button><Said n={said(i.id).length} />{isLate(board, i, t) && <span className="ml-2 text-xs font-normal text-rose-300">Late</span>}{narrowed && <span className="block text-xs font-normal text-amber-200">{wrong.get(i.id)!.join(' ')}</span>}</th>
                  {board.fields.map((f) => <td key={f.id} className="px-1 py-1"><Cell compact f={f} i={i} d={d} set={set} act={act} onOpen={() => setItemId(i.id)} /></td>)}
                </tr>
              ))}
            </tbody>
            {Object.keys(sums).length > 0 && <tfoot className="border-t border-slate-700 bg-slate-900 text-xs text-slate-300"><tr><td className="bg-slate-900 px-3 py-2 sm:sticky sm:left-0">{shown.length} {shown.length === 1 ? 'item' : 'items'}</td>{board.fields.map((f) => <td key={f.id} className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{sums[f.id]}</td>)}</tr></tfoot>}
          </table>
        </div>
      )}

      {now === 'cards' && by && shown.length > 0 && (
        <div className="relative flex gap-3 overflow-x-auto pb-2">
          {[...by.options!.map((o) => ({ id: o.id, label: o.label, tone: o.tone })), { id: '', label: 'Not set', tone: 'grey' as Tone }].map((o) => {
            const mine = shown.filter((i) => (optionOf(by, i)?.id ?? '') === o.id);
            if (!o.id && !mine.length) return null;
            return (
              <section key={o.id} aria-label={o.label} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const i = items.find((x) => x.id === e.dataTransfer.getData('text/plain')); if (i && (optionOf(by, i)?.id ?? '') !== o.id) set(i, by.id, o.id || undefined); }} className="w-64 shrink-0 space-y-2 rounded-2xl border border-slate-800 bg-slate-900/40 p-2">
                <h3 className="flex items-center justify-between px-1 text-xs font-bold"><span className={`rounded-full px-2 py-0.5 ${TONE[o.tone]}`}>{o.label}</span><span className="text-slate-400">{mine.length}</span></h3>
                {mine.map((i) => {
                  const due = dueOn(board, i);
                  return (
                    <article key={i.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', i.id)} className="space-y-1.5 rounded-xl border border-slate-700 bg-slate-950 p-3">
                      <button onClick={() => setItemId(i.id)} className="block text-left text-sm font-semibold hover:text-amber-300">{i.name}<Said n={said(i.id).length} /></button>
                      {board.fields.filter((f) => f.id !== by.id && !f.deadline && f.type !== 'notes' && i.values[f.id] !== undefined).slice(0, 4).map((f) => <p key={f.id} className="truncate text-xs text-slate-300"><span className="text-slate-500">{f.name}:</span> {nameOf(f, i, d)}</p>)}
                      {due && <p className={`text-xs ${isLate(board, i, t) ? 'font-semibold text-rose-300' : 'text-slate-400'}`}>{deadlineField(board)!.name}: {showValue(deadlineField(board)!, due)}{isLate(board, i, t) ? ', late' : ''}</p>}
                      <select aria-label={`Move ${i.name}`} value={o.id} onChange={(e) => set(i, by.id, e.target.value || undefined)} className="w-full rounded-md border border-slate-800 bg-slate-900 px-1.5 py-1 text-xs text-slate-300">{!o.id && <option value="">Not set</option>}{by.options!.map((x) => <option key={x.id} value={x.id} disabled={x.manager && !canApprove(me)}>{x.label}{x.manager && !canApprove(me) ? ' (manager)' : ''}</option>)}</select>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}

      {now === 'dates' && dateField && byDate(board, shown, dateField.id, t).map((g) => (
        <div key={g.when}>
          <h3 className={`mb-1.5 text-sm font-bold ${g.when === 'late' ? 'text-rose-300' : 'text-slate-300'}`}>{g.when === 'late' && !dateField.deadline ? 'Date has passed' : WHEN_LABEL[g.when]} ({g.items.length})</h3>
          <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">
            {g.items.map((i) => <li key={i.id}><button onClick={() => setItemId(i.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50">
              <span className="w-24 text-xs tabular-nums text-slate-300">{showValue(dateField, i.values[dateField.id]) || 'No date'}</span>
              <span className="min-w-0 flex-1 text-sm font-semibold">{i.name}</span>
              {choices.map((f) => optionOf(f, i)).filter((o) => !!o).map((o) => <span key={o!.id} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[o!.tone]}`}>{o!.label}</span>)}
            </button></li>)}
          </ul>
        </div>
      ))}

      {now === 'roadmap' && shown.length > 0 && <RoadmapView board={board} items={shown} onOpen={setItemId} />}

      {item && <ItemPanel wrong={wrong.get(item.id) ?? []} key={item.id} onGo={onGo} comments={said(item.id)} board={board} item={item} d={d} error={error} set={set} act={act} me={me} onClose={() => { setItemId(null); act(async () => {}); }} />}
    </section>
  );
}

/** People and customers by the name they have now, or the one they had if they've gone. */
function nameOf(f: Field, i: WorkItem, d: Data): string {
  const r = i.values[f.id] as Ref | undefined;
  if (!r) return '';
  if (f.type === 'person') return findRef(d.people, r)?.name ?? r.name;
  if (f.type === 'customer') { const c = findRef(d.contacts, r); return c ? c.company || c.name : r.name; }
  if (f.type === 'item') return d.boards.find((b) => b.board.id === f.boardId)?.items.find((x) => x.id === r.id)?.name ?? r.name;
  if (isLinkType(f.type)) return findRow(d.rows[f.type], r)?.name ?? r.name;
  return showValue(f, i.values[f.id]);
}

function Cell({ f, i, d, set, act, compact, onOpen }: { f: Field; i: WorkItem; d: Data; set: (i: WorkItem, field: string, value: unknown) => Promise<boolean>; act: Act; compact?: boolean; onOpen?: () => void }) {
  const v = i.values[f.id];
  const box = compact ? 'w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm text-slate-100 hover:border-slate-700 focus:border-amber-400 focus:bg-slate-950 focus:outline-hidden' : input;
  const name = compact ? `${f.name}, ${i.name}` : f.name;
  const save = (x: unknown) => set(i, f.id, x);

  // Worked out, so there's nothing to type in.
  if (f.calc) return <span className={`block whitespace-nowrap text-sm tabular-nums ${compact ? 'px-2 py-1.5' : 'py-1'} ${v === undefined ? 'text-slate-400' : 'text-slate-100'}`}>{v !== undefined ? showValue(f, v) : f.broken ? (compact ? 'Can’t be worked out' : f.broken) : compact ? '' : 'Not known yet'}</span>;
  if (f.type === 'status') {
    const o = optionOf(f, i);
    return <select aria-label={name} value={o?.id ?? ''} onChange={(e) => save(e.target.value || undefined)} className={compact ? `min-w-28 rounded-full border-0 px-2.5 py-1 text-xs font-semibold ${o ? TONE[o.tone] : 'bg-slate-900 text-slate-400'}` : input}><option value="" className="bg-slate-900 text-slate-100">{compact ? '' : 'Not set'}</option>{f.options!.map((x) => <option key={x.id} value={x.id} disabled={x.manager && !d.approver} className="bg-slate-900 text-slate-100">{x.label}{x.manager && !d.approver ? ' (manager)' : ''}</option>)}</select>;
  }
  if (f.type === 'tick') return <input type="checkbox" aria-label={name} checked={v === true} onChange={(e) => save(e.target.checked)} className={compact ? 'mx-3 h-4 w-4' : 'h-5 w-5'} />;
  if (f.type === 'person' || f.type === 'customer') {
    const rows: (EmployeeProfile | Contact)[] = f.type === 'person' ? d.people : d.contacts;
    const ref = v as Ref | undefined, cur = findRef(rows, ref);
    const n = (r: any) => (f.type === 'customer' ? r.company || r.name : r.name);
    return <select aria-label={name} value={cur ? String(cur.id) : ref ? 'gone' : ''} onChange={(e) => { const id = Number(e.target.value); if (e.target.value === '') save(undefined); else if (e.target.value !== 'gone') act(async () => { const r = await refTo(f.type as 'person' | 'customer', id); await save(r); }); }} className={`${box} ${compact ? 'min-w-36' : ''}`}>
      <option value="" className="bg-slate-900">{compact ? '' : 'Nobody'}</option>{ref && !cur && <option value="gone" className="bg-slate-900">{ref.name}</option>}
      {[...rows].sort((a, b) => n(a).localeCompare(n(b))).map((r) => <option key={r.id} value={String(r.id)} className="bg-slate-900">{n(r)}</option>)}
    </select>;
  }
  if (f.type === 'item') {
    const other = d.boards.find((b) => b.board.id === f.boardId), ref = v as Ref | undefined;
    if (!other) return <span className="px-2 text-xs text-slate-500">{ref?.name ?? 'That board isn’t shared with you'}</span>;
    const has = other.items.some((x) => x.id === ref?.id);
    return <select aria-label={name} value={ref?.id ?? ''} onChange={(e) => { const x = other.items.find((y) => y.id === e.target.value); if (x || !e.target.value) save(x ? { id: x.id, name: x.name } : undefined); }} className={`${box} ${compact ? 'min-w-36' : ''}`}>
      <option value="" className="bg-slate-900">{compact ? '' : 'None'}</option>{ref && !has && <option value={ref.id} className="bg-slate-900">{ref.name}</option>}{other.items.map((x) => <option key={x.id} value={x.id} className="bg-slate-900">{x.name}</option>)}
    </select>;
  }
  if (f.type === 'photo') {
    const text = showValue(f, v);
    return compact ? <button aria-label={`${name}: ${text || 'Add photos'}`} onClick={onOpen} className="block whitespace-nowrap px-2 py-1.5 text-left text-sm text-slate-300 hover:text-white">{text || <span className="text-slate-500">Add photos</span>}</button> : <Photos value={v} name={f.name} save={save} />;
  }
  if (isLinkType(f.type)) { const kind = f.type, ref = v as Ref | undefined, cur = findRow(d.rows[kind], ref); return <PickRow key={`${ref?.id}:${cur?.label}`} kind={kind} rows={d.rows[kind]} now={cur?.label ?? ref?.name ?? ''} name={name} box={`${box} ${compact ? 'min-w-44' : ''}`} onPick={(row) => (row ? act(async () => { await save(await refToRow(kind, row)); }) : save(undefined))} />; }
  if (f.type === 'notes' && compact) return <button aria-label={`${name}: ${v ? String(v) : 'Add notes'}`} onClick={onOpen} className="block max-w-56 truncate px-2 py-1.5 text-left text-sm text-slate-300 hover:text-white">{v ? String(v) : <span className="text-slate-600">Add notes</span>}</button>;
  return <Typed key={`${f.id}:${String(v ?? '')}`} f={f} v={v as string | number | undefined} box={box} name={name} compact={compact} save={save} />;
}

const LINK_WORD: Record<LinkType, string> = { job: 'job', supplier: 'supplier', stock: 'stock item' };
/** Type to find a record. The list is shared by every box of its kind, so a long table of them stays quick. */
function PickRow({ kind, rows, now, name, box, onPick }: { kind: LinkType; rows: LinkRow[]; now: string; name: string; box: string; onPick: (r: LinkRow | null) => Promise<boolean> }) {
  const [text, setText] = useState(now), [bad, setBad] = useState(false), sent = useRef(false);
  const find = (t: string) => rows.find((r) => r.label.toLowerCase() === t.trim().toLowerCase());
  const save = async (t: string) => {
    if (t === now || sent.current) return;
    const row = t.trim() ? find(t) : null;
    if (row === undefined) return setBad(true);
    sent.current = true;
    if (!(await onPick(row))) setText(now);
    sent.current = false;
  };
  return (
    <span className="block">
      <input list={`rows-${kind}`} aria-label={name} aria-invalid={bad || undefined} autoComplete="off" maxLength={300} className={box} placeholder={rows.length ? '' : `No ${LINK_WORD[kind]}s yet`} value={text}
        onChange={(e) => { const t = e.target.value; setText(t); setBad(false); /* Chosen from the list, not typed. */ if (!(e.nativeEvent as InputEvent).inputType?.startsWith('insertText') && find(t)) void save(t); }}
        onBlur={() => void save(text)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(text); } if (e.key === 'Escape' && text !== now) { setText(now); setBad(false); e.stopPropagation(); } }} />
      {bad && <span role="alert" className="block text-xs text-rose-300">Choose a {LINK_WORD[kind]} from the list.</span>}
    </span>
  );
}
/** What those boxes offer. */
const RowLists = ({ rows }: { rows: LinkRows }) => <>{LINK_TYPES.map((k) => rows[k].length > 0 && <datalist key={k} id={`rows-${k}`}>{rows[k].filter((r) => !r.old).map((r) => <option key={r.key} value={r.label} />)}</datalist>)}</>;

/** A box that saves when you leave it or press Enter. */
function Typed({ f, v, box, name, compact, save }: { f: Field; v: string | number | undefined; box: string; name: string; compact?: boolean; save: (x: unknown) => Promise<boolean> }) {
  const was = v === undefined ? '' : String(v);
  const [text, setText] = useState(was);
  const done = async () => { if (text !== was && !(await save(text.trim() === '' ? undefined : text))) setText(was); };
  const key = (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' && f.type !== 'notes') (e.target as HTMLElement).blur(); if (e.key === 'Escape' && text !== was) { setText(was); e.stopPropagation(); } };
  const all = { 'aria-label': name, value: text, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(e.target.value), onBlur: done, onKeyDown: key };
  if (f.type === 'notes') return <textarea rows={4} maxLength={5000} className={box} {...all} />;
  const num = ['number', 'money', 'hours', 'percent'].includes(f.type);
  const link = f.type === 'link' && was ? safeLink(was) : null;
  const unit = f.type === 'money' ? homeUnit() : f.type === 'hours' ? 'h' : f.type === 'percent' ? '%' : '';
  return (
    <span className="flex items-center gap-1">
      {f.type === 'money' && <span className="text-xs text-slate-500">{unit}</span>}
      <input type={f.type === 'date' ? 'date' : 'text'} inputMode={num ? 'decimal' : f.type === 'link' ? 'url' : undefined} maxLength={f.type === 'text' ? 200 : 500} className={`${box} ${compact ? (num ? '!w-24 tabular-nums' : 'min-w-36') : ''}`} {...all} />
      {unit && f.type !== 'money' && <span className="text-xs text-slate-500">{unit}</span>}
      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs text-amber-300 underline">Open</a>}
    </span>
  );
}

function ItemPanel({ wrong, onGo, comments, board, item, d, error, set, act, me, onClose }: { /** What it needs putting right. */ wrong: string[]; onGo: (boardId: string, itemId: string) => void; comments: WorkComment[]; board: WorkBoard; item: WorkItem; d: Data; error: string; set: (i: WorkItem, field: string, value: unknown) => Promise<boolean>; act: Act; me: EmployeeProfile; onClose: () => void }) {
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    document.getElementById('board-item-close')?.focus();
    // Not while something's being asked in front of it.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.getElementById('board-asking') && !document.getElementById('board-photo')) onClose(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); back?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/70" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div role="dialog" aria-modal="true" aria-label={item.name} className="h-full w-full max-w-md space-y-4 overflow-y-auto border-l border-slate-700 bg-slate-900 p-5 text-slate-100">
        <div className="flex items-start gap-2">
          <Typed key={item.name} f={{ id: 'name', name: 'Name', type: 'text' }} v={item.name} box={`${input} text-base font-bold`} name="Name" save={(x) => act(() => setItem(me, item.id, { name: String(x ?? '') }))} />
          <button id="board-item-close" aria-label="Close" onClick={onClose} className={`${quiet} ml-auto`}><X className="h-4 w-4" /></button>
        </div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {isLocked(board.scope) && <ClashNote id={item.id} item={item} board={board} />}
        <ItemStanding item={item} me={me} people={d.people} />
        {wrong.length > 0 && <ul className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-200">{wrong.map((w) => <li key={w}>{w}</li>)}</ul>}
        {board.fields.map((f) => <div key={f.id} className={f.type === 'tick' ? 'flex flex-row-reverse items-center justify-end gap-2 text-xs text-slate-300' : label}><span>{f.name}{f.calc && !f.broken && <span className="text-slate-500"> ({saySum(f.calc, board, d.boards)})</span>}</span><Cell f={f} i={item} d={d} set={set} act={act} />{f.type === 'item' && d.boards.some((b) => b.board.id === f.boardId && b.items.some((x) => x.id === (item.values[f.id] as Ref | undefined)?.id)) && <button onClick={() => onGo(f.boardId!, (item.values[f.id] as Ref).id)} className="text-xs text-amber-300 underline">Open {nameOf(f, item, d)}</button>}<OpenRow f={f} item={item} d={d} /></div>)}
        {pointingAt(d.boards, board.id, item.id).map((p) => <Linked key={p.field.id} p={p} many={p.board.fields.filter((f) => f.type === 'item' && f.boardId === board.id).length > 1} onGo={onGo} onAdd={(name) => act(() => addItem(me, p.board.id, name, { [p.field.id]: { id: item.id, name: item.name } }))} />)}
        {!board.scope.startsWith('personal:') && board.fields.some((f) => f.type === 'hours' && !f.calc) && <TimeSpent me={me} board={board} item={item} act={act} />}
        <Comments me={me} d={d} board={board} item={item} comments={comments} act={act} />
        <p className="text-xs text-slate-500">{item.createdBy ? `Added by ${item.createdBy}` : 'Added'} on {item.createdAt.slice(0, 10).split('-').reverse().join('/')}{isDone(board, item) ? '. Finished.' : '.'} Changes save as you go.</p>
        <button onClick={async () => { if (confirm(`Delete “${item.name}”? This can’t be undone.`) && await act(() => deleteItem(me, item.id))) onClose(); }} className={`${quiet} text-rose-300`}><Trash2 className="h-3.5 w-3.5" /> Delete item</button>
      </div>
    </div>
  );
}

/** Goes to the customer, job, supplier or stock item a column points at. */
function OpenRow({ f, item, d }: { f: Field; item: WorkItem; d: Data }) {
  const ref = item.values[f.id] as Ref | undefined;
  if (!ref || (f.type !== 'customer' && !isLinkType(f.type))) return null;
  const id = f.type === 'customer' ? findRef(d.contacts, ref)?.id : findRow(d.rows[f.type], ref)?.id, go = id != null ? d.openRow?.(f.type, id) : undefined;
  return id == null ? <span className="text-xs text-slate-400">No longer in Biscuit CRM, or not on this computer yet.</span> : go ? <button onClick={go} className="text-xs text-amber-300 underline">Open {nameOf(f, item, d)}</button> : null;
}

/** Time recorded on an item, against its estimate. */
function TimeSpent({ me, board, item, act }: { me: EmployeeProfile; board: WorkBoard; item: WorkItem; act: Act }) {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [form, setForm] = useState({ time: '', note: '' });
  useEffect(() => { const s = liveQuery(() => db.timeEntries.toArray()).subscribe({ next: (all) => setEntries(all.filter((e) => { const on = onOf(e); return on?.kind === 'item' && on.id === item.id && e.locked === item.locked; }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))), error: () => {} }); return () => s.unsubscribe(); }, [item.id, item.locked]);
  const minutes = entries.reduce((t, e) => t + e.minutes, 0), planned = plannedOn(board, item), spent = Math.round((minutes / 60) * 10) / 10, over = planned !== undefined && spent > planned;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await act(async () => { const m = parseTime(form.time); if (!m) throw new Error('Type the time as 1:30, 1.5 or 90m.'); await saveTime({ employeeId: me.id, employeeName: me.name, date: today(), minutes: m, note: form.note.trim() || item.name, billable: false, on: { kind: 'item', id: item.id } }); })) setForm({ time: '', note: '' });
  };
  return (
    <section aria-label="Time spent" className="space-y-2 border-t border-slate-800 pt-3">
      <h3 className="text-sm font-bold">Time spent <span className={`font-normal ${over ? 'text-amber-200' : 'text-slate-400'}`}>({spent} h{planned !== undefined ? ` of ${planned} h estimated${over ? ', over' : ''}` : ', no estimate'})</span></h3>
      {entries.length > 0 && <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-slate-300">{entries.map((e) => <li key={e.id} className="flex justify-between gap-2"><span className="min-w-0 truncate">{e.date.split('-').reverse().join('/')}, {e.employeeName}{e.note !== item.name ? `: ${e.note}` : ''}</span><b className="tabular-nums">{showTime(e.minutes)}</b></li>)}</ul>}
      <form onSubmit={add} className="flex gap-2"><input aria-label="Time spent today" className={`${input} !w-24 !py-1.5`} placeholder="1:30" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /><input aria-label="What you did" className={`${input} !py-1.5`} maxLength={200} placeholder="What you did (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /><button disabled={!form.time.trim()} className={quiet}>Add</button></form>
      <p className="text-xs text-slate-500">{item.locked ? 'Only the group can see this time, and it can’t be billed. For another day, use Time in the Employee Hub or Finance.' : 'Adds to your own time for today, not billed. For another day, or to bill it, use Time in the Employee Hub or Finance.'}</p>
    </section>
  );
}

/** Items on another board that point at this one, and a box to add another. */
function Linked({ p, many, onGo, onAdd }: { p: ReturnType<typeof pointingAt>[number]; /** Two columns on that board could point here, so say which. */ many: boolean; onGo: (boardId: string, itemId: string) => void; onAdd: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [all, setAll] = useState(false);
  const status = statusFields(p.board)[0];
  return (
    <section aria-label={p.board.name} className="space-y-2 border-t border-slate-800 pt-3">
      <h3 className="text-sm font-bold">{p.board.name}{many ? ` (${p.field.name.toLowerCase()})` : ''} <span className="font-normal text-slate-400">({p.items.length}{p.totals.map((t) => `, ${t.name.toLowerCase()} ${t.text}`).join('')})</span></h3>
      {p.items.length > 0 && <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">{p.items.slice(0, all ? undefined : 8).map((i) => { const o = optionOf(status, i), due = dueOn(p.board, i); return <li key={i.id}><button onClick={() => onGo(p.board.id, i.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-800/50"><span className="min-w-0 flex-1 truncate">{i.name}</span>{due && <span className={`text-xs ${isLate(p.board, i, today()) ? 'text-rose-300' : 'text-slate-400'}`}>{due.split('-').reverse().join('/')}</span>}{o && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[o.tone]}`}>{o.label}</span>}</button></li>; })}</ul>}
      {!all && p.items.length > 8 && <button onClick={() => setAll(true)} className="text-xs text-amber-300 underline">Show all {p.items.length}</button>}
      <form onSubmit={async (e) => { e.preventDefault(); if (await onAdd(name)) setName(''); }} className="flex gap-2"><input aria-label={`Add to ${p.board.name}`} className={`${input} !py-1.5`} maxLength={200} placeholder={`Add to ${p.board.name}`} value={name} onChange={(e) => setName(e.target.value)} /><button disabled={!name.trim()} className={quiet}>Add</button></form>
    </section>
  );
}

function AppPicker({ onPick, onEmpty }: { onPick: (a: BoardApp) => void; onEmpty: () => void }) {
  const [text, setText] = useState('');
  const found = suggestApps(text);
  const typed = text.trim().length > 2;
  const list = typed && found.length ? found : APPS;
  return (
    <div className="space-y-3">
      <input type="search" aria-label="Describe what you need" className={`${input} max-w-xl`} maxLength={200} placeholder="Such as: maintenance for my delivery vans" value={text} onChange={(e) => setText(e.target.value)} />
      <p role="status" className="text-xs text-slate-400">{!typed ? 'Each of these is a few boards that work together. Pick the closest, then change whatever you like.' : found.length ? `Closest to that:` : 'Nothing here is close to that. Here’s everything, or start with an empty one.'}</p>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {list.map((a) => <li key={a.id}><button onClick={() => onPick(a)} className="h-full w-full rounded-xl border border-slate-700 p-3 text-left hover:border-amber-400"><span className="block text-sm font-semibold">{a.name}</span><span className="block text-xs text-slate-400">{a.about}</span><span className="mt-1 block text-xs text-slate-500">{a.boards.length} boards</span></button></li>)}
        <li><button onClick={onEmpty} className="h-full w-full rounded-xl border border-dashed border-slate-600 p-3 text-left hover:border-amber-400"><span className="block text-sm font-semibold">Start with an empty app</span><span className="block text-xs text-slate-400">Name it, then add boards you have or new ones.</span></button></li>
      </ul>
    </div>
  );
}

/** Which groups someone can make a board for. */
const scopesFor = (me: EmployeeProfile, people: EmployeeProfile[]) => ['company', me.department as string, ...(me.id != null && scopeOf(me, people).length ? [`team:${me.id}`] : []), ...(me.primaryManagerId ? [`team:${me.primaryManagerId}`] : []), ...(me.id != null ? [`personal:${me.id}`] : [])];

function AppSetup({ me, people, app, dashboards, onClose }: { me: EmployeeProfile; people: EmployeeProfile[]; app: BoardApp; dashboards?: { money: boolean }; onClose: (made?: { id: string; count: number; dashboardId?: string }) => void }) {
  const groups = [...new Set(appScopes(me, scopesFor(me, people)))];
  // Nothing about people is shared with everyone unless somebody chooses that.
  const [scope, setScope] = useState(app.careful ? '' : groups[0]);
  const [name, setName] = useState(app.name);
  const [icon, setIcon] = useState<AppIcon>(app.icon);
  const [names, setNames] = useState<Record<string, string>>({});
  const [without, setWithout] = useState<string[]>([]);
  const [dash, setDash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const called = (key: string) => names[key] ?? app.boards.find((b) => b.key === key)!.name;
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scope) return setError('Choose who it’s for.');
    setBusy(true); setError('');
    try { const r = await makeApp(me, app, scope, dash ? dashboards : undefined, { name, icon, names, without }); onClose({ id: r.app.id, count: r.boards.length, dashboardId: r.dashboardId }); } catch (err) { setError(why(err)); setBusy(false); }
  };
  return (
    <form onSubmit={make} aria-label={app.name} className="max-w-3xl space-y-4 text-slate-100">
      <div><h2 className="text-lg font-bold">{app.name}</h2><p className="text-xs text-slate-400">{app.about}</p></div>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Name<input className={input} maxLength={56} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <WhoFor me={me} people={people} groups={groups} scope={scope} choose={!!app.careful} onChange={setScope} />
        {app.careful && <p className="text-xs text-amber-200 sm:col-span-2">{app.careful}</p>}
        <div className="sm:col-span-2"><IconPicker value={icon} onChange={setIcon} /></div>
      </div>
      <div className="space-y-2">
        <div><h3 className="text-sm font-bold">Its boards</h3><p className="text-xs text-slate-400">Rename them, or untick any you don’t need. You can change their columns afterwards.</p></div>
        <ul className="space-y-2">{app.boards.map((b) => { const off = without.includes(b.key); return (
          <li key={b.key} className={`${card} space-y-2`}>
            <div className="flex items-center gap-3"><input type="checkbox" aria-label={`Include ${called(b.key)}`} checked={!off} onChange={(e) => setWithout(e.target.checked ? without.filter((k) => k !== b.key) : [...without, b.key])} className="h-4 w-4 shrink-0" /><input aria-label={`Name of ${b.name}`} disabled={off} className={`${input} disabled:opacity-50`} maxLength={76} value={called(b.key)} onChange={(e) => setNames({ ...names, [b.key]: e.target.value })} /></div>
            {!off && <><p className="text-xs text-slate-400">{b.about}</p><p className="text-xs text-slate-300">{b.columns.filter(([, , x]) => !(typeof x === 'string' && x.startsWith('>') && without.includes(x.slice(1)))).map(([n, , x]) => (typeof x === 'string' && x.startsWith('>') ? `${n} (from ${called(x.slice(1))})` : n)).join(', ')}</p></>}
          </li>); })}</ul>
      </div>
      {dashboards && !isLocked(scope) && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={dash} onChange={(e) => setDash(e.target.checked)} /> Put its charts on a dashboard of yours too</label>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Make it</button><button type="button" onClick={() => onClose()} className={quiet}>Back</button></div>
    </form>
  );
}

function Ready({ n, onDashboard }: { n: number; onDashboard?: () => void }) {
  return <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm"><span>It’s ready, with {n} {n === 1 ? 'board' : 'boards'}. Everything on it is yours to change, and it’s in your menu.</span>{onDashboard && <button onClick={onDashboard} className={quiet}>Open the dashboard</button>}</div>;
}

/** Asks for what a board insists on, then saves it all together. */
function Ask({ d, need, onDone, onMore }: { d: Data; need: NeedsMore; onDone: (ok: boolean) => void; /** One of the answers means something else has to be filled in too. */ onMore: (n: NeedsMore) => void }) {
  const [values, setValues] = useState<WorkItem['values']>({}), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('input, select, textarea')?.focus();
    // Esc is looked after by lib/dialogHelp.ts, which presses Cancel.
    return () => back?.focus?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(values), fields = need.fields.flatMap((id) => need.board.fields.find((f) => f.id === id) ?? []);
  const set = async (_i: WorkItem, field: string, value: unknown) => {
    const f = fields.find((x) => x.id === field)!, v = cleanValue(f, value);
    if (v === undefined && value !== undefined && value !== false && value !== '') { setError(`${f.name}: that doesn’t fit.`); return false; }
    const next = { ...latest.current }; if (v === undefined) delete next[field]; else next[field] = v;
    latest.current = next; setValues(next); setError(''); return true;
  };
  const save = async () => {
    // A box saves its words when it's left, and Enter or the button may come first.
    (document.activeElement as HTMLElement | null)?.blur();
    await new Promise((r) => setTimeout(r));
    const left = fields.filter((f) => latest.current[f.id] === undefined);
    if (left.length) return setError(`${left.map((f) => f.name).join(' and ')} still ${left.length === 1 ? 'needs' : 'need'} filling in.`);
    setBusy(true);
    try { await need.again(latest.current); onDone(true); } catch (e) { setBusy(false); if (e instanceof NeedsMore) onMore(e); else setError(why(e)); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4">
      <div ref={box} id="board-asking" role="dialog" aria-modal="true" aria-label={`Before saving ${need.item}`} className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
        <div><h2 className="text-base font-bold">Before you save “{need.item}”</h2><p className="text-xs text-slate-400">{need.board.name} needs {fields.length === 1 ? 'this' : 'these'} filled in.</p></div>
        {fields.map((f) => <div key={f.id} className={label}><span>{f.name}</span><Cell f={f} i={{ id: 'asking', boardId: need.board.id, name: need.item, values, createdAt: '', updatedAt: '' }} d={d} set={set} act={async (g) => { try { await g(); return true; } catch (e) { setError(why(e)); return false; } }} /></div>)}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex gap-2"><button disabled={busy} onClick={save} className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button onClick={() => onDone(false)} className={quiet}>Cancel</button></div>
      </div>
    </div>
  );
}

/** How many comments an item has. */
function Said({ n }: { n: number }) {
  return n ? <span className="ml-2 inline-flex items-center gap-0.5 align-middle text-xs font-normal text-slate-400"><MessageSquare aria-hidden="true" className="h-3 w-3" />{n}<span className="sr-only"> {n === 1 ? 'comment' : 'comments'}</span></span> : null;
}
/** The name someone has now, or the one they had if they've left. */
const who = (r: Ref, d: Data) => findRef(d.people, r)?.name ?? r.name;

function Comments({ me, d, board, item, comments, act }: { me: EmployeeProfile; d: Data; board: WorkBoard; item: WorkItem; comments: WorkComment[]; act: Act }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const self = d.people.find((p) => p.id === me.id) ?? me;
  const fresh = waitingFor(self, comments, d.seen).map((c) => c.id).join();
  useEffect(() => { if (fresh) markSeen(fresh.split(','), d.comments).catch(() => {}); }, [fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const others = d.people.filter((p) => p.id !== me.id && canOpen(board.scope, p, d.people));
  const send = async (e: React.FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); if (await act(() => addComment(self, item.id, text))) setText(''); setBusy(false); };
  return (
    <section aria-label="Comments" className="space-y-2 border-t border-slate-800 pt-3">
      <h3 className="text-sm font-bold">Comments</h3>
      {comments.length > 0 && <ul className="space-y-2">{comments.map((c) => (
        <li key={c.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5 text-sm">
          <p className="flex items-center justify-between gap-2 text-xs text-slate-400"><span><b className="text-slate-200">{isMe(c.by, self) ? 'You' : who(c.by, d)}</b>, {new Date(c.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
            {canRemove(c, self) && <button aria-label="Delete comment" onClick={() => { if (confirm('Delete this comment? This can’t be undone.')) act(() => removeComment(self, c.id)); }} className="p-0.5 hover:text-rose-300"><Trash2 className="h-3 w-3" /></button>}</p>
          <p className="whitespace-pre-wrap break-words">{c.text}</p>
        </li>))}</ul>}
      <form onSubmit={send} className="space-y-2">
        <textarea aria-label="Add a comment" rows={2} maxLength={MAX_COMMENT} className={input} placeholder={others.length ? 'Add a comment. Use @ and a name to point someone out.' : 'Add a comment'} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && text.trim()) e.stopPropagation(); /* don't lose what's half written */ }} />
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !text.trim()} className={`${btn} bg-emerald-500 text-slate-950`}>Comment</button>
          {others.length > 0 && <select aria-label="Mention someone" value="" onChange={(e) => { if (e.target.value) setText((x) => `${x}${x && !/\s$/.test(x) ? ' ' : ''}@${e.target.value} `); }} className={`${input} !w-auto !py-1.5 text-xs`}><option value="">Mention someone</option>{[...others].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}</select>}
        </div>
      </form>
    </section>
  );
}

const BAR: Record<Tone, string> = { grey: 'bg-slate-500', blue: 'bg-sky-500', amber: 'bg-amber-500', green: 'bg-emerald-500', red: 'bg-rose-500', purple: 'bg-violet-500' };
const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });

function RoadmapView({ board, items, onOpen }: { board: WorkBoard; items: WorkItem[]; onOpen: (id: string) => void }) {
  const dates = dateFields(board), groups = groupFields(board);
  const [start, setStart] = useState(startField(board)?.id ?? '');
  const [end, setEnd] = useState(endField(board)?.id ?? '');
  const [group, setGroup] = useState('');
  const has = (id: string) => (dates.some((f) => f.id === id) ? id : undefined);
  const r = roadmap(board, items, { start: has(start), end: has(end), group: group || undefined }, today());
  const colours = board.fields.find((f) => f.type === 'status');
  // Open at today: on a phone only a month or two fits.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current, names = el?.querySelector('li button')?.clientWidth ?? 0;
    if (el && r.today !== null) el.scrollLeft = ((el.scrollWidth - names) * r.today) / 100 - (el.clientWidth - names) / 2;
  }, [r.from, r.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (name: string, value: string, set: (v: string) => void, none: string, list: Field[]) => <label className="flex items-center gap-2 text-xs text-slate-300">{name}<select className={`${input} !w-auto`} value={value} onChange={(e) => set(e.target.value)}><option value="">{none}</option>{list.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">{pick('Starts', start, setStart, 'Not shown', dates)}{pick('Ends', end, setEnd, 'Not shown', dates)}{pick('Group by', group, setGroup, 'Nothing', groups)}</div>
      {!r.groups.length ? <p className={`${card} text-sm text-slate-400`}>Nothing here has a date to show yet.</p> : (
        <div ref={box} className="overflow-x-auto rounded-2xl border border-slate-800">
          <div style={{ minWidth: `${Math.max(40, 11 + r.months.length * 6)}rem` }}>
            <div aria-hidden="true" className="flex border-b border-slate-800 bg-slate-900 text-xs text-slate-400"><span className="sticky left-0 z-20 w-28 shrink-0 bg-slate-900 sm:w-44" /><span className="relative h-8 flex-1">{r.months.map((m) => <span key={m.left} className="absolute top-0 h-full truncate border-l border-slate-800 px-1.5 py-2" style={{ left: `${m.left}%`, width: `${m.width}%` }}>{m.label}</span>)}</span></div>
            {r.groups.map((g, n) => (
              <section key={n} aria-label={g.label || 'Items'}>
                {g.label && <h3 className="border-b border-slate-800 bg-slate-900/60 text-xs font-bold"><span className="sticky left-0 inline-block px-3 py-1.5">{g.label} <span className="font-normal text-slate-400">({g.bars.length})</span></span></h3>}
                <ul>{g.bars.map((b) => {
                  const what = `${b.point ? day(b.end) : `${day(b.start)} to ${day(b.end)}`}${b.backwards ? ', but it starts after that' : ''}${b.late ? ', late' : b.done ? ', finished' : ''}`;
                  return (
                    <li key={b.item.id} className="flex items-stretch border-b border-slate-800/60 last:border-0">
                      <button onClick={() => onOpen(b.item.id)} className="sticky left-0 z-10 w-28 shrink-0 bg-slate-950 px-3 py-1.5 text-left text-sm hover:text-amber-300 sm:w-44"><span className="block truncate" title={b.item.name}>{b.item.name}</span><span className={`block text-xs ${b.late || b.backwards ? 'text-rose-300' : 'text-slate-400'}`}>{what}</span></button>
                      <span aria-hidden="true" className="relative flex-1">
                        {r.months.map((m) => <span key={m.left} className="absolute inset-y-0 border-l border-slate-800/60" style={{ left: `${m.left}%` }} />)}
                        {r.today !== null && <span className="absolute inset-y-0 border-l-2 border-amber-400/70" style={{ left: `${r.today}%` }} />}
                        {b.point ? <span className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 ${BAR[b.tone]} ${b.late ? 'ring-2 ring-rose-300' : ''}`} style={{ left: `${b.left + b.width / 2}%` }} /> : <span className={`absolute top-1/2 h-4 min-w-1.5 -translate-y-1/2 rounded ${BAR[b.tone]} ${b.late ? 'ring-2 ring-rose-300' : ''} ${b.done ? 'opacity-60' : ''}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />}
                      </span>
                    </li>
                  );
                })}</ul>
              </section>
            ))}
          </div>
        </div>
      )}
      {r.groups.length > 0 && <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400"><span><span aria-hidden="true" className="mr-1.5 inline-block h-3 border-l-2 border-amber-400 align-middle" />Today</span>{colours?.options?.map((o) => <span key={o.id}><span aria-hidden="true" className={`mr-1.5 inline-block h-2 w-2 rounded-full ${BAR[o.tone]}`} />{o.label}</span>)}</p>}
      {(r.undated > 0 || r.outside > 0) && <p className="text-xs text-slate-400">{[r.undated ? `${r.undated} ${r.undated === 1 ? 'item has' : 'items have'} no date` : '', r.outside ? `${r.outside} ${r.outside === 1 ? 'is' : 'are'} more than a year back or two years ahead` : ''].filter(Boolean).join(', and ')}, so {r.undated + r.outside === 1 ? 'it isn’t' : 'they aren’t'} shown.</p>}
    </div>
  );
}

// ------------------------------------------------------------ the columns

function Designer({ me, people, boards, start, onClose }: { me: EmployeeProfile; people: EmployeeProfile[]; boards: Loaded[]; start: { board?: WorkBoard; name?: string; about?: string; fields?: Field[] }; onClose: (id?: string) => void }) {
  const was = start.board;
  const [name, setName] = useState(was?.name ?? start.name ?? '');
  const [about, setAbout] = useState(was?.about ?? start.about ?? '');
  const [scope, setScope] = useState(was?.scope ?? 'company');
  const [fields, setFields] = useState<Field[]>(was ? typed(was) : start.fields ?? []);
  const [sums, setSums] = useState<Sum[]>(was?.sums ?? []);
  const [checks, setChecks] = useState<Checks>(was?.checks ?? {});
  const [error, setError] = useState('');
  const patch = (id: string, p: Partial<Field>) => setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : p.deadline ? { ...f, deadline: undefined } : f)));
  const move = (n: number, by: number) => setFields((fs) => { const next = [...fs]; const [f] = next.splice(n, 1); next.splice(n + by, 0, f); return next; });
  const used = (f: Field) => boards.find((b) => b.board.id === was?.id)?.items.filter((i) => i.values[f.id] !== undefined).length ?? 0;
  const saved = (f: Field) => !!was?.fields.some((x) => x.id === f.id);
  // A shared board can't become a personal one.
  const scopes = was && isLocked(was.scope) ? [was.scope] : [...new Set([...(was ? [was.scope] : []), ...scopesFor(me, people).filter((s) => !was || was.scope.startsWith('personal:') || !s.startsWith('personal:'))])];
  const others = boards.filter((b) => b.board.id !== was?.id && (!isLocked(b.board.scope) || b.board.scope === scope));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    const gone = (was ? typed(was) : []).filter((f) => !fields.some((x) => x.id === f.id) && used(f));
    if (gone.length && !confirm(`Remove ${gone.map((f) => `“${f.name}”`).join(' and ')} and what’s in ${gone.length === 1 ? 'it' : 'them'}?`)) return;
    try { onClose((await saveWorkBoard(me, { name, about, scope, fields, sums, checks }, was?.id)).id); } catch (err) { setError(why(err)); }
  };
  return (
    <form onSubmit={save} aria-label={was ? 'Change the board' : 'New board'} className="max-w-3xl space-y-4 text-slate-100">
      <h2 className="text-lg font-bold">{was ? `Change ${was.name}` : 'New board'}</h2>
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Name<input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Vehicles" /></label>
        <label className={label}>Who it’s for<select className={input} value={scope} onChange={(e) => setScope(e.target.value)}>{scopes.map((s) => <option key={s} value={s}>{scopeLabel(s, people)}</option>)}</select></label>
        <label className={`${label} sm:col-span-2`}>What it’s for (optional)<input className={input} maxLength={300} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
      </div>
      <div className={`${card} space-y-3`}>
        <div><h3 className="text-sm font-bold">Columns</h3><p className="text-xs text-slate-400">Every item has a name. These are what else you keep about it.</p></div>
        <ol className="space-y-3">
          {fields.map((f, n) => (
            <li key={f.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label={`Column ${n + 1} name`} className={`${input} min-w-32 flex-1`} maxLength={60} value={f.name} onChange={(e) => patch(f.id, { name: e.target.value })} placeholder="Column name" />
                <select aria-label={`Column ${n + 1} type`} disabled={saved(f)} title={saved(f) ? 'The type is fixed once a column is saved. Add a new column to change it.' : undefined} className={`${input} !w-auto disabled:opacity-60`} value={f.type} onChange={(e) => { const type = e.target.value as FieldType; patch(f.id, { type, deadline: undefined, boardId: undefined, options: type === 'status' ? [{ id: newRecordId(), label: '', tone: 'grey' }] : undefined }); }}>{FIELD_TYPES.filter((x) => x !== 'item' || others.length || f.type === 'item').map((x) => <option key={x} value={x}>{FIELD_LABEL[x]}</option>)}</select>
                <button type="button" aria-label={`Move ${f.name || 'column'} up`} disabled={n === 0} onClick={() => move(n, -1)} className={quiet}><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Move ${f.name || 'column'} down`} disabled={n === fields.length - 1} onClick={() => move(n, 1)} className={quiet}><ArrowDown className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Remove ${f.name || 'column'}`} onClick={() => setFields(fields.filter((x) => x.id !== f.id))} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
              {f.type === 'date' && <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!f.deadline} onChange={(e) => patch(f.id, { deadline: e.target.checked || undefined })} /> This is the deadline: show items as late after it</label>}
              {f.type === 'item' && <label className={label}>Which board<select className={input} value={f.boardId ?? ''} onChange={(e) => patch(f.id, { boardId: e.target.value })}><option value="">Choose…</option>{others.map((b) => <option key={b.board.id} value={b.board.id}>{b.board.name}</option>)}</select></label>}
              {f.type === 'status' && <Options f={f} approver={canApprove(me)} onChange={(options) => patch(f.id, { options })} />}
              <CheckRow f={f} fields={fields} checks={checks} onChange={setChecks} />
            </li>
          ))}
        </ol>
        <button type="button" disabled={fields.length + sums.length >= MAX_FIELDS} onClick={() => setFields([...fields, { id: newRecordId(), name: '', type: 'text' }])} className={quiet}><Plus className="h-3.5 w-3.5" /> Add a column</button>
      </div>
      <SumsEditor id={was?.id} fields={fields} sums={sums} boards={boards} onChange={setSums} />
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>{was ? 'Save changes' : 'Make the board'}</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}

function Options({ f, approver, onChange }: { approver: boolean; f: Field; onChange: (o: NonNullable<Field['options']>) => void }) {
  const all = f.options ?? [];
  const patch = (id: string, p: Partial<(typeof all)[number]>) => onChange(all.map((o) => (o.id === id ? { ...o, ...p } : o)));
  return (
    <div className="space-y-1.5">
      {all.map((o, n) => (
        <div key={o.id} className="flex flex-wrap items-center gap-2">
          <input aria-label={`${f.name || 'Column'} choice ${n + 1}`} className={`min-w-32 flex-1 rounded-full border border-transparent px-3 py-1.5 text-xs font-semibold focus:border-amber-400 focus:outline-hidden ${TONE[o.tone]}`} maxLength={40} value={o.label} onChange={(e) => patch(o.id, { label: e.target.value })} placeholder="Choice" />
          <select aria-label={`Colour of ${o.label || `choice ${n + 1}`}`} className={`${input} !w-auto !py-1.5 text-xs`} value={o.tone} onChange={(e) => patch(o.id, { tone: e.target.value as Tone })}>{TONES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}</select>
          <label className="flex items-center gap-1 text-xs text-slate-300"><input type="checkbox" checked={!!o.done} onChange={(e) => patch(o.id, { done: e.target.checked || undefined })} /> Means finished</label>
          <label className="flex items-center gap-1 text-xs text-slate-300"><input type="checkbox" disabled={!approver} checked={!!o.manager} onChange={(e) => patch(o.id, { manager: e.target.checked || undefined })} /> Managers only</label>
          <button type="button" aria-label={`Remove ${o.label || `choice ${n + 1}`}`} onClick={() => onChange(all.filter((x) => x.id !== o.id))} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      <button type="button" disabled={all.length >= MAX_OPTIONS} onClick={() => onChange([...all, { id: newRecordId(), label: '', tone: 'grey' }])} className="text-xs font-semibold text-amber-300 hover:underline">Add a choice</button>
    </div>
  );
}
