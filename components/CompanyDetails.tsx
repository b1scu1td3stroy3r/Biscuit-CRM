'use client';

// What Companies House says about a customer: on their panel, in Finance, and
// while adding one. Looked up when somebody asks, and kept on the customer.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Building2, ExternalLink, Info, RefreshCw, Search } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { CompanyFacts, CompanyFound, findCompanies, inTrouble, lookUpCompany, notices, sayStatus, trades } from '../packages/storage/src/companyFacts';
import { saveCompany, savedCompany } from '../packages/storage/src/companyCheck';
import { Contact, db } from '../packages/storage/src/db';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400';
const day = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => new Date().toLocaleDateString('en-CA');

export function CompanyFactsList({ facts: f, calledHere }: { facts: CompanyFacts; calledHere?: string }) {
  const rows: [string, string | undefined][] = [['Set up', f.since && day(f.since)], ['Trade', trades(f.sic).join(', ')], ['Registered address', f.address], ['Next accounts due', f.accountsDue && day(f.accountsDue)], ['Charges', f.charges ? 'It has borrowed against its assets at some point' : undefined]];
  return (
    <div className="space-y-2 text-xs">
      <p className="break-words text-slate-100"><b>{f.name}</b> <span className="text-slate-400">{f.number}</span>{!inTrouble(f.status) && <> · <span className="text-emerald-300">{sayStatus(f.status)}</span></>}</p>
      {notices(f, today(), calledHere).map((n) => <p key={n.text} className={`flex gap-1.5 rounded-lg border p-2 ${n.bad ? 'border-rose-500/30 bg-rose-500/10 text-rose-100' : 'border-slate-700 bg-slate-950/60 text-slate-300'}`}>{n.bad ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> : <Info className="h-3.5 w-3.5 shrink-0" />}{n.text}</p>)}
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1">{rows.filter(([, v]) => v).map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-400">{k}</dt><dd className="whitespace-pre-line break-words text-slate-200">{v}</dd></React.Fragment>)}</dl>
      <a href={`https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(f.number)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-slate-300 underline">Directors, accounts and filings at Companies House <ExternalLink className="h-3 w-3" /></a>
    </div>
  );
}

export default function CompanyDetails({ contact: given, by, onSaved }: { contact: Contact; by: string; onSaved: () => void }) {
  // The panel can be holding an older copy of the customer than the one just saved.
  const [fresh, setFresh] = useState<Contact | null>(null), contact = fresh || given;
  useEffect(() => { const s = liveQuery(() => db.contacts.get(given.id!)).subscribe({ next: (c) => setFresh(c || null), error: () => {} }); return () => s.unsubscribe(); }, [given.id]);
  const saved = savedCompany(contact), calledHere = contact.company || '';
  const [q, setQ] = useState(calledHere), [found, setFound] = useState<CompanyFound[] | null>(null), [facts, setFacts] = useState<CompanyFacts | null>(null), [searching, setSearching] = useState(!contact.crn);
  const [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { const t = await f(); setNote(t ? { ok: true, text: t } : null); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const keep = async (f: CompanyFacts) => { const { held } = await saveCompany(contact.id!, f, by); setFacts(null); setFound(null); setSearching(false); onSaved(); return held ? 'Saved. They’re now on credit hold, which Finance can lift.' : saved ? 'Up to date.' : 'Saved.'; };
  const search = () => act(async () => { setFacts(null); setFound(null); const r = await findCompanies(q); setFound(r); return ''; });
  return (
    <div className="space-y-2.5">
      {note && <p role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</p>}
      {!searching && saved && <CompanyFactsList facts={saved} calledHere={calledHere} />}
      {!searching && contact.crn && (
        <div className="flex flex-wrap items-center gap-1.5">
          {!saved && <span className="text-xs text-slate-300">Company number {contact.crn}</span>}
          <button type="button" disabled={busy} onClick={() => act(async () => keep(await lookUpCompany(contact.crn!)))} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> {saved ? 'Check again' : 'Check at Companies House'}</button>
          <button type="button" onClick={() => { setSearching(true); setNote(null); }} className={`${btn} text-slate-400 hover:text-white`}>Wrong company?</button>
          {saved && <span className="text-[11px] text-slate-400">Checked {day(saved.checkedAt)}{saved.by ? ` by ${saved.by}` : ''}</span>}
        </div>
      )}
      {searching && <>
        <form onSubmit={(e) => { e.preventDefault(); search(); }} className="flex gap-1.5"><input aria-label="Company name to look up" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company name" /><button disabled={busy || !q.trim()} className={`${btn} shrink-0 bg-sky-700 text-white`}><Search className="h-3 w-3" /> Look up</button>{contact.crn && <button type="button" onClick={() => { setSearching(false); setFound(null); setFacts(null); }} className={`${btn} shrink-0 text-slate-400`}>Cancel</button>}</form>
        {found && !facts && (found.length ? <ul className="max-h-60 space-y-1 overflow-y-auto">{found.map((c) => <li key={c.number}><button type="button" disabled={busy} onClick={() => act(async () => { setFacts(await lookUpCompany(c.number)); return ''; })} className="block w-full rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-left text-xs hover:border-slate-600"><b className="text-slate-100">{c.name}</b> <span className={inTrouble(c.status) ? 'text-rose-300' : 'text-slate-400'}>{sayStatus(c.status)}</span><span className="block text-[11px] text-slate-400">{c.address}</span></button></li>)}</ul> : <p className="text-xs text-slate-400">No company with that name. Sole traders and most partnerships aren’t on the register.</p>)}
        {facts && <div className="space-y-2.5 rounded-xl border border-slate-700 bg-slate-950/40 p-3"><CompanyFactsList facts={facts} calledHere={calledHere} /><div className="flex flex-wrap gap-1.5"><button type="button" disabled={busy} onClick={() => act(() => keep(facts))} className={`${btn} bg-emerald-600 text-white`}>Yes, this is them</button><button type="button" onClick={() => setFacts(null)} className={`${btn} text-slate-400`}>Back to the list</button></div></div>}
      </>}
    </div>
  );
}

/** On the customer's own panel. */
export function CompanyCard({ contact, by, onSaved }: { contact: Contact; by: string; onSaved: () => void }) {
  const [open, setOpen] = useState(!!contact.crn);
  if (contact.id === undefined || (!contact.company && !contact.crn)) return null;
  return <div><span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Company</span>{open ? <CompanyDetails key={contact.id} contact={contact} by={by} onSaved={onSaved} /> : <button type="button" onClick={() => setOpen(true)} className={`${btn} bg-slate-800 text-slate-200`}><Building2 className="h-3 w-3" /> Find them at Companies House</button>}</div>;
}
