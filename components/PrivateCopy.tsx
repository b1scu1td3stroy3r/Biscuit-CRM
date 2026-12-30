'use client';

// Making a private copy of an app (privateCopy.ts): what goes, what doesn't, and
// that the old one is still out there.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Lock } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import type { WorkApp } from '../packages/storage/src/ownApps';
import { knowGroups, ownGroups } from '../packages/storage/src/privateApps';
import { CopyPlan, copyPrivate, MissingPhotos, planCopy } from '../packages/storage/src/privateCopy';
import { scopeLabel } from '../packages/storage/src/whiteboard';
import { WhoReads } from './PrivateApps';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const n = (x: number, one: string) => `${x} ${x === 1 ? one : `${one}s`}`;

export interface Copied { id: string; from: { id: string; name: string }; mine: boolean; left: string[]; check: string[] }

export function PrivateCopy({ me, app, people, onClose }: { me: EmployeeProfile; app: WorkApp; people: EmployeeProfile[]; onClose: (done?: Copied) => void }) {
  const [plan, setPlan] = useState<CopyPlan | null>(null), [groups, setGroups] = useState<string[] | null>(null);
  const [name, setName] = useState(`${app.name.slice(0, 50)} (private)`), [scope, setScope] = useState('');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [missing, setMissing] = useState(false), [without, setWithout] = useState(false);
  useEffect(() => { const s = liveQuery(async () => { await knowGroups(); return { plan: await planCopy(me, app.id), groups: ownGroups((await db.employees.get(me.id!)) ?? me) }; }).subscribe({ next: (x) => { setPlan(x.plan); setGroups(x.groups); }, error: (e) => setError(why(e)) }); return () => s.unsubscribe(); }, [me, app.id]);
  const make = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!scope) return setError('Choose who it’s for.');
    setBusy('Copying…');
    try {
      const r = await copyPrivate(me, app.id, { name, scope, without }, (done, of) => setBusy(`Copying photo ${done + 1} of ${of}…`));
      onClose({ id: r.app.id, from: { id: app.id, name: app.name }, mine: !!plan?.mine, left: r.left, check: r.check });
    } catch (err) { if (err instanceof MissingPhotos) setMissing(true); setError(why(err)); setBusy(''); }
  };
  return (
    <form onSubmit={make} aria-label="Private copy" className="max-w-3xl space-y-4 text-slate-100">
      <div><h2 className="flex items-center gap-2 text-lg font-bold"><Lock aria-hidden="true" className="h-4 w-4 text-emerald-300" /> <span className="min-w-0 break-words">Private copy of {app.name}</span></h2><p className="text-xs text-slate-400">A new app with the same things in it, which only a group you choose can read.</p></div>
      {plan && !plan.mine && <section aria-label="What this can’t do" className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-200"><p><b>This can’t make the old one private.</b> Colleagues have had what’s in {app.name}, and it’s been in your shared folder. Deleting it can’t undo that. What’s added to the copy from now on is only for the group.</p></section>}
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Name<input className={input} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        {groups && !groups.length ? <p className="text-xs text-amber-200">You need a group of your own first. Make one under Management, Who can see what, then come back. In the simple view, More, then Show everything, brings up Management.</p>
          : <div className="space-y-1"><label className={label}>Who it’s for<select className={input} value={scope} onChange={(e) => setScope(e.target.value)}><option value="">Choose…</option>{(groups ?? []).map((g) => <option key={g} value={g}>{scopeLabel(g, people)}</option>)}</select></label>{scope && <div className="text-xs text-slate-400"><WhoReads scope={scope} /> New, so don’t rely on it yet for anything that would do real harm if it got out.</div>}</div>}
      </div>
      {plan && <div className={`${card} space-y-3 text-xs text-slate-300`}>
        <div><h3 className="mb-1 text-sm font-bold text-slate-100">What’s copied</h3><p>{[n(plan.boards, 'board'), n(plan.items, 'item'), n(plan.comments, 'comment'), n(plan.forms, 'form'), n(plan.photos, 'photo')].filter((x) => !x.startsWith('0 ')).join(', ')}, what’s been agreed, the front page and your automations, switched off.</p></div>
        {plan.left.length > 0 && <div><h3 className="mb-1 text-sm font-bold text-slate-100">What isn’t</h3><ul className="list-disc space-y-0.5 pl-5">{plan.left.map((l) => <li key={l}>{l}.</li>)}</ul></div>}
        <p>{app.name} stays as it is. From then on they’re separate, so a change to one doesn’t change the other.</p>
      </div>}
      {missing && <label className="flex min-h-6 items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={without} onChange={(e) => setWithout(e.target.checked)} /> Copy it without the photos that can’t be fetched</label>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2"><button disabled={!!busy || !plan || !groups?.length} className={`${btn} bg-emerald-500 text-slate-950`}>Make the private copy</button><button type="button" disabled={!!busy} onClick={() => onClose()} className={`${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`}>Cancel</button><span role="status" className="text-xs text-slate-300">{busy}</span></div>
    </form>
  );
}

/** At the top of the copy, once it's been made. */
export function CopyMade({ c, onOld }: { c: Copied; onOld: () => void }) {
  const list = (title: string, l: string[]) => l.length > 0 && <div><p className="font-bold text-amber-200">{title}</p><ul className="list-disc pl-5">{l.map((x) => <li key={x} className="break-words">{x}.</li>)}</ul></div>;
  return (
    <div role="status" className={`${card} space-y-2 text-xs text-slate-300`}>
      <p><b className="text-slate-100">This is the private copy.</b> Colleagues in the group get it at the next sync. {c.from.name} is still there, just as it was{c.mine ? ', and only you have it' : ', and colleagues still have it'}. If nobody needs it, open each of its boards and delete them.</p>
      {list('Not copied', c.left)}{list('Check these', c.check)}
      <button type="button" onClick={onOld} className={`${btn} max-w-full bg-slate-800 text-slate-200 hover:bg-slate-700`}><span className="min-w-0 break-words">Open {c.from.name}</span></button>
    </div>
  );
}
