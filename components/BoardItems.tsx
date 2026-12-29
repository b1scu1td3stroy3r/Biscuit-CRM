'use client';

// What boards have about a record, on the record itself: a customer's tickets on
// a “Cases” board, the snags for a job, the problems with a supplier. Shows
// nothing unless a board somebody can open has a column for that kind of record.

import React, { createContext, useContext, useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { LayoutList } from 'lucide-react';
import type { EmployeeProfile } from '../packages/storage/src/db';
import { About, AboutBoard, boardsAbout } from '../packages/storage/src/boardLinks';
import { keysOf, refToRow } from '../packages/storage/src/boardLinkStore';
import { NeedsMore } from '../packages/storage/src/boardSums';
import { dueOn, isDone, isLate, optionOf, Ref, statusFields, Tone } from '../packages/storage/src/workBoards';
import { addItem, loadWorkBoards, refTo } from '../packages/storage/src/workBoardStore';

/** Who's looking, and how to go to an item. Set once, around the whole app. */
export const BoardHost = createContext<{ me: EmployeeProfile | null; open: (boardId: string, itemId: string) => void }>({ me: null, open: () => {} });

const TONE: Record<Tone, string> = { grey: 'bg-slate-700 text-slate-100', blue: 'bg-sky-500/25 text-sky-200', amber: 'bg-amber-500/25 text-amber-200', green: 'bg-emerald-500/25 text-emerald-200', red: 'bg-rose-500/25 text-rose-200', purple: 'bg-violet-500/25 text-violet-200' };
const input = 'min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whether any board has something to say about this kind of record, for a screen that has to make room. */
export function useBoardLinks(kind: About): boolean {
  const { me } = useContext(BoardHost), [any, setAny] = useState(false);
  useEffect(() => { if (!me) return; const s = liveQuery(() => loadWorkBoards(me)).subscribe({ next: (b) => setAny(boardsAbout(kind, [], b).length > 0), error: () => setAny(false) }); return () => s.unsubscribe(); }, [me, kind]);
  return any;
}

export function BoardItems({ kind, id, leaving }: { kind: About; id: number | string; /** Asked before going to an item, if the screen has unsaved typing in it. */ leaving?: string }) {
  const { me, open } = useContext(BoardHost);
  const [d, setD] = useState<{ about: AboutBoard[]; name: string } | null>(null);
  const [form, setForm] = useState({ board: '', name: '' }), [error, setError] = useState(''), [all, setAll] = useState<string[]>([]);
  useEffect(() => {
    if (!me) return;
    const s = liveQuery(async () => { const k = await keysOf(kind, id); return k && { about: boardsAbout(kind, k.keys, await loadWorkBoards(me)), name: k.name }; }).subscribe({ next: setD, error: () => setD(null) });
    return () => s.unsubscribe();
  }, [me, kind, id]);
  if (!me || !d?.about.length) return null;
  const t = today(), to = d.about.find((a) => a.board.id === form.board) ?? d.about[0], some = d.about.filter((a) => a.items.length);
  const go = (boardId: string, itemId: string) => { if (!leaving || confirm(leaving)) open(boardId, itemId); };
  const add = async (e: React.MouseEvent | React.KeyboardEvent) => {
    e.preventDefault(); setError('');
    if (!form.name.trim()) return;
    try {
      const ref: Ref = kind === 'customer' ? await refTo('customer', Number(id)) : await refToRow(kind, { key: kind === 'stock' ? `local:${id}` : String(id), also: [], id, name: d.name, label: '' });
      await addItem(me, to.board.id, form.name, { [to.fields[0].id]: ref });
      setForm({ ...form, name: '' });
    } catch (err) { setError(err instanceof NeedsMore ? `${err.message} Add it on ${to.board.name} instead.` : why(err)); }
  };
  return (
    <section aria-label="On your boards" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-slate-100">
      <h3 className="flex items-center gap-2 text-sm font-bold"><LayoutList aria-hidden="true" className="h-4 w-4 text-amber-300" /> On your boards</h3>
      {!some.length && <p className="text-xs text-slate-400">Nothing on your boards about this yet.</p>}
      {some.map(({ board, items }) => {
        // What's left to do first, soonest first.
        const list = [...items].sort((a, b) => Number(isDone(board, a)) - Number(isDone(board, b)) || (dueOn(board, a) ?? '9').localeCompare(dueOn(board, b) ?? '9') || a.name.localeCompare(b.name)), status = statusFields(board)[0], more = all.includes(board.id);
        return (
          <div key={board.id} className="space-y-1">
            <h4 className="text-xs font-semibold text-slate-300">{board.name} <span className="font-normal text-slate-400">({items.length})</span></h4>
            <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">{list.slice(0, more ? undefined : 5).map((i) => { const o = optionOf(status, i), due = dueOn(board, i), late = isLate(board, i, t); return (
              <li key={i.id}><button type="button" onClick={() => go(board.id, i.id)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-800/50"><span className="min-w-0 flex-1 break-words">{i.name}</span>{due && <span className={`text-xs ${late ? 'text-rose-300' : 'text-slate-400'}`}>{due.split('-').reverse().join('/')}{late ? ', late' : ''}</span>}{o && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[o.tone]}`}>{o.label}</span>}</button></li>); })}</ul>
            {!more && list.length > 5 && <button type="button" onClick={() => setAll([...all, board.id])} className="text-xs text-amber-300 underline">Show all {list.length}</button>}
          </div>
        );
      })}
      {/* Not a form of its own: on some screens this sits inside one. */}
      <div className="flex flex-wrap gap-2">
        <input aria-label={`Add something to ${to.board.name}`} className={`${input} flex-1`} maxLength={200} placeholder={d.about.length > 1 ? 'Add something' : `Add to ${to.board.name}`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void add(e); }} />
        {d.about.length > 1 && <select aria-label="Which board to add it to" className={input} value={to.board.id} onChange={(e) => setForm({ ...form, board: e.target.value })}>{d.about.map((a) => <option key={a.board.id} value={a.board.id}>{a.board.name}</option>)}</select>}
        <button type="button" disabled={!form.name.trim()} onClick={add} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50">Add</button>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </section>
  );
}
