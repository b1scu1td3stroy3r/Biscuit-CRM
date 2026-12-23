'use client';

// Your level, how XP is earned, and your recent XP.

import React, { useEffect, useState } from 'react';
import { Flame } from 'lucide-react';
import { EmployeeProfile, XpEvent } from '../packages/storage/src/db';
import { LADDERS, XP_RULES, awardLimit, ladderFor, progressFor } from '../packages/storage/src/progression';
import { xpHistory } from '../packages/storage/src/progressionStore';

export default function XpPanel({ me }: { me: EmployeeProfile }) {
  const [history, setHistory] = useState<XpEvent[]>([]);
  useEffect(() => { xpHistory(me.id!, 10).then(setHistory).catch(() => setHistory([])); }, [me.id, me.xp]);
  const p = progressFor(me.tier, me.xp || 0);
  const ladder = ladderFor(me.tier);

  return (
    <div className="grid md:grid-cols-3 gap-4 mb-4">
      <div className="md:col-span-1 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2"><Flame className="w-4 h-4 text-amber-400" /> Level {p.level} of {p.maxLevel}: {p.title}</h3>
        <p className="text-[11px] text-slate-400">{ladder.name} ladder · {p.xp} XP{p.atTop ? ' · top level' : ` · ${p.nextAt - p.xp} XP to level ${p.level + 1}`}</p>
        <div className="h-2 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Progress to next level">
          <div className="h-full bg-amber-500" style={{ width: `${p.percent}%` }} />
        </div>
        <ol className="text-[11px] text-slate-400 grid grid-cols-2 gap-x-3 pt-1">
          {ladder.titles.map((t, i) => (
            <li key={t} className={i + 1 === p.level ? 'text-amber-300 font-semibold' : i + 1 < p.level ? 'text-slate-300' : ''}>{i + 1}. {t} <span className="text-slate-600">{ladder.thresholds[i]}</span></li>
          ))}
        </ol>
        {me.lifetimeXp != null && me.lifetimeXp !== p.xp && <p className="text-[10px] text-slate-500">Lifetime XP across all roles: {me.lifetimeXp}</p>}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
        <h3 className="text-sm font-bold text-slate-100">How XP is earned</h3>
        <ul className="text-[11px] text-slate-300 space-y-1">
          {Object.values(XP_RULES).map((r) => <li key={r.label} className="flex justify-between"><span>{r.label}</span><span className="text-amber-300">+{r.xp}</span></li>)}
          <li className="flex justify-between"><span>Completing training</span><span className="text-amber-300">set per module</span></li>
          <li className="flex justify-between"><span>Award from a team leader / manager / director</span><span className="text-amber-300">up to {awardLimit('Team Leader')} / {awardLimit('Manager')} / {awardLimit('Director')}</span></li>
        </ul>
        <p className="text-[10px] text-slate-500">Each piece of work pays once. Posting, reacting and sticky notes don't earn XP. Ladders: staff {LADDERS.staff.thresholds.length} levels; team leaders and assistant managers, managers and directors {LADDERS.manager.thresholds.length} each. A promotion starts the new ladder from zero.</p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
        <h3 className="text-sm font-bold text-slate-100">Recent XP</h3>
        {history.length === 0 ? <p className="text-[11px] text-slate-500">None yet.</p> : (
          <ul className="text-[11px] space-y-1">
            {history.map((h) => (
              <li key={h.id} className="flex justify-between gap-2">
                <span className="text-slate-300 truncate" title={h.reason}>{h.reason}{h.awardedBy ? ` (from ${h.awardedBy})` : ''}</span>
                <span className="text-amber-300 shrink-0">+{h.amount}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
