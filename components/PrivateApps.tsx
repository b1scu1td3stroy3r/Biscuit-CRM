'use client';

// What a private app shows (privateApps.ts): who can read it, two versions made at
// once, and one that came back from a backup with no group.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Lock } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { cleanApp } from '../packages/storage/src/ownApps';
import { adopt, Clash, clashOn, settleClash, strays } from '../packages/storage/src/privateAppStore';
import { groupOf, ownGroups } from '../packages/storage/src/privateApps';
import { groupStanding, loadLockView, LockView } from '../packages/storage/src/lockStore';
import { scopeLabel } from '../packages/storage/src/whiteboard';
import { cleanBoard, cleanItem, showValue, WorkBoard, WorkItem } from '../packages/storage/src/workBoards';
import { findRef } from '../packages/storage/src/workBoardStore';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const amber = 'space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-200';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const Padlock = () => <Lock aria-label="Private" role="img" className="inline h-3.5 w-3.5 shrink-0 text-emerald-300" />;

/** Who'll be able to read it, and who can't yet. */
export function WhoReads({ scope }: { scope: string }) {
  const [v, setV] = useState<LockView | null>(null);
  useEffect(() => { const s = liveQuery(loadLockView).subscribe({ next: setV, error: () => {} }); return () => s.unsubscribe(); }, []);
  const g = groupOf(scope);
  if (!v || !g) return null;
  const all = groupStanding(v, g).map(({ member: m, ready }) => ({ name: findRef(v.people, m)?.name ?? m.name, in: ready.length > 0 || (!!v.me && !!findRef([v.me], m)) })), waiting = all.filter((x) => !x.in);
  return (
    <span className="block space-y-1">
      <span className="block">Only {all.map((x) => x.name).join(', ')} can read it. It’s encrypted before it leaves this computer.</span>
      {waiting.length > 0 && <span className="block text-amber-200">Not let in yet: {waiting.map((x) => x.name).join(', ')}. See Management, Who can see what.</span>}
      {all.length < 2 && <span className="block text-amber-200">If you’re the only one in the group and you lose this computer, only your backup has it. Add someone else if you can.</span>}
    </span>
  );
}

/** The other version, in words. */
function told(c: Clash, item?: WorkItem, board?: WorkBoard): string[] {
  if (c.t === 'item' && item && board) {
    const o = cleanItem({ ...c.other, id: item.id }, board.fields);
    if (!o) return [];
    return [...(o.name !== item.name ? [`Name: ${o.name}`] : []), ...board.fields.filter((f) => !f.calc && JSON.stringify(o.values[f.id]) !== JSON.stringify(item.values[f.id])).map((f) => `${f.name}: ${showValue(f, o.values[f.id]) || 'empty'}`)];
  }
  if (c.t === 'board') { const b = cleanBoard({ ...c.other, id: c.id, scope: '' }); return b ? [`Name: ${b.name}`, `Columns: ${b.fields.map((f) => f.name).join(', ') || 'none'}`] : []; }
  if (c.t === 'form') { const o = c.other as { name?: unknown; questions?: unknown; steps?: unknown }, n = (x: unknown) => (Array.isArray(x) ? x.length : 0); return [`Name: ${String(o.name ?? '')}`, `${n(o.questions)} ${n(o.questions) === 1 ? 'question' : 'questions'}, ${n(o.steps)} to agree`]; }
  const a = cleanApp({ ...c.other, id: c.id, scope: '' });
  return a ? [`Name: ${a.name}`, `${a.boards.length} ${a.boards.length === 1 ? 'board' : 'boards'}, ${a.front.length} on the front page`] : [];
}
/** Shown on anything two people changed while apart, until somebody chooses. */
export function ClashNote({ id, item, board }: { id: string; item?: WorkItem; board?: WorkBoard }) {
  const [c, setC] = useState<Clash | null>(null), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => clashOn(id)).subscribe({ next: setC, error: () => {} }); return () => s.unsubscribe(); }, [id]);
  if (!c) return null;
  const lines = told(c, item, board), use = (w: 'this' | 'other') => settleClash(id, w).catch((e) => setError(why(e)));
  return (
    <section aria-label="Changed by two people" className={amber}>
      <p><b>{c.who === 'You' ? 'You' : c.who} changed this at the same time as someone else.</b> The later one is showing. The other says:</p>
      <ul className="list-disc space-y-0.5 pl-4 text-amber-100">{lines.length ? lines.map((l) => <li key={l} className="break-words">{l}</li>) : <li>Something this version of Biscuit CRM doesn’t show</li>}</ul>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={() => use('this')} className={`${btn} bg-slate-800 text-slate-200`}>Keep what’s showing</button><button type="button" onClick={() => use('other')} className={`${btn} bg-slate-800 text-slate-200`}>Use the other one</button></div>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </section>
  );
}

/** Private apps from a backup, which aren't locked for anybody now. */
export function Strays({ me, people }: { me: EmployeeProfile; people: EmployeeProfile[] }) {
  const [d, setD] = useState<{ list: { scope: string; names: string[] }[]; groups: string[] }>({ list: [], groups: [] }), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(async () => { const list = await strays(); return { list, groups: ownGroups((await db.employees.get(me.id!)) ?? me) }; }).subscribe({ next: setD, error: () => {} }); return () => s.unsubscribe(); }, [me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{d.list.map((x) => (
    <section key={x.scope} aria-label={`${x.names.join(', ')}: not locked for anyone`} className={amber}>
      <p><b className="break-words">{x.names.join(', ')}</b>: this computer has {x.names.length === 1 ? 'it' : 'them'}, but not the group’s key, so only you can see {x.names.length === 1 ? 'it' : 'them'} and nothing you change is shared. That happens after restoring a backup.</p>
      {d.groups.length ? <label className="block max-w-sm space-y-1">Lock {x.names.length === 1 ? 'it' : 'them'} for one of your groups<select className={input} value="" onChange={(e) => { const to = e.target.value; if (to && confirm(`Lock ${x.names.join(', ')} for this group? ${scopeLabel(to, people)}. If colleagues still have the old one, theirs stays as it is.`)) adopt(me, x.scope, to).catch((err) => setError(why(err))); }}><option value="">Choose…</option>{d.groups.map((g) => <option key={g} value={g}>{scopeLabel(g, people)}</option>)}</select></label>
        : <p>If your group still exists, it comes back after the next sync. If not, make one under Management, Who can see what, and you can lock {x.names.length === 1 ? 'it' : 'them'} for that.</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </section>
  ))}</>;
}
