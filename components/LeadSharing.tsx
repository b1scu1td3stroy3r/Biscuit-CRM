'use client';

// Who new leads go to by what they're about or worth, how soon they should have
// a reply (both in Business set-up), and which ones are still waiting (Quotes).
// Rules in packages/storage/src/leadSharing.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, Inbox, Plus, Trash2 } from 'lucide-react';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { automationDevice } from '../packages/storage/src/automationRunner';
import type { BusinessStructure } from '../packages/storage/src/businessStructure';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { leadHours, LeadRule, LeadSharing, NO_SHARING, replies, ReplyRecords, splitWords } from '../packages/storage/src/leadSharing';
import { loadIdentity } from '../packages/storage/src/identity';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { rank } from '../packages/storage/src/progression';
import { showDue } from '../packages/storage/src/ticketTargets';
import { homeUnit } from '../packages/storage/src/homeCurrency';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const box = 'bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const field = `w-full ${box}`;
const icon = 'p-1.5 text-slate-400 hover:text-slate-100 disabled:opacity-30';

function People({ legend, staff, value, onChange }: { legend: string; staff: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const gone = value.filter((n) => !staff.includes(n));
  return (
    <fieldset className="text-xs text-slate-300">
      <legend className="mb-1 text-[11px] text-slate-400">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {[...staff, ...gone].map((n) => <label key={n} className="flex items-center gap-1.5"><input type="checkbox" checked={value.includes(n)} onChange={() => onChange(value.includes(n) ? value.filter((x) => x !== n) : [...value, n])} /> {n}{gone.includes(n) && <span className="text-amber-300">(not on the roster)</span>}</label>)}
      </div>
    </fieldset>
  );
}

function Rule({ r, i, last, staff, skills, onChange, onMove, onDelete }: { r: LeadRule; i: number; last: boolean; staff: string[]; skills: string[]; onChange: (p: Partial<LeadRule>) => void; onMove: (by: number) => void; onDelete: () => void }) {
  // Kept as typed, so a comma or a space isn't tidied away mid-word.
  const [typed, setTyped] = useState(r.words.join(', '));
  const label = r.name || `Rule ${i + 1}`;
  return (
    <li className="space-y-2 border-t border-slate-800 pt-3">
      <div className="flex items-end gap-2">
        <label className="flex-1 text-[11px] text-slate-400">Name<input className={field} maxLength={60} placeholder="e.g. Boilers" value={r.name} onChange={(e) => onChange({ name: e.target.value })} /></label>
        <button aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => onMove(-1)} className={icon}><ArrowUp className="h-3.5 w-3.5" /></button>
        <button aria-label={`Move ${label} down`} disabled={last} onClick={() => onMove(1)} className={icon}><ArrowDown className="h-3.5 w-3.5" /></button>
        <button aria-label={`Delete ${label}`} onClick={onDelete} className={`${icon} hover:text-rose-300`}><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <label className="text-[11px] text-slate-400">They mention any of these, with commas between<input className={field} placeholder="boiler, heating, radiator" value={typed} onChange={(e) => { setTyped(e.target.value); onChange({ words: splitWords(e.target.value) }); }} /></label>
        <label className="text-[11px] text-slate-400">Worth at least ({homeUnit()})<input type="number" min={0} className={field} placeholder="Any" value={r.over ?? ''} onChange={(e) => onChange({ over: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })} /></label>
      </div>
      <People legend="Who gets them" staff={staff} value={r.people} onChange={(people) => onChange({ people })} />
      {(skills.length > 0 || r.skill) && <label className="block text-[11px] text-slate-400">And anyone who has this skill
        <select className={field} value={r.skill ?? ''} onChange={(e) => onChange({ skill: e.target.value || undefined })}><option value="">None</option>{[...new Set([...skills, ...(r.skill ? [r.skill] : [])])].map((s) => <option key={s}>{s}</option>)}</select></label>}
    </li>
  );
}

export function LeadSharingForm({ value, onChange }: { value?: LeadSharing; onChange: (s: LeadSharing) => void }) {
  const s = value ?? NO_SHARING, by = loadIdentity()?.name || '';
  const [staff, setStaff] = useState<string[]>([]), [skills, setSkills] = useState<string[]>([]), [device, setDevice] = useState('');
  useEffect(() => {
    setDevice(automationDevice());
    db.employees.toArray().then((e) => setStaff([...new Set(e.filter((p) => p.status !== 'Dormant').map((p) => p.name))].sort((a, b) => a.localeCompare(b)))).catch(console.warn);
    db.staffSkills.toArray().then((k) => setSkills([...new Map(k.filter((x) => typeof x.name === 'string').map((x) => [x.name.trim().toLowerCase(), x.name.trim()])).values()].sort((a, b) => a.localeCompare(b)))).catch(console.warn);
  }, []);
  const set = (p: Partial<LeadSharing>) => onChange({ ...s, ...p });
  const move = (i: number, n: number) => { const l = [...s.rules]; [l[i], l[i + n]] = [l[i + n], l[i]]; set({ rules: l }); };
  const here = s.cover?.device === device;
  return (
    <section aria-label="Sharing out new leads" className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Sharing out new leads</h3>
        <p className="text-[11px] text-slate-400">For leads from your website and imports. The first rule that fits decides, then the territories above, then whoever gets everyone else. If some of a rule’s people cover the lead’s area, it goes to one of them.</p>
      </div>
      <ul className="space-y-3">{s.rules.map((r, i) => <Rule key={r.id} r={r} i={i} last={i === s.rules.length - 1} staff={staff} skills={skills} onChange={(p) => set({ rules: s.rules.map((x) => (x.id === r.id ? { ...x, ...p } : x)) })} onMove={(n) => move(i, n)} onDelete={() => set({ rules: s.rules.filter((x) => x.id !== r.id) })} />)}</ul>
      <button disabled={s.rules.length >= 40} onClick={() => set({ rules: [...s.rules, { id: newRecordId(), name: '', words: [], people: [] }] })} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="h-3.5 w-3.5" /> Add lead rule</button>

      <div className="space-y-3 border-t border-slate-800 pt-3">
        <People legend="Who gets everyone else" staff={staff} value={s.others} onChange={(others) => set({ others })} />
        <fieldset className="space-y-1 text-xs text-slate-300">
          <legend className="mb-1 text-[11px] text-slate-400">When several people could have one</legend>
          <label className="flex min-h-6 items-center gap-1.5"><input type="radio" name="lead-turns" className="!h-6 !w-6" checked={!s.turns} onChange={() => set({ turns: undefined })} /> Whoever has the fewest open leads</label>
          <label className="flex min-h-6 items-center gap-1.5"><input type="radio" name="lead-turns" className="!h-6 !w-6" checked={!!s.turns} onChange={() => set({ turns: true })} /> Each in turn</label>
        </fieldset>
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!s.reply} onChange={(e) => set({ reply: e.target.checked ? { hours: 4, since: new Date().toISOString() } : undefined, ...(e.target.checked || !s.cover ? {} : { cover: { ...s.cover, late: undefined } }) })} /> New leads should have a reply within a set time</label>
        {s.reply && <label className="flex flex-wrap items-center gap-2 pl-5">Within <input type="number" min={0.25} step={0.25} className={`${box} w-20`} value={s.reply.hours || ''} onChange={(e) => set({ reply: { ...s.reply!, hours: Number(e.target.value) } })} /> working hours. Uses the hours in your ticket targets, or Monday to Friday, 9 to 5.</label>}
        <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5" checked={!!s.cover} onChange={(e) => set({ cover: e.target.checked ? { device, by } : undefined })} /> <span>If whoever has a new lead is off, and nobody has replied, give it to somebody else</span></label>
        {s.cover && s.reply && <label className="flex items-center gap-1.5 pl-5"><input type="checkbox" checked={!!s.cover.late} onChange={(e) => set({ cover: { ...s.cover!, late: e.target.checked ? true : undefined } })} /> Do the same if they’re in but haven’t replied in time</label>}
        {s.cover && device && <p className="pl-5 text-[11px] text-slate-400">{here ? 'This computer does it, while Biscuit CRM is open here.' : `Done by the computer ${s.cover.by || 'someone'} chose, while Biscuit CRM is open there.`} {!here && <button type="button" onClick={() => set({ cover: { ...s.cover!, device, by } })} className="font-semibold text-amber-300 hover:underline">Use this computer instead</button>}</p>}
      </div>
    </section>
  );
}

const long = (m: number) => (m < 1 ? 'under a minute' : m < 60 ? `${Math.round(m)} min` : m < 2880 ? `${Math.round(m / 6) / 10} hours` : `${Math.round(m / 144) / 10} days`);

/** Quotes: new leads nobody has replied to, and how quickly the last month's were. Nothing until a time to reply is set. */
export function NewLeads({ me, contacts, onOpen }: { me: EmployeeProfile; /** The ones this person can see. */ contacts: Contact[]; onOpen: (c: Contact) => void }) {
  const [data, setData] = useState<(ReplyRecords & { setup: BusinessStructure }) | null>(null);
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    ourBankHolidays().then(setHolidays);
    const t = setInterval(() => setNow(Date.now()), 60_000);
    const sub = liveQuery(async () => {
      const [calls, enquiries, quotes, setup] = await Promise.all([db.callLogs.toArray(), db.enquiries.toArray(), db.quotes.toArray(), loadStructure()]);
      return { calls, enquiries, quotes, setup };
    }).subscribe({ next: (d) => { setData(d); setNow(Date.now()); }, error: console.warn });
    return () => { clearInterval(t); sub.unsubscribe(); };
  }, []);
  const reply = data?.setup.leadSharing?.reply;
  const r = useMemo(() => (data && reply ? replies(contacts, data, reply, leadHours(data.setup.tickets), holidays, now) : null), [data, reply, contacts, holidays, now]);
  if (!r || !reply) return null;
  const mine = (n?: string) => (n || '').trim().toLowerCase() === me.name.trim().toLowerCase(), leads = rank(me.tier) >= 1 || me.department === 'MD';
  const waiting = r.waiting.filter((w) => leads || mine(w.contact.accountManager) || !w.contact.accountManager), people = r.people.filter((p) => leads || mine(p.name)), late = waiting.filter((w) => w.late).length;
  return (
    <section aria-label="New leads" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div><h3 className="flex items-center gap-2 text-sm font-bold text-slate-100"><Inbox className="h-4 w-4 text-amber-400" /> New leads</h3>
        <p className="text-xs text-slate-400">{waiting.length ? `${waiting.length} waiting for a first reply${late ? `, ${late} of them late` : ''}.` : 'Everyone has had a reply.'}</p></div>
      {waiting.length > 0 && <ul className="max-h-72 divide-y divide-slate-800 overflow-y-auto text-xs">
        {waiting.slice(0, 100).map((w) => <li key={w.contact.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <button onClick={() => onOpen(w.contact)} className="font-semibold text-slate-100 hover:underline">{w.contact.company || w.contact.name}</button>
          <span className="text-slate-400">{w.contact.accountManager || 'Nobody has them'}{w.contact.sharedOut?.to === w.contact.accountManager && w.contact.sharedOut ? ` · ${w.contact.sharedOut.why}` : ''}</span>
          <span className={`ml-auto ${w.late ? 'font-semibold text-rose-300' : 'text-slate-300'}`}>{w.late ? 'Was due' : 'Due'} {showDue(w.due, now)}</span></li>)}
      </ul>}
      {waiting.length > 100 && <p className="text-xs text-slate-500">The first 100 are shown.</p>}
      {people.length > 0 && <div className="overflow-x-auto"><table className="w-full text-xs text-slate-300">
        <caption className="pb-1 text-left text-[11px] text-slate-400">First replies to leads from the last 30 days</caption>
        <thead className="text-slate-400"><tr><th scope="col" className="py-1 text-left font-normal">Who has them now</th><th scope="col" className="text-right font-normal">In time</th><th scope="col" className="text-right font-normal">Usual wait</th></tr></thead>
        <tbody>{people.map((p) => <tr key={p.name} className="border-t border-slate-800"><th scope="row" className="py-1 text-left font-normal">{p.name}</th><td className="text-right tabular-nums">{p.met} of {p.of}</td><td className="text-right tabular-nums">{p.middle === null ? 'No replies yet' : long(p.middle)}</td></tr>)}</tbody></table></div>}
      <p className="text-[11px] text-slate-500">A call, an email from Biscuit CRM, an answer in the Customer inbox or a quote counts as a reply. Emails sent from outside Biscuit CRM aren’t seen, so note them or mark the enquiry dealt with.</p>
    </section>
  );
}
