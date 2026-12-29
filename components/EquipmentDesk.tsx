'use client';

// Equipment to look after, customers' or your own: when it's next due, what's
// been done to it, and booking the next service as a job.

import React, { useState } from 'react';
import { ChevronLeft, Plus } from 'lucide-react';
import type { Contact } from '../packages/storage/src/db';
import { Due, dueState, Equipment, EquipmentLog, historyOf, logWork, nextService, saveEquipment, WorkKind } from '../packages/storage/src/equipment';
import { ukDate } from '../packages/storage/src/invoicing';
import type { Job } from '../packages/storage/src/jobs';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const today = () => new Date().toLocaleDateString('sv-SE');
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nameOf = (c: Contact) => c.company || c.name;
const TONE: Record<Due, string> = { overdue: 'text-rose-300', soon: 'text-amber-300', later: 'text-slate-300', none: 'text-slate-400' };
const ORDER: Due[] = ['overdue', 'soon', 'later', 'none'];

interface Props { equipment: Equipment[]; log: EquipmentLog[]; contacts: Contact[]; jobs: Job[]; by?: string; onBook: (e: Equipment) => void; onOpenJob: (id: string) => void }

export default function EquipmentDesk({ equipment, log, contacts, jobs, by, onBook, onOpenJob }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Equipment | 'new' | null>(null);
  const [showRetired, setShowRetired] = useState(false);
  const t = today();
  const booked = (e: Equipment) => jobs.filter((j) => j.equipmentId === e.id && (j.status === 'booked' || j.status === 'started')).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (editing) return <Form was={editing === 'new' ? null : editing} contacts={contacts} onClose={(id) => { setEditing(null); if (id) setOpen(id); }} />;
  const one = equipment.find((e) => e.id === open);
  if (one) return <View e={one} log={historyOf(one, log)} next={nextService(one, log)} booked={booked(one)} by={by} onBack={() => setOpen(null)} onEdit={() => setEditing(one)} onBook={() => onBook(one)} onOpenJob={onOpenJob} />;
  const rows = equipment.filter((e) => showRetired || !e.retired).map((e) => { const next = nextService(e, log); return { e, next, due: dueState(next, t), job: booked(e) }; })
    .sort((a, b) => ORDER.indexOf(a.due) - ORDER.indexOf(b.due) || (a.next || '').localeCompare(b.next || '') || a.e.name.localeCompare(b.e.name));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-400">Customers’ equipment and your own, with whatever’s due first.</p>
        <button onClick={() => setEditing('new')} className={quiet}><Plus className="h-4 w-4" /> Add equipment</button>
      </div>
      {!rows.length && <p className={`${card} text-sm text-slate-400`}>Nothing here yet. Add a boiler you service, or your own van, and Biscuit CRM works out when it’s next due.</p>}
      {rows.length > 0 && <ul className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40">
        {rows.map(({ e, next, due, job }) => (
          <li key={e.id}><button onClick={() => setOpen(e.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-3 text-left hover:bg-slate-800/50">
            <span className="min-w-0 flex-1 basis-48"><span className="block text-sm font-semibold">{e.name}</span><span className="block text-xs text-slate-400">{e.customerName || 'Ours'}{e.serial ? ` · ${e.serial}` : ''}</span></span>
            <span className={`text-xs ${TONE[due]}`}>{e.retired ? 'Retired' : !next ? 'No schedule' : due === 'overdue' ? `Overdue since ${ukDate(next)}` : `Due ${ukDate(next)}`}{job ? ` · booked ${ukDate(job.date)}` : ''}</span>
          </button></li>
        ))}
      </ul>}
      {equipment.some((e) => e.retired) && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired</label>}
    </div>
  );
}

function View({ e, log, next, booked, by, onBack, onEdit, onBook, onOpenJob }: { e: Equipment; log: EquipmentLog[]; next: string | null; booked?: Job; by?: string; onBack: () => void; onEdit: () => void; onBook: () => void; onOpenJob: (id: string) => void }) {
  const t = today();
  const [f, setF] = useState({ on: t, kind: 'service' as WorkKind, note: '' });
  const [error, setError] = useState('');
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    try { await logWork({ equipmentId: e.id, ...f, by }, today()); setF({ on: today(), kind: 'service', note: '' }); setError(''); } catch (err) { setError(why(err)); }
  };
  return (
    <section aria-label={e.name} className="max-w-3xl space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All equipment</button>
      <div className={`${card} space-y-2 text-sm`}>
        <h2 className="text-lg font-bold">{e.name}</h2>
        <p className="text-xs text-slate-400">{[e.customerName || 'Ours', e.serial && `Serial ${e.serial}`, e.location].filter(Boolean).join(' · ')}</p>
        <p className={TONE[dueState(next, t)]}>{e.retired ? 'Retired.' : next ? `Next service ${ukDate(next)}, then every ${e.everyMonths} ${e.everyMonths === 1 ? 'month' : 'months'}.` : 'Not on a service schedule.'}</p>
        {e.warrantyUntil && <p className="text-xs text-slate-300">{e.warrantyUntil < t ? 'Warranty ended' : 'Under warranty until'} {ukDate(e.warrantyUntil)}.</p>}
        {e.notes && <p className="whitespace-pre-line text-xs text-slate-300">{e.notes}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {booked ? <button onClick={() => onOpenJob(booked.id)} className={quiet}>Booked for {ukDate(booked.date)}: open the job</button> : e.contactId != null && !e.retired && <button onClick={onBook} className={`${btn} bg-amber-500 text-slate-950`}>Book a job for it</button>}
          <button onClick={onEdit} className={quiet}>Change details</button>
        </div>
      </div>
      <div className={card}>
        <h3 className="mb-2 text-sm font-bold">What’s been done</h3>
        {!log.length && <p className="text-xs text-slate-400">Nothing yet.</p>}
        <ul className="divide-y divide-slate-800 text-xs">{log.map((l) => <li key={l.id} className="py-2"><b>{ukDate(l.on)}, {l.kind}</b>{l.by ? `, ${l.by}` : ''}{l.jobId && <> · <button onClick={() => onOpenJob(l.jobId!)} className="underline">open the job</button></>}<span className="block whitespace-pre-line text-slate-300">{l.note}</span></li>)}</ul>
        {!e.retired && <form onSubmit={save} aria-label="Record work" className="mt-3 grid items-end gap-2 border-t border-slate-800 pt-3 sm:grid-cols-[1fr_1fr_2fr_auto]">
          <label className={label}>Day<input type="date" max={t} className={input} value={f.on} onChange={(x) => setF({ ...f, on: x.target.value })} /></label>
          <label className={label}>Kind<select className={input} value={f.kind} onChange={(x) => setF({ ...f, kind: x.target.value as WorkKind })}><option value="service">Service</option><option value="repair">Repair</option></select></label>
          <label className={label}>What was done<input className={input} value={f.note} onChange={(x) => setF({ ...f, note: x.target.value })} /></label>
          <button className={quiet}>Record</button>
        </form>}
        {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      </div>
    </section>
  );
}

function Form({ was, contacts, onClose }: { was: Equipment | null; contacts: Contact[]; onClose: (id?: string) => void }) {
  const [f, setF] = useState({ name: was?.name ?? '', contactId: was?.contactId != null ? String(was.contactId) : '', serial: was?.serial ?? '', location: was?.location ?? '', every: String(was?.everyMonths ?? ''), firstDue: was?.firstDue ?? '', warranty: was?.warrantyUntil ?? '', notes: was?.notes ?? '', retired: !!was?.retired });
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = contacts.find((x) => String(x.id) === f.contactId);
    try {
      onClose((await saveEquipment({ name: f.name, contactId: c?.id, customerName: c && nameOf(c), serial: f.serial.trim() || undefined, location: f.location.trim() || undefined, everyMonths: f.every.trim() ? Number(f.every) : undefined, firstDue: f.firstDue || undefined, warrantyUntil: f.warranty || undefined, notes: f.notes.trim() || undefined, retired: f.retired || undefined }, was?.id)).id);
    } catch (err) { setError(why(err)); }
  };
  return (
    <form onSubmit={save} aria-label="Equipment" className={`${card} grid max-w-3xl gap-3 sm:grid-cols-2`}>
      <h2 className="text-lg font-bold sm:col-span-2">{was ? `Change ${was.name}` : 'Add equipment'}</h2>
      <label className={label}>What it is<input className={input} maxLength={120} placeholder="Combi boiler" value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <label className={label}>Whose<select className={input} value={f.contactId} onChange={(e) => { const c = contacts.find((x) => String(x.id) === e.target.value); set({ contactId: e.target.value, location: f.location || c?.shippingAddress || c?.billingAddress || '' }); }}><option value="">Ours</option>{[...contacts].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select></label>
      <label className={label}>Serial or registration<input className={input} value={f.serial} onChange={(e) => set({ serial: e.target.value })} /></label>
      <label className={label}>Where it is<input className={input} value={f.location} onChange={(e) => set({ location: e.target.value })} /></label>
      <label className={label}>Months between services<input type="number" min="1" max="120" placeholder="Leave empty for none" className={input} value={f.every} onChange={(e) => set({ every: e.target.value })} /></label>
      <label className={label}>First service due<input type="date" className={input} value={f.firstDue} onChange={(e) => set({ firstDue: e.target.value })} /></label>
      <label className={label}>Warranty until<input type="date" className={input} value={f.warranty} onChange={(e) => set({ warranty: e.target.value })} /></label>
      {was && <label className="flex items-center gap-2 self-end py-2 text-xs text-slate-300"><input type="checkbox" checked={f.retired} onChange={(e) => set({ retired: e.target.checked })} /> No longer in use</label>}
      <label className={`${label} sm:col-span-2`}>Notes<textarea rows={2} className={input} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
      {error && <p role="alert" className="text-sm text-rose-300 sm:col-span-2">{error}</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={() => onClose()} className={quiet}>Cancel</button></div>
    </form>
  );
}
