'use client';

// Boards people design themselves: pick a template or start blank, choose the
// columns, then work through the items as a table, as cards or by date.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, ChevronLeft, Download, Plus, Settings2, Trash2, X } from 'lucide-react';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { downloadCsv } from '../packages/storage/src/csv';
import { scopeOf } from '../packages/storage/src/progression';
import { scopeLabel } from '../packages/storage/src/whiteboard';
import { arrange, byDate, deadlineField, dueOn, Field, FIELD_LABEL, FIELD_TYPES, FieldType, fromTemplate, isDone, isLate, Look, MAX_FIELDS, MAX_OPTIONS, optionOf, Ref, safeLink, showValue, statusFields, summarise, TEMPLATES, Tone, TONES, toRows, totals, WHEN_LABEL, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { addItem, canDesign, deleteItem, deleteWorkBoard, findRef, loadWorkBoards, refTo, saveWorkBoard, setItem } from '../packages/storage/src/workBoardStore';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const TONE: Record<Tone, string> = { grey: 'bg-slate-700 text-slate-100', blue: 'bg-sky-500/25 text-sky-200', amber: 'bg-amber-500/25 text-amber-200', green: 'bg-emerald-500/25 text-emerald-200', red: 'bg-rose-500/25 text-rose-200', purple: 'bg-violet-500/25 text-violet-200' };
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Loaded = { board: WorkBoard; items: WorkItem[] };
interface Data { boards: Loaded[]; people: EmployeeProfile[]; contacts: Contact[] }
type Act = (f: () => Promise<unknown>) => Promise<boolean>;

export default function WorkBoards({ me }: { me: EmployeeProfile | null }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [design, setDesign] = useState<{ board?: WorkBoard; name?: string; about?: string; fields?: Field[] } | 'pick' | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!me) return;
    const s = liveQuery(async () => {
      const [boards, people, contacts] = await Promise.all([loadWorkBoards(me), db.employees.toArray(), db.contacts.toArray()]);
      return { boards, people: people.filter((p) => p.status !== 'Dormant'), contacts: contacts.filter((c) => !c.isDeleted) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me]);
  const act: Act = async (f) => { setError(''); try { await f(); return true; } catch (e) { setError(why(e)); return false; } };

  if (!me) return <p className="text-sm text-slate-400">Boards need your name on the team list first. Add yourself under your profile, then come back.</p>;
  if (failed) return <p role="alert" className="text-sm text-rose-300">Boards couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading boards…</p>;

  const here = d.boards.find((b) => b.board.id === open);
  if (design && design !== 'pick') {
    return <Designer me={me} people={d.people} boards={d.boards} start={design} onClose={(id) => { setDesign(null); if (id) setOpen(id); }} />;
  }
  if (here) return <BoardView key={here.board.id} me={me} d={d} {...here} error={error} act={act} onBack={() => { setOpen(null); setError(''); }} onDesign={() => { setError(''); setDesign({ board: here.board }); }} />;

  return (
    <section aria-label="Boards" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold">Boards</h2><p className="text-xs text-slate-400">Keep track of anything, with the columns your work needs.</p></div>
        {design !== 'pick' && <button onClick={() => setDesign('pick')} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> New board</button>}
      </div>
      {(design === 'pick' || !d.boards.length) && (
        <div className={card}>
          <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-sm font-bold">Start with</h3>{d.boards.length > 0 && <button onClick={() => setDesign(null)} className={quiet}>Cancel</button>}</div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {TEMPLATES.map((t) => (
              <li key={t.id}><button onClick={() => setDesign({ name: t.id === 'blank' ? '' : t.name, about: t.id === 'blank' ? '' : t.about, fields: fromTemplate(t, newRecordId) })} className="h-full w-full rounded-xl border border-slate-700 p-3 text-left hover:border-amber-400">
                <span className="block text-sm font-semibold">{t.name}</span><span className="block text-xs text-slate-400">{t.about}</span>
              </button></li>
            ))}
          </ul>
        </div>
      )}
      {d.boards.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {d.boards.map(({ board, items }) => {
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
      )}
    </section>
  );
}

// ---------------------------------------------------------------- one board

type View = 'table' | 'cards' | 'dates';

function BoardView({ me, d, board, items, error, act, onBack, onDesign }: { me: EmployeeProfile; d: Data; board: WorkBoard; items: WorkItem[]; error: string; act: Act; onBack: () => void; onDesign: () => void }) {
  const choices = statusFields(board), dates = board.fields.filter((f) => f.type === 'date');
  const [view, setView] = useState<View>(() => (window.innerWidth < 640 && choices.length ? 'cards' : 'table'));
  const [look, setLook] = useState<Look>({});
  const [group, setGroup] = useState(choices[0]?.id ?? '');
  const [dateId, setDateId] = useState(deadlineField(board)?.id ?? dates[0]?.id ?? '');
  const [itemId, setItemId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const t = today();
  const shown = useMemo(() => arrange(board, items, look), [board, items, look]);
  const sums = totals(board, shown);
  const inUse = new Map<string, string>();
  for (const f of board.fields) if (f.type === 'person') for (const i of items) { const r = i.values[f.id] as Ref | undefined; if (r) inUse.set(r.id, findRef(d.people, r)?.name ?? r.name); }
  const set = (i: WorkItem, field: string, value: unknown) => act(() => setItem(me, i.id, { field, value }));
  const by = choices.find((f) => f.id === group) ?? choices[0];
  const dateField = dates.find((f) => f.id === dateId) ?? dates[0];
  const item = items.find((i) => i.id === itemId);
  const views: [View, string][] = [['table', 'Table'], ...(choices.length ? [['cards', 'Cards'] as [View, string]] : []), ...(dates.length ? [['dates', 'Dates'] as [View, string]] : [])];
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
          <button onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> All boards</button>
          <h2 className="text-lg font-bold">{board.name}</h2>
          <p className="text-xs text-slate-400">{board.about ? `${board.about} ` : ''}{scopeLabel(board.scope, d.people)}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => downloadCsv(toRows(board, shown), `${board.name.replace(/[^\w -]/g, '').trim() || 'board'}.csv`)} className={quiet}><Download className="h-3.5 w-3.5" /> Spreadsheet</button>
          {canDesign(board, me) && <button onClick={onDesign} className={quiet}><Settings2 className="h-3.5 w-3.5" /> Columns</button>}
          {canDesign(board, me) && <button aria-label="Delete board" onClick={async () => { if (confirm(`Delete “${board.name}” and its ${items.length} ${items.length === 1 ? 'item' : 'items'}${board.scope.startsWith('personal:') ? '' : ', for everyone'}? This can’t be undone.`) && await act(() => deleteWorkBoard(me, board.id))) onBack(); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      </div>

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
      {!shown.length && <p className={`${card} text-sm text-slate-400`}>{items.length ? 'Nothing matches.' : 'Nothing here yet. Add the first item above.'}</p>}

      {now === 'table' && shown.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-800">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-slate-900 text-xs text-slate-400"><tr>
              <th scope="col" aria-sort={look.sort?.field === 'name' ? (look.sort.down ? 'descending' : 'ascending') : undefined} className="min-w-48 bg-slate-900 px-3 py-2 text-left sm:sticky sm:left-0 sm:z-10">{head('name', 'Name')}</th>
              {board.fields.map((f) => <th key={f.id} scope="col" aria-sort={look.sort?.field === f.id ? (look.sort.down ? 'descending' : 'ascending') : undefined} className="whitespace-nowrap px-2 py-2 text-left">{head(f.id, f.name)}</th>)}
            </tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className="border-t border-slate-800">
                  <th scope="row" className="bg-slate-950 px-3 py-1 text-left font-semibold sm:sticky sm:left-0 sm:z-10"><button onClick={() => setItemId(i.id)} className="text-left hover:text-amber-300 hover:underline">{i.name}</button>{isLate(board, i, t) && <span className="ml-2 text-xs font-normal text-rose-300">Late</span>}</th>
                  {board.fields.map((f) => <td key={f.id} className="px-1 py-1"><Cell compact f={f} i={i} d={d} set={set} act={act} onOpen={() => setItemId(i.id)} /></td>)}
                </tr>
              ))}
            </tbody>
            {Object.keys(sums).length > 0 && <tfoot className="border-t border-slate-700 bg-slate-900 text-xs text-slate-300"><tr><td className="bg-slate-900 px-3 py-2 sm:sticky sm:left-0">{shown.length} {shown.length === 1 ? 'item' : 'items'}</td>{board.fields.map((f) => <td key={f.id} className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{sums[f.id]}</td>)}</tr></tfoot>}
          </table>
        </div>
      )}

      {now === 'cards' && by && shown.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-2">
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
                      <button onClick={() => setItemId(i.id)} className="block text-left text-sm font-semibold hover:text-amber-300">{i.name}</button>
                      {board.fields.filter((f) => f.id !== by.id && !f.deadline && f.type !== 'notes' && i.values[f.id] !== undefined).slice(0, 4).map((f) => <p key={f.id} className="truncate text-xs text-slate-300"><span className="text-slate-500">{f.name}:</span> {nameOf(f, i, d)}</p>)}
                      {due && <p className={`text-xs ${isLate(board, i, t) ? 'font-semibold text-rose-300' : 'text-slate-400'}`}>{deadlineField(board)!.name}: {showValue(deadlineField(board)!, due)}{isLate(board, i, t) ? ', late' : ''}</p>}
                      <select aria-label={`Move ${i.name}`} value={o.id} onChange={(e) => set(i, by.id, e.target.value || undefined)} className="w-full rounded-md border border-slate-800 bg-slate-900 px-1.5 py-1 text-xs text-slate-300">{!o.id && <option value="">Not set</option>}{by.options!.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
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

      {item && <ItemPanel board={board} item={item} d={d} error={error} set={set} act={act} me={me} onClose={() => { setItemId(null); act(async () => {}); }} />}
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
  return showValue(f, i.values[f.id]);
}

function Cell({ f, i, d, set, act, compact, onOpen }: { f: Field; i: WorkItem; d: Data; set: (i: WorkItem, field: string, value: unknown) => Promise<boolean>; act: Act; compact?: boolean; onOpen?: () => void }) {
  const v = i.values[f.id];
  const box = compact ? 'w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm text-slate-100 hover:border-slate-700 focus:border-amber-400 focus:bg-slate-950 focus:outline-hidden' : input;
  const name = compact ? `${f.name}, ${i.name}` : f.name;
  const save = (x: unknown) => set(i, f.id, x);

  if (f.type === 'status') {
    const o = optionOf(f, i);
    return <select aria-label={name} value={o?.id ?? ''} onChange={(e) => save(e.target.value || undefined)} className={compact ? `min-w-28 rounded-full border-0 px-2.5 py-1 text-xs font-semibold ${o ? TONE[o.tone] : 'bg-slate-900 text-slate-400'}` : input}><option value="" className="bg-slate-900 text-slate-100">{compact ? '' : 'Not set'}</option>{f.options!.map((x) => <option key={x.id} value={x.id} className="bg-slate-900 text-slate-100">{x.label}</option>)}</select>;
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
  if (f.type === 'notes' && compact) return <button aria-label={name} onClick={onOpen} className="block max-w-56 truncate px-2 py-1.5 text-left text-sm text-slate-300 hover:text-white">{v ? String(v) : <span className="text-slate-600">Add notes</span>}</button>;
  return <Typed key={`${f.id}:${String(v ?? '')}`} f={f} v={v as string | number | undefined} box={box} name={name} compact={compact} save={save} />;
}

/** A box that saves when you leave it or press Enter. */
function Typed({ f, v, box, name, compact, save }: { f: Field; v: string | number | undefined; box: string; name: string; compact?: boolean; save: (x: unknown) => Promise<boolean> }) {
  const was = v === undefined ? '' : String(v);
  const [text, setText] = useState(was);
  const done = async () => { if (text !== was && !(await save(text.trim() === '' ? undefined : text))) setText(was); };
  const key = (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' && f.type !== 'notes') (e.target as HTMLElement).blur(); if (e.key === 'Escape') { setText(was); e.stopPropagation(); } };
  const all = { 'aria-label': name, value: text, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(e.target.value), onBlur: done, onKeyDown: key };
  if (f.type === 'notes') return <textarea rows={4} maxLength={5000} className={box} {...all} />;
  const num = ['number', 'money', 'hours', 'percent'].includes(f.type);
  const link = f.type === 'link' && was ? safeLink(was) : null;
  const unit = f.type === 'money' ? '£' : f.type === 'hours' ? 'h' : f.type === 'percent' ? '%' : '';
  return (
    <span className="flex items-center gap-1">
      {unit === '£' && <span className="text-xs text-slate-500">£</span>}
      <input type={f.type === 'date' ? 'date' : 'text'} inputMode={num ? 'decimal' : f.type === 'link' ? 'url' : undefined} maxLength={f.type === 'text' ? 200 : 500} className={`${box} ${compact ? (num ? '!w-24 tabular-nums' : 'min-w-36') : ''}`} {...all} />
      {unit && unit !== '£' && <span className="text-xs text-slate-500">{unit}</span>}
      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs text-amber-300 underline">Open</a>}
    </span>
  );
}

function ItemPanel({ board, item, d, error, set, act, me, onClose }: { board: WorkBoard; item: WorkItem; d: Data; error: string; set: (i: WorkItem, field: string, value: unknown) => Promise<boolean>; act: Act; me: EmployeeProfile; onClose: () => void }) {
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    document.getElementById('board-item-close')?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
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
        {board.fields.map((f) => <div key={f.id} className={f.type === 'tick' ? 'flex flex-row-reverse items-center justify-end gap-2 text-xs text-slate-300' : label}><span>{f.name}</span><Cell f={f} i={item} d={d} set={set} act={act} /></div>)}
        <p className="text-xs text-slate-500">{item.createdBy ? `Added by ${item.createdBy}` : 'Added'} on {item.createdAt.slice(0, 10).split('-').reverse().join('/')}{isDone(board, item) ? '. Finished.' : '.'} Changes save as you go.</p>
        <button onClick={async () => { if (confirm(`Delete “${item.name}”? This can’t be undone.`) && await act(() => deleteItem(me, item.id))) onClose(); }} className={`${quiet} text-rose-300`}><Trash2 className="h-3.5 w-3.5" /> Delete item</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ the columns

function Designer({ me, people, boards, start, onClose }: { me: EmployeeProfile; people: EmployeeProfile[]; boards: Loaded[]; start: { board?: WorkBoard; name?: string; about?: string; fields?: Field[] }; onClose: (id?: string) => void }) {
  const was = start.board;
  const [name, setName] = useState(was?.name ?? start.name ?? '');
  const [about, setAbout] = useState(was?.about ?? start.about ?? '');
  const [scope, setScope] = useState(was?.scope ?? 'company');
  const [fields, setFields] = useState<Field[]>(was?.fields ?? start.fields ?? []);
  const [error, setError] = useState('');
  const patch = (id: string, p: Partial<Field>) => setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : p.deadline ? { ...f, deadline: undefined } : f)));
  const move = (n: number, by: number) => setFields((fs) => { const next = [...fs]; const [f] = next.splice(n, 1); next.splice(n + by, 0, f); return next; });
  const used = (f: Field) => boards.find((b) => b.board.id === was?.id)?.items.filter((i) => i.values[f.id] !== undefined).length ?? 0;
  const saved = (f: Field) => !!was?.fields.some((x) => x.id === f.id);
  const scopes = [...new Set([...(was ? [was.scope] : []), 'company', me.department, ...(me.id != null && scopeOf(me, people).length ? [`team:${me.id}`] : []), ...(me.primaryManagerId ? [`team:${me.primaryManagerId}`] : []), ...(me.id != null && (!was || was.scope.startsWith('personal:')) ? [`personal:${me.id}`] : [])])];
  const others = boards.filter((b) => b.board.id !== was?.id);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    const gone = was?.fields.filter((f) => !fields.some((x) => x.id === f.id) && used(f)) ?? [];
    if (gone.length && !confirm(`Remove ${gone.map((f) => `“${f.name}”`).join(' and ')} and what’s in ${gone.length === 1 ? 'it' : 'them'}?`)) return;
    try { onClose((await saveWorkBoard(me, { name, about, scope, fields }, was?.id)).id); } catch (err) { setError(why(err)); }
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
              {f.type === 'status' && <Options f={f} onChange={(options) => patch(f.id, { options })} />}
            </li>
          ))}
        </ol>
        <button type="button" disabled={fields.length >= MAX_FIELDS} onClick={() => setFields([...fields, { id: newRecordId(), name: '', type: 'text' }])} className={quiet}><Plus className="h-3.5 w-3.5" /> Add a column</button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>{was ? 'Save changes' : 'Make the board'}</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}

function Options({ f, onChange }: { f: Field; onChange: (o: NonNullable<Field['options']>) => void }) {
  const all = f.options ?? [];
  const patch = (id: string, p: Partial<(typeof all)[number]>) => onChange(all.map((o) => (o.id === id ? { ...o, ...p } : o)));
  return (
    <div className="space-y-1.5">
      {all.map((o, n) => (
        <div key={o.id} className="flex flex-wrap items-center gap-2">
          <input aria-label={`${f.name || 'Column'} choice ${n + 1}`} className={`min-w-32 flex-1 rounded-full border border-transparent px-3 py-1.5 text-xs font-semibold focus:border-amber-400 focus:outline-hidden ${TONE[o.tone]}`} maxLength={40} value={o.label} onChange={(e) => patch(o.id, { label: e.target.value })} placeholder="Choice" />
          <select aria-label={`Colour of ${o.label || `choice ${n + 1}`}`} className={`${input} !w-auto !py-1.5 text-xs`} value={o.tone} onChange={(e) => patch(o.id, { tone: e.target.value as Tone })}>{TONES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}</select>
          <label className="flex items-center gap-1 text-xs text-slate-300"><input type="checkbox" checked={!!o.done} onChange={(e) => patch(o.id, { done: e.target.checked || undefined })} /> Means finished</label>
          <button type="button" aria-label={`Remove ${o.label || `choice ${n + 1}`}`} onClick={() => onChange(all.filter((x) => x.id !== o.id))} className="p-1 text-slate-400 hover:text-rose-300"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      <button type="button" disabled={all.length >= MAX_OPTIONS} onClick={() => onChange([...all, { id: newRecordId(), label: '', tone: 'grey' }])} className="text-xs font-semibold text-amber-300 hover:underline">Add a choice</button>
    </div>
  );
}
