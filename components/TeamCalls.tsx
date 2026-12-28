'use client';

// Biscuit Intelligence → Team: how the calls of the people you manage are going.
// Works from scores only (callScores), never from what was said.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import type { Invoice } from '../packages/storage/src/invoicing';
import { BUY_WITHIN, CallScore, FEWEST, GOOD_CALL, Outcome, teamCalls } from '../packages/storage/src/callReviewStore';

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const month = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString(locale(), { month: 'short' });

export default function TeamCalls({ scores, contacts }: { scores: CallScore[]; contacts: Contact[] }) {
  const [days, setDays] = useState(30);
  const [more, setMore] = useState<{ invoices: Invoice[]; replies: { contactId?: number; at: string; score: number }[] }>({ invoices: [], replies: [] });
  useEffect(() => {
    const s = liveQuery(async () => {
      const [invoices, invites, responses] = await Promise.all([db.invoices.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray()]), who = new Map(invites.map((i) => [i.id, i.contactId]));
      return { invoices, replies: responses.map((r) => ({ contactId: who.get(r.id), at: r.receivedAt, score: Number(r.score) })) };
    }).subscribe({ next: setMore, error: () => {} });
    return () => s.unsubscribe();
  }, []);
  const t = teamCalls(scores, { today: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' }), days, contacts, ...more });
  if (!scores.length) return <p className={`${card} text-sm text-slate-300`}>No scores yet. You’ll see your team’s here once they choose “The score and marks” under Who can see this, on each call.</p>;
  const { good, rest } = t.outcomes, compare = good.customers >= FEWEST && rest.customers >= FEWEST;
  const pc = (o: Outcome) => `${Math.round((o.bought / o.customers) * 100)}% bought (${o.bought} of ${o.customers})`;
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-xs text-slate-300">Show <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5"><option value={30}>the last 30 days</option><option value={90}>the last 90 days</option></select></label>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[42rem] text-left text-sm">
          <caption className="mb-2 text-left text-sm font-bold">Each person</caption>
          <thead className="text-xs text-slate-400"><tr>{['Name', 'Calls', 'Checked', 'Average score', 'Before that', 'Their share of the talking', 'Work on'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-800">{t.people.map((p) => {
            const change = p.score !== null && p.before !== null ? p.score - p.before : null;
            return <tr key={p.employeeId ?? p.name}><th scope="row" className="py-2 pr-4 font-semibold">{p.name}</th><td className="py-2 pr-4">{p.calls}</td><td className="py-2 pr-4">{p.checked} of {p.calls}</td><td className="py-2 pr-4 font-semibold">{p.score ?? 'None yet'}</td><td className="py-2 pr-4 text-slate-300">{p.before ?? 'None'}{change ? ` (${change > 0 ? 'up' : 'down'} ${Math.abs(change)})` : ''}</td><td className="py-2 pr-4">{p.share === null ? 'Not known' : `${p.share}%`}</td><td className="py-2 pr-4">{p.weakest ? `${p.weakest.label} (missed ${p.weakest.missed} of ${p.weakest.of})` : 'Nothing stands out'}</td></tr>;
          })}</tbody>
        </table>
        {!t.people.length && <p className="text-sm text-slate-400">No calls in this time.</p>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <h3 className="mb-3 text-sm font-bold">Average score by month</h3>
          <ul className="flex h-36 items-end gap-2">{t.months.map((m) => <li key={m.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 text-xs"><span className="font-semibold">{m.score ?? '–'}</span><span aria-hidden className="w-full max-w-12 rounded-t-md bg-amber-500" style={{ height: `${m.score ? Math.max(3, m.score * 0.7) : 0}%` }} /><span className="text-slate-400">{month(m.month)}</span><span className="sr-only">{m.calls} calls</span></li>)}</ul>
        </div>
        <div className={card}>
          <h3 className="mb-3 text-sm font-bold">What’s covered least often</h3>
          <ul className="space-y-2.5">{t.skills.slice(0, 6).map((s) => { const n = Math.round((s.done / s.of) * 100); return <li key={s.label} className="text-xs"><div className="flex justify-between gap-3"><span className="min-w-0 break-words">{s.label}</span><span className="font-semibold">{n}%</span></div><div aria-hidden className="mt-1 h-1.5 rounded-full bg-slate-800"><div className="h-full rounded-full bg-sky-400" style={{ width: `${n}%` }} /></div></li>; })}</ul>
          {!t.skills.length && <p className="text-sm text-slate-400">No calls in this time.</p>}
        </div>
      </div>
      <div className={`${card} space-y-2`}>
        <h3 className="text-sm font-bold">Is it working?</h3>
        {compare ? <>
          <dl className="grid gap-3 sm:grid-cols-2">{([[`Best call scored ${GOOD_CALL} or more`, good], [`Best call scored under ${GOOD_CALL}`, rest]] as const).map(([k, o]) => <div key={k}><dt className="text-xs text-slate-400">{k}</dt><dd className="text-sm font-semibold">{pc(o)}</dd>{o.happy !== null && <dd className="text-xs text-slate-300">Survey score {o.happy} from {o.replies}</dd>}</div>)}</dl>
          <p className="text-xs text-slate-400">Whether they were invoiced within {BUY_WITHIN} days of the call. Keener customers make for easier calls, so this doesn’t prove the coaching did it.</p>
        </> : <p className="text-sm text-slate-300">Too early to say. It needs {FEWEST} customers whose best call scored {GOOD_CALL} or more and {FEWEST} whose didn’t, each at least {BUY_WITHIN} days ago. So far: {good.customers} and {rest.customers}.</p>}
      </div>
      <p className="text-xs text-slate-400">Use these to decide who to help and with what. The marks come from words that can be misheard, so don’t use them on their own to decide someone’s pay, warnings or job.</p>
    </div>
  );
}
