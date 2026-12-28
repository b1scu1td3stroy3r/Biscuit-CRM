'use client';

// After a call: changes to the customer's record that somebody agrees to one at
// a time (callUpdates.ts). Part of a call in Biscuit Intelligence.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check, ClipboardCheck, X } from 'lucide-react';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import type { CallReview } from '../packages/storage/src/callReviewStore';
import { callUpdates, Update } from '../packages/storage/src/callUpdates';
import { saveUpdate, skipUpdate } from '../packages/storage/src/callUpdateStore';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const box = 'rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100';

export default function CallUpdates({ me, r, nextDay, onJump }: { me: EmployeeProfile; r: CallReview; /** The next working day. */ nextDay: string; onJump: (line: number) => void }) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [said, setSaid] = useState('');
  const { contactId } = r;
  useEffect(() => {
    if (contactId == null) return;
    const sub = liveQuery(() => db.contacts.get(contactId)).subscribe({ next: (c) => setContact(c ?? null), error: () => setContact(null) });
    return () => sub.unsubscribe();
  }, [contactId]);
  const list = useMemo(() => (contact && contact.id === contactId ? callUpdates(r, contact, { today: new Date().toLocaleDateString('sv-SE'), nextDay }) : []), [contact, contactId, r, nextDay]);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); setError(''); setSaid(''); try { await job(); setSaid(ok); window.dispatchEvent(new Event('biscuit-contacts-changed')); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  if (!contact || (!list.length && !said && !error)) return null;
  const now = (u: Update) => typed[u.key] ?? u.value;
  return (
    <section aria-label="Suggested changes" className="space-y-3 rounded-2xl border border-amber-500/40 bg-slate-900/60 p-4">
      <div><h3 className="flex items-center gap-2 text-sm font-bold"><ClipboardCheck className="h-4 w-4 text-amber-400" /> Update {contact.name}’s record?</h3>
        <p className="text-xs text-slate-400">From what was heard on this call, which can be wrong. Nothing changes until you save it.</p></div>
      <ul className="divide-y divide-slate-800">{list.map((u) => (
        <li key={u.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
          <div className="min-w-0 flex-1 basis-56"><p className="break-words">{u.kind === 'task' ? <><span className="text-xs font-bold text-slate-400">Add a task</span> {u.what}</> : u.what}</p>
            {u.kind === 'note' && <p className="mt-0.5 break-words text-xs text-slate-300">{u.value}</p>}
            {u.line !== undefined && u.kind !== 'task' && r.lines[u.line] && <button onClick={() => onJump(u.line!)} className="mt-0.5 line-clamp-2 break-words text-left text-xs text-slate-400 underline decoration-slate-700 underline-offset-2 hover:text-slate-200">“{r.lines[u.line].text}”</button>}</div>
          {u.kind === 'task' && <label className="flex items-center gap-1.5 text-xs text-slate-400">Due <input type="date" aria-label={`Due: ${u.what}`} value={now(u)} onChange={(e) => setTyped({ ...typed, [u.key]: e.target.value })} className={box} /></label>}
          {u.kind === 'value' && <label className="flex items-center gap-1.5 text-xs text-slate-400">{homeUnit()} <input type="number" min={0} step="0.01" aria-label="Deal value" value={now(u)} onChange={(e) => setTyped({ ...typed, [u.key]: e.target.value })} className={`${box} w-28`} /></label>}
          <span className="flex gap-2">
            <button disabled={busy} aria-label={`Save: ${u.what}`} onClick={() => run(() => saveUpdate(me, r.id, u, now(u)), 'Saved.')} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-500`}><Check className="h-3.5 w-3.5" /> Save</button>
            <button disabled={busy} aria-label={`Leave out: ${u.what}`} onClick={() => run(() => skipUpdate(me, r.id, u.key), 'Left out.')} className={`${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`}><X className="h-3.5 w-3.5" /> No</button>
          </span>
        </li>))}</ul>
      {!list.length && <p className="text-sm text-slate-300">That’s everything from this call.</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {said && <p role="status" className="text-xs text-emerald-300">{said}</p>}
    </section>
  );
}
