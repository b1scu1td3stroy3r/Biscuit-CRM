'use client';

// Before you ring: what to know about one customer (callBrief.ts). On their
// record, and beside a live call.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ClipboardList } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { BriefRecords, callBrief, Sees } from '../packages/storage/src/callBrief';
import { myReviews } from '../packages/storage/src/callReviewStore';
import { listDeals } from '../packages/storage/src/dealStore';

const day = (at: string) => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

function Part({ title, items, tone = 'text-slate-200' }: { title: string; items: string[]; tone?: string }) {
  if (!items.length) return null;
  return <div><h4 className="text-xs font-bold text-slate-100">{title}</h4><ul className="mt-1 list-disc space-y-1 pl-4 text-xs">{items.map((t) => <li key={t} className={`break-words ${tone}`}>{t}</li>)}</ul></div>;
}

export default function CallBrief({ contact, me, sees, start = false }: { contact: Contact; me: EmployeeProfile | null; sees: Sees; /** Open to begin with. */ start?: boolean }) {
  const [open, setOpen] = useState(start);
  const [data, setData] = useState<(BriefRecords & { latest?: Contact }) | null>(null);
  const [failed, setFailed] = useState(false);
  const title = start ? 'What to know' : 'Before you ring'; // beside a call, they've already rung
  const id = contact.id, myId = me?.id;
  useEffect(() => {
    if (!open || id == null) return;
    setData(null); setFailed(false);
    const of = <T extends { contactId?: number }>(rows: T[]) => rows.filter((r) => r.contactId === id);
    const sub = liveQuery(async (): Promise<BriefRecords & { latest?: Contact }> => {
      const [enquiries, tickets, responses, invites, portal, calls, quotes, invoices, jobs, tasks, deals, reviews, setup, latest] = await Promise.all([
        db.enquiries.toArray(), db.customerTickets.toArray(), db.surveyResponses.toArray(), db.surveyInvites.toArray(), db.portalReplies.toArray(), db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.jobs.toArray(), db.tasks.toArray(),
        listDeals(), me ? myReviews(me) : [], loadStructure(), db.contacts.get(id)]);
      return { enquiries: of(enquiries), tickets: of(tickets), responses, invites: of(invites), portal: of(portal), calls: of(calls), quotes: of(quotes), invoices, jobs: of(jobs), tasks, deals: of(deals), reviews: of(reviews), competitors: setup.competitors ?? [], contacts: [], latest };
    }).subscribe({ next: setData, error: () => setFailed(true) });
    return () => sub.unsubscribe();
  }, [open, id, myId]);
  const { money, quotes, jobs } = sees;
  const b = useMemo(() => (data && data.calls.every((k) => k.contactId === id) ? callBrief(data.latest ?? contact, data, { money, quotes, jobs }, new Date().toLocaleDateString('sv-SE')) : null), [contact, data, id, money, quotes, jobs]);
  if (id == null) return null;
  return (
    <section aria-label={title} className="rounded-xl border border-slate-800 bg-slate-950/60">
      <h3><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 p-3 text-left text-xs font-bold text-slate-100"><ClipboardList className="h-4 w-4 text-amber-400" /> {title} <span className="ml-auto font-normal text-slate-400">{open ? 'Hide' : 'Show'}</span></button></h3>
      {open && <div className="space-y-3 px-3 pb-3">
        {failed ? <p role="alert" className="text-xs text-rose-300">That couldn’t be worked out. Close it and try again.</p> : !b ? <p className="text-xs text-slate-400">Looking…</p> : <>
          <p className="text-xs text-slate-300">{b.who}.</p>
          <Part title="Be careful" items={b.careful} tone="text-amber-200" />
          <Part title="You said you’d" items={b.promised.us} />
          <Part title="They said they’d" items={b.promised.them} />
          <Part title="Open now" items={b.open} />
          <Part title="Worth asking" items={b.ask} tone="text-sky-200" />
          <div><h4 className="text-xs font-bold text-slate-100">Lately</h4>
            {b.past.length ? <ul className="mt-1 space-y-1 text-xs text-slate-300">{b.past.map((p, i) => <li key={i} className="break-words"><span className="text-slate-500">{day(p.at)} · {p.what}</span>{p.text && <span className="block">{p.text}</span>}</li>)}</ul> : <p className="mt-1 text-xs text-slate-400">Nothing’s been written down yet. This would be the first time.</p>}</div>
          <p className="text-[11px] text-slate-500">Worked out from your records by fixed rules, not AI. Check anything important before you rely on it.</p>
        </>}
      </div>}
    </section>
  );
}
