'use client';

// Boards → All projects: every project from every board, the ones needing
// attention first, and why.

import React, { useMemo, useState } from 'react';
import { ChevronLeft, CircleAlert, CircleCheck, Download, Eye, Flag } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import type { EmployeeProfile } from '../packages/storage/src/db';
import { downloadCsv } from '../packages/storage/src/csv';
import { Health, HEALTH_LABEL, portfolioRows, portfolioTotals, projects } from '../packages/storage/src/portfolio';
import type { Ref, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { findRef } from '../packages/storage/src/workBoardStore';
import { home } from '../packages/storage/src/homeCurrency';

const quiet = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 transition hover:bg-slate-700';
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const uk = (d?: string) => d?.split('-').reverse().join('/') ?? '';
const TONE: Record<Health, string> = { attention: 'text-rose-300', watch: 'text-amber-300', ok: 'text-emerald-300', done: 'text-slate-400' };
const ICON: Record<Health, React.ReactNode> = { attention: <CircleAlert className="h-3.5 w-3.5" />, watch: <Eye className="h-3.5 w-3.5" />, ok: <CircleCheck className="h-3.5 w-3.5" />, done: <Flag className="h-3.5 w-3.5" /> };
const ORDER: Health[] = ['attention', 'watch', 'ok', 'done'];

export default function Portfolio({ boards, people, onBack, onOpen }: { boards: { board: WorkBoard; items: WorkItem[] }[]; people: EmployeeProfile[]; onBack: () => void; onOpen: (boardId: string, itemId: string) => void }) {
  const today = new Date().toLocaleDateString('sv-SE');
  const all = useMemo(() => projects(boards, today), [boards, today]);
  const [show, setShow] = useState<Health | 'open'>('open');
  const [on, setOn] = useState('');
  const name = (r: Ref) => findRef(people, r)?.name ?? r.name;
  const here = all.filter((p) => !on || p.board.id === on);
  const t = portfolioTotals(here), list = here.filter((p) => (show === 'open' ? p.health !== 'done' : p.health === show));
  const open = portfolioTotals(here.filter((p) => p.health !== 'done'));
  const names = [...new Map(all.map((p) => [p.board.id, p.board.name]))];
  return (
    <section aria-label="All projects" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><button onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"><ChevronLeft className="h-3.5 w-3.5" /> All boards</button><h2 className="text-lg font-bold">All projects</h2><p className="text-xs text-slate-400">From every board you can open that has a deadline and a budget or progress.</p></div>
        <button onClick={() => downloadCsv(portfolioRows(list, name), 'projects.csv')} className={quiet}><Download className="h-3.5 w-3.5" /> Spreadsheet</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button aria-pressed={show === 'open'} onClick={() => setShow('open')} className={show === 'open' ? `${quiet} !bg-slate-200 !text-slate-950` : quiet}>Not finished ({t.count.attention + t.count.watch + t.count.ok})</button>
        {ORDER.map((h) => <button key={h} aria-pressed={show === h} onClick={() => setShow(h)} className={show === h ? `${quiet} !bg-slate-200 !text-slate-950` : quiet}>{HEALTH_LABEL[h]} ({t.count[h]})</button>)}
        {names.length > 1 && <select aria-label="Which board" value={on} onChange={(e) => setOn(e.target.value)} className={input}><option value="">Every board</option>{names.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
      </div>
      {open.budgeted > 0 && <p className="text-sm text-slate-300">Not finished: <b className="tabular-nums">{gbp(open.spent)}</b> spent of <b className="tabular-nums">{gbp(open.budget)}</b>, across {open.budgeted} with a budget.</p>}
      {!list.length ? <p className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">{here.length ? 'None like that.' : 'No projects yet.'}</p> : (
        <ul className="space-y-2">
          {list.map((p) => (
            <li key={p.item.id}><button onClick={() => onOpen(p.board.id, p.item.id)} className="grid w-full gap-x-6 gap-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-left hover:border-slate-600 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <span className="min-w-0">
                <span className="block text-sm font-bold">{p.item.name}</span>
                <span className="block text-xs text-slate-400">{[p.board.name, p.status, p.person && name(p.person)].filter(Boolean).join(', ')}</span>
                <span className={`mt-1 flex items-start gap-1.5 text-xs font-semibold ${TONE[p.health]}`}><span className="mt-0.5 shrink-0">{ICON[p.health]}</span><span>{HEALTH_LABEL[p.health]}{p.why.length ? `: ${p.why.join(', ')}` : ''}</span></span>
              </span>
              <span className="text-xs text-slate-300">{p.progress !== undefined && <><span className="mb-1 flex justify-between"><span>Progress</span><b className="tabular-nums">{p.progress}%</b></span><span className="block h-1.5 overflow-hidden rounded-full bg-slate-800"><span className="block h-full bg-sky-500" style={{ width: `${p.progress}%` }} /></span></>}{p.due && <span className="mt-1 block text-slate-400">Due {uk(p.due)}</span>}</span>
              <span className="text-xs text-slate-300">{p.budget !== undefined && <><span className="mb-1 flex justify-between"><span>{p.spent === undefined ? 'Budget' : 'Spent'}</span><b className="tabular-nums">{p.spent === undefined ? gbp(p.budget) : `${gbp(p.spent)} of ${gbp(p.budget)}`}</b></span>{p.spent !== undefined && <span className="block h-1.5 overflow-hidden rounded-full bg-slate-800"><span className={`block h-full ${p.spent > p.budget ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${p.budget ? Math.min(100, (p.spent / p.budget) * 100) : p.spent ? 100 : 0}%` }} /></span>}</>}</span>
            </button></li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">Spent adds up the cost columns on boards linked to the project. It isn’t taken from your accounts.</p>
    </section>
  );
}
