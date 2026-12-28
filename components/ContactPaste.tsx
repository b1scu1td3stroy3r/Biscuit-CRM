'use client';

// On a customer with no phone number or email: paste their website's contact
// page, and pick from what's in it. Biscuit doesn't visit the website itself.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ClipboardPaste, ExternalLink } from 'lucide-react';
import { Contact, db } from '../packages/storage/src/db';
import { fillContact } from '../packages/storage/src/companyFinderStore';
import { contactsIn } from '../packages/storage/src/placesFinder';
import { safeLink } from '../packages/storage/src/workBoards';

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-40';
const box = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200';
export default function ContactPaste({ contact: given, onSaved }: { contact: Contact; onSaved: () => void }) {
  const [fresh, setFresh] = useState<Contact | null>(null), c = fresh ?? given, [open, setOpen] = useState(false), [text, setText] = useState(''), [phone, setPhone] = useState(''), [email, setEmail] = useState(''), [site, setSite] = useState(''), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(() => db.contacts.get(given.id!)).subscribe({ next: (x) => setFresh(x ?? null), error: () => {} }); return () => s.unsubscribe(); }, [given.id]);
  const website = c.website ? safeLink(c.website) : null, short = !c.phone || !c.email;
  if (given.id === undefined || (!website && !short)) return null;
  const got = contactsIn(text);
  const read = (t: string) => { const r = contactsIn(t); setText(t); setPhone(r.phones[0] ?? ''); setEmail(r.emails[0] ?? ''); setError(''); };
  const save = async () => { try { await fillContact(c.id!, { ...(c.phone ? {} : { phone }), ...(c.email ? {} : { email }), website: site.trim() }); setOpen(false); read(''); setSite(''); onSaved(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  const pick = (label: string, list: string[], v: string, set: (v: string) => void) => list.length > 0 && <fieldset className="space-y-1 text-xs text-slate-300"><legend className="text-[11px] text-slate-500">{label}</legend>{[...list, ''].map((x) => <label key={x} className="flex items-center gap-2 break-all"><input type="radio" name={`${label}-${c.id}`} checked={v === x} onChange={() => set(x)} /> {x || 'None of these'}</label>)}</fieldset>;
  return (
    <section aria-label="Website and contact details" className="space-y-2">
      {website && <p className="text-xs"><span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Website</span><a href={website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all text-indigo-400 underline">{new URL(website).hostname} <ExternalLink className="h-3 w-3" /></a></p>}
      {short && !open && <button type="button" onClick={() => setOpen(true)} className={`${btn} border border-slate-700 bg-slate-800 text-slate-200`}><ClipboardPaste className="h-3.5 w-3.5" /> Fill in from their website</button>}
      {open && <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <label className="block space-y-1 text-[11px] text-slate-400">Open their contact page, select it all, copy it, and paste it here<textarea rows={3} maxLength={50000} className={box} value={text} onChange={(e) => read(e.target.value)} /></label>
        {text.trim() && !got.phones.length && !got.emails.length && <p role="status" className="text-xs text-slate-400">No UK phone number or email address in that.</p>}
        {!c.phone && pick('Phone', got.phones, phone, setPhone)}{!c.email && pick('Email', got.emails, email, setEmail)}
        {!website && <label className="block space-y-1 text-[11px] text-slate-400">Their website’s address (optional)<input className={box} maxLength={300} value={site} onChange={(e) => setSite(e.target.value)} placeholder="example.co.uk" /></label>}
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex gap-2"><button type="button" disabled={!(!c.phone && phone) && !(!c.email && email) && !site.trim()} onClick={save} className={`${btn} bg-emerald-600 text-white`}>Save</button><button type="button" onClick={() => setOpen(false)} className={`${btn} text-slate-400`}>Cancel</button></div>
      </div>}
    </section>
  );
}
