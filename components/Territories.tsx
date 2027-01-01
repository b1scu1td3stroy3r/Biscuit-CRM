'use client';

// Sales territories: the part of Business set-up where areas are given to
// people, sharing out customers already there, and a pointer on a customer to
// whoever covers their area. Rules in packages/storage/src/territories.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, MapPin, Plus, Trash2 } from 'lucide-react';
import { locale, country, inUK, Where } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { loadStructure } from '../packages/storage/src/approvals';
import { loadIdentity } from '../packages/storage/src/identity';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { cleanTerritories, Given, splitAreas, territoriesProblem, Territory, whereIs } from '../packages/storage/src/territories';
import { givenTo, loadPicker, Move, planShareOut, shareOut, Who } from '../packages/storage/src/territoryStore';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100';
const people = (n: number) => `${n.toLocaleString(locale())} customer${n === 1 ? '' : 's'}`;

/** Examples from each country. Anywhere else gets words. */
const AREAS: Partial<Record<Where, string>> = { GB: 'WA, CH1-CH8, Liverpool', AU: 'WA, Perth, 6000-6199', CA: 'ON, Toronto, M5V', NZ: 'Auckland, 1010-1072', US: 'CA, San Diego, 92101-92199' };

function Row({ t, i, last, staff, onChange, onMove, onDelete }: { t: Territory; i: number; last: boolean; staff: string[]; onChange: (p: Partial<Territory>) => void; onMove: (by: number) => void; onDelete: () => void }) {
  // Kept as typed, so a comma or a space isn't tidied away mid-word.
  const [typed, setTyped] = useState(t.areas.join(', '));
  const label = t.name || `Territory ${i + 1}`;
  const gone = t.people.filter((n) => !staff.includes(n));
  const toggle = (n: string) => onChange({ people: t.people.includes(n) ? t.people.filter((x) => x !== n) : [...t.people, n] });
  return (
    <li className="space-y-2 border-t border-slate-800 pt-3">
      <div className="flex items-end gap-2">
        <label className="flex-1 text-[11px] text-slate-400">Name<input className={field} maxLength={60} placeholder={inUK() ? 'e.g. North West' : 'e.g. West'} value={t.name} onChange={(e) => onChange({ name: e.target.value })} /></label>
        <button aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => onMove(-1)} className="p-1.5 text-slate-400 hover:text-slate-100 disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button>
        <button aria-label={`Move ${label} down`} disabled={last} onClick={() => onMove(1)} className="p-1.5 text-slate-400 hover:text-slate-100 disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button>
        <button aria-label={`Delete ${label}`} onClick={onDelete} className="p-1.5 text-slate-400 hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
      </div>
      <label className="block text-[11px] text-slate-400">Postcodes and places, with commas between
        <textarea rows={2} className={field} placeholder={AREAS[country()] ?? 'A town, a region or a postcode'} value={typed} onChange={(e) => { setTyped(e.target.value); onChange({ areas: splitAreas(e.target.value) }); }} /></label>
      <fieldset className="text-xs text-slate-300">
        <legend className="text-[11px] text-slate-400 mb-1">Who looks after it</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {[...staff, ...gone].map((n) => <label key={n} className="flex items-center gap-1.5"><input type="checkbox" checked={t.people.includes(n)} onChange={() => toggle(n)} /> {n}{gone.includes(n) && <span className="text-amber-300">(not on the roster)</span>}</label>)}
        </div>
      </fieldset>
      <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={!!t.rest} onChange={(e) => onChange({ rest: e.target.checked || undefined })} /> Also gets everyone the others don’t cover, and people with no address</label>
    </li>
  );
}

export function TerritoriesForm({ value, onChange }: { value?: Territory[]; onChange: (t: Territory[]) => void }) {
  const list = value ?? [];
  const [staff, setStaff] = useState<string[]>([]);
  useEffect(() => { db.employees.toArray().then((e) => setStaff([...new Set(e.filter((p) => p.status !== 'Dormant').map((p) => p.name))].sort((a, b) => a.localeCompare(b)))); }, []);
  const move = (i: number, by: number) => { const l = [...list]; [l[i], l[i + by]] = [l[i + by], l[i]]; onChange(l); };
  return (
    <section aria-label="Sales territories" className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
      <div>
        <h3 className="text-xs font-bold text-slate-100">Sales territories</h3>
        <p className="text-[11px] text-slate-400">Give each area to someone, and new leads from your website and imports go to them. With several people on one, each lead goes to whoever has the fewest open. Anyone on leave today is passed over.</p>
        {list.length > 0 && <p className="text-[11px] text-slate-500">{inUK() ? '“WA” is every WA postcode and “WA1” only that district.' : 'Write them as they are in your customers’ addresses, such as a state, a town or a postcode.'} If two match, the smaller area wins.</p>}
      </div>
      <ul className="space-y-3">{list.map((t, i) => <Row key={t.id} t={t} i={i} last={i === list.length - 1} staff={staff} onChange={(p) => onChange(list.map((x) => (x.id === t.id ? { ...x, ...p } : x)))} onMove={(by) => move(i, by)} onDelete={() => onChange(list.filter((x) => x.id !== t.id))} />)}</ul>
      <button disabled={list.length >= 60} onClick={() => onChange([...list, { id: newRecordId(), name: '', areas: [], people: [] }])} className={`${btn} border border-slate-700 text-slate-300`}><Plus className="w-3.5 h-3.5" /> Add territory</button>
      {list.length > 0 && !territoriesProblem(list) && <ShareOut list={list} />}
    </section>
  );
}

function ShareOut({ list }: { list: Territory[] }) {
  const [who, setWho] = useState<Who>('unowned');
  const [plan, setPlan] = useState<{ moves: Move[]; noArea: number } | null>(null);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(list);
  useEffect(() => { setPlan(null); }, [key, who]);
  const run = async (f: () => Promise<void>) => { setBusy(true); setSaid(''); try { await f(); } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const look = () => run(async () => {
    if (JSON.stringify((await loadStructure()).territories ?? []) !== JSON.stringify(cleanTerritories(list))) return setSaid('Save the set-up first, then share customers out.');
    setPlan(await planShareOut(who));
  });
  const each = useMemo(() => { const m = new Map<string, number>(); for (const x of plan?.moves ?? []) m.set(x.to, (m.get(x.to) || 0) + 1); return [...m]; }, [plan]);
  return (
    <div className="border-t border-slate-800 pt-3 space-y-2 text-xs text-slate-300">
      <h4 className="font-semibold text-slate-200">Share out customers you already have</h4>
      <label className="flex items-center gap-1.5"><input type="radio" name="share-who" checked={who === 'unowned'} onChange={() => setWho('unowned')} /> Only those with nobody looking after them</label>
      <label className="flex items-center gap-1.5"><input type="radio" name="share-who" checked={who === 'all'} onChange={() => setWho('all')} /> Everyone, even if someone from another area has them now</label>
      <button disabled={busy} onClick={look} className={`${btn} border border-slate-700 text-slate-300`}>See who’d go where</button>
      {plan && (
        <div className="space-y-2">
          {plan.moves.length === 0 ? <p>Nobody would move.</p> : <>
            <p>{people(plan.moves.length)} would move: {each.map(([n, k]) => `${n} ${k.toLocaleString(locale())}`).join(', ')}.</p>
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800">{plan.moves.slice(0, 200).map((m) => <li key={m.id} className="px-2 py-1">{m.name} <span className="text-slate-500">· {m.territory} · {m.from ? `${m.from} to ` : ''}{m.to}</span></li>)}</ul>
            {plan.moves.length > 200 && <p className="text-slate-500">The first 200 are shown.</p>}
          </>}
          {plan.noArea > 0 && <p className="text-amber-200">{people(plan.noArea)} {plan.noArea === 1 ? 'isn’t' : 'aren’t'} in any territory, so nothing changes for {plan.noArea === 1 ? 'them' : 'those'}.</p>}
          {plan.moves.length > 0 && <button disabled={busy} onClick={() => run(async () => { const n = await shareOut(plan.moves, loadIdentity()?.name || ''); setPlan(null); setSaid(`${people(n)} shared out.`); window.dispatchEvent(new Event('biscuit-contacts-changed')); })} className={`${btn} bg-amber-500 text-slate-950`}>Move {people(plan.moves.length)}</button>}
        </div>
      )}
      <p role="status" className="text-slate-200 empty:hidden">{said}</p>
    </div>
  );
}

/** "Priya covers North West", with a button, when a customer isn't already with someone who does. Nothing for a business with no territories. */
export function CoveredBy({ contact, adding, onGive }: { contact: Partial<Contact>; /** Still being added, so nothing else on screen says who they're with. */ adding?: boolean; onGive: (to: Pick<Contact, 'accountManager' | 'ownerId'>, person: EmployeeProfile) => void }) {
  const [given, setGiven] = useState<Given | null>(null);
  const where = whereIs(contact), { stage } = contact;
  useEffect(() => {
    let on = true;
    // Waits for typing to stop.
    const t = setTimeout(() => { loadPicker().then((pick) => { if (on) setGiven(where ? pick?.({ billingAddress: where, stage }) ?? null : null); }).catch(console.warn); }, 300);
    return () => { on = false; clearTimeout(t); };
  }, [where, stage]);
  const has = (contact.accountManager || '').trim().toLowerCase();
  if (!given) return null;
  if (given.territory.people.some((n) => n.trim().toLowerCase() === has)) return adding ? <p role="status" className="mt-1 flex items-center gap-2 text-[11px] text-slate-300"><MapPin className="w-3.5 h-3.5 text-slate-500" /> {contact.accountManager} will look after them ({given.territory.name}).</p> : null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-300"><MapPin className="w-3.5 h-3.5 text-slate-500" /> {given.person.name} covers {given.territory.name}.
      <button type="button" onClick={() => onGive(givenTo(given), given.person)} className={`${btn} border border-slate-700 text-slate-200 py-1`}>Give them to {given.person.name}</button></p>
  );
}
