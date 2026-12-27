'use client';

// Lead scores on screen: a badge for lists, and the reasons behind it.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Contact, db } from '../packages/storage/src/db';
import { Band, HOT, LeadRecords, LeadScore, scoreLeads, isOpenLead, WARM } from '../packages/storage/src/leadScore';

const LOOK: Record<Band, { label: string; style: string }> = {
  hot: { label: 'Hot', style: 'text-rose-200 bg-rose-500/15 border-rose-500/40' },
  warm: { label: 'Warm', style: 'text-amber-200 bg-amber-500/10 border-amber-500/30' },
  cold: { label: 'Cold', style: 'text-sky-200 bg-sky-500/10 border-sky-500/25' },
};

/** Scores for every open lead, kept up to date as calls, quotes and invoices change. */
export function useLeadScores(contacts: Contact[]): Map<number, LeadScore> {
  const [records, setRecords] = useState<LeadRecords | null>(null);
  useEffect(() => {
    const sub = liveQuery(async () => {
      const [calls, quotes, invoices] = await Promise.all([db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray()]);
      return { calls, quotes, invoices };
    }).subscribe({ next: setRecords, error: () => {} });
    return () => sub.unsubscribe();
  }, []);
  return useMemo(() => (records ? scoreLeads(contacts, records) : new Map()), [contacts, records]);
}

export function LeadBadge({ score, className = '' }: { score?: LeadScore; className?: string }) {
  if (!score) return null;
  const look = LOOK[score.band];
  return <span title={score.reasons.map(r => `${r.points > 0 ? '+' : ''}${r.points} ${r.text}`).join('\n') || 'Nothing recorded yet'} className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${look.style} ${className}`}>{look.label} {score.score}</span>;
}

/** On a customer's panel: the score and every reason for it. */
export function LeadReasons({ contact }: { contact: Contact }) {
  const list = useMemo(() => [contact], [contact]);
  const score = useLeadScores(list).get(contact.id!);
  if (!isOpenLead(contact) || !score) return null;
  return (
    <section aria-label="Lead score">
      <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">Lead score</span>
      <LeadBadge score={score} />
      <ul className="mt-2 space-y-1">
        {score.reasons.map(r => <li key={r.text} className="flex gap-2 text-xs text-slate-300"><span className={`w-8 shrink-0 text-right font-mono ${r.points > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{r.points > 0 ? '+' : ''}{r.points}</span>{r.text}</li>)}
      </ul>
      <p className="mt-2 text-[10px] text-slate-500">Every lead starts at 25. {HOT} or more is hot, {WARM} or more is warm. Log calls and send quotes from Biscuit to keep it right.</p>
    </section>
  );
}
