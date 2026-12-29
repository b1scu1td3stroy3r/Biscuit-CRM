'use client';

// Marketing → Find companies: by trade and place, from Companies House's public
// register (companyFinder.ts). Nothing's added until someone picks it.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, ExternalLink, Plus, Search, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { downloadCsv } from '../packages/storage/src/csv';
import { Find, findByTrade, Finder, finderProblem, knownCompanies, MOST_FOUND, MOST_TRADES, PAGE, searchTrades, widerPlace } from '../packages/storage/src/companyFinder';
import { addProspects } from '../packages/storage/src/companyFinderStore';
import { loadSharer } from '../packages/storage/src/leadSharingStore';

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40';
const box = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 focus:border-rose-400 focus:outline-hidden';
const n = (x: number, one = 'company', many = 'companies') => `${x.toLocaleString(locale())} ${x === 1 ? one : many}`;
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const ago = (years: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - years); return d.toLocaleDateString('sv-SE'); };
const AGES = { any: 'Any age', new: 'Set up in the last year', settled: 'At least 3 years old', old: 'At least 10 years old' };

export default function FindCompanies({ me, onAdded, onOpenContact }: { me: { id?: number; name: string }; onAdded: () => void; onOpenContact?: (c: Contact) => void }) {
  const [list, setList] = useState<[string, string][]>([]), [typed, setTyped] = useState(''), [sic, setSic] = useState<string[]>([]), [place, setPlace] = useState(''), [age, setAge] = useState<keyof typeof AGES>('any');
  const [asked, setAsked] = useState<Finder | null>(null), [found, setFound] = useState<Find[]>([]), [total, setTotal] = useState(0), [widened, setWidened] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(''), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [contacts, setContacts] = useState<Contact[]>([]), [canShare, setCanShare] = useState(false), [share, setShare] = useState(false);
  const turn = useRef(0);
  useEffect(() => { import('../packages/storage/src/sicCodes').then((m) => setList(m.SIC)).catch(() => setNote({ ok: false, text: 'The list of trades couldn’t be loaded. Reload the page.' })); loadSharer().then((s) => setCanShare(!!s)).catch(() => {}); }, []);
  useEffect(() => { const s = liveQuery(() => db.contacts.toArray()).subscribe({ next: setContacts, error: () => {} }); return () => s.unsubscribe(); }, []);
  const known = useMemo(() => knownCompanies(contacts), [contacts]), says = useMemo(() => new Map(list), [list]);
  const options = searchTrades(typed, list).filter(([c]) => !sic.includes(c)), fresh = found.filter((f) => !known(f)), chosen = fresh.filter((f) => picked.has(f.number));

  const ask = async (f: Finder) => {
    const wrong = finderProblem(f), mine = ++turn.current;
    if (wrong) return setNote({ ok: false, text: wrong });
    setBusy('find'); setNote(null);
    if (!f.start) { setFound([]); setPicked(new Set()); setAsked(null); }
    try {
      const r = await findByTrade(f);
      if (mine !== turn.current) return;
      setFound((was) => (f.start ? [...was, ...r.found.filter((x) => !was.some((y) => y.number === x.number))] : r.found)); setTotal(r.total); setAsked(f);
    } catch (e) { if (mine === turn.current) setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { if (mine === turn.current) setBusy(''); }
  };
  const search = () => { setWidened(!!widerPlace(place).from); return ask({ sic, place: widerPlace(place).place, start: 0, ...(age === 'new' ? { from: ago(1) } : age === 'settled' ? { to: ago(3) } : age === 'old' ? { to: ago(10) } : {}) }); };
  const add = async () => {
    setBusy('add'); setNote(null);
    try { const r = await addProspects(chosen, me, share); setPicked(new Set()); onAdded(); setNote({ ok: true, text: `Added ${n(r.added)} as prospects.${r.already ? ` ${r.already} were customers already.` : ''}` }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); }
  };
  const toggle = (id: string) => setPicked((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  return (
    <section aria-label="Find companies" className="space-y-4">
      <p className="max-w-3xl text-xs text-slate-400">Every limited company in the UK, by trade and place. The register has names, addresses and trades, but <b className="text-slate-300">no phone numbers, emails or websites</b>, and sole traders aren’t on it. For those, use <b className="text-slate-300">Places near you</b>.</p>
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 md:grid-cols-[2fr_1fr_1fr_auto]">
        <div className="space-y-1.5">
          <label className="block space-y-1 text-[11px] text-slate-400">What they do<input className={box} value={typed} maxLength={80} placeholder={sic.length ? 'Add another trade' : 'e.g. plumber, café, accountant'} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && options[0] && typed.trim()) { e.preventDefault(); setSic([...sic, options[0][0]].slice(0, MOST_TRADES)); setTyped(''); } }} /></label>
          {typed.trim().length > 1 && list.length > 0 && (options.length ? <ul aria-label="Trades" className="max-h-52 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">{options.map(([c, s]) => <li key={c}><button type="button" disabled={sic.length >= MOST_TRADES} onClick={() => { setSic([...sic, c]); setTyped(''); }} className="block w-full px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800">{s} <span className="text-slate-500">{c}</span></button></li>)}</ul> : <p className="text-[11px] text-slate-400">No trade like that. Try another word for it.</p>)}
          {sic.length > 0 && <ul aria-label="Chosen trades" className="flex flex-wrap gap-1.5">{sic.map((c) => <li key={c} className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 py-1 pl-2.5 pr-1 text-[11px] text-slate-200">{says.get(c) ?? c}<button type="button" aria-label={`Take out ${says.get(c) ?? c}`} onClick={() => setSic(sic.filter((x) => x !== c))} className="p-0.5 text-slate-400 hover:text-rose-300"><X className="h-3 w-3" /></button></li>)}</ul>}
        </div>
        <label className="block space-y-1 text-[11px] text-slate-400">Where (optional)<input className={box} value={place} maxLength={80} placeholder="e.g. Warrington" onChange={(e) => setPlace(e.target.value)} /></label>
        <label className="block space-y-1 text-[11px] text-slate-400">How long they’ve been going<select className={box} value={age} onChange={(e) => setAge(e.target.value as keyof typeof AGES)}>{Object.entries(AGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button disabled={!!busy || !sic.length} className={`${btn} self-start bg-rose-600 text-white md:mt-5`}><Search className="h-3.5 w-3.5" /> {busy === 'find' ? 'Searching…' : 'Search'}</button>
      </form>
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>}
      {asked && widened && <p className="text-xs text-slate-400">Looked all over {asked.place}, because few companies share one postcode.</p>}
      {asked && !found.length && <p role="status" className="text-xs text-slate-300">No companies found. Try a bigger place, or a different trade.</p>}
      {asked && found.length > 0 && <>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <p role="status" className="mr-auto">{n(total)} on the register{total > found.length && `, showing ${found.length.toLocaleString(locale())}`}.{found.length > fresh.length && ` ${found.length - fresh.length} of these ${found.length - fresh.length === 1 ? 'is a customer' : 'are customers'} already.`}</p>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={fresh.length > 0 && chosen.length === fresh.length} disabled={!fresh.length} onChange={(e) => setPicked(new Set(e.target.checked ? fresh.map((f) => f.number) : []))} /> Choose all shown</label>
          <button disabled={!chosen.length} onClick={() => downloadCsv([['Company', 'Number', 'Address', 'Town', 'Postcode', 'Set up', 'Trades'], ...chosen.map((f) => [f.name, f.number, f.address.replace(/\n/g, ', '), f.town, f.postcode, f.since ?? '', f.sic.map((c) => says.get(c) ?? c).join('; ')])], 'companies.csv')} className={`${btn} bg-slate-800 text-slate-200`}><Download className="h-3.5 w-3.5" /> Download</button>
          <button disabled={!chosen.length || !!busy} onClick={add} className={`${btn} bg-emerald-600 text-white`}><Plus className="h-3.5 w-3.5" /> {busy === 'add' ? 'Adding…' : `Add ${chosen.length ? n(chosen.length) : ''} as prospects`}</button>
        </div>
        {canShare && <label className="flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Give them out by your territories and lead rules, instead of all to me</label>}
        <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">{found.map((f) => { const c = known(f); return (
          <li key={f.number} className="flex items-start gap-3 px-3 py-2.5 text-xs">
            <input type="checkbox" aria-label={`Choose ${f.name}`} className="mt-0.5" disabled={!!c} checked={!c && picked.has(f.number)} onChange={() => toggle(f.number)} />
            <div className="min-w-0 flex-1"><p className="break-words font-semibold text-slate-100">{f.name}{c && (onOpenContact ? <button onClick={() => onOpenContact(c)} className="ml-2 font-normal text-amber-300 underline">Customer already</button> : <span className="ml-2 font-normal text-amber-300">Customer already</span>)}</p>
              <p className="break-words text-slate-400">{f.address.replace(/\n/g, ', ')}</p><p className="break-words text-[11px] text-slate-500">{[f.since && `Set up ${day(f.since)}`, f.sic.map((s) => says.get(s) ?? s).join('; ')].filter(Boolean).join(' · ')}</p></div>
            <span className="flex shrink-0 flex-col items-end gap-1 text-[11px]"><a href={`https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(f.number)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-slate-300 underline">Register <ExternalLink className="h-3 w-3" /></a><a href={`https://duckduckgo.com/?q=${encodeURIComponent(`${f.name} ${f.town}`)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-slate-300 underline">Look for their website <ExternalLink className="h-3 w-3" /></a></span>
          </li>); })}</ul>
        {total > found.length && (asked.start + PAGE < MOST_FOUND ? <button disabled={!!busy} onClick={() => ask({ ...asked, start: asked.start + PAGE })} className={`${btn} bg-slate-800 text-slate-200`}>{busy === 'find' ? 'Getting more…' : 'Show more'}</button> : <p className="text-xs text-slate-400">That’s as many as Biscuit CRM shows at once. Choose a smaller place or fewer trades to see the rest.</p>)}
      </>}
      <details className="max-w-3xl text-xs text-slate-400"><summary className="cursor-pointer text-slate-300">Before you contact them</summary><ul className="ml-4 mt-1.5 list-disc space-y-1">
        <li><b className="text-slate-300">The address is where the company’s registered,</b> which is often its accountant’s or somebody’s home. It isn’t always where they work.</li>
        <li><b className="text-slate-300">Ringing:</b> check the number against the <a href="https://www.tpsonline.org.uk" target="_blank" rel="noopener noreferrer" className="underline">TPS and CTPS</a> first. Don’t ring anyone who’s on them, or who’s asked you not to.</li>
        <li><b className="text-slate-300">Emailing:</b> you can email a limited company or LLP without asking first, if you say who you are and how to stop. A sole trader or an ordinary partnership counts as a person, so they have to agree. The <a href="https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/" target="_blank" rel="noopener noreferrer" className="underline">ICO explains the rules</a>.</li>
        <li><b className="text-slate-300">Campaigns can’t reach them yet,</b> because there’s no email address. Once you’ve added one, they’re still left out until you record that they’ve agreed, or choose to include business addresses.</li>
      </ul></details>
    </section>
  );
}
