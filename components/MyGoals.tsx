'use client';

// The staff side of 1:1s and goals: what your manager has set for you, with
// progress you can update and actions you can tick off.

import React, { useCallback, useEffect, useState } from 'react';
import { ukDate } from '../packages/storage/src/invoicing';
import { CheckCircle2, Circle, Target } from 'lucide-react';
import { EmployeeProfile } from '../packages/storage/src/db';
import { Goal, MyAction, myActions, myGoals, toggleMyAction, updateMyGoal } from '../packages/storage/src/management';
import { HelpsWith, useOrgGoals } from './OrgGoals';
import { useSyncRefresh } from '../packages/storage/src/useSyncRefresh';

export default function MyGoals({ me }: { me: EmployeeProfile }) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [actions, setActions] = useState<MyAction[]>([]);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const bigger = useOrgGoals();

  const load = useCallback(async () => {
    try {
      const [g, a] = await Promise.all([myGoals(me.id!), myActions(me.id!)]);
      setGoals(g);
      setActions(a);
    } catch {
      setError('Couldn’t load your goals.');
    }
  }, [me.id]);
  useEffect(() => { load(); }, [load]);
  useSyncRefresh(load);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t save.'); }
  };

  const open = actions.filter((a) => !a.done);
  const done = actions.filter((a) => a.done);

  return (
    <div className="grid md:grid-cols-2 gap-4 mb-4">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3" aria-labelledby="my-goals-h">
        <h3 id="my-goals-h" className="text-sm font-bold text-slate-100 flex items-center gap-2"><Target className="w-4 h-4 text-amber-400" /> My goals</h3>
        {goals.length === 0 && <p className="text-xs text-slate-500">No goals set for you yet. Your manager adds them in Management → 1:1s and goals.</p>}
        {goals.map((g) => (
          <div key={g.id} className={`rounded-xl border p-3 space-y-2 ${g.status === 'active' ? 'border-slate-700' : 'border-slate-800 opacity-70'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-100">{g.title}</p>
                <p className="text-[11px] text-slate-500">{g.measure ? `${g.measure} · ` : ''}Set by {g.setBy}{g.dueOn ? ` · due ${g.dueOn}` : ''}</p>
              </div>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${g.status === 'done' ? 'bg-emerald-900/50 text-emerald-300' : g.status === 'dropped' ? 'bg-slate-800 text-slate-400' : 'bg-amber-900/40 text-amber-300'}`}>
                {g.status === 'done' ? 'Done' : g.status === 'dropped' ? 'Dropped' : `${g.progress}%`}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={g.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Progress on ${g.title}`}>
              <div className="h-full bg-amber-500" style={{ width: `${g.progress}%` }} />
            </div>
            {g.status === 'active' && <HelpsWith me={me} goal={g} goals={bigger} onSaved={load} />}
            {g.status === 'active' && (
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-400" htmlFor={`goal-${g.id}`}>Progress</label>
                <input id={`goal-${g.id}`} type="range" min={0} max={100} step={5} value={draft[g.id] ?? g.progress}
                  onChange={(e) => setDraft({ ...draft, [g.id]: Number(e.target.value) })} className="flex-1 accent-amber-500" />
                <span className="text-[11px] text-slate-300 w-9 text-right">{draft[g.id] ?? g.progress}%</span>
                <button type="button" disabled={draft[g.id] == null || draft[g.id] === g.progress}
                  onClick={() => run(async () => { await updateMyGoal(me, g.id, draft[g.id]); setDraft((d) => { const n = { ...d }; delete n[g.id]; return n; }); })}
                  className="text-[11px] px-2 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold disabled:opacity-40">Save</button>
              </div>
            )}
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3" aria-labelledby="my-actions-h">
        <h3 id="my-actions-h" className="text-sm font-bold text-slate-100 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-400" /> Actions from my 1:1s</h3>
        {actions.length === 0 && <p className="text-xs text-slate-500">No 1:1 actions yet.</p>}
        {[...open, ...done].map((a) => {
          const mine = a.owner === 'employee';
          return (
            <div key={`${a.oneToOneId}-${a.index}`} className="flex items-start gap-2">
              <button type="button" disabled={!mine} onClick={() => run(() => toggleMyAction(me, a.oneToOneId, a.index))}
                aria-label={mine ? (a.done ? `Mark "${a.text}" not done` : `Mark "${a.text}" done`) : `"${a.text}" is your manager’s to do`}
                className="mt-0.5 disabled:cursor-not-allowed">
                {a.done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className={`w-4 h-4 ${mine ? 'text-slate-400' : 'text-slate-700'}`} />}
              </button>
              <div>
                <p className={`text-xs ${a.done ? 'line-through text-slate-500' : 'text-slate-200'}`}>{a.text}</p>
                <p className="text-[10px] text-slate-500">{mine ? 'Yours' : `${a.managerName}’s`} · from your 1:1 on {ukDate(a.date)}</p>
              </div>
            </div>
          );
        })}
      </section>
      {error && <p role="alert" className="md:col-span-2 text-xs text-rose-400">{error}</p>}
    </div>
  );
}
