'use client';

// Quotes → Customers who might leave. Rules in customerHealth.ts.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { HeartPulse } from 'lucide-react';
import { dayHere } from '../packages/storage/src/country';
import { AtRisk, checkedIn, mightLeave, REST } from '../packages/storage/src/customerHealth';
import { Contact, db } from '../packages/storage/src/db';
import { homeMoney } from '../packages/storage/src/homeCurrency';

const btn = 'rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50';
const SHOWN = 8;

export default function CustomerHealth({ contacts, money, by, onOpen }: { /** The ones this person can see. */ contacts: Contact[]; money: boolean; by: string; onOpen?: (c: Contact) => void }) {
  const [rows, setRows] = useState<AtRisk[] | null>(null), [failed, setFailed] = useState(false), [all, setAll] = useState(false), [talking, setTalking] = useState<number | null>(null), [note, setNote] = useState(''), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const ids = contacts.map((c) => c.id).join();
  useEffect(() => {
    const seen = new Set(contacts.map((c) => c.id));
    const s = liveQuery(async () => {
      const [people, invoices, quotes, tickets, invites, answers, contracts] = await Promise.all([db.contacts.toArray(), db.invoices.toArray(), db.quotes.toArray(), db.customerTickets.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray(), db.contracts.toArray()]);
      return mightLeave({ contacts: people.filter((c) => seen.has(c.id)), invoices, quotes, tickets, invites, answers, contracts, money, today: dayHere() });
    }).subscribe({ next: (r) => { setRows(r); setFailed(false); }, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, [ids, money]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <p role="alert" className="text-sm text-rose-300">Customers who might leave couldn’t be worked out. Reload the page to try again.</p>;
  if (!rows || (!rows.length && !said)) return null;
  const save = async (e: React.FormEvent, r: AtRisk) => { e.preventDefault(); try { await checkedIn(r.contact.id!, by, note); setTalking(null); setNote(''); setSaid({ ok: true, text: `Saved in their notes. ${r.contact.company || r.contact.name} is off this list for ${REST} days.` }); } catch (x) { setSaid({ ok: false, text: x instanceof Error ? x.message : String(x) }); } };
  return (
    <section aria-label="Customers who might leave" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-slate-100">
      <div><h3 className="flex items-center gap-2 text-sm font-bold"><HeartPulse className="h-4 w-4 text-rose-400" /> Customers who might leave ({rows.length})</h3><p className="text-xs text-slate-400">Signs from what’s recorded, so they’re a reason to ring, not a fact about them.</p></div>
      {said && <p role={said.ok ? 'status' : 'alert'} className={`text-sm ${said.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{said.text}</p>}
      <ul className="divide-y divide-slate-800 text-sm">{rows.slice(0, all ? 200 : SHOWN).map((r) => { const name = r.contact.company || r.contact.name; return <li key={r.contact.id} className="space-y-2 py-2">
        <div className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1 basis-56">{onOpen ? <button onClick={() => onOpen(r.contact)} className="text-left font-semibold underline decoration-slate-600 underline-offset-2">{name}</button> : <b>{name}</b>}{money && r.year > 0 && <span className="text-xs text-slate-400"> · {homeMoney(r.year)} in the last year</span>}<ul className="text-xs">{r.signs.map((s) => <li key={s.text} className={s.bad ? 'text-rose-300' : 'text-amber-300'}>{s.text}</li>)}</ul></div>
          <button aria-expanded={talking === r.contact.id} aria-label={`I’ve been in touch with ${name}`} onClick={() => { setTalking(talking === r.contact.id ? null : r.contact.id!); setNote(''); setSaid(null); }} className={btn}>I’ve been in touch</button></div>
        {talking === r.contact.id && <form onSubmit={(e) => save(e, r)} className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 basis-56 space-y-1 text-xs text-slate-300">How did it go with {name}?<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100" /></label><button className={btn}>Save</button></form>}
      </li>; })}</ul>
      {rows.length > SHOWN && <button onClick={() => setAll(!all)} className="text-xs text-amber-300 underline">{all ? 'Show fewer' : `Show ${rows.length - SHOWN} more`}</button>}
    </section>
  );
}
