'use client';

// Lead scores on screen: a badge for lists, and the reasons behind it.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Contact, db } from '../packages/storage/src/db';
import { recordYes } from '../packages/storage/src/callFollowUp';
import { Band, LeadRecords, LeadScore, scoreLeads, isOpenLead, YES_LASTS_DAYS } from '../packages/storage/src/leadScore';
import { START, WARM } from '../packages/storage/src/leadScoring';
import { scoreBook } from '../packages/storage/src/ownFieldStore';

const LOOK: Record<Band, { label: string; style: string }> = {
  hot: { label: 'Hot', style: 'text-rose-200 bg-rose-500/15 border-rose-500/40' },
  warm: { label: 'Warm', style: 'text-amber-200 bg-amber-500/10 border-amber-500/30' },
  cold: { label: 'Cold', style: 'text-sky-200 bg-sky-500/10 border-sky-500/25' },
};

/** Scores for every open lead, kept up to date as calls, quotes and invoices change. */
export function useLeadScores(contacts: Contact[]): Map<number, LeadScore> {
  const records = useLeadRecords();
  return useMemo(() => (records ? scoreLeads(contacts, records) : new Map()), [contacts, records]);
}
/** What scores are worked out from. Null until it's been read. */
export function useLeadRecords(): LeadRecords | null {
  const [records, setRecords] = useState<LeadRecords | null>(null);
  useEffect(() => {
    const sub = liveQuery(async () => {
      const [calls, quotes, invoices, scoring] = await Promise.all([db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), scoreBook()]);
      return { calls, quotes, invoices, scoring };
    }).subscribe({ next: setRecords, error: () => {} });
    return () => sub.unsubscribe();
  }, []);
  return records;
}

export function LeadBadge({ score, className = '' }: { score?: LeadScore; className?: string }) {
  if (!score) return null;
  const look = LOOK[score.band];
  return <span title={score.reasons.map(r => `${r.points > 0 ? '+' : ''}${r.points} ${r.text}`).join('\n') || 'Nothing recorded yet'} className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${look.style} ${className}`}>{look.label} {score.score}</span>;
}

/** On a customer's panel: the score and every reason for it. */
export function LeadReasons({ contact: given, onChanged }: { contact: Contact; onChanged: () => void }) {
  // The latest copy: the panel keeps the one it was opened with.
  const [contact, setContact] = useState(given);
  useEffect(() => {
    const sub = liveQuery(() => db.contacts.get(given.id!)).subscribe({ next: c => setContact(c || given), error: () => {} });
    return () => sub.unsubscribe();
  }, [given]);
  const list = useMemo(() => [contact], [contact]);
  const records = useLeadRecords(), rules = records?.scoring?.scoring;
  const score = useMemo(() => (records ? scoreLeads(list, records).get(contact.id!) : undefined), [list, records, contact.id]);
  if (!isOpenLead(contact) || !score) return null;
  return (
    <section aria-label="Lead score">
      <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">Lead score</span>
      <LeadBadge score={score} />
      <ul className="mt-2 space-y-1">
        {score.reasons.map((r, i) => <li key={i} className="flex gap-2 text-xs text-slate-300"><span className={`w-8 shrink-0 text-right font-mono ${r.points > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{r.points > 0 ? '+' : ''}{r.points}</span>{r.text}</li>)}
      </ul>
      <button onClick={async () => { await recordYes(contact.id!, !contact.saidYesAt); onChanged(); }} aria-pressed={!!contact.saidYesAt} className={`mt-3 w-full rounded-lg border px-3 py-2 text-left text-xs font-semibold ${contact.saidYesAt ? 'border-slate-700 bg-slate-800 text-slate-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-100 hover:bg-rose-500/20'}`}>
        {contact.saidYesAt ? 'They’ve changed their mind, or have an objection' : 'They’ll order: they’ve had the price, said yes and have no objections'}
      </button>
      <p className="mt-2 text-[10px] text-slate-500">Hot means you’re about 95% sure, so points can’t get someone there. It lasts {YES_LASTS_DAYS} days without an order. For the rest, everyone starts at {rules?.start ?? START} and {rules?.warm ?? WARM} is warm.{rules && ' Your business has set its own points.'}</p>
    </section>
  );
}
