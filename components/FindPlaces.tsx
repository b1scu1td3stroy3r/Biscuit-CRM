'use client';

// Marketing → Find businesses → Places near you: from OpenStreetMap
// (placesFinder.ts). Nothing's added until someone picks it.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, ExternalLink, Plus, Search, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { downloadCsv } from '../packages/storage/src/csv';
import { addPlaces } from '../packages/storage/src/companyFinderStore';
import { loadSharer } from '../packages/storage/src/leadSharingStore';
import { findNear, findSpots, KINDS, knownPlaces, MILES, MOST_KINDS, Place, searchKinds, Spot } from '../packages/storage/src/placesFinder';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40';
const box = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 focus:border-rose-400 focus:outline-hidden';
const n = (x: number) => `${x.toLocaleString(locale())} ${x === 1 ? 'business' : 'businesses'}`;
const link = 'inline-flex items-center gap-1 text-slate-300 underline';

export default function FindPlaces({ me, onAdded, onOpenContact }: { me: { id?: number; name: string }; onAdded: () => void; onOpenContact?: (c: Contact) => void }) {
  const [typed, setTyped] = useState(''), [kinds, setKinds] = useState<string[]>([]), [where, setWhere] = useState(''), [miles, setMiles] = useState<number>(2);
  const [spots, setSpots] = useState<Spot[]>([]), [got, setGot] = useState<{ at: string; found: Place[]; full: boolean } | null>(null), [picked, setPicked] = useState<Set<string>>(new Set()), [reach, setReach] = useState(true), [chains, setChains] = useState(false);
  const [busy, setBusy] = useState(''), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [contacts, setContacts] = useState<Contact[]>([]), [canShare, setCanShare] = useState(false), [share, setShare] = useState(false);
  const turn = useRef(0), waiting = useRef<AbortController | null>(null);
  useEffect(() => { const s = liveQuery(() => db.contacts.toArray()).subscribe({ next: setContacts, error: () => {} }); loadSharer().then((x) => setCanShare(!!x)).catch(() => {}); return () => { s.unsubscribe(); waiting.current?.abort(); }; }, []);
  const known = useMemo(() => knownPlaces(contacts), [contacts]), options = searchKinds(typed).filter((k) => !kinds.includes(k.id)), name = (id: string) => KINDS.find((k) => k.id === id)?.label ?? id;
  const list = (got?.found ?? []).filter((p) => (chains || !p.chain) && (!reach || p.phone || p.email || p.website)), fresh = list.filter((p) => !known(p)), chosen = fresh.filter((p) => picked.has(p.id));
  const take = (id: string) => { setKinds([...kinds, id].slice(0, MOST_KINDS)); setTyped(''); };
  const search = async (spot?: Spot) => {
    const mine = ++turn.current, stop = new AbortController();
    waiting.current?.abort(); waiting.current = stop;
    setBusy('find'); setNote(null); setGot(null); setPicked(new Set()); setSpots([]);
    try {
      const all = spot ? [spot] : await findSpots(where);
      if (mine !== turn.current) return;
      if (!all.length) return setNote({ ok: false, text: 'Biscuit CRM doesn’t know that place. Try a nearby town, or the first half of a postcode such as WA1. In Northern Ireland, use a postcode.' });
      if (all.length > 1) return setSpots(all);
      const r = await findNear({ kinds, lat: all[0].lat, lon: all[0].lon, miles }, undefined, { signal: stop.signal, onWait: (s) => { if (mine === turn.current) setBusy(`The map is busy. Trying again in ${s} seconds. This can take a minute or two.`); } });
      if (mine === turn.current) setGot({ at: all[0].label, ...r });
    } catch (e) { if (mine === turn.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { if (mine === turn.current) setBusy(''); }
  };
  const add = async () => { setBusy('add'); setNote(null); try { const r = await addPlaces(chosen, me, share); setPicked(new Set()); onAdded(); setNote({ ok: true, text: `Added ${n(r.added)} as prospects.${r.already ? ` ${r.already} were customers already.` : ''}` }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); } };
  const toggle = (id: string) => setPicked((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  const hidden = (got?.found.length ?? 0) - list.length;
  return (
    <section aria-label="Places near you" className="space-y-4">
      <p className="max-w-3xl text-xs text-slate-400">Shops, offices and workshops where they really are, often with a phone number or website, and sole traders too. It’s free. Volunteers put them on the map, so it’s good for places with a front door and <b className="text-slate-300">patchy for tradespeople who work from home</b>.</p>
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 md:grid-cols-[2fr_1fr_1fr_auto]">
        <div className="space-y-1.5">
          <label className="block space-y-1 text-[11px] text-slate-400">What they do<input className={box} value={typed} maxLength={60} placeholder={kinds.length ? 'Add another kind' : 'e.g. café, garage, solicitor'} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typed.trim() && options[0]) { e.preventDefault(); take(options[0].id); } }} /></label>
          {typed.trim().length > 1 && (options.length ? <ul aria-label="Kinds of business" className="max-h-52 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">{options.map((k) => <li key={k.id}><button type="button" disabled={kinds.length >= MOST_KINDS} onClick={() => take(k.id)} className="block w-full px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800">{k.label}</button></li>)}</ul> : <p className="text-[11px] text-slate-400">Nothing like that here. Try another word, or Registered companies, which has more trades.</p>)}
          {kinds.length > 0 && <ul aria-label="Chosen kinds" className="flex flex-wrap gap-1.5">{kinds.map((k) => <li key={k} className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 py-1 pl-2.5 pr-1 text-[11px] text-slate-200">{name(k)}<button type="button" aria-label={`Take out ${name(k)}`} onClick={() => setKinds(kinds.filter((x) => x !== k))} className="p-0.5 text-slate-400 hover:text-rose-300"><X className="h-3 w-3" /></button></li>)}</ul>}
        </div>
        <label className="block space-y-1 text-[11px] text-slate-400">Near<input className={box} value={where} maxLength={60} placeholder="Warrington, or WA1" onChange={(e) => setWhere(e.target.value)} /></label>
        <label className="block space-y-1 text-[11px] text-slate-400">Within<select className={box} value={miles} onChange={(e) => setMiles(Number(e.target.value))}>{MILES.map((m) => <option key={m} value={m}>{m} mile{m > 1 && 's'}</option>)}</select></label>
        <button disabled={!!busy || !kinds.length || where.trim().length < 2} className={`${btn} self-start bg-rose-600 text-white md:mt-5`}><Search className="h-3.5 w-3.5" /> {busy && busy !== 'add' ? 'Searching…' : 'Search'}</button>
      </form>
      {busy.startsWith('The map') && <p role="status" className="text-xs text-amber-300">{busy} <button onClick={() => { turn.current++; waiting.current?.abort(); setBusy(''); }} className="font-semibold underline">Stop</button></p>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}
      {spots.length > 0 && <div className="space-y-2"><p className="text-xs text-slate-300">Which one?</p><ul aria-label="Which place" className="flex flex-wrap gap-2">{spots.map((s) => <li key={s.label}><button onClick={() => search(s)} className={`${btn} border border-slate-700 text-slate-200`}>{s.label}</button></li>)}</ul></div>}
      {got && <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
          <p role="status" className="mr-auto">{n(list.length)} near {got.at}.{hidden > 0 && ` ${hidden} more hidden by the boxes here.`}{list.length > fresh.length && ` ${list.length - fresh.length} already ${list.length - fresh.length === 1 ? 'a customer' : 'customers'}.`}{got.full && ' There are more than Biscuit CRM can show: try a smaller distance.'}</p>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={reach} onChange={(e) => setReach(e.target.checked)} /> Only with a phone, email or website</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={chains} onChange={(e) => setChains(e.target.checked)} /> Show big chains</label>
        </div>
        {list.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <label className="mr-auto flex items-center gap-1.5"><input type="checkbox" checked={fresh.length > 0 && chosen.length === fresh.length} disabled={!fresh.length} onChange={(e) => setPicked(new Set(e.target.checked ? fresh.map((p) => p.id) : []))} /> Choose all shown</label>
          <button disabled={!chosen.length} onClick={() => downloadCsv([['Business', 'Kind', 'Phone', 'Email', 'Website', 'Address', 'Postcode', 'From'], ...chosen.map((p) => [p.name, p.kind, p.phone, p.email, p.website, p.address.replace(/\n/g, ', '), p.postcode, '© OpenStreetMap contributors, openstreetmap.org/copyright'])], 'businesses.csv')} className={`${btn} bg-slate-800 text-slate-200`}><Download className="h-3.5 w-3.5" /> Download</button>
          <button disabled={!chosen.length || !!busy} onClick={add} className={`${btn} bg-emerald-600 text-white`}><Plus className="h-3.5 w-3.5" /> {busy === 'add' ? 'Adding…' : `Add ${chosen.length ? n(chosen.length) : ''} as prospects`}</button>
        </div>}
        {canShare && list.length > 0 && <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Give them out by your territories and lead rules, instead of all to me</label>}
        {list.length > 0 && <ul aria-label="Businesses found" className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">{list.map((p) => { const c = known(p); return (
          <li key={p.id} className="flex items-start gap-3 px-3 py-2.5 text-xs"><input type="checkbox" aria-label={`Choose ${p.name}`} className="mt-0.5" disabled={!!c} checked={!c && picked.has(p.id)} onChange={() => toggle(p.id)} />
            <div className="min-w-0 flex-1 space-y-0.5"><p className="break-words font-semibold text-slate-100">{p.name} <span className="font-normal text-slate-500">{p.kind}{p.chain && ' · chain'}</span>{c && (onOpenContact ? <button onClick={() => onOpenContact(c)} className="ml-2 font-normal text-amber-300 underline">Customer already</button> : <span className="ml-2 font-normal text-amber-300">Customer already</span>)}</p>
              <p className="break-words text-slate-200">{[p.phone, p.email].filter(Boolean).join(' · ') || <span className="text-slate-500">No phone number or email on the map</span>}</p><p className="break-words text-slate-400">{p.address.replace(/\n/g, ', ') || 'No address on the map'}</p></div>
            <span className="flex shrink-0 flex-col items-end gap-1 text-[11px]">{p.website ? <a href={p.website} target="_blank" rel="noopener noreferrer" className={link}>Website <ExternalLink className="h-3 w-3" /></a> : <a href={`https://duckduckgo.com/?q=${encodeURIComponent(`${p.name} ${got.at}`)}`} target="_blank" rel="noopener noreferrer" className={link}>Look for a website <ExternalLink className="h-3 w-3" /></a>}<a href={`https://www.openstreetmap.org/${p.id}`} target="_blank" rel="noopener noreferrer" className={link}>On the map <ExternalLink className="h-3 w-3" /></a></span>
          </li>); })}</ul>}
      </>}
      <p className="text-[11px] text-slate-500">Businesses © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OpenStreetMap contributors</a>, under the Open Database Licence. Place names contain OS data © Crown copyright and database right.</p>
      <details className="max-w-3xl text-xs text-slate-400"><summary className="cursor-pointer text-slate-300">Before you contact them</summary><ul className="ml-4 mt-1.5 list-disc space-y-1">
        <li><b className="text-slate-300">Treat each one as a sole trader until you know otherwise.</b> The map doesn’t say. A sole trader counts as a person, so don’t send marketing emails or texts unless they’ve agreed. Open them and look them up at Companies House: a limited company can be emailed without asking first.</li>
        <li><b className="text-slate-300">Ringing:</b> check the number against the <a href="https://www.tpsonline.org.uk" target="_blank" rel="noopener noreferrer" className="underline">TPS and CTPS</a> first.</li>
        <li><b className="text-slate-300">Say where you found them</b> when you first get in touch. A sole trader’s name and number are personal data.</li>
        <li><b className="text-slate-300">Check before you go.</b> A business can close or move, and stay on the map.</li>
      </ul></details>
    </section>
  );
}
