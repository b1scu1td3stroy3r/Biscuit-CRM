'use client';

// Details everyone sees but only some people can change (kept.ts): what it says
// beside one, Management → Who can see what, and telling someone their change
// wasn't kept.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { PenOff } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import type { Detail, Lock } from '../packages/storage/src/locks';
import { membersOf, ownerName, LockView } from '../packages/storage/src/lockStore';
import { acceptKeep, agreeTo, clearUndone, ignoreKeep, keepDetail, KeepView, KeptBy, keptBy, letEveryone, loadKeepView, loadUndone, sayNames, Undone } from '../packages/storage/src/keptStore';
import { syncSoon } from '../packages/storage/src/sync/teamSync';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const quiet = `${btn} border border-slate-700 text-slate-300`;
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-hidden';
const show = (v: unknown) => (v === null || v === undefined ? 'empty' : v === true ? 'yes' : typeof v === 'number' ? v.toLocaleString(locale(), { maximumFractionDigits: 6 }) : `“${String(v).slice(0, 80)}”`);

export function useKept(): Record<Detail, KeptBy> {
  const [k, setK] = useState<Record<Detail, KeptBy>>({});
  useEffect(() => { const s = liveQuery(keptBy).subscribe({ next: setK, error: () => setK({}) }); return () => s.unsubscribe(); }, []);
  return k;
}
/** Under a box. Nothing if everybody can change it. */
export function KeptHint({ k, isNew, waiting }: { k?: KeptBy; isNew?: boolean; /** Set by someone who can't, and nobody's agreed it. */ waiting?: boolean }) {
  if (!k) return null;
  return <span className="block text-[11px] text-slate-400">{waiting && <b className="block text-amber-200">Not agreed yet.</b>}{k.may ? `Only ${sayNames(k.who)} can change this.` : isNew ? `Only ${sayNames(k.who)} can change this. What you put here has to be agreed by one of them.` : `Only ${sayNames(k.who)} can change this. Ask them.`}</span>;
}

/** At the top of the screen when something was put back. */
export function UndoneBanner() {
  const [l, setL] = useState<Undone[]>([]), kept = useKept();
  useEffect(() => { const s = liveQuery(loadUndone).subscribe({ next: setL, error: () => {} }); return () => s.unsubscribe(); }, []);
  if (!l.length) return null;
  const who = [...new Set(l.flatMap((u) => kept[u.detail]?.who ?? []))];
  return (
    <section role="status" aria-label="Changes that weren’t kept" className="mx-4 my-2 space-y-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
      <p className="font-bold">{l.length === 1 ? 'A change you made wasn’t kept' : `${l.length} changes you made weren’t kept`}, because only {who.length ? sayNames(who) : 'some people'} can make {l.length === 1 ? 'it' : 'them'}. Ask them if it needs changing.</p>
      <ul className="list-disc pl-5">{l.slice(0, 5).map((u, n) => <li key={n} className="break-words">{u.name}: {u.label.replace(/ \(.*/, '')} is {show(u.back)} again, not {show(u.tried)}.</li>)}{l.length > 5 && <li>And {l.length - 5} more.</li>}</ul>
      <button className={`${btn} bg-amber-500 text-slate-950`} onClick={() => clearUndone()}>OK</button>
    </section>
  );
}

type Act = (f: () => Promise<unknown>, done: string) => Promise<void>;
/** In Management → Who can see what, under what's locked. */
export function WhoCanChange({ v, mine, busy, act }: { v: LockView; mine: LockView['groups']; busy: boolean; act: Act }) {
  const [k, setK] = useState<KeepView | null>(null);
  useEffect(() => { const s = liveQuery(loadKeepView).subscribe({ next: setK, error: () => {} }); return () => s.unsubscribe(); }, []);
  if (!k) return null;
  const nameOf = (d: Detail) => k.choices.find((c) => c.d === d)?.name ?? 'A field that’s no longer in use';
  const keep = (d: Detail, name: string, to: string, was?: Lock) => {
    const g = mine.find((x) => x.id === to);
    if (!g) return;
    const text = [
      `Only let ${g.name} change “${name}”?`, `Can change it: ${sayNames(membersOf(g, v.people))}. Everyone else still sees it.`,
      was ? (was.owner === v.account ? '' : `It’s ${ownerName(was, v.people)}’s now, so each colleague will be asked before their Biscuit CRM follows you.`) : 'What each one says on this computer now becomes the agreed one, so ask everyone to sync first.',
      'Everyone who can change it needs the latest Biscuit CRM, or their changes will be put back.',
      'This protects your team’s records. It can’t stop someone using a different price in something they write themselves.',
    ].filter(Boolean).join('\n\n');
    if (confirm(text)) void act(() => keepDetail(d, to), was ? 'Moved.' : `Only ${g.name} can change it now.`);
  };
  const ready = k.waiting.filter((w) => k.by[w.detail]?.may);
  return (
    <section aria-label="Who can change what" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
      <h3 className="flex items-center gap-1.5 font-bold text-slate-100"><PenOff className="h-3.5 w-3.5" /> Who can change what</h3>
      <p className="text-slate-400">For details everyone needs to see, such as prices. If someone else changes one, everyone’s Biscuit CRM puts it back. This is weaker than a lock: it looks after your team’s records, but nobody can stop someone changing their own copy.</p>
      {k.claims.map((c) => <div key={`${c.owner}${c.cid}${c.detail}`} className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
        <p><b className="break-all">{c.owner}</b>{c.name ? ` (calling themselves ${c.name})` : ''} says a group of theirs now decides who can change “{nameOf(c.detail)}”. At the moment it’s {ownerName(k.keeps.get(c.detail)!, v.people)}’s. Only say yes if you’ve checked with them.</p>
        <div className="flex flex-wrap gap-2"><button disabled={busy} className={`${btn} bg-amber-500 text-slate-950`} onClick={() => act(() => acceptKeep(c), 'Done.')}>Yes, follow them</button><button disabled={busy} className={quiet} onClick={() => act(() => ignoreKeep(c), 'Left as it was.')}>No, leave it</button></div>
      </div>)}
      <ul className="divide-y divide-slate-800">{k.choices.map(({ d, name }) => {
        const by = k.by[d], was = k.keeps.get(d), own = was?.owner === v.account, others = mine.filter((g) => !(was && own && g.channelId === was.cid));
        return (
          <li key={d} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0"><b className="text-slate-100">{name}</b> <span className="break-words text-slate-400">{by ? `Only ${sayNames(by.who)}${by.owner.includes('@') ? ` (set by ${by.owner})` : ''}` : 'Everyone can change it'}</span></span>
            <span className="flex flex-wrap gap-2">
              {others.length > 0 && <select aria-label={`Who can change ${name}`} disabled={busy} className={input} value="" onChange={(e) => keep(d, name, e.target.value, was)}><option value="">{was ? 'Move to…' : 'Only let…'}</option>{others.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
              {was && own && <button disabled={busy} className={quiet} onClick={() => { if (confirm(`Let everyone change “${name}” again?`)) void act(() => letEveryone(d), 'Everyone can change it.'); }}>Let everyone</button>}
            </span>
          </li>
        );
      })}</ul>
      {!mine.length && <p className="text-slate-400">Make a group first.</p>}
      {ready.length > 0 && <div role="group" aria-label="Waiting to be agreed" className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
        <p><b>{ready.length} waiting for you to agree.</b> Someone who can’t change these set them on something new. They’re in use until you say otherwise.</p>
        <ul className="space-y-1.5">{ready.slice(0, 20).map((w) => <li key={`${w.table}${w.id}${w.detail}`} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{w.name}: {w.label.replace(/ \(.*/, '')} {show(w.v)}</span><span className="flex gap-2"><button disabled={busy} aria-label={`Agree ${w.name}`} className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => act(async () => { await agreeTo([w], true); syncSoon(0); }, 'Agreed.')}>Agree</button><button disabled={busy} aria-label={`Clear it: ${w.name}`} className={quiet} onClick={() => act(async () => { await agreeTo([w], false); syncSoon(0); }, 'Cleared.')}>Clear it</button></span></li>)}</ul>
        {ready.length > 1 && <button disabled={busy} className={quiet} onClick={() => { if (confirm(`Agree all ${ready.length}, including any not shown here?`)) void act(async () => { await agreeTo(ready, true); syncSoon(0); }, 'All agreed.'); }}>Agree all {ready.length}</button>}
      </div>}
    </section>
  );
}
