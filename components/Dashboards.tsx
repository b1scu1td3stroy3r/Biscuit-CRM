'use client';

// Dashboards made of tiles: money, stock, delivery, team and customers side by
// side, plus charts of any board. For managers, Finance and the MD.

import { isLocked } from '../packages/storage/src/privateApps';
import { useCosts } from './useCosts';
import { useInMoney } from './InMoney';
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, ArrowRight, Plus, Settings2, Trash2, TriangleAlert } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { allowedTiles, BoardChart, boardChart, cleanDashboards, Dashboard, DASH_KEY, Group, MAX_DASHBOARDS, MAX_TILES, Records, Row, Shown, splitFields, starter, sumFields, Tile, tileKind } from '../packages/storage/src/dashboards';
import type { Area } from '../packages/storage/src/briefing';
import { cleanDoc } from '../packages/storage/src/documents';
import Briefing from './Briefing';
import { loadStructure } from '../packages/storage/src/approvals';
import { loadLeaveSettings, ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { scopeOf } from '../packages/storage/src/progression';
import { findRef, loadWorkBoards } from '../packages/storage/src/workBoardStore';
import { collectWork, HOURS_KEY, Pattern } from '../packages/storage/src/workload';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';

type Data = Omit<Records, 'pattern'> & { saved: Dashboard[] };

export default function Dashboards({ me, money, first: opening, onGo }: { onGo?: (a: Area) => (() => void) | undefined; me: EmployeeProfile | null; money: boolean; /** One to open on. */ first?: string | null }) {
  const [d, setD] = useState<Data | null>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(opening ?? null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!me) return;
    Promise.all([loadLeaveSettings(), ourBankHolidays(), db.settings.get(HOURS_KEY)])
      .then(([s, bankHolidays, h]) => setPattern({ workDays: s.workDays, bankHolidays, hoursPerDay: Number(h?.value) > 0 ? Number(h!.value) : 7.5 })).catch(() => setFailed(true));
    const s = liveQuery(async (): Promise<Data> => {
      const [quotes, invoices, contacts, orders, jobs, repeats, ledger, stock, tickets, people, leave, tasks, boards, saved, setup, documents, posts] = await Promise.all([
        db.quotes.toArray(), db.invoices.toArray(), db.contacts.toArray(), db.table('dispatchOrders').toArray(), db.jobs.toArray(), db.recurringInvoices.toArray(), db.journalEntries.toArray(), db.inventory.toArray(),
        db.customerTickets.toArray(), db.employees.toArray(), db.leaveRequests.toArray(), db.tasks.toArray(), loadWorkBoards(me).then((l) => l.filter((b) => !isLocked(b.board.scope))), db.settings.get(DASH_KEY), loadStructure(), db.documents.toArray(), onGo?.('social') ? db.socialPosts.toArray() : []]);
      const mine = people.find((p) => p.id === me.id), team = [...(mine ? [mine] : []), ...scopeOf(me, people)].filter((p) => p.status !== 'Dormant'), ids = new Set(team.map((p) => p.id));
      return { quotes, invoices, contacts, orders, jobs, repeats, ledger, stock, tickets, boards, team, leave, targets: setup.tickets, documents: documents.flatMap((x) => cleanDoc(x) ?? []), posts, saved: cleanDashboards(saved?.value), work: collectWork({ people, jobs, tasks, boards, find: (r) => findRef(people, r) }).filter((w) => w.personId != null && ids.has(w.personId)) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [me]);
  const first = useMemo(() => starter(money, newRecordId), [money]), costs = useCosts(), inMoney = useInMoney();
  if (!me) return <p className="text-sm text-slate-400">Dashboards need your name on the team list first. Add yourself under your profile, then come back.</p>;
  if (failed) return <p role="alert" className="text-sm text-rose-300">The dashboard couldn’t be loaded. Reload the page to try again.</p>;
  if (!d || !pattern) return <p className="text-sm text-slate-400">Adding it up…</p>;

  const all = d.saved.length ? d.saved : [first];
  const dash = all.find((x) => x.id === open) ?? all[0];
  const records: Records = { ...d, pattern, ...(costs.hidden ? { costsWith: costs.ask } : {}), ...(inMoney ? { ledger: [], booksWith: inMoney.ask } : {}) };
  const today = new Date().toLocaleDateString('sv-SE');
  const save = async (next: Dashboard[]) => { setError(''); try { await db.settings.put({ key: DASH_KEY, value: next, updatedAt: new Date().toISOString() }); return true; } catch { setError('That couldn’t be saved. Try again.'); return false; } };
  const change = (p: Partial<Dashboard>) => save(all.map((x) => (x.id === dash.id ? { ...x, ...p } : x)));
  const move = (n: number, by: number) => { const tiles = [...dash.tiles]; const [t] = tiles.splice(n, 1); tiles.splice(n + by, 0, t); change({ tiles }); };
  const make = async () => { const x = { id: newRecordId(), name: 'New dashboard', tiles: [] }; if (await save([...all, x])) { setOpen(x.id); setEditing(true); } };
  const hidden = dash.tiles.filter((t) => 'kind' in t && tileKind(t.kind)?.money && !money).length;
  return (
    <section aria-label="Dashboards" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold">Dashboards</h2><p className="text-xs text-slate-400">The figures that matter to you, from every part of the business.</p></div>
        <div className="flex gap-2">
          <button aria-pressed={editing} onClick={() => setEditing(!editing)} className={editing ? `${btn} bg-emerald-500 text-slate-950` : quiet}><Settings2 className="h-3.5 w-3.5" /> {editing ? 'Done' : 'Change'}</button>
          <button onClick={make} disabled={all.length >= MAX_DASHBOARDS} className={quiet}><Plus className="h-3.5 w-3.5" /> New dashboard</button>
        </div>
      </div>
      {!editing && <Briefing records={records} money={money} today={today} onGo={onGo} />}
      {all.length > 1 && <div className="flex flex-wrap gap-2">{all.map((x) => <button key={x.id} aria-pressed={x.id === dash.id} onClick={() => setOpen(x.id)} className={x.id === dash.id ? `${btn} bg-slate-200 text-slate-950` : quiet}>{x.name}</button>)}</div>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {editing && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className={label}>Name<input key={dash.id} className={input} maxLength={60} defaultValue={dash.name} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== dash.name) change({ name }); }} /></label>
            {all.length > 1 && <button onClick={() => { if (confirm(`Delete the “${dash.name}” dashboard? What it shows isn’t affected.`)) save(all.filter((x) => x.id !== dash.id)); }} className={quiet}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
          </div>
          <AddTile full={dash.tiles.length >= MAX_TILES} money={money} has={dash.tiles} boards={d.boards} onAdd={(t) => change({ tiles: [...dash.tiles, t] })} />
          <p className="text-xs text-slate-500">Dashboards stay on this computer and in its backups.</p>
        </div>
      )}
      {!dash.tiles.length && <p className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">Nothing on this one yet. {editing ? 'Add a tile above.' : 'Press Change to add some.'}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {dash.tiles.map((t, n) => {
          const kind = 'kind' in t ? tileKind(t.kind) : undefined;
          if (kind?.money && !money) return null;
          const c = 'chart' in t ? boardChart(t.chart, d.boards) : null;
          const title = kind?.name ?? c?.title ?? 'Chart of a board';
          let shown: Shown | null = null;
          try { shown = kind ? kind.show(records, today) : c?.shown ?? null; } catch { shown = null; }
          const wide = shown?.kind !== 'figure';
          return (
            <article key={t.id} aria-label={title} className={`min-w-0 space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 ${wide ? 'sm:col-span-2' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-300">{title}</h3>
                {editing && <span className="flex shrink-0 gap-1">
                  <button aria-label={`Move ${title} back`} disabled={!n} onClick={() => move(n, -1)} className="rounded p-1 text-slate-400 hover:text-white disabled:opacity-30"><ArrowLeft className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Move ${title} on`} disabled={n === dash.tiles.length - 1} onClick={() => move(n, 1)} className="rounded p-1 text-slate-400 hover:text-white disabled:opacity-30"><ArrowRight className="h-3.5 w-3.5" /></button>
                  <button aria-label={`Remove ${title}`} onClick={() => change({ tiles: dash.tiles.filter((x) => x.id !== t.id) })} className="rounded p-1 text-slate-400 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
                </span>}
              </div>
              {shown ? <Show s={shown} /> : <p className="text-xs text-slate-400">{kind ? 'This couldn’t be worked out from what’s recorded.' : 'The board or a column this used has gone, or isn’t shared with you.'}</p>}
            </article>
          );
        })}
      </div>
      {hidden > 0 && <p className="text-xs text-slate-500">{hidden} {hidden === 1 ? 'tile is' : 'tiles are'} hidden, because your sign-in doesn’t include the business’s money.</p>}
    </section>
  );
}

export function Show({ s }: { s: Shown }) {
  if (s.kind === 'figure') return <><p className="text-3xl font-bold tracking-tight">{s.text}</p>{s.note && <p className={`flex items-start gap-1 text-xs ${s.warn ? 'text-amber-200' : 'text-slate-400'}`}>{s.warn && <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />}{s.note}</p>}</>;
  if (s.kind === 'list') return s.rows.length ? <><ul className="divide-y divide-slate-800 text-sm">{s.rows.map((r, n) => <li key={n} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{r.label}</span><span className="shrink-0 text-xs text-slate-300">{r.text}</span></li>)}</ul>{s.more > 0 && <p className="text-xs text-slate-400">And {s.more} more.</p>}</> : <p className="text-sm text-slate-400">{s.empty}</p>;
  if (!s.rows.length) return <p className="text-sm text-slate-400">Nothing to show yet.</p>;
  return <>{s.kind === 'bars' ? <Bars rows={s.rows} /> : <Columns rows={s.rows} />}{s.note && <p className="text-xs text-slate-400">{s.note}</p>}</>;
}

/** Bars with their values written beside them. The scale starts at nothing. */
function Bars({ rows }: { rows: Row[] }) {
  const top = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  return (
    <ul className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-x-2 gap-y-1.5 text-xs">
      {rows.map((r, n) => (
        <li key={n} className="contents">
          <span className="truncate text-slate-300" title={r.label}>{r.label}</span>
          <span aria-hidden="true" className="block h-3"><span className="block h-full rounded-r bg-sky-500" style={{ width: `${(Math.max(0, r.value) / top) * 100}%` }} /></span>
          <span className="text-right tabular-nums text-slate-100">{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Months side by side, losses below the line. Point at one, or tab to it, for its figure. */
function Columns({ rows }: { rows: Row[] }) {
  const [at, setAt] = useState<number | null>(null);
  const up = Math.max(...rows.map((r) => r.value), 0), down = Math.max(...rows.map((r) => -r.value), 0), all = up + down || 1;
  const zero = (up / all) * 100, now = rows[at ?? rows.length - 1];
  return (
    <div>
      <p aria-live="polite" className="mb-2 text-sm"><b className="tabular-nums">{now.text}</b> <span className="text-xs text-slate-400">{now.label}</span></p>
      <div className="relative flex h-32" onMouseLeave={() => setAt(null)}>
        <span aria-hidden="true" className="absolute inset-x-0 border-t border-slate-600" style={{ top: `${zero}%` }} />
        {rows.map((r, n) => (
          <button key={n} type="button" aria-label={`${r.label}: ${r.text}`} onMouseEnter={() => setAt(n)} onFocus={() => setAt(n)} onBlur={() => setAt(null)} className="relative h-full flex-1 rounded focus-visible:outline-2 focus-visible:outline-amber-400">
            <span className={`absolute inset-x-[2px] mx-auto max-w-6 ${r.value < 0 ? 'rounded-b' : 'rounded-t'} ${n === (at ?? rows.length - 1) ? 'bg-sky-300' : 'bg-sky-500'}`} style={{ top: `${r.value < 0 ? zero : zero - (r.value / all) * 100}%`, height: `${(Math.abs(r.value) / all) * 100}%` }} />
          </button>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex justify-between text-xs text-slate-400"><span>{rows[0].label}</span><span>{rows[rows.length - 1].label}</span></div>
    </div>
  );
}

function AddTile({ full, money, has, boards, onAdd }: { full: boolean; money: boolean; has: Tile[]; boards: Records['boards']; onAdd: (t: Tile) => void }) {
  const left = allowedTiles(money).filter((k) => !has.some((t) => 'kind' in t && t.kind === k.id));
  if (full) return <p className="text-xs text-slate-400">This dashboard is full. Remove a tile, or start another dashboard.</p>;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-bold">Add a tile</h3>
        {(['Money', 'Stock', 'Delivery', 'Team', 'Customers'] as Group[]).map((g) => { const mine = left.filter((k) => k.group === g); return mine.length > 0 && <div key={g} className="flex flex-wrap items-center gap-2"><span className="w-20 text-xs text-slate-400">{g}</span>{mine.map((k) => <button key={k.id} onClick={() => onAdd({ id: newRecordId(), kind: k.id })} className={quiet}><Plus className="h-3 w-3" /> {k.name}</button>)}</div>; })}
      </div>
      <ChartPicker title="Or chart a board" boards={boards} onAdd={(chart) => onAdd({ id: newRecordId(), chart })} />
    </div>
  );
}

/** Chooses what to chart from someone's boards. */
export function ChartPicker({ title, boards, onAdd }: { title: string; boards: Records['boards']; onAdd: (c: BoardChart) => void }) {
  const usable = boards.filter((b) => splitFields(b.board).length);
  const [c, setC] = useState<Partial<BoardChart>>({});
  const board = usable.find((b) => b.board.id === c.boardId)?.board;
  if (!usable.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold">{title}</h3>
      <div className="grid items-end gap-3 sm:grid-cols-4">
        <label className={label}>Board<select className={input} value={c.boardId ?? ''} onChange={(e) => { const b = usable.find((x) => x.board.id === e.target.value)?.board; setC(b ? { boardId: b.id, by: splitFields(b)[0].id } : {}); }}><option value="">Choose…</option>{usable.map((b) => <option key={b.board.id} value={b.board.id}>{b.board.name}</option>)}</select></label>
        {board && <>
          <label className={label}>Split by<select className={input} value={c.by} onChange={(e) => setC({ ...c, by: e.target.value })}>{splitFields(board).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
          <label className={label}>Showing<select className={input} value={c.sum ?? ''} onChange={(e) => setC({ ...c, sum: e.target.value || undefined })}><option value="">How many items</option>{sumFields(board).map((f) => <option key={f.id} value={f.id}>Total {f.name.toLowerCase()}</option>)}</select></label>
          <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!c.open} onChange={(e) => setC({ ...c, open: e.target.checked || undefined })} /> Leave out finished</label><button onClick={() => { onAdd(c as BoardChart); setC({}); }} className={`${btn} bg-amber-500 text-slate-950`}>Add chart</button></div>
        </>}
      </div>
    </div>
  );
}
