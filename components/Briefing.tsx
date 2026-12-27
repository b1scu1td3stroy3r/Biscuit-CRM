'use client';

// The top of Dashboards: what needs attention, why, and what to do about it.

import React, { useEffect, useState } from 'react';
import { CircleAlert, Clock, Copy } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import { Area, AREA_LABEL, briefing, briefingText, cleanLater, isOff, OFF_KEY, Point, putOff } from '../packages/storage/src/briefing';
import type { Records } from '../packages/storage/src/dashboards';

const quiet = 'inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700';
const FIRST = 6;

export default function Briefing({ records, money, today, onGo }: { records: Records; money: boolean; today: string; /** Opens the screen for an area, or nothing if this person hasn't got it. */ onGo?: (a: Area) => (() => void) | undefined }) {
  const [later, setLater] = useState<Record<string, string> | null>(null);
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState('');
  useEffect(() => { db.settings.get(OFF_KEY).then((r) => setLater(cleanLater(r?.value))).catch(() => setLater({})); }, []);
  if (!later) return null;
  let points: Point[];
  try { points = briefing(records, today, money); } catch { return <p role="alert" className="text-sm text-rose-300">What needs attention couldn’t be worked out. The tiles below aren’t affected.</p>; }
  const save = async (next: Record<string, string>) => { setLater(next); try { await db.settings.put({ key: OFF_KEY, value: next, updatedAt: new Date().toISOString() }); } catch { setSaid('That couldn’t be saved, so it’ll be back when you reload.'); } };
  const on = points.filter((p) => !isOff(later, p.id, today)), off = points.length - on.length, shown = all ? on : on.slice(0, FIRST);
  const copy = async () => { try { await navigator.clipboard.writeText(briefingText(on, today)); setSaid('Copied.'); } catch { setSaid('Your browser wouldn’t copy it.'); } };
  return (
    <section aria-label="What needs your attention" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-bold">What needs your attention</h3><p className="text-xs text-slate-400">Worked out from your records by fixed rules, not AI. Nothing is changed or sent.</p></div>{on.length > 0 && <button onClick={copy} className={quiet}><Copy className="h-3.5 w-3.5" /> Copy as text</button>}</div>
      {!on.length && <p className="text-sm text-slate-300">Nothing right now.</p>}
      <ul className="divide-y divide-slate-800">
        {shown.map((p) => { const go = onGo?.(p.area); return (
          <li key={p.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0 flex-1 basis-64"><p className="flex items-start gap-1.5 text-sm font-semibold"><span className={`mt-0.5 shrink-0 ${p.level === 'now' ? 'text-rose-300' : 'text-amber-300'}`}>{p.level === 'now' ? <CircleAlert className="h-3.5 w-3.5" aria-label="Now" /> : <Clock className="h-3.5 w-3.5" aria-label="Soon" />}</span>{p.what}</p><p className="text-xs text-slate-400">{p.why}</p><p className="text-xs text-slate-200">{p.next}</p></div>
            <span className="flex gap-2">{go && <button onClick={go} className={quiet}>{AREA_LABEL[p.area]}</button>}<button aria-label={`Put off for a week: ${p.what}`} onClick={() => save(putOff(later, p.id, today))} className={quiet}>Not this week</button></span>
          </li>); })}
      </ul>
      {(on.length > FIRST || off > 0 || said) && <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
        {on.length > FIRST && <button onClick={() => setAll(!all)} className="font-semibold text-amber-300 hover:underline">{all ? 'Show fewer' : `Show all ${on.length}`}</button>}
        {off > 0 && <button onClick={() => save({})} className="hover:text-white">{off} put off. Bring {off === 1 ? 'it' : 'them'} back</button>}
        {said && <span role="status">{said}</span>}
      </div>}
    </section>
  );
}
