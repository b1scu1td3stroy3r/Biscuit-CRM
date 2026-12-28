'use client';

// Help with answering in the Customer inbox (emailHelp.ts): what they asked and
// whether the reply touches on it, tasks from what they want done, and a
// summary or a first draft from the browser's own AI.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check, CircleHelp, ListPlus } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import type { Past } from '../packages/storage/src/customerInbox';
import { questionsIn, requestsIn, requestTask, requestTitle, Said, sinceUs, suggestReply, summarise, touchesOn } from '../packages/storage/src/emailHelp';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { planFollowUp } from '../packages/storage/src/callFollowUp';
import { reword, WAYS } from '../packages/storage/src/quickAi';
import { customerFacts, myFacts } from '../packages/storage/src/quickActionStore';
import BrowserAi from './BrowserAi';

const small = 'rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const day = () => new Date().toLocaleDateString('sv-SE');

/** What they asked since the last answer, with a tick once the reply mentions it, and what they'd like done. */
export function Asked({ said, reply, name, me }: { said: Said[]; reply: string; name: string; me: string }) {
  const { asked, wants } = useMemo(() => { const now = sinceUs(said); return { asked: questionsIn(now), wants: requestsIn(now) }; }, [said]);
  const [titles, setTitles] = useState<Set<string>>(new Set()), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => db.tasks.toArray()).subscribe({ next: (t) => setTitles(new Set(t.map((x) => x.title))), error: () => {} }); return () => s.unsubscribe(); }, []);
  if (!asked.length && !wants.length) return null;
  const add = async (text: string) => {
    setError('');
    try { const today = day(), next = planFollowUp({ name, stage: 'Lead' }, 'callback', { today, assignee: me, bankHolidays: await ourBankHolidays() }).task!.dueDate; await requestTask(text, name, me, today, next); } catch { setError('That couldn’t be added. Try again.'); }
  };
  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-xs">
      {asked.length > 0 && <div><h4 className="font-bold text-slate-200">They asked</h4><ul className="mt-1 space-y-1">{asked.map((q) => { const ok = touchesOn(q, reply); return (
        <li key={q} className="flex gap-2"><span className={`mt-0.5 shrink-0 ${ok ? 'text-emerald-300' : 'text-amber-300'}`}>{ok ? <Check className="h-3.5 w-3.5" aria-label="Your reply mentions this" /> : <CircleHelp className="h-3.5 w-3.5" aria-label="Not in your reply yet" />}</span><span className="min-w-0 break-words text-slate-200">{q}</span></li>); })}</ul>
        <p className="mt-1 text-[11px] text-slate-500">A tick means your reply mentions it, not that it’s been answered well.</p></div>}
      {wants.length > 0 && <div><h4 className="font-bold text-slate-200">They’d like you to</h4><ul className="mt-1 space-y-1.5">{wants.map((t) => <li key={t} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-48 break-words text-slate-200">{t}</span>{titles.has(requestTitle(t, name)) ? <span className="text-emerald-300">On the task board</span> : <button type="button" aria-label={`Make a task: ${t}`} onClick={() => add(t)} className={`${small} inline-flex items-center gap-1`}><ListPlus className="h-3.5 w-3.5" /> Make a task</button>}</li>)}</ul></div>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
    </div>
  );
}

/** Only in a browser with its own AI. */
export function InboxAi({ said, past, contactId, first, me, written, text, onText }: {
  said: Said[]; past: Past[]; /** Left out if they might not be who they say they are. */ contactId?: number; first: string; me: string;
  /** Something's been typed beyond the greeting. */ written: boolean; text: string; /** Missing if there's nowhere to send a reply. */ onText?: (f: (now: string) => string) => void;
}) {
  const [points, setPoints] = useState<string[]>([]);
  return (
    <>
      {points.length > 0 && <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-xs"><h4 className="font-bold text-slate-200">In short</h4><ul className="mt-1 list-disc space-y-1 pl-4 text-slate-200">{points.map((p) => <li key={p} className="break-words">{p}</li>)}</ul><p className="mt-1 text-[11px] text-slate-500">Written by your browser’s AI. It can leave things out or get them wrong.</p></div>}
      <BrowserAi what="Want a hand?">{(run, busy) => (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => run(async (signal) => setPoints(await summarise(said, past, signal)))} className={small}>Sum it up</button>
          {onText && !written && <button type="button" disabled={busy} onClick={() => run(async (signal) => {
            const facts = { ...(contactId === undefined ? {} : await customerFacts(contactId, false)), ...(await myFacts({ name: me })), first_name: first || undefined };
            const got = await suggestReply(said, facts, signal);
            // Anything typed while it was thinking is kept.
            onText((now) => (now === text ? got : now));
          })} className={small}>Suggest a reply</button>}
          {onText && written && WAYS.map(([name, how]) => <button key={name} type="button" disabled={busy} onClick={() => run(async (signal) => { const got = await reword(text, how, signal); onText((now) => (now === text ? got : now)); })} className={small}>{name}</button>)}
        </div>
      )}</BrowserAi>
    </>
  );
}
