'use client';

// IT Helpdesk → Kit, access and security: what the business has, who has it, who
// can get into what, backups, changes and security incidents. Rules in itRegister.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Plus } from 'lucide-react';
import { dayHere, locale } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { homeMoney } from '../packages/storage/src/homeCurrency';
import { ukDate } from '../packages/storage/src/invoicing';
import {
  addStep, BackupRun, Change, CHANGE_STATES, decide, decideBy, Device, DEVICE_STATES, DEVICE_TYPES, finishChange, giveBack, hasAnything, hoursToReport, Incident, isLeaving, ItItem, lastRun, mayDecide, OtherBackup,
  recordRun, removeAccess, reportAdvice, sameAccessAs, saveIncident, saveItem, Software, whatNeedsDoing, whatTheyHave, Where, yearlyCost,
} from '../packages/storage/src/itRegister';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-indigo-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-indigo-600 text-white hover:bg-indigo-500`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const list = 'divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-slate-900/40';
const row = 'flex flex-wrap items-center gap-x-4 gap-y-2 p-3 text-sm';
const small = 'block text-xs text-slate-400';
const none = `${card} text-sm text-slate-400`;
const today = () => dayHere();
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
/** An ISO time as a datetime-local box wants it, in this computer's time. */
const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const num = (s: string) => (s.trim() ? Number(s) : undefined);
const blank = { id: '', name: '', createdAt: '', updatedAt: '' };

type Act = (f: () => Promise<unknown>, done?: string) => Promise<boolean>;
type Editing = { item: ItItem } | { incident: Incident | null } | null;
interface Shared { items: ItItem[]; staff: EmployeeProfile[]; by: string; act: Act; edit: (i: ItItem) => void }

export default function ITRegister({ by }: { by: string }) {
  const [d, setD] = useState<{ items: ItItem[]; incidents: Incident[]; staff: EmployeeProfile[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [part, setPart] = useState<Where>('devices');
  const [person, setPerson] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [items, incidents, staff] = await Promise.all([db.itItems.toArray(), db.securityIncidents.toArray(), db.employees.toArray()]);
      return { items: items.sort((a, b) => a.name.localeCompare(b.name)), incidents: incidents.sort((a, b) => b.foundAt.localeCompare(a.foundAt)), staff: staff.sort((a, b) => a.name.localeCompare(b.name)) };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const todo = useMemo(() => (d ? whatNeedsDoing(d.items, d.incidents, d.staff, today()) : []), [d]);
  if (failed) return <p role="alert" className="text-sm text-rose-300">This couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading…</p>;

  const act: Act = async (f, done) => { setNote(null); try { await f(); if (done) setNote({ ok: true, text: done }); return true; } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); return false; } };
  const go = (w: Where, personId?: number) => { setPart(w); setEditing(null); setNote(null); if (personId != null) setPerson(personId); };
  const s: Shared = { items: d.items, staff: d.staff, by, act, edit: (item) => { setNote(null); setEditing({ item }); } };
  const count = (w: Where) => todo.filter((t) => t.where === w).length;
  const tabs: [Where, string][] = [['devices', 'Kit'], ['software', 'Software and access'], ['people', 'By person'], ['backups', 'Backups'], ['changes', 'Changes'], ['incidents', 'Security incidents']];
  const close = () => setEditing(null);

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-400">Biscuit CRM keeps the list and tells you what’s been missed. It can’t reach these systems, so it doesn’t lock anyone out or make a backup itself. Never write a password here.</p>
      {todo.length > 0 && (
        <section aria-label="Needs doing" className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-amber-200"><AlertTriangle className="h-4 w-4" /> Needs doing ({todo.length})</h3>
          <ul className="max-h-60 space-y-1 overflow-y-auto text-xs">{todo.map((t) => <li key={t.id}><button onClick={() => go(t.where, t.personId)} className={`text-left underline-offset-2 hover:underline ${t.urgent ? 'text-rose-300' : 'text-amber-200'}`}>{t.urgent ? 'Now: ' : ''}{t.text}</button></li>)}</ul>
        </section>
      )}
      <nav aria-label="Kit, access and security" className="flex flex-wrap gap-2">{tabs.map(([k, name]) => <button key={k} aria-pressed={part === k} onClick={() => go(k)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${part === k ? 'bg-indigo-600 text-white' : 'border border-slate-800 bg-slate-900 text-slate-300'}`}>{name}{count(k) ? ` (${count(k)})` : ''}</button>)}</nav>
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-sm ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}

      {editing && 'item' in editing ? <ItemForm key={editing.item.id} was={editing.item} s={s} onClose={close} />
        : editing && 'incident' in editing ? <IncidentForm was={editing.incident} by={by} act={act} onClose={close} />
          : part === 'devices' ? <Kit {...s} />
            : part === 'software' ? <Systems {...s} />
              : part === 'people' ? <ByPerson {...s} person={person} setPerson={setPerson} />
                : part === 'backups' ? <Backups {...s} />
                  : part === 'changes' ? <Changes {...s} />
                    : <Incidents all={d.incidents} by={by} act={act} edit={(incident) => { setNote(null); setEditing({ incident }); }} />}
    </div>
  );
}

const Top = ({ children, add, onAdd }: { children: React.ReactNode; add: string; onAdd: () => void }) => <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-400">{children}</p><button onClick={onAdd} className={main}><Plus className="h-4 w-4" /> {add}</button></div>;
const Change1 = ({ name, onClick }: { name: string; onClick: () => void }) => <button aria-label={`Change ${name}`} onClick={onClick} className={quiet}>Change</button>;

function Kit({ items, staff, act, edit }: Shared) {
  const [gone, setGone] = useState(false);
  const all = items.filter((i): i is Device => i.kind === 'device'), shown = all.filter((x) => gone || x.state !== 'gone');
  const who = (id?: number) => staff.find((p) => p.id === id)?.name;
  return <div className="space-y-3">
    <Top add="Add kit" onAdd={() => edit({ ...blank, kind: 'device', type: 'Laptop', state: 'spare' })}>{all.filter((x) => x.state === 'use').length} in use, {all.filter((x) => x.state === 'spare').length} spare.</Top>
    {!shown.length ? <p className={none}>Nothing here yet. Add laptops and phones first: they’re what leavers forget to give back.</p> : <ul className={list}>{shown.map((x) => <li key={x.id} className={row}>
      <span className="min-w-0 flex-1 basis-48"><b>{x.name}</b><span className={small}>{[x.type, x.serial, x.updatesEnd && `security updates until ${ukDate(x.updatesEnd)}`, x.encrypted === 'yes' && 'encrypted'].filter(Boolean).join(' · ')}</span></span>
      <span className="text-xs text-slate-300">{x.state === 'use' ? who(x.holderId) || 'In use, shared' : DEVICE_STATES[x.state]}</span>
      {x.state === 'use' && x.holderId != null && <button aria-label={`${x.name} is back`} onClick={() => act(() => giveBack(x.id), `${x.name} is back, and marked as spare.`)} className={quiet}>It’s back</button>}
      <Change1 name={x.name} onClick={() => edit(x)} />
    </li>)}</ul>}
    {all.some((x) => x.state === 'gone') && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={gone} onChange={(e) => setGone(e.target.checked)} /> Show what’s gone</label>}
  </div>;
}

function Systems({ items, edit }: Shared) {
  const [ended, setEnded] = useState(false);
  const all = items.filter((i): i is Software => i.kind === 'software'), shown = all.filter((x) => ended || !x.ended), year = yearlyCost(items);
  return <div className="space-y-3">
    <Top add="Add software" onAdd={() => edit({ ...blank, kind: 'software', peopleIds: [] })}>{year ? `About ${homeMoney(year)} a year, from the prices you’ve put in.` : 'Everything people sign in to, what it costs and when it renews.'}</Top>
    {!shown.length ? <p className={none}>Nothing here yet. Start with email, then anything with customers’ details or money in it.</p> : <ul className={list}>{shown.map((x) => { const by = decideBy(x); return <li key={x.id} className={row}>
      <span className="min-w-0 flex-1 basis-48"><b>{x.name}</b><span className={small}>{[x.supplier, x.cost != null && `${homeMoney(x.cost)} a ${x.every ?? 'month'}`, x.ended && 'ended'].filter(Boolean).join(' · ')}</span></span>
      <span className="text-xs text-slate-300">{x.peopleIds.length}{x.seats ? ` of ${x.seats}` : ''} {x.seats || x.peopleIds.length !== 1 ? 'people' : 'person'}{x.seats && x.seats > x.peopleIds.length ? `, ${x.seats - x.peopleIds.length} not used` : ''}</span>
      {x.renewsOn && !x.ended && <span className="text-xs text-slate-300">Renews {ukDate(x.renewsOn)}{by !== x.renewsOn ? `, cancel by ${ukDate(by!)}` : ''}</span>}
      <Change1 name={x.name} onClick={() => edit(x)} />
    </li>; })}</ul>}
    {all.some((x) => x.ended) && <label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={ended} onChange={(e) => setEnded(e.target.checked)} /> Show ended</label>}
  </div>;
}

function ByPerson({ items, staff, act, person, setPerson }: Shared & { person: number | null; setPerson: (n: number | null) => void }) {
  const [from, setFrom] = useState('');
  const p = staff.find((x) => x.id === person), h = p && whatTheyHave(items, p.id!);
  // People who've gone are only worth choosing while they still have something.
  const choices = staff.filter((x) => x.id != null && (x.status !== 'Dormant' || x.id === person || hasAnything(whatTheyHave(items, x.id))));
  const others = staff.filter((x) => x.id !== person && !isLeaving(x) && whatTheyHave(items, x.id!).software.length > 0);
  return <div className="space-y-3">
    <label className={`${label} max-w-sm`}>Person<select className={input} value={person ?? ''} onChange={(e) => { setPerson(e.target.value ? Number(e.target.value) : null); setFrom(''); }}><option value="">Choose…</option>{choices.map((x) => <option key={x.id} value={x.id}>{x.name}{x.status === 'Dormant' ? ' (left)' : x.handoverActive ? ' (leaving)' : ''}</option>)}</select></label>
    {p && h && <section aria-label={`What ${p.name} has`} className={`${card} space-y-3`}>
      {!hasAnything(h) && <p className="text-sm text-slate-300">{p.name} has no kit and isn’t on the list for any system.</p>}
      {h.devices.length > 0 && <div><h3 className="text-sm font-bold">Kit</h3><ul className="divide-y divide-slate-800">{h.devices.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-3 py-2 text-sm"><span className="flex-1">{x.name}{x.serial ? <span className="text-xs text-slate-400"> · {x.serial}</span> : null}</span><button aria-label={`${x.name} is back`} onClick={() => act(() => giveBack(x.id), `${x.name} is back, and marked as spare.`)} className={quiet}>It’s back</button></li>)}</ul></div>}
      {h.software.length > 0 && <div><h3 className="text-sm font-bold">Can get into</h3>{isLeaving(p) && <p className="text-xs text-amber-300">Close their account in each system first, then press Removed. Biscuit CRM can’t do it for you.</p>}<ul className="divide-y divide-slate-800">{h.software.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-3 py-2 text-sm"><span className="flex-1">{x.name}</span><button aria-label={`Removed from ${x.name}`} onClick={() => act(() => removeAccess(x.id, p.id!), `${p.name} is off the list for ${x.name}.`)} className={quiet}>Removed</button></li>)}</ul></div>}
      {!isLeaving(p) && others.length > 0 && <div className="flex flex-wrap items-end gap-2 border-t border-slate-800 pt-3"><label className={label}>Give them the same systems as<select className={input} value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose…</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><button disabled={!from} onClick={() => { let added: string[] = []; act(async () => { added = await sameAccessAs(Number(from), p.id!); if (!added.length) throw new Error(`${p.name} is already on all of those.`); }, 'Added to the list. Set up their account in each one.').then((ok) => { if (ok) setFrom(''); }); }} className={quiet}>Add</button></div>}
    </section>}
  </div>;
}

function Backups({ items, by, act, edit }: Shared) {
  const [open, setOpen] = useState('');
  const all = items.filter((i): i is OtherBackup => i.kind === 'backup');
  return <div className="space-y-3">
    <Top add="Add a backup" onAdd={() => edit({ ...blank, kind: 'backup', everyDays: 1, runs: [] })}>For your computers, server or website. Biscuit CRM’s own backups are under Backups in the menu.</Top>
    {!all.length ? <p className={none}>Nothing here yet. Add each backup you rely on, then note when you check it ran and when you last restored something.</p> : <ul className={list}>{all.map((x) => { const ran = lastRun(x, 'ran'), back = lastRun(x, 'restored'); return <li key={x.id} className="p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><span className="min-w-0 flex-1 basis-48"><b>{x.name}</b><span className={small}>{[x.where, x.everyDays === 1 ? 'every day' : `every ${x.everyDays} days`, x.stopped && 'stopped'].filter(Boolean).join(' · ')}</span></span>
        <span className="text-xs text-slate-300">{ran ? `${ran.ok ? 'Ran' : 'Failed'} ${ukDate(ran.on)}` : 'Not checked yet'} · {back ? `${back.ok ? 'Restored' : 'Restore failed'} ${ukDate(back.on)}` : 'never restored'}</span>
        <button aria-expanded={open === x.id} aria-label={`Record a check of ${x.name}`} onClick={() => setOpen(open === x.id ? '' : x.id)} className={quiet}>Record a check</button><Change1 name={x.name} onClick={() => edit(x)} /></div>
      {open === x.id && <RunForm b={x} by={by} act={act} onClose={() => setOpen('')} />}
    </li>; })}</ul>}
  </div>;
}

function RunForm({ b, by, act, onClose }: { b: OtherBackup; by: string; act: Act; onClose: () => void }) {
  const [f, setF] = useState({ on: today(), how: 'ran:yes', note: '' });
  const save = async (e: React.FormEvent) => { e.preventDefault(); const [what, ok] = f.how.split(':'); if (await act(() => recordRun(b.id, { on: f.on, what: what as BackupRun['what'], ok: ok === 'yes', note: f.note, by }, today()), 'Recorded.')) onClose(); };
  return <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
    <form onSubmit={save} aria-label={`Check of ${b.name}`} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
      <label className={label}>Day<input type="date" max={today()} className={input} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} /></label>
      <label className={label}>What happened<select className={input} value={f.how} onChange={(e) => setF({ ...f, how: e.target.value })}><option value="ran:yes">It ran</option><option value="ran:no">It failed</option><option value="restored:yes">I restored something, and it worked</option><option value="restored:no">I tried to restore, and couldn’t</option></select></label>
      <label className={label}>Note<input className={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <button className={main}>Record</button>
    </form>
    {b.runs.length > 0 && <ul className="max-h-40 overflow-y-auto text-xs text-slate-300">{[...b.runs].sort((p, q) => q.on.localeCompare(p.on)).map((r) => <li key={r.id}>{ukDate(r.on)}: {r.what === 'ran' ? (r.ok ? 'ran' : 'failed') : r.ok ? 'restored' : 'couldn’t be restored'}{r.by ? `, ${r.by}` : ''}{r.note ? `. ${r.note}` : ''}</li>)}</ul>}
  </div>;
}

function Changes({ items, staff, by, act, edit }: Shared) {
  const people = staff.filter((p) => p.status !== 'Dormant').length;
  const all = items.filter((i): i is Change => i.kind === 'change').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [result, setResult] = useState<Record<string, string>>({});
  return <div className="space-y-3">
    <Top add="Ask for a change" onAdd={() => edit({ ...blank, kind: 'change', why: '', undo: '', state: 'asked' })}>Agree changes to systems before they’re made, with a way back if they go wrong.</Top>
    {!all.length ? <p className={none}>No changes yet. Moving email, replacing a router or changing who’s an administrator all belong here.</p> : <ul className="space-y-3">{all.map((c) => <li key={c.id} className={`${card} space-y-2 text-sm`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><b>{c.name}</b><span className="text-xs text-slate-300">{CHANGE_STATES[c.state]}{c.plannedOn ? ` · ${ukDate(c.plannedOn)}` : ''}</span></div>
      <p className="whitespace-pre-line text-xs text-slate-300"><b>Why:</b> {c.why}</p><p className="whitespace-pre-line text-xs text-slate-300"><b>To undo it:</b> {c.undo}</p>
      {c.result && <p className="whitespace-pre-line text-xs text-slate-300"><b>How it went:</b> {c.result}</p>}
      <p className={small}>Asked by {c.by}{c.decidedBy ? `. ${c.state === 'refused' ? 'Turned down' : 'Agreed'} by ${c.decidedBy}` : ''}</p>
      {c.state === 'asked' && (mayDecide(c, by, people) ? <div className="flex flex-wrap gap-2"><button onClick={() => act(() => decide(c.id, true, by, people), 'Agreed.')} className={main}>Agree</button><button onClick={() => act(() => decide(c.id, false, by, people), 'Turned down.')} className={quiet}>Turn down</button><Change1 name={c.name} onClick={() => edit(c)} /></div> : <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-amber-300">Somebody else has to agree to this.</span><Change1 name={c.name} onClick={() => edit(c)} /></div>)}
      {c.state === 'agreed' && <div className="flex flex-wrap items-end gap-2"><label className={`${label} flex-1 basis-48`}>How it went<input className={input} value={result[c.id] ?? ''} onChange={(e) => setResult({ ...result, [c.id]: e.target.value })} /></label><button onClick={() => act(() => finishChange(c.id, true, result[c.id] ?? ''), 'Done.')} className={main}>It worked</button><button onClick={() => act(() => finishChange(c.id, false, result[c.id] ?? ''), 'Marked as undone.')} className={quiet}>We undid it</button></div>}
    </li>)}</ul>}
  </div>;
}

function Incidents({ all, by, act, edit }: { all: Incident[]; by: string; act: Act; edit: (i: Incident | null) => void }) {
  const [step, setStep] = useState<Record<string, string>>({});
  return <div className="space-y-3">
    <Top add="Record an incident" onAdd={() => edit(null)}>A stolen laptop, a wrong email, a hacked account. These stay on this computer and in its backups. They’re never shared by team sync.</Top>
    {!all.length ? <p className={none}>None recorded. If something happens, write it down straight away, even if you’re not sure it matters.</p> : <ul className="space-y-3">{all.map((i) => { const h = hoursToReport(i); return <li key={i.id} className={`${card} space-y-2 text-sm`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><b>{i.name}</b><span className="text-xs text-slate-300">{i.state === 'open' ? 'Open' : 'Closed'} · found out {when(i.foundAt)}</span></div>
      {h !== null && <p className="text-xs text-rose-300">{h < 0 ? 'The 72 hours to report it have passed. If it needed reporting, do it now and say why it’s late.' : `Decide whether to report it: ${h < 1 ? 'less than an hour' : `${h} hour${h === 1 ? '' : 's'}`} left.`} {reportAdvice()}</p>}
      {i.report !== 'undecided' && <p className="text-xs text-slate-300">{i.report === 'reported' ? 'Reported.' : 'Decided it doesn’t need reporting.'} {i.reportWhy}</p>}
      {i.what && <p className="whitespace-pre-line text-xs text-slate-300">{i.what}</p>}
      {i.steps.length > 0 && <ol className="space-y-1 border-l border-slate-700 pl-3 text-xs text-slate-300">{i.steps.map((x) => <li key={x.id}><b>{when(x.at)}</b>{x.by ? `, ${x.by}` : ''}: {x.text}</li>)}</ol>}
      <div className="flex flex-wrap items-end gap-2">
        {i.state === 'open' && <form className="flex flex-1 basis-64 items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => addStep(i.id, step[i.id] ?? '', by))) setStep({ ...step, [i.id]: '' }); }}><label className={`${label} flex-1`}>What’s been done about {i.name}<input className={input} value={step[i.id] ?? ''} onChange={(e) => setStep({ ...step, [i.id]: e.target.value })} /></label><button className={quiet}>Add</button></form>}
        <Change1 name={i.name} onClick={() => edit(i)} />
      </div>
    </li>; })}</ul>}
  </div>;
}

const TITLE = { device: 'kit', software: 'software', backup: 'a backup', change: 'a change' } as const;
function ItemForm({ was, s, onClose }: { was: ItItem; s: Shared; onClose: () => void }) {
  const [i, setI] = useState<ItItem>(was);
  const set = (p: object) => setI((x) => ({ ...x, ...p }) as ItItem);
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await s.act(() => saveItem(i, s.by), `${i.name.trim()} saved.`)) onClose(); };
  const remove = async () => { if (window.confirm(`Delete ${was.name}? If it’s only out of use, mark it that way instead and keep the record.`) && await s.act(() => db.itItems.delete(was.id), `${was.name} deleted.`)) onClose(); };
  const text = (k: string, name: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label className={label}>{name}<input className={input} maxLength={200} value={(i as any)[k] ?? ''} onChange={(e) => set({ [k]: e.target.value || (k === 'name' ? '' : undefined) })} {...more} /></label>;
  const day = (k: string, name: string) => text(k, name, { type: 'date' });
  const number = (k: string, name: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label className={label}>{name}<input type="number" min={0} className={input} value={Number.isNaN((i as any)[k]) ? '' : (i as any)[k] ?? ''} onChange={(e) => set({ [k]: num(e.target.value) })} {...more} /></label>;
  const area = (k: string, name: string, hint?: string) => <label className={`${label} sm:col-span-2`}>{name}<textarea rows={2} maxLength={4000} placeholder={hint} className={input} value={(i as any)[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  const active = s.staff.filter((p) => p.id != null && p.status !== 'Dormant');
  return (
    <form onSubmit={save} aria-label={`Details of ${TITLE[was.kind]}`} className={`${card} grid max-w-3xl gap-3 sm:grid-cols-2`}>
      <h3 className="text-lg font-bold sm:col-span-2">{was.id ? `Change ${was.name}` : i.kind === 'change' ? 'Ask for a change' : `Add ${TITLE[i.kind]}`}</h3>
      {i.kind === 'device' && <>
        {text('name', 'What you call it', { placeholder: 'Office laptop 3' })}
        <label className={label}>Type<select className={input} value={i.type} onChange={(e) => set({ type: e.target.value })}>{DEVICE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label className={label}>Where it’s up to<select className={input} value={i.state} onChange={(e) => set({ state: e.target.value, ...(e.target.value === 'use' ? {} : { holderId: undefined }) })}>{Object.entries(DEVICE_STATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={label}>Who has it<select className={input} value={i.holderId ?? ''} onChange={(e) => set(e.target.value ? { holderId: Number(e.target.value), state: 'use' } : { holderId: undefined })}><option value="">Nobody, or shared</option>{s.staff.filter((p) => p.id != null && (p.status !== 'Dormant' || p.id === i.holderId)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {text('serial', 'Serial number or tag')}
        <label className={label}>Encrypted<select className={input} value={i.encrypted ?? ''} onChange={(e) => set({ encrypted: e.target.value || undefined })}><option value="">Don’t know</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        {day('boughtOn', 'Bought')}{day('warrantyUntil', 'Warranty until')}{day('updatesEnd', 'Security updates end')}{day('updatesChecked', 'Updates last checked')}
      </>}
      {i.kind === 'software' && <>
        {text('name', 'Name', { placeholder: 'Microsoft 365' })}{text('supplier', 'Who you pay')}
        {number('cost', 'Cost altogether', { step: '0.01' })}
        <label className={label}>Paid every<select className={input} value={i.every ?? 'month'} onChange={(e) => set({ every: e.target.value })}><option value="month">Month</option><option value="year">Year</option></select></label>
        {day('renewsOn', 'Renews on')}{number('noticeDays', 'Days’ notice to cancel')}{number('seats', 'How many people it’s paid for', { placeholder: 'Leave empty for no limit' })}
        {was.id && <label className="flex items-center gap-2 self-end py-2 text-xs text-slate-300"><input type="checkbox" checked={!!i.ended} onChange={(e) => set({ ended: e.target.checked })} /> We don’t use it any more</label>}
        <fieldset className="sm:col-span-2"><legend className="text-xs text-slate-300">Who can get into it</legend>{!active.length ? <p className="text-xs text-slate-400">Add people in Org Roster first.</p> : <div className="mt-1 grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">{s.staff.filter((p) => p.id != null && (p.status !== 'Dormant' || i.peopleIds.includes(p.id))).map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={i.peopleIds.includes(p.id!)} onChange={(e) => set({ peopleIds: e.target.checked ? [...i.peopleIds, p.id!] : i.peopleIds.filter((x) => x !== p.id) })} /> {p.name}{p.status === 'Dormant' ? ' (left)' : ''}</label>)}</div>}</fieldset>
      </>}
      {i.kind === 'backup' && <>
        {text('name', 'What’s backed up', { placeholder: 'Office server' })}{text('where', 'Where it goes', { placeholder: 'A drive kept at home' })}{number('everyDays', 'Days between backups', { min: 1 })}
        {was.id && <label className="flex items-center gap-2 self-end py-2 text-xs text-slate-300"><input type="checkbox" checked={!!i.stopped} onChange={(e) => set({ stopped: e.target.checked })} /> Not used any more</label>}
      </>}
      {i.kind === 'change' && <>{text('name', 'What will change', { placeholder: 'Replace the office router' })}{day('plannedOn', 'When')}{area('why', 'Why')}{area('undo', 'How you’d undo it', 'Keep the old router set up for a week')}</>}
      {area('notes', 'Notes')}
      <div className="flex flex-wrap gap-2 sm:col-span-2"><button className={main}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button>{was.id && <button type="button" onClick={remove} className={`${btn} text-slate-400 hover:text-rose-300`}>Delete</button>}</div>
    </form>
  );
}

function IncidentForm({ was, by, act, onClose }: { was: Incident | null; by: string; act: Act; onClose: () => void }) {
  const [i, setI] = useState<Omit<Incident, 'id' | 'createdAt' | 'updatedAt'> & Partial<Incident>>(was ?? { name: '', foundAt: new Date().toISOString(), what: '', personalData: 'unsure', report: 'undecided', state: 'open', steps: [] });
  const set = (p: Partial<Incident>) => setI((x) => ({ ...x, ...p }));
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await act(() => saveIncident(i, by), 'Saved.')) onClose(); };
  const remove = async () => { if (was && window.confirm(`Delete ${was.name}? The UK expects a business to keep a record of every breach of personal details, reported or not.`) && await act(() => db.securityIncidents.delete(was.id), 'Deleted.')) onClose(); };
  return (
    <form onSubmit={save} aria-label="Security incident" className={`${card} grid max-w-3xl gap-3 sm:grid-cols-2`}>
      <h3 className="text-lg font-bold sm:col-span-2">{was ? `Change ${was.name}` : 'Record a security incident'}</h3>
      <label className={label}>What happened, in a few words<input className={input} maxLength={120} placeholder="Laptop left on a train" value={i.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <label className={label}>When you found out<input type="datetime-local" required className={input} value={i.foundAt ? local(i.foundAt) : ''} onChange={(e) => { if (e.target.value) set({ foundAt: new Date(e.target.value).toISOString() }); }} /></label>
      <label className={`${label} sm:col-span-2`}>What you know so far<textarea rows={3} maxLength={8000} className={input} value={i.what} onChange={(e) => set({ what: e.target.value })} /></label>
      <label className={label}>Were anyone’s personal details involved?<select className={input} value={i.personalData} onChange={(e) => set({ personalData: e.target.value as Incident['personalData'] })}><option value="unsure">Not sure yet</option><option value="yes">Yes</option><option value="no">No</option></select></label>
      <label className={label}>Reporting it<select className={input} value={i.report} onChange={(e) => set({ report: e.target.value as Incident['report'] })}><option value="undecided">Not decided yet</option><option value="reported">Reported</option><option value="not_needed">Doesn’t need reporting</option></select></label>
      {i.personalData !== 'no' && <p className="text-xs text-amber-200 sm:col-span-2">{reportAdvice()}</p>}
      {i.report !== 'undecided' && <label className={`${label} sm:col-span-2`}>{i.report === 'reported' ? 'When, to whom, and their reference' : 'Why it doesn’t need reporting'}<textarea rows={2} className={input} value={i.reportWhy ?? ''} onChange={(e) => set({ reportWhy: e.target.value })} /></label>}
      {was && <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2"><input type="checkbox" checked={i.state === 'closed'} onChange={(e) => set({ state: e.target.checked ? 'closed' : 'open' })} /> It’s dealt with</label>}
      <div className="flex flex-wrap gap-2 sm:col-span-2"><button className={main}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button>{was && <button type="button" onClick={remove} className={`${btn} text-slate-400 hover:text-rose-300`}>Delete</button>}</div>
    </form>
  );
}
