'use client';

// Employee Hub → Rooms and kit: what's free, who has what, and booking it
// (spaces.ts).

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ChevronLeft, ChevronRight, DoorOpen, Plus } from 'lucide-react';
import { dayHere, locale, zone } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import type { Equipment, EquipmentLog } from '../packages/storage/src/equipment';
import { addDays } from '../packages/storage/src/invoicing';
import { rank } from '../packages/storage/src/progression';
import { answerBooking, bookSpace, cancelBooking, careOf, doubleBooked, freeSpaces, holds, MAX_WEEKS, mayAnswer, mayCancel, maySetUp, onDay, saveSpace, Space, SpaceBooking, SPACE_KINDS, SpaceKind, stopSpace } from '../packages/storage/src/spaces';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`, main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const said = (e: unknown) => (e instanceof Error ? e.message : 'That couldn’t be saved. Try again.');
type Act = (f: () => Promise<unknown>, ok: string) => Promise<boolean>;
/** What the clock on the wall says here. */
const wall = (at = Date.now()) => `${dayHere(at)}T${new Date(at).toLocaleTimeString('sv-SE', { timeZone: zone(), hour: '2-digit', minute: '2-digit' })}`;
const show = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' });
const day = (d: string) => show(d, { weekday: 'short', day: 'numeric', month: 'short' });
const when = (b: Pick<SpaceBooking, 'from' | 'to'>) => (b.from.slice(0, 10) === b.to.slice(0, 10) ? `${day(b.from.slice(0, 10))}, ${b.from.slice(11)} to ${b.to.slice(11)}` : `${day(b.from.slice(0, 10))} ${b.from.slice(11)} to ${day(b.to.slice(0, 10))} ${b.to.slice(11)}`);
const ahead = (t: string, hours: number) => new Date(Date.parse(`${t}Z`) + hours * 3_600_000).toISOString().slice(0, 16);
interface Data { spaces: Space[]; all: SpaceBooking[]; equipment: Equipment[]; log: EquipmentLog[]; who?: EmployeeProfile }

export default function SpacesDesk({ me }: { me: EmployeeProfile }) {
  const [d, setD] = useState<Data | null>(null), [at, setAt] = useState(() => wall()), [on, setOn] = useState(() => dayHere()), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [form, setForm] = useState<Space | 'new' | null>(null), [pick, setPick] = useState('');
  useEffect(() => {
    const s = liveQuery(async () => { const [spaces, all, equipment, log, who] = await Promise.all([db.spaces.toArray(), db.spaceBookings.toArray(), db.equipment.toArray(), db.equipmentLog.toArray(), db.employees.get(me.id!)]); return { spaces, all, equipment, log, who }; }).subscribe({ next: setD, error: () => setMsg({ ok: false, text: 'Bookings couldn’t be opened. Reload the page to try again.' }) });
    const t = setInterval(() => setAt(wall()), 30_000);
    return () => { s.unsubscribe(); clearInterval(t); };
  }, [me.id]);
  if (!d) return <p role={msg ? 'alert' : undefined} className="text-sm text-slate-400">{msg?.text ?? 'Loading…'}</p>;
  const who = d.who ?? me, act: Act = async (f, ok) => { setMsg(null); try { await f(); setMsg({ ok: true, text: ok }); return true; } catch (e) { setMsg({ ok: false, text: said(e) }); return false; } };
  const live = d.spaces.filter((s) => !s.stopped).sort((a, b) => a.name.localeCompare(b.name)), stopped = d.spaces.filter((s) => s.stopped), twice = doubleBooked(d.all, at).filter((x) => mayCancel(who, x.mine)), asked = d.all.filter((b) => mayAnswer(who, b) && b.to > at).sort((a, b) => a.from.localeCompare(b.from));
  const mine = d.all.filter((b) => b.byId === me.id && b.to > at && (holds(b) || b.state === 'declined' || (b.state === 'cancelled' && b.decidedBy !== b.byName))).sort((a, b) => a.from.localeCompare(b.from));
  return (
    <section aria-label="Rooms and kit" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="max-w-2xl"><h2 className="flex items-center gap-2 text-sm font-bold"><DoorOpen className="h-4 w-4 text-amber-400" /> Rooms and kit</h2><p className="mt-1 text-xs text-slate-300">Meeting rooms, vans, projectors: anything people share. Your team can see who has what and what it’s for.</p></div>{maySetUp(who) && !form && <button className={live.length ? quiet : main} onClick={() => { setMsg(null); setForm('new'); }}><Plus className="h-4 w-4" /> Add something to book</button>}</div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
      {form && <SpaceForm key={form === 'new' ? 'new' : form.id} x={form === 'new' ? undefined : form} equipment={d.equipment} me={who} act={act} onClose={() => setForm(null)} />}
      {twice.length > 0 && <div role="alert" className="space-y-2 rounded-2xl border border-rose-500/50 bg-rose-950/20 p-4 text-sm"><h3 className="font-bold">Booked twice</h3><p className="text-xs text-slate-300">Two people booked these before their computers had caught up. Whoever booked first keeps it.</p><ul className="space-y-2">{twice.map(({ mine: b, theirs }) => <li key={b.id} className="flex flex-wrap items-center justify-between gap-2"><span>{b.spaceName}, {when(b)}: {b.byName} for “{b.what}”, but {theirs.byName} booked it first.</span><button className={quiet} aria-label={`Cancel ${b.byName}’s ${b.spaceName}, ${when(b)}`} onClick={() => act(() => cancelBooking(who, b.id, at), 'Cancelled. Book another below.')}>Cancel it</button></li>)}</ul></div>}
      {asked.length > 0 && <div className={`${card} space-y-2`}><h3 className="text-sm font-bold">To say yes or no to</h3><ul className="space-y-3">{asked.map((b) => <Answer key={b.id} b={b} me={who} act={act} />)}</ul></div>}
      {!live.length ? !form && <p className={`${card} text-sm text-slate-400`}>Nothing to book yet.{maySetUp(who) ? '' : ' A team leader or above adds it.'}</p> : <>
        <Book key={pick} pick={pick} d={d} live={live} me={who} at={at} onSaid={setMsg} onDay={setOn} />
        {mine.length > 0 && <div className={`${card} space-y-2`}><h3 className="text-sm font-bold">Yours</h3><ul className="divide-y divide-slate-800 text-sm">{mine.map((b) => <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0 [overflow-wrap:anywhere]"><b>{b.spaceName}</b>, {when(b)}: {b.what}{b.state === 'asked' ? '. Waiting for a manager to say yes.' : b.state === 'declined' ? `. ${b.decidedBy} said no${b.note ? `: ${b.note}` : '.'}` : b.state === 'cancelled' ? `. ${b.decidedBy} cancelled it.` : ''}</span>{holds(b) && <span className="flex gap-2"><button className={quiet} aria-label={`Cancel ${b.spaceName}, ${when(b)}`} onClick={() => act(() => cancelBooking(who, b.id, at), 'Cancelled.')}>Cancel</button>{b.series && mine.some((o) => o.series === b.series && holds(o) && o.from > b.from) && <button className={quiet} aria-label={`Cancel this and every later one: ${b.spaceName}, ${when(b)}`} onClick={() => act(() => cancelBooking(who, b.id, at, true), 'Cancelled, and every later one.')}>This and every later one</button>}</span>}</li>)}</ul></div>}
        <div className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center gap-2"><button className={quiet} aria-label="Day before" onClick={() => setOn(addDays(on, -1))}><ChevronLeft className="h-4 w-4" /></button><h3 className="min-w-40 text-center text-sm font-bold">{show(on, { weekday: 'long', day: 'numeric', month: 'long' })}</h3><button className={quiet} aria-label="Day after" onClick={() => setOn(addDays(on, 1))}><ChevronRight className="h-4 w-4" /></button>{on !== at.slice(0, 10) && <button className={quiet} onClick={() => setOn(at.slice(0, 10))}>Today</button>}</div>
          <ul className="grid gap-3 md:grid-cols-2">{live.map((s) => { const b = onDay(d.all, s.id, on), care = careOf(s, d.equipment, d.log, at.slice(0, 10)), now = d.all.find((x) => x.spaceId === s.id && x.state === 'booked' && x.from <= at && x.to > at); return (
            <li key={s.id}><article aria-label={s.name} className="h-full space-y-2 rounded-xl border border-slate-800 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="text-sm font-bold [overflow-wrap:anywhere]">{s.name}</h4><p className="text-xs text-slate-400 [overflow-wrap:anywhere]">{[SPACE_KINDS[s.kind], s.seats && `up to ${s.seats}`, s.where, s.ask && 'a manager says yes first'].filter(Boolean).join(', ')}</p></div>{on === at.slice(0, 10) && <span className={`text-xs font-bold ${now ? 'text-amber-300' : 'text-emerald-300'}`}>{now ? `${now.byName} has it` : 'Free now'}</span>}</div>
              {s.notes && <p className="text-xs text-slate-300 [overflow-wrap:anywhere]">{s.notes}</p>}
              {care && <p className="text-xs text-amber-300">{care}</p>}
              {b.length ? <ul className="space-y-1 text-xs">{b.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 [overflow-wrap:anywhere]"><span className="tabular-nums">{x.from.slice(0, 10) < on ? 'From before' : x.from.slice(11)} to {x.to.slice(0, 10) > on ? 'after' : x.to.slice(11)}</span>: {x.byName}, {x.what}{x.state === 'asked' ? ' (asked)' : ''}</span>{x.byId !== me.id && mayCancel(who, x) && x.to > at && <button className="text-slate-300 underline" aria-label={`Cancel ${x.byName}’s ${s.name}, ${when(x)}`} onClick={() => act(() => cancelBooking(who, x.id, at), `Cancelled. Let ${x.byName} know.`)}>Cancel</button>}</li>)}</ul> : <p className="text-xs text-slate-400">Free all day.</p>}
              <div className="flex flex-wrap gap-2"><button className={quiet} aria-label={`Book ${s.name}`} onClick={() => { setMsg(null); setPick(`${s.id}|${on}|${Date.now()}`); document.getElementById('book-space')?.scrollIntoView({ block: 'start' }); }}>Book</button>{maySetUp(who) && <><button className={quiet} aria-label={`Change ${s.name}`} onClick={() => { setMsg(null); setForm(s); }}>Change</button><button className={quiet} aria-label={`Stop taking bookings for ${s.name}`} onClick={() => act(() => stopSpace(who, s.id, true), 'Stopped. What’s already booked stays.')}>Stop taking bookings</button></>}</div>
            </article></li>); })}</ul>
        </div>
      </>}
      {stopped.length > 0 && maySetUp(who) && <details><summary className="cursor-pointer text-xs font-bold text-slate-300">Not taking bookings ({stopped.length})</summary><ul className="mt-2 space-y-2 text-xs">{stopped.map((s) => <li key={s.id} className="flex items-center justify-between gap-2"><span>{s.name}</span><button className={quiet} aria-label={`Take bookings for ${s.name} again`} onClick={() => act(() => stopSpace(who, s.id, false), 'It can be booked again.')}>Take bookings again</button></li>)}</ul></details>}
    </section>
  );
}

function Book({ pick, d, live, me, at, onSaid, onDay: go }: { pick: string; d: Data; live: Space[]; me: EmployeeProfile; at: string; onSaid: (m: { ok: boolean; text: string } | null) => void; onDay: (d: string) => void }) {
  const [want, day0] = pick.split('|'), [f, setF] = useState(() => { const next = ahead(`${at.slice(0, 14)}00`, 1), from = day0 && day0 > at.slice(0, 10) ? `${day0}T09:00` : next; return { space: want || '', from, to: ahead(from, 1), what: '', people: '', weeks: '1' }; }), [clash, setClash] = useState<SpaceBooking[]>([]), [busy, setBusy] = useState(false);
  const people = f.people ? Number(f.people) : undefined, ok = !!f.from && !!f.to && f.to > f.from, free = ok ? freeSpaces(live, d.all, f.from, f.to, people) : [], ids = new Set(free.map((s) => s.id)), one = live.find((s) => s.id === f.space);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setClash([]); setF({ ...f, [k]: e.target.value }); };
  const start = (e: React.ChangeEvent<HTMLInputElement>) => { const v = e.target.value, long = Date.parse(`${f.to}Z`) - Date.parse(`${f.from}Z`); setClash([]); setF({ ...f, from: v, ...(v && long > 0 ? { to: ahead(v, long / 3_600_000) } : {}) }); };
  const book = async (skip: boolean) => {
    setBusy(true); onSaid(null);
    try {
      const r = await bookSpace(me, { spaceId: f.space, from: f.from, to: f.to, what: f.what, people, weeks: Number(f.weeks || NaN), skip }, at);
      setClash(r.booked.length ? [] : r.clash);
      if (r.booked.length) { const b = r.booked[0]; onSaid({ ok: true, text: `${b.state === 'asked' ? 'Asked for' : 'Booked'}: ${b.spaceName}, ${when(b)}${r.booked.length > 1 ? `, and ${r.booked.length - 1} more` : ''}.${b.state === 'asked' ? ' A manager has to say yes.' : ''}${r.clash.length ? ` ${r.clash.length} ${r.clash.length === 1 ? 'week was' : 'weeks were'} left out.` : ''}` }); go(b.from.slice(0, 10)); setF({ ...f, what: '', weeks: '1' }); }
    } catch (e) { onSaid({ ok: false, text: said(e) }); } finally { setBusy(false); }
  };
  return (
    <form id="book-space" aria-label="Book something" className={`${card} grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3`} onSubmit={(e) => { e.preventDefault(); void book(false); }}>
      <label className={label}>From<input type="datetime-local" className={input} value={f.from} onChange={start} /></label>
      <label className={label}>To<input type="datetime-local" className={input} value={f.to} onChange={set('to')} /></label>
      <label className={label}>How many people (optional)<input type="number" min={1} className={input} value={f.people} onChange={set('people')} /></label>
      <label className={label}>What to book<select className={input} value={f.space} onChange={set('space')}><option value="">Choose…</option><optgroup label="Free then">{live.filter((s) => ids.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}{s.seats ? ` (up to ${s.seats})` : ''}</option>)}</optgroup>{live.some((s) => !ids.has(s.id)) && <optgroup label="Taken, or too small">{live.filter((s) => !ids.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}</select><span className="block text-slate-400" role="status">{ok ? (free.length ? `${free.length} free then` : 'Nothing’s free then') : 'It has to end after it starts'}</span></label>
      <label className={label}>What it’s for<input maxLength={120} className={input} value={f.what} onChange={set('what')} /></label>
      <label className={label}>Weeks running<input type="number" min={1} max={MAX_WEEKS} className={input} value={f.weeks} onChange={set('weeks')} /><span className="block text-slate-400">1 is just the once.</span></label>
      {clash.length > 0 && <div role="alert" className="space-y-1 text-xs text-amber-300 sm:col-span-2 lg:col-span-3"><p>Nothing’s been booked, because it’s taken:</p><ul className="list-inside list-disc">{clash.map((b, i) => <li key={`${b.id}${i}`}>{when(b)}: {b.byName}, {b.what}</li>)}</ul>{Number(f.weeks) > clash.length && <button type="button" disabled={busy} className={quiet} onClick={() => book(true)}>Book the weeks that are free</button>}</div>}
      <div className="sm:col-span-2 lg:col-span-3"><button className={main} disabled={busy || !f.space}>{one?.ask && rank(me.tier) < 2 ? 'Ask for it' : 'Book it'}</button></div>
    </form>
  );
}

function Answer({ b, me, act }: { b: SpaceBooking; me: EmployeeProfile; act: Act }) {
  const [note, setNote] = useState(''), it = `${b.byName}’s ${b.spaceName}, ${when(b)}`;
  return <li className="space-y-2 text-sm"><p className="[overflow-wrap:anywhere]">{b.byName} wants {b.spaceName}, {when(b)}, for “{b.what}”.</p><div className="flex flex-wrap items-end gap-2"><label className={label}>Anything to say (optional)<input maxLength={200} className={input} value={note} onChange={(e) => setNote(e.target.value)} /></label><button className={main} aria-label={`Yes: ${it}`} onClick={() => act(() => answerBooking(me, b.id, true, note), 'Booked for them.')}>Yes</button><button className={quiet} aria-label={`No: ${it}`} onClick={() => act(() => answerBooking(me, b.id, false, note), 'Turned down.')}>No</button></div></li>;
}

function SpaceForm({ x, equipment, me, act, onClose }: { x?: Space; equipment: Equipment[]; me: EmployeeProfile; act: Act; onClose: () => void }) {
  const [f, setF] = useState({ name: x?.name ?? '', kind: x?.kind ?? ('room' as SpaceKind), seats: x?.seats ? String(x.seats) : '', where: x?.where ?? '', notes: x?.notes ?? '', equipmentId: x?.equipmentId ?? '', ask: !!x?.ask });
  const set = (k: 'name' | 'kind' | 'seats' | 'where' | 'notes' | 'equipmentId') => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }), own = equipment.filter((e) => !e.contactId && (!e.retired || e.id === x?.equipmentId));
  return (
    <form aria-label={x ? 'Change something people book' : 'Add something to book'} className={`${card} grid items-start gap-3 sm:grid-cols-2`} onSubmit={async (e) => { e.preventDefault(); if (await act(() => saveSpace(me, { ...f, seats: f.seats ? Number(f.seats) : undefined }, x?.id), 'Saved.')) onClose(); }}>
      <label className={label}>What it is<input maxLength={80} placeholder="Big meeting room" className={input} value={f.name} onChange={set('name')} /></label>
      <label className={label}>Kind<select className={input} value={f.kind} onChange={set('kind')}>{Object.entries(SPACE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className={label}>How many people fit (optional)<input type="number" min={1} className={input} value={f.seats} onChange={set('seats')} /></label>
      <label className={label}>Where it is (optional)<input maxLength={120} className={input} value={f.where} onChange={set('where')} /></label>
      <label className={label}>Anything to know (optional)<input maxLength={500} placeholder="Keys are at the front desk" className={input} value={f.notes} onChange={set('notes')} /></label>
      {own.length > 0 && <label className={label}>Its entry under Equipment (optional)<select className={input} value={f.equipmentId} onChange={set('equipmentId')}><option value="">None</option>{own.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select><span className="block text-slate-400">So people see when its service is overdue.</span></label>}
      <label className="flex items-center gap-2 text-xs text-slate-200 sm:col-span-2"><input type="checkbox" checked={f.ask} onChange={(e) => setF({ ...f, ask: e.target.checked })} /> A manager has to say yes first</label>
      <div className="flex gap-2 sm:col-span-2"><button className={main}>Save</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}
