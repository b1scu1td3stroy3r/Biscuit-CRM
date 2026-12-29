'use client';

// Jobs at customers' addresses: book one for a person and a time, then on the
// day start it, add photos, materials and hours, and have the customer sign.
// Finished jobs are billed from Invoices. Works on a phone, and offline.

import { locale, taxWord } from '../packages/storage/src/country';
import { useCosts } from './useCosts';
import React, { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import RecordTalk from './RecordTalk';
import { useOpenRecord } from './openRecord';
import { OwnFieldsCard } from './OwnFields';
import { LockedDetails } from './LockedDetails';
import { BoardItems } from './BoardItems';
import { AlertTriangle, Camera, ChevronLeft, MapPin, Phone, Plus, Trash2, X } from 'lucide-react';
import { Contact, db, EmployeeProfile, InventoryItem, LeaveRequest } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { receiptKind } from '../packages/storage/src/expenses';
import { Invoice, ukDate } from '../packages/storage/src/invoicing';
import { clashes, Job, jobBilled, jobCosting, JobMaterial, JobPhoto, jobPrice, JOB_STATUS } from '../packages/storage/src/jobs';
import { addPhoto, bookJob, bookQuote, Booking, cancelJob, finishJob, quoteLabel, rebookJob, reopenJob, startJob } from '../packages/storage/src/jobStore';
import { parseTime, showTime } from '../packages/storage/src/timeTracking';
import { readReceipt } from './ExpensesDesk';
import EquipmentDesk from './EquipmentDesk';
import HireDesk from './HireDesk';
import type { Equipment, EquipmentLog, WorkKind } from '../packages/storage/src/equipment';
import { Quote, quoteTotals } from '../packages/storage/src/quoting';
import { howOften, Unit } from '../packages/storage/src/recurring';
import { home, homeUnit } from '../packages/storage/src/homeCurrency';

const gbp = (n: number) => n.toLocaleString(locale(), { style: 'currency', currency: home() });
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
/** Today where the person is, since a job belongs to a local day. */
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const opt = (s: string) => (s.trim() === '' ? undefined : Number(s));
const TONE: Record<Job['status'], string> = { booked: 'bg-sky-500/15 text-sky-300', started: 'bg-amber-500/15 text-amber-300', done: 'bg-emerald-500/15 text-emerald-300', cancelled: 'bg-slate-800 text-slate-400' };

interface Props {
  me: EmployeeProfile | null;
  /** Managers, Finance and the MD see what a job cost and made. */
  seesCosts: boolean;
  /** An accepted quote to book straight away. Told when it's been picked up. */
  fromQuote?: string | null;
  onFromQuote?: () => void;
}
interface Start { quote?: Quote; equipment?: Equipment }
type Data = { equipment: Equipment[]; log: EquipmentLog[]; jobs: Job[]; contacts: Contact[]; people: EmployeeProfile[]; leave: LeaveRequest[]; stock: InventoryItem[]; invoices: Invoice[] };

export default function JobsDesk({ me, seesCosts: may, fromQuote, onFromQuote }: Props) {
  const seesCosts = !useCosts().hidden && may;
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ job?: Job; start?: Start } | null>(null);
  const [part, setPart] = useState<'jobs' | 'equipment' | 'hire'>('jobs');
  useOpenRecord('job', (id) => { setPart('jobs'); setBooking(null); setOpen(id); });
  useEffect(() => {
    if (!fromQuote) return;
    db.quotes.get(fromQuote).then((quote) => { if (quote) { setOpen(null); setBooking({ start: { quote } }); } }).finally(() => onFromQuote?.());
  }, [fromQuote]); // eslint-disable-line react-hooks/exhaustive-deps
  const [show, setShow] = useState<'coming' | 'done' | 'cancelled'>('coming');
  const [who, setWho] = useState('');
  useEffect(() => {
    const s = liveQuery(async () => {
      const [jobs, contacts, people, leave, stock, invoices, equipment, log] = await Promise.all([db.jobs.toArray(), db.contacts.toArray(), db.employees.toArray(), db.leaveRequests.toArray(), db.inventory.toArray(), db.invoices.toArray(), db.equipment.toArray(), db.equipmentLog.toArray()]);
      return { equipment, log, jobs, contacts: contacts.filter((c) => !c.isDeleted), people: people.filter((p) => p.status !== 'Dormant'), leave, stock, invoices };
    }).subscribe({ next: setD, error: () => setError(true) });
    return () => s.unsubscribe();
  }, []);
  if (error) return <p role="alert" className="text-sm text-rose-300">Jobs couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading jobs…</p>;

  const job = d.jobs.find((j) => j.id === open);
  if (booking) return <BookingForm d={d} job={booking.job ?? null} start={booking.start} me={me} seesCosts={seesCosts} onClose={(id) => { setBooking(null); if (id) setOpen(id); }} />;
  if (job) return <JobView key={job.id} job={job} d={d} me={me} seesCosts={seesCosts} onBack={() => setOpen(null)} onEdit={() => setBooking({ job })} onOpen={setOpen} />;

  const wanted = d.jobs.filter((j) => (show === 'coming' ? j.status === 'booked' || j.status === 'started' : j.status === show) && (!who || (who === 'none' ? j.employeeId == null : String(j.employeeId) === who)));
  const at = (j: Job) => (show === 'done' ? j.finishedOn || j.date : j.date);
  const days = [...new Set(wanted.map(at))].sort((a, b) => (show === 'coming' ? a.localeCompare(b) : b.localeCompare(a)));
  const t = today();
  return (
    <section aria-label="Jobs" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold">Jobs</h2><p className="text-xs text-slate-400">Work at your customers’ addresses, from booking to invoice.</p></div>
        {part !== 'hire' && <button onClick={() => setBooking({})} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="h-4 w-4" /> Book a job</button>}
      </div>
      <div className="flex gap-4 border-b border-slate-800 text-sm font-semibold">
        {([['jobs', 'Jobs'], ['equipment', 'Equipment'], ['hire', 'Hire']] as const).map(([k, l]) => <button key={k} aria-pressed={part === k} onClick={() => setPart(k)} className={`-mb-px border-b-2 px-1 py-2 ${part === k ? 'border-amber-400 text-white' : 'border-transparent text-slate-400 hover:text-white'}`}>{l}</button>)}
      </div>
      {part === 'equipment' && <EquipmentDesk equipment={d.equipment} log={d.log} contacts={d.contacts} jobs={d.jobs} by={me?.name} onBook={(equipment) => setBooking({ start: { equipment } })} onOpenJob={setOpen} />}
      {part === 'hire' && <HireDesk contacts={d.contacts} />}
      {part === 'jobs' && <>
      <div className="flex flex-wrap items-center gap-2">
        {([['coming', 'To do'], ['done', 'Finished'], ['cancelled', 'Cancelled']] as const).map(([k, l]) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)} className={show === k ? `${btn} bg-slate-200 text-slate-950` : quiet}>{l}</button>)}
        <select aria-label="Whose jobs" value={who} onChange={(e) => setWho(e.target.value)} className={`${input} !w-auto`}>
          <option value="">Everyone</option>{me?.id != null && <option value={me.id}>Mine</option>}<option value="none">Nobody yet</option>
          {d.people.filter((p) => p.id !== me?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {!days.length && <p className={`${card} text-sm text-slate-400`}>{d.jobs.length ? 'Nothing here.' : 'No jobs yet. Book one, and it’s ready to open on the day.'}</p>}
      {days.slice(0, 60).map((day) => (
        <div key={day}>
          <h3 className={`mb-1.5 text-sm font-bold ${show === 'coming' && day < t ? 'text-rose-300' : 'text-slate-300'}`}>{day === t ? 'Today' : ukDate(day)}{show === 'coming' && day < t ? ', not finished' : ''}</h3>
          <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">
            {wanted.filter((j) => at(j) === day).sort((a, b) => a.startTime.localeCompare(b.startTime)).map((j) => (
              <li key={j.id}><button onClick={() => setOpen(j.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50">
                <b className="w-12 tabular-nums">{j.startTime}</b>
                <span className="min-w-0 flex-1 basis-48"><span className="block text-sm font-semibold">{j.title}</span><span className="block text-xs text-slate-400">{j.customerName} · {j.employeeName || 'nobody yet'} · {showTime(j.status === 'done' ? j.minutes : j.plannedMinutes)}</span></span>
                {j.status !== 'done' && clashes(j, d.jobs, d.leave).length > 0 && <span className="inline-flex items-center gap-1 text-xs text-amber-300"><AlertTriangle className="h-3.5 w-3.5" /> Clash</span>}
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[j.status]}`}>{j.status === 'done' && jobBilled(j, d.invoices) ? 'Invoiced' : JOB_STATUS[j.status]}</span>
              </button></li>
            ))}
          </ul>
        </div>
      ))}
      </>}
    </section>
  );
}

// ------------------------------------------------------------------ booking

function BookingForm({ d, job, start, me, seesCosts, onClose }: { d: Data; job: Job | null; start?: Start; me: EmployeeProfile | null; seesCosts: boolean; onClose: (id?: string) => void }) {
  const last = [...d.jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; // rates carry on from the last job
  const src = job ?? last;
  const quote = start?.quote;
  const kit = start?.equipment;
  const quoted = quote || job?.quote;
  const first = quote?.contactId ?? kit?.contactId;
  const theirs = d.contacts.find((c) => c.id === first);
  const [f, setF] = useState({
    contactId: String(job?.contactId ?? theirs?.id ?? ''), phone: job?.phone ?? theirs?.phone ?? '', title: job?.title ?? (kit ? `Service ${kit.name}` : quote?.lines[0]?.description ?? ''), address: job?.address ?? (kit?.location || theirs?.shippingAddress || theirs?.billingAddress || ''), details: job?.details ?? quote?.notes ?? '',
    equipmentId: job?.equipmentId ?? kit?.id ?? '', equipmentWork: job?.equipmentWork ?? ('service' as WorkKind), every: job?.repeat ? String(job.repeat.every) : '', unit: job?.repeat?.unit ?? ('month' as Unit), until: job?.repeat?.end ?? '', date: job?.date ?? today(), startTime: job?.startTime ?? '09:00',
    planned: showTime(job?.plannedMinutes ?? 120), employeeId: String(job ? job.employeeId ?? '' : me?.id ?? ''), pricing: job?.pricing ?? ('time' as Job['pricing']), fixedPrice: String(job?.fixedPrice ?? ''), rate: String(src?.rate ?? ''), costRate: String(src?.costRate ?? ''),
  });
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const pick = (id: string) => { const c = d.contacts.find((x) => String(x.id) === id); set({ contactId: id, equipmentId: '', phone: c?.phone || '', address: c?.shippingAddress || c?.billingAddress || '' }); };
  const person = d.people.find((p) => String(p.id) === f.employeeId);
  const warn = clashes({ id: job?.id ?? '', employeeId: person?.id, employeeName: person?.name, date: f.date, startTime: f.startTime, plannedMinutes: parseTime(f.planned) ?? 0 }, d.jobs, d.leave);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const c = d.contacts.find((x) => String(x.id) === f.contactId);
      const b: Booking = {
        contactId: c?.id, customerName: c ? nameOf(c) : '', phone: f.phone.trim(), title: f.title.trim(), address: f.address.trim(), details: f.details.trim(), date: f.date, startTime: f.startTime, plannedMinutes: parseTime(f.planned) ?? 0,
        equipmentId: f.equipmentId || undefined, equipmentWork: f.equipmentId ? f.equipmentWork : undefined, repeat: !quoted && f.every.trim() ? { every: Number(f.every), unit: f.unit, end: f.until || undefined } : undefined,
        employeeId: person?.id, employeeName: person?.name, pricing: quoted ? 'quote' : f.pricing, fixedPrice: opt(f.fixedPrice), rate: opt(f.rate), costRate: opt(f.costRate),
      };
      onClose((quote ? await bookQuote(quote.id, b) : await bookJob(b, job?.id)).id);
    } catch (err) { setError(why(err)); }
  };
  return (
    <form onSubmit={save} aria-label={job ? 'Change the booking' : 'Book a job'} className="max-w-3xl space-y-4 text-slate-100">
      <h2 className="text-lg font-bold">{job ? `Change ${job.number}` : quote ? `Book quote ${quoteLabel(quote)}` : 'Book a job'}</h2>
      {!d.contacts.length && <p className="text-sm text-amber-200">Add a customer first, then book their job.</p>}
      <div className={`${card} grid gap-3 sm:grid-cols-2`}>
        <label className={label}>Customer<select disabled={quoted ? !!f.contactId && (!!job || quote?.contactId != null) : false} className={`${input} disabled:opacity-60`} value={f.contactId} onChange={(e) => pick(e.target.value)}><option value="">Choose…</option>{[...d.contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
        <label className={label}>Phone on the day<input type="tel" className={input} value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>The job<input className={input} maxLength={120} placeholder="Fit kitchen worktop" value={f.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>Address<textarea rows={2} className={input} value={f.address} onChange={(e) => set({ address: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>Notes for whoever goes<textarea rows={3} className={input} placeholder="Parking, access, what to bring" value={f.details} onChange={(e) => set({ details: e.target.value })} /></label>
      </div>
      <div className={`${card} grid gap-3 sm:grid-cols-4`}>
        <label className={label}>Day<input type="date" className={input} value={f.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className={label}>Start<input type="time" className={input} value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></label>
        <label className={label}>How long<input className={input} placeholder="2:00" value={f.planned} onChange={(e) => set({ planned: e.target.value })} /></label>
        <label className={label}>Who’s going<select className={input} value={f.employeeId} onChange={(e) => set({ employeeId: e.target.value })}><option value="">Nobody yet</option>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {warn.length > 0 && <div role="status" className="space-y-1 text-xs text-amber-300 sm:col-span-4">{warn.map((w) => <p key={w} className="flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {w}</p>)}</div>}
      </div>
      {d.equipment.some((e) => !e.retired && e.contactId != null && String(e.contactId) === f.contactId) && (
        <div className={`${card} grid gap-3 sm:grid-cols-2`}>
          <label className={label}>Equipment (optional)<select className={input} value={f.equipmentId} onChange={(e) => set({ equipmentId: e.target.value })}><option value="">None</option>{d.equipment.filter((e) => String(e.contactId) === f.contactId && (!e.retired || e.id === f.equipmentId)).map((e) => <option key={e.id} value={e.id}>{e.name}{e.serial ? `, ${e.serial}` : ''}</option>)}</select></label>
          {f.equipmentId && <label className={label}>This is a<select className={input} value={f.equipmentWork} onChange={(e) => set({ equipmentWork: e.target.value as WorkKind })}><option value="service">Service</option><option value="repair">Repair</option></select></label>}
        </div>
      )}
      {!quoted && (
        <div className={`${card} grid items-end gap-3 sm:grid-cols-3`}>
          <div className={label}><span>Go back every (optional)</span><span className="flex gap-2"><input aria-label="Go back every how many" type="number" min="1" max="52" className={`${input} !w-20`} value={f.every} onChange={(e) => set({ every: e.target.value })} /><select aria-label="Weeks, months or years" className={input} value={f.unit} onChange={(e) => set({ unit: e.target.value as Unit })}><option value="week">weeks</option><option value="month">months</option><option value="year">years</option></select></span></div>
          {f.every.trim() && <label className={label}>Stop after (optional)<input type="date" className={input} value={f.until} onChange={(e) => set({ until: e.target.value })} /></label>}
          {f.every.trim() && <p className="text-xs text-slate-400">The next visit is booked when this one’s finished.</p>}
        </div>
      )}
      {quoted ? (
        <div className={`${card} grid items-end gap-3 sm:grid-cols-3`}>
          <p className="text-xs text-slate-300 sm:col-span-2">The customer agreed <b>{gbp(quote ? quoteTotals(quote).net : jobPrice(job!))}</b> before {taxWord()}, on quote {quote ? quoteLabel(quote) : job!.quote!.label}. That’s what the invoice will say, however long it takes.</p>
          {seesCosts && <label className={label}>What an hour costs you ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.costRate} onChange={(e) => set({ costRate: e.target.value })} /></label>}
        </div>
      ) : <div className={`${card} grid items-end gap-3 sm:grid-cols-3`}>
        <label className={label}>Charging<select className={input} value={f.pricing} onChange={(e) => set({ pricing: e.target.value as Job['pricing'] })}><option value="time">Time and materials</option><option value="fixed">A fixed price</option></select></label>
        {f.pricing === 'fixed'
          ? <label className={label}>Price, before {taxWord()} ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.fixedPrice} onChange={(e) => set({ fixedPrice: e.target.value })} /></label>
          : <label className={label}>Rate an hour, before {taxWord()} ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.rate} onChange={(e) => set({ rate: e.target.value })} /></label>}
        {seesCosts && <label className={label}>What an hour costs you ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={f.costRate} onChange={(e) => set({ costRate: e.target.value })} /></label>}
      </div>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>{job ? 'Save changes' : 'Book it'}</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}

// ------------------------------------------------------------------ one job

function JobView({ job, d, me, seesCosts, onBack, onEdit, onOpen }: { onOpen: (id: string) => void; job: Job; d: Data; me: EmployeeProfile | null; seesCosts: boolean; onBack: () => void; onEdit: () => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const run = (f: () => Promise<unknown>, done?: string) => async () => { try { setMsg(null); await f(); if (done) setMsg({ ok: true, text: done }); } catch (e) { setMsg({ ok: false, text: why(e) }); } };
  const [next, setNext] = useState<Job | null>(null);
  const kit = d.equipment.find((e) => e.id === job.equipmentId);
  const live = job.status === 'booked' || job.status === 'started';
  const billed = jobBilled(job, d.invoices);
  const inv = billed ? d.invoices.find((i) => i.id === job.invoiceId) : undefined;
  return (
    <section aria-label={job.title} className="max-w-3xl space-y-4 text-slate-100">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All jobs</button>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="text-lg font-bold">{job.title}</h2><p className="text-xs text-slate-400">{job.number} · {job.customerName} · {ukDate(job.date)} at {job.startTime}, {showTime(job.plannedMinutes)} · {job.employeeName || 'nobody yet'}</p></div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[job.status]}`}>{JOB_STATUS[job.status]}</span>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'}`}>{msg.text}</p>}
      <div className={`${card} space-y-3 text-sm`}>
        <p className="whitespace-pre-line">{job.address}</p>
        {job.details && <p className="whitespace-pre-line text-slate-300">{job.details}</p>}
        {(kit || job.repeat || job.quote) && <ul className="space-y-0.5 text-xs text-slate-300">
          {kit && <li>{job.equipmentWork === 'repair' ? 'Repair' : 'Service'} of {kit.name}{kit.serial ? `, ${kit.serial}` : ''}</li>}
          {job.repeat && <li>Repeats {howOften(job.repeat)}{job.repeat.end ? ` until ${ukDate(job.repeat.end)}` : ''}</li>}
          {job.quote && <li>From quote {job.quote.label}{job.quote.deposit > 0 ? `, with a ${job.quote.depositPct}% deposit agreed (${gbp(job.quote.deposit)} with ${taxWord()})` : ''}</li>}
        </ul>}
        <div className="flex flex-wrap gap-2">
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.address)}`} target="_blank" rel="noopener noreferrer" className={quiet}><MapPin className="h-4 w-4" /> Open in Google Maps</a>
          {job.phone && <a href={`tel:${job.phone.replace(/[^\d+]/g, '')}`} className={quiet}><Phone className="h-4 w-4" /> Call {job.phone}</a>}
        </div>
      </div>
      {live && clashes(job, d.jobs, d.leave).map((c) => <p key={c} className="flex items-start gap-1.5 text-xs text-amber-300"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {c}</p>)}
      <OwnFieldsCard on="job" id={job.id} values={job.customFields} />
      <LockedDetails on="job" id={job.id} />
      <Photos job={job} onError={(text) => setMsg({ ok: false, text })} />
      <BoardItems key={job.id} kind="job" id={job.id} />
      <RecordTalk kind="job" id={job.id} />
      {live && !finishing && (
        <div className="flex flex-wrap gap-2">
          {job.status === 'booked' && <button onClick={run(() => startJob(job.id))} className={`${btn} bg-amber-500 text-slate-950`}>Start the job</button>}
          <button onClick={() => setFinishing(true)} className={job.status === 'started' ? `${btn} bg-emerald-500 text-slate-950` : quiet}>Finish the job</button>
          <button onClick={onEdit} className={quiet}>Change the booking</button>
          <button onClick={() => { if (confirm(job.repeat ? 'Cancel this visit? The next one will be booked.' : 'Cancel this job? You can book it again later.')) run(async () => setNext(await cancelJob(job.id)))(); }} className={quiet}>{job.repeat ? 'Cancel this visit' : 'Cancel the job'}</button>
          {job.repeat && <button onClick={() => { if (confirm('Cancel this visit and stop the ones after it?')) run(() => cancelJob(job.id, true))(); }} className={quiet}>Stop all visits</button>}
        </div>
      )}
      {live && finishing && <FinishForm job={job} stock={d.stock} me={me} seesCosts={seesCosts} onClose={(n) => { setFinishing(false); setNext(n ?? null); }} />}
      {next && <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">The next visit is booked for {ukDate(next.date)}. <button onClick={() => onOpen(next.id)} className="font-bold underline">Open it</button></p>}
      {job.status === 'cancelled' && <button onClick={run(() => rebookJob(job.id))} className={quiet}>Book it again</button>}
      {job.status === 'done' && (
        <div className={`${card} space-y-3 text-sm`}>
          <h3 className="font-bold">Finished {ukDate(job.finishedOn)}, {showTime(job.minutes)}{job.finishedBy ? `, by ${job.finishedBy}` : ''}</h3>
          {job.workDone && <p className="whitespace-pre-line text-slate-300">{job.workDone}</p>}
          {job.materials.length > 0 && <ul className="text-xs text-slate-300">{job.materials.map((m) => <li key={m.id}>{m.quantity} × {m.description}{m.sku ? ' (from stock)' : ''}</li>)}</ul>}
          {job.signature && receiptKind(job.signature.data) === 'image' && <figure className="text-xs text-slate-400"><img src={job.signature.data} alt={`Signature of ${job.signature.name}`} className="h-24 rounded-lg bg-white" /><figcaption className="mt-1">Signed by {job.signature.name}, {new Date(job.signature.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })}</figcaption></figure>}
          {seesCosts && <Costing job={job} />}
          <p className="text-xs text-slate-400">{billed ? (inv?.number ? `On invoice ${inv.number}.` : 'On a draft invoice, in Invoices.') : jobPrice(job) > 0 ? `${gbp(jobPrice(job))} before ${taxWord()} is ready to bill, from Invoices → Bill a job.` : 'There’s nothing to charge for on this job.'}</p>
          {!billed && <button onClick={() => { if (confirm('Reopen this job? Its stock goes back, and the customer needs to sign again.')) run(() => reopenJob(job.id, me?.name))(); }} className={quiet}>Reopen to correct it</button>}
        </div>
      )}
    </section>
  );
}

function Costing({ job }: { job: Job }) {
  const c = jobCosting(job);
  return (
    <div className="rounded-xl border border-slate-800 p-3 text-xs">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 tabular-nums sm:grid-cols-4">
        {([['Charged', c.price], ['Labour cost', c.labour], ['Materials cost', c.materials], [c.profit < 0 ? 'Loss' : 'Made', Math.abs(c.profit)]] as const).map(([k, v]) => <div key={k}><dt className="text-slate-400">{k}</dt><dd className={`text-sm font-bold ${k === 'Loss' ? 'text-rose-300' : ''}`}>{gbp(v)}</dd></div>)}
      </dl>
      {c.missing.length > 0 && <p className="mt-2 text-amber-300">No cost entered for {c.missing.join(', ')}, so this looks better than it was.</p>}
    </div>
  );
}

function Photos({ job, onError }: { job: Job; onError: (text: string) => void }) {
  const [photos, setPhotos] = useState<JobPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState<JobPhoto | null>(null);
  useEffect(() => { const s = liveQuery(() => db.jobPhotos.where('jobId').equals(job.id).toArray()).subscribe({ next: setPhotos, error: () => {} }); return () => s.unsubscribe(); }, [job.id]);
  useEffect(() => { if (!big) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setBig(null); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [big]);
  const add = async (when: JobPhoto['when'], files: FileList | null) => {
    setBusy(true);
    try { for (const f of [...(files ?? [])]) { if (!f.type.startsWith('image/')) throw new Error('Choose a photo.'); await addPhoto(job.id, when, await readReceipt(f)); } } catch (e) { onError(why(e)); } finally { setBusy(false); }
  };
  const can = job.status !== 'cancelled';
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(['before', 'after'] as const).map((when) => {
        const mine = photos.filter((p) => p.when === when && receiptKind(p.data) === 'image').sort((a, b) => a.addedAt.localeCompare(b.addedAt));
        return (
          <div key={when} className={card}>
            <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-bold">{when === 'before' ? 'Before' : 'After'}</h3>
              {can && <label className={`${quiet} cursor-pointer focus-within:ring-2 focus-within:ring-amber-400`}><Camera className="h-4 w-4" /> {busy ? 'Adding…' : 'Add photos'}<input type="file" accept="image/*" multiple disabled={busy} className="sr-only" onChange={(e) => { add(when, e.target.files).then(() => { e.target.value = ''; }); }} /></label>}
            </div>
            {!mine.length && <p className="text-xs text-slate-400">No photos.</p>}
            <div className="grid grid-cols-3 gap-2">{mine.map((p, i) => <button key={p.id} onClick={() => setBig(p)} aria-label={`Open ${when} photo ${i + 1}`}><img src={p.data} alt="" className="aspect-square w-full rounded-lg object-cover" /></button>)}</div>
          </div>
        );
      })}
      {big && (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 p-4" onClick={() => setBig(null)}>
          <img src={big.data} alt={`${big.when === 'before' ? 'Before' : 'After'} the job`} className="max-h-[80vh] max-w-full rounded-lg" />
          <div className="flex gap-2"><button autoFocus onClick={() => setBig(null)} className={quiet}><X className="h-4 w-4" /> Close</button>
            {can && <button onClick={async (e) => { e.stopPropagation(); if (confirm('Delete this photo?')) { await db.jobPhotos.delete(big.id); setBig(null); } }} className={quiet}><Trash2 className="h-4 w-4" /> Delete</button>}</div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ finishing

function FinishForm({ job, stock, me, seesCosts, onClose }: { job: Job; stock: InventoryItem[]; me: EmployeeProfile | null; seesCosts: boolean; onClose: (next?: Job) => void }) {
  const since = job.startedAt ? Math.round((Date.now() - Date.parse(job.startedAt)) / 60_000) : 0;
  const [time, setTime] = useState(showTime(job.minutes || (since > 0 && since < 24 * 60 ? since : job.plannedMinutes)));
  const [day, setDay] = useState(today());
  const [work, setWork] = useState(job.workDone ?? '');
  const [mats, setMats] = useState<JobMaterial[]>(job.materials);
  const [signer, setSigner] = useState('');
  const [sign, setSign] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setMat = (id: string, p: Partial<JobMaterial>) => setMats((m) => m.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const blank = (): JobMaterial => ({ id: newRecordId(), description: '', quantity: 1, unitPrice: 0 });
  const pickStock = (sku: string) => { const i = stock.find((x) => x.sku === sku); if (i) setMats((m) => [...m, { id: newRecordId(), sku: i.sku, description: i.name, quantity: 1, unitPrice: i.unitPrice ?? 0, unitCost: i.unitCost }]); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sign && !signer.trim()) return setError('Add the name of the person who signed.');
    setBusy(true);
    try {
      const done = await finishJob(job.id, { minutes: parseTime(time) ?? 0, materials: mats, workDone: work, finishedOn: day, by: me?.name, signature: sign ? { name: signer.trim(), at: new Date().toISOString(), data: sign } : undefined });
      onClose(done.next);
    } catch (err) { setError(why(err)); setBusy(false); }
  };
  return (
    <form onSubmit={save} aria-label="Finish the job" className={`${card} space-y-4`}>
      <h3 className="font-bold">Finish the job</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>How long it took<input className={input} value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className={label}>Finished on<input type="date" required max={today()} className={input} value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label className={`${label} sm:col-span-2`}>What was done<textarea rows={3} className={input} value={work} onChange={(e) => setWork(e.target.value)} /></label>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-bold text-slate-200">Materials</legend>
        {job.pricing !== 'time' && <p className="text-xs text-slate-400">The price is agreed, so these aren’t charged on top. They count towards what the job cost.</p>}
        {mats.map((m) => (
          <div key={m.id} className="grid grid-cols-2 items-end gap-2 rounded-xl border border-slate-800 p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
            <label className={`${label} col-span-2 sm:col-span-1`}>Item<input className={input} value={m.description} onChange={(e) => setMat(m.id, { description: e.target.value })} /></label>
            <label className={label}>How many<input type="number" min="0" step={m.sku ? 1 : 'any'} className={input} value={m.quantity || ''} onChange={(e) => setMat(m.id, { quantity: Number(e.target.value) })} /></label>
            {job.pricing === 'time' && <label className={label}>Price each ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={m.unitPrice || ''} onChange={(e) => setMat(m.id, { unitPrice: Number(e.target.value) })} /></label>}
            {seesCosts && <label className={label}>Cost each ({homeUnit()})<input type="number" min="0" step="0.01" className={input} value={m.unitCost ?? ''} onChange={(e) => setMat(m.id, { unitCost: opt(e.target.value) })} /></label>}
            <button type="button" aria-label={`Remove ${m.description || 'item'}`} onClick={() => setMats((x) => x.filter((y) => y.id !== m.id))} className="justify-self-end p-2 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button>
            {m.sku && <label className="col-span-full flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked onChange={() => setMat(m.id, { sku: undefined })} /> From stock ({m.sku})</label>}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMats((m) => [...m, blank()])} className={quiet}><Plus className="h-4 w-4" /> Add something bought</button>
          {stock.length > 0 && <select aria-label="Add from stock" value="" onChange={(e) => pickStock(e.target.value)} className={`${input} !w-auto`}><option value="">Add from stock…</option>{[...stock].sort((a, b) => a.name.localeCompare(b.name)).map((i) => <option key={i.sku} value={i.sku}>{i.name} ({Math.max(0, i.onHand - i.reserved)} free)</option>)}</select>}
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-bold text-slate-200">Customer’s signature (optional)</legend>
        <SignPad onChange={setSign} />
        <label className={label}>Their name<input className={input} autoComplete="off" value={signer} onChange={(e) => setSigner(e.target.value)} /></label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={`${btn} bg-emerald-500 text-slate-950`}>Finish the job</button><button type="button" onClick={() => onClose()} className={quiet}>Not yet</button></div>
    </form>
  );
}

/** Draw with a finger, pen or mouse. Gives the drawing as a picture, or null when it's blank. */
export function SignPad({ onChange }: { onChange: (data: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const point = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => { const r = e.currentTarget.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 600, ((e.clientY - r.top) / r.height) * 180]; };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { const g = ref.current!.getContext('2d')!; e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; g.lineWidth = 3; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#0f172a'; g.beginPath(); g.moveTo(...point(e)); };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => { if (!drawing.current) return; const g = ref.current!.getContext('2d')!; g.lineTo(...point(e)); g.stroke(); };
  const up = () => { if (!drawing.current) return; drawing.current = false; onChange(ref.current!.toDataURL('image/png')); };
  const clear = () => { ref.current!.getContext('2d')!.clearRect(0, 0, 600, 180); onChange(null); };
  return (
    <div className="max-w-xl">
      <canvas ref={ref} width={600} height={180} aria-label="Sign here" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className="w-full touch-none rounded-lg bg-white" />
      <button type="button" onClick={clear} className="mt-1 text-xs font-semibold text-slate-300 underline">Clear</button>
    </div>
  );
}
