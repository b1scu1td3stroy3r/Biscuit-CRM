'use client';

// Calls → Figures: what the phones are doing for the business.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { locale, taxWord } from '../packages/storage/src/country';
import { CallLog, Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { AFTER_DAYS, ASKED_DAYS, callFigures, missedFigures, through } from '../packages/storage/src/callFigures';
import { ringBackBy, tookMinutes } from '../packages/storage/src/missedCalls';
import { rank, scopeOf } from '../packages/storage/src/progression';
import type { PhoneWorld } from './RingBack';
import { home } from '../packages/storage/src/homeCurrency';

const card = 'rounded-xl border border-slate-800 bg-slate-900/60 p-4';
const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home(), maximumFractionDigits: 0 });
const time = (s: number) => { const m = Math.round(s / 60); return s === 0 ? '0 min' : s < 60 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`; };
const local = (d: Date) => d.toLocaleDateString('en-CA');
const OUTCOME: Record<CallLog['outcome'], string> = { 'Spoke with DM': 'Spoke to them', 'Left Voicemail': 'Left voicemail', 'Gatekeeper Block': 'Stopped at reception', 'Busy / No Answer': 'Busy or no answer', 'Wrong Number': 'Wrong number', 'Scam Call': 'Scam call' };

export default function CallFigures({ contacts, phone, me, currentUser }: { contacts: Contact[]; phone: PhoneWorld; me: EmployeeProfile | null; currentUser: string }) {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<{ logs: CallLog[]; quotes: any[]; invoices: any[]; staff: EmployeeProfile[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => { const [logs, quotes, invoices, staff] = await Promise.all([db.callLogs.toArray(), db.quotes.toArray(), db.invoices.toArray(), db.employees.toArray()]); return { logs, quotes, invoices, staff }; }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const to = local(new Date(phone.now)), from = local(new Date(phone.now - (days - 1) * 86_400_000));
  // Everyone sees their own. Whoever manages people sees theirs too, and directors and people working alone see it all.
  const names = useMemo(() => (!d || !me || me.department === 'MD' || rank(me.tier) >= 3 || d.staff.length <= 1 ? undefined : new Set([currentUser, me.name, ...scopeOf(me, d.staff).map((p) => p.name)])), [d, me, currentUser]);
  const f = useMemo(() => (d ? callFigures({ ...d, contacts }, from, to, { names }) : null), [d, contacts, from, to, names]);
  const m = useMemo(() => missedFigures(phone, from, to, (b) => tookMinutes(b, phone.open, phone.holidays), phone.setup.hours, (w) => ringBackBy(w, phone.setup.hours, phone.open, phone.holidays) < phone.now), [phone, from, to]);
  if (failed) return <p role="alert" className="text-xs text-rose-300">The figures couldn’t be worked out. Reload the page to try again.</p>;
  if (!f) return <p className="text-xs text-slate-400">Loading…</p>;
  const rate = through(f.all), peak = Math.max(1, ...f.hours.map((h) => h.made));
  const best = f.hours.filter((h) => h.made >= 5).sort((a, b) => b.spoke / b.made - a.spoke / a.made)[0];
  const tiles: [string, string, string?][] = [
    ['Calls made', String(f.all.made), rate === null ? undefined : `${rate}% got through`],
    ['Calls taken', String(f.all.taken)],
    ['Time talking', time(f.all.seconds), f.all.spoke ? `${time(f.all.seconds / f.all.spoke)} a call` : undefined],
    ['Missed callers', String(m.callers), m.callers ? `${m.back} got back to, ${m.waiting} waiting` : undefined],
    ['Invoiced after a call', gbp(f.all.sales), `${f.all.soldTo} ${f.all.soldTo === 1 ? 'customer' : 'customers'}, before ${taxWord()}`],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-400">{names ? (names.size > 2 || (names.size === 2 && currentUser === me?.name) ? 'Your calls and your team’s' : 'Your own calls') : 'Everyone’s calls'}. Missed callers are for the whole business.</p>
        <label className="text-xs text-slate-300">Last <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="ml-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>year</option></select></label>
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{tiles.map(([k, v, note]) => <div key={k} className={card}><dt className="text-[11px] text-slate-400">{k}</dt><dd className="mt-1 text-xl font-bold text-slate-100">{v}</dd>{note && <dd className="text-[11px] text-slate-400">{note}</dd>}</div>)}</dl>
      {m.callers > 0 && <p className="text-xs text-slate-300">{m.middle === null ? 'Nobody has been got back to yet.' : `Half the people got back to waited ${time(m.middle * 60)} of working time or less.`} {m.late ? <span className="text-rose-300">{m.late} waited longer than your {phone.setup.hours} hours.</span> : `All within your ${phone.setup.hours} hours so far.`}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}><h4 className="mb-2 text-xs font-bold text-slate-200">How calls ended</h4>{!f.outcomes.length && <p className="text-xs text-slate-400">No calls logged in this time.</p>}<ul className="space-y-1.5">{f.outcomes.map((o) => <li key={o.outcome} className="flex items-center gap-2 text-xs"><span className="w-36 shrink-0 text-slate-300">{OUTCOME[o.outcome] ?? o.outcome}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800"><span className="block h-full bg-sky-500" style={{ width: `${(o.n / (f.all.made + f.all.taken)) * 100}%` }} /></span><span className="w-8 text-right text-slate-200">{o.n}</span></li>)}</ul></section>
        <section className={card}><h4 className="mb-2 text-xs font-bold text-slate-200">When people pick up</h4>{!f.hours.length && <p className="text-xs text-slate-400">No calls out in this time.</p>}<ul className="space-y-1.5">{f.hours.map((h) => <li key={h.hour} className="flex items-center gap-2 text-xs"><span className="w-12 shrink-0 text-slate-300">{String(h.hour).padStart(2, '0')}:00</span><span className="h-2 flex-1"><span className="block h-full overflow-hidden rounded-full bg-slate-700" style={{ width: `${(h.made / peak) * 100}%` }}><span className="block h-full bg-emerald-500" style={{ width: `${(h.spoke / h.made) * 100}%` }} /></span></span><span className="w-24 text-right text-slate-200">{h.spoke} of {h.made}</span></li>)}</ul>{best && best.spoke > 0 && <p className="mt-2 text-[11px] text-slate-400">People have picked up most often in the hour from {String(best.hour).padStart(2, '0')}:00.</p>}</section>
      </div>
      {f.people.length > 0 && (names === undefined || names.size > 1) && (
        <section className={`${card} overflow-x-auto`}><h4 className="mb-2 text-xs font-bold text-slate-200">Who’s ringing</h4>
          <table className="w-full min-w-[34rem] text-left text-xs text-slate-300"><thead className="text-[11px] text-slate-400"><tr>{['Name', 'Made', 'Got through', 'Taken', 'Time talking', 'Invoiced after'].map((h, i) => <th key={h} className={`pb-2 font-semibold ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-800">{f.people.map((p) => { const r = through(p); return <tr key={p.name}><td className="py-1.5 font-semibold text-slate-100">{p.name}</td><td className="py-1.5 text-right">{p.made}</td><td className="py-1.5 text-right">{r === null ? '–' : `${r}%`}</td><td className="py-1.5 text-right">{p.taken}</td><td className="py-1.5 text-right">{time(p.seconds)}</td><td className="py-1.5 text-right">{gbp(p.sales)}</td></tr>; })}</tbody></table></section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}><h4 className="mb-1 text-xs font-bold text-slate-200">Quoted for after a call</h4>{f.asked.length ? <ul className="space-y-1 text-xs text-slate-300">{f.asked.map((a) => <li key={a.what} className="flex justify-between gap-3"><span className="min-w-0 break-words">{a.what}</span><span className="shrink-0">{a.n} {a.n === 1 ? 'customer' : 'customers'}</span></li>)}</ul> : <p className="text-xs text-slate-400">No quotes made within {ASKED_DAYS} days of a call.</p>}</section>
        <section className={card}><h4 className="mb-1 text-xs font-bold text-slate-200">Customers who first came by phone</h4><p className="text-xs text-slate-300">{f.phoneLeads.n ? `${f.phoneLeads.n} so far, invoiced ${gbp(f.phoneLeads.sales)} in this time.` : 'None yet. New callers added from a pop-up or the ring-back list are counted, or choose Phone call as someone’s lead source.'}</p></section>
      </div>
      <p className="text-[11px] text-slate-400">“After a call” means invoiced within {AFTER_DAYS} days of someone speaking to them, counted for whoever spoke to them last. It doesn’t prove the call was why. Only calls logged in Biscuit CRM count, so don’t use these on their own to judge anyone.</p>
    </div>
  );
}
