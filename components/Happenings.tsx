'use client';

// Marketing → Events: make one, put it on the web, see who's coming, tick them
// off at the door, and write to them. Rules in packages/storage/src/happenings.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, Copy, ExternalLink, Mail, Plus, Printer, RefreshCw } from 'lucide-react';
import { printHtml } from '../lib/printWindow';
import { db } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { fillMail, Guest, Happening, MailKind, MAILS, MAX_EACH, MAX_PLACES, placesOf, renderBooking, sayWhen, taken, toPublic, upcoming, cleanHappening } from '../packages/storage/src/happenings';
import { addGuest, ByHand, cancelHappening, deleteHappening, givePlace, newHappening, publishHappening, removeGuest, saveHappening, setCame, syncGuests, writeToGuests } from '../packages/storage/src/happeningStore';
import { isEmail } from '../packages/storage/src/mailer';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { esc } from '../packages/storage/src/webForms';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-rose-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-rose-600 text-white hover:bg-rose-500`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (h: Happening) => { const p = toPublic(h); return Number.isNaN(p.start) || Number.isNaN(p.end) ? 'No date yet' : sayWhen(p.start, p.end); };
const held = (g: Guest[]) => g.filter((x) => x.state !== 'gone').map((x) => ({ n: x.n, s: x.state as 'in' | 'wait' }));

export default function Happenings({ canSend }: { canSend: boolean }) {
  const [d, setD] = useState<{ all: Happening[]; guests: Guest[] } | null | 'error'>(null), [open, setOpen] = useState<string | null>(null), [editing, setEditing] = useState<Happening | null>(null), [error, setError] = useState('');
  useEffect(() => { const s = liveQuery(async () => ({ all: await db.happenings.toArray(), guests: await db.guests.toArray() })).subscribe({ next: setD, error: () => setD('error') }); return () => s.unsubscribe(); }, []);
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">Your events couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading your events…</p>;
  if (editing) return <Editor key={editing.id} start={editing} onClose={(id) => { setEditing(null); if (id) setOpen(id); }} />;
  const one = d.all.find((h) => h.id === open);
  if (one) return <One key={one.id} h={one} guests={d.guests.filter((g) => g.eventId === one.id)} canSend={canSend} onBack={() => setOpen(null)} onEdit={() => setEditing(one)} />;
  const now = Date.now(), sorted = [...d.all].sort((a, b) => `${a.day}${a.from}`.localeCompare(`${b.day}${b.from}`)), next = sorted.filter((h) => !h.day || upcoming(h, now)), past = sorted.filter((h) => h.day && !upcoming(h, now)).reverse();
  const list = (title: string, l: Happening[]) => l.length > 0 && <div className="space-y-2"><h2 className="text-sm font-bold text-slate-100">{title}</h2><ul className="space-y-2">{l.map((h) => { const g = held(d.guests.filter((x) => x.eventId === h.id)), wait = g.filter((x) => x.s === 'wait').length; return <li key={h.id}><button className={`${card} w-full text-left hover:border-slate-600`} onClick={() => setOpen(h.id)}><span className="block font-semibold text-slate-100">{h.title}</span><span className="block text-xs text-slate-400">{when(h)}</span><span className="block text-xs text-slate-300">{h.after ? `${h.after.booked} booked, ${h.after.came} came. The guest list has been deleted.` : `${taken(g)} of ${h.places} places taken${wait ? `, ${wait} waiting` : ''}`}{h.cancelled ? <span className="text-rose-300"> · cancelled</span> : !h.url ? <span className="text-amber-300"> · not on the web</span> : ''}</span></button></li>; })}</ul></div>;
  return (
    <section aria-label="Events" className="max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="max-w-xl text-sm text-slate-300">Open days, classes and talks with a set number of free places. People book on a page of your own, on your relay.</p><button className={main} onClick={() => newHappening().then(setEditing).catch((e) => setError(why(e)))}><Plus className="h-4 w-4" /> New event</button></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!d.all.length && <p className="text-sm text-slate-400">Nothing yet.</p>}
      {list('Coming up', next)}{list('Been', past)}
    </section>
  );
}

function Editor({ start, onClose }: { start: Happening; onClose: (id?: string) => void }) {
  const [h, setH] = useState(start), [error, setError] = useState(''), [busy, setBusy] = useState(false), set = (x: Partial<Happening>) => setH({ ...h, ...x }), dirty = JSON.stringify(h) !== JSON.stringify(start);
  const { happening, problems } = useMemo(() => cleanHappening(toPublic(h), Date.now()), [h]);
  const page = useMemo(() => (problems.length ? '<p style="font:16px system-ui;padding:2rem">Fill in the details to see the page.</p>' : renderBooking(happening, [], {})), [happening, problems]), [shown, setShown] = useState(page);
  // Waits for a pause in the typing: changed while it's still loading, a frame can keep the old page.
  useEffect(() => { const t = setTimeout(() => setShown(page), 250); return () => clearTimeout(t); }, [page]);
  const text = (k: 'title' | 'where' | 'business' | 'privacyUrl', t: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label className={label}>{t}<input className={input} maxLength={k === 'title' || k === 'business' ? 120 : 200} value={h[k]} onChange={(e) => set({ [k]: e.target.value })} {...more} /></label>;
  const number = (k: 'places' | 'most' | 'closeHours', t: string, max: number, min = 1) => <label className={label}>{t}<input type="number" min={min} max={max} className={input} value={Number.isNaN(h[k]) ? '' : h[k]} onChange={(e) => set({ [k]: e.target.value === '' ? NaN : Math.floor(Number(e.target.value)) })} /></label>;
  const save = async (live: boolean) => { setBusy(true); setError(''); let id: string | undefined; try { const s = await saveHappening(h); id = s.id; setH(s); if (live) await publishHappening(s.id); onClose(s.id); } catch (e) { setError(`${id ? 'It’s saved here, but it isn’t on the web. ' : ''}${why(e)}`); } finally { setBusy(false); } };
  return (
    <section aria-label={start.title || 'New event'} className="space-y-4">
      <button className={quiet} onClick={() => { if (!dirty || window.confirm('Leave without saving what you’ve changed?')) onClose(start.updatedAt ? start.id : undefined); }}><ArrowLeft className="h-4 w-4" /> Back</button>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className={`${card} min-w-0 space-y-3`}>
          {text('title', 'What is it?', { placeholder: 'Workshop open day' })}
          <div className="grid grid-cols-2 gap-3"><label className={label}>Day<input type="date" className={input} value={h.day} onChange={(e) => set({ day: e.target.value })} /></label><label className={label}>Last day, if it’s longer<input type="date" className={input} value={h.endDay} min={h.day} onChange={(e) => set({ endDay: e.target.value })} /></label><label className={label}>Starts<input type="time" className={input} value={h.from} onChange={(e) => set({ from: e.target.value })} /></label><label className={label}>Ends<input type="time" className={input} value={h.to} onChange={(e) => set({ to: e.target.value })} /></label></div>
          {text('where', 'Where, or how to join', { placeholder: 'The Workshop, 1 High Street, Leeds' })}
          <label className={label}>About it<textarea rows={5} className={input} maxLength={4000} value={h.about} onChange={(e) => set({ about: e.target.value })} /></label>
          <div className="grid gap-3 sm:grid-cols-3">{number('places', 'Places', MAX_PLACES)}{number('most', 'Most for one person', MAX_EACH)}{number('closeHours', 'Stop booking, hours before', 336, 0)}</div>
          <label className="flex items-start gap-2 text-sm text-slate-200"><input type="checkbox" className="mt-1" checked={h.waiting} onChange={(e) => set({ waiting: e.target.checked })} />Have a waiting list when it’s full</label>
          {text('business', 'Your business name')}{text('privacyUrl', 'Your privacy notice (optional)', { placeholder: 'https://' })}
          <label className={label}>Your colour<input type="color" className="block h-10 w-24 rounded-lg border border-slate-700 bg-slate-950" value={h.colour} onChange={(e) => set({ colour: e.target.value })} /></label>
          <label className={label}>Delete the guest list<select className={input} value={h.keepMonths} onChange={(e) => set({ keepMonths: Number(e.target.value) })}>{[1, 3, 6, 12].map((m) => <option key={m} value={m}>{m} {m === 1 ? 'month' : 'months'} after it’s over</option>)}</select><span className="block text-slate-400">How many came is kept. The names aren’t.</span></label>
          {problems.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-amber-200">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex flex-wrap gap-2"><button className={go} disabled={busy || problems.length > 0 || !loadRelaySettings()} onClick={() => save(true)}>{h.url ? 'Save and update its page' : 'Save and put it on the web'}</button>{!h.url && <button className={quiet} disabled={busy} onClick={() => save(false)}>Save for later</button>}</div>
          {!loadRelaySettings() && <p className="text-xs text-slate-400">To take bookings, connect your relay under Website forms first.</p>}
          {h.url && <p className="text-xs text-slate-400">If you change the day, time or place, write to everyone afterwards. Their pages change, but nobody is told by itself.</p>}
        </div>
        <iframe title="How it will look" sandbox="" srcDoc={shown} className="h-[720px] w-full rounded-xl border border-slate-700 bg-white" />
      </div>
    </section>
  );
}

function One({ h, guests, canSend, onBack, onEdit }: { h: Happening; guests: Guest[]; canSend: boolean; onBack: () => void; onEdit: () => void }) {
  const [msg, setMsg] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [find, setFind] = useState(''), [adding, setAdding] = useState<ByHand | null>(null), [writing, setWriting] = useState<MailKind | null>(null), [place, setPlace] = useState<string | null>(null);
  const act = async (f: () => Promise<string | void>) => { setBusy(true); setError(''); setMsg(''); try { setMsg((await f()) || ''); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const connected = !!loadRelaySettings(), soon = upcoming(h, Date.now()), all = held(guests), by = (s: Guest['state']) => guests.filter((g) => g.state === s).sort((a, b) => (s === 'wait' ? a.at.localeCompare(b.at) : a.name.localeCompare(b.name))), coming = by('in'), waiting = by('wait'), gone = by('gone'), came = coming.filter((g) => g.came).reduce((t, g) => t + g.n, 0), left = h.places - taken(all);
  useEffect(() => { if (h.url && connected && soon) syncGuests(h.id).catch(() => {}); }, [h.id, h.url, connected, soon]);
  const shown = coming.filter((g) => `${g.name} ${g.email}`.toLowerCase().includes(find.trim().toLowerCase()));
  const row = (g: Guest, buttons: React.ReactNode) => <li key={g.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 p-3"><div className="min-w-0 flex-1 basis-52"><p className="font-semibold text-slate-100 [overflow-wrap:anywhere]">{g.name}{g.n > 1 && <span className="font-normal text-slate-300"> · {placesOf(g.n)}</span>}</p><p className="text-xs text-slate-400 [overflow-wrap:anywhere]">{[g.email, g.phone].filter(Boolean).join(' · ') || 'No contact details'}{g.hand ? ' · added here' : ''}</p>{g.note && <p className="mt-1 whitespace-pre-line text-xs text-slate-300 [overflow-wrap:anywhere]">{g.note}</p>}</div>{buttons}</li>;
  const off = (g: Guest) => <button className={quiet} disabled={busy || !connected} aria-label={`Take ${g.name} off`} onClick={() => { if (window.confirm(`Take ${g.name} off the list? Their place goes back, and nobody is told.`)) act(() => removeGuest(g)); }}>Take off</button>;
  const print = () => printHtml(`<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(h.title)}</title><style>@page{size:A4;margin:15mm}body{font:14px system-ui;color:#111}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #999;padding:8px 6px;text-align:left;vertical-align:top}.b{width:22px;height:22px;border:1.5px solid #111;display:inline-block}tr{break-inside:avoid}</style></head><body><h1>${esc(h.title)}</h1><p>${esc(when(h))}<br>${esc(h.where)}</p><table><thead><tr><th>Here</th><th>Name</th><th>Places</th><th>Notes</th></tr></thead><tbody>${coming.map((g) => `<tr><td><span class="b"></span></td><td>${esc(g.name)}</td><td>${g.n}</td><td>${esc(g.note)}</td></tr>`).join('')}</tbody></table></body></html>`);
  if (writing) return <Write h={h} kind={writing} only={place ? guests.filter((g) => g.id === place) : null} guests={guests} onClose={(m) => { setWriting(null); setPlace(null); setMsg(m ?? ''); }} />;
  return (
    <section aria-label={h.title} className="max-w-3xl space-y-4">
      <div className="flex flex-wrap gap-2"><button className={quiet} onClick={onBack}><ArrowLeft className="h-4 w-4" /> All events</button>{!h.cancelled && !h.after && soon && <button className={quiet} onClick={onEdit}>Change it</button>}{!h.url && !h.cancelled && soon && connected && <button className={go} disabled={busy} onClick={() => act(async () => { await publishHappening(h.id); return 'It’s on the web.'; })}>Put it on the web</button>}</div>
      <div className={card}><h2 className="text-base font-bold text-white">{h.title}{h.cancelled && <span className="text-rose-300"> · cancelled</span>}</h2><p className="text-sm text-slate-300">{when(h)}</p><p className="text-sm text-slate-300">{h.where}</p>
        {h.url && h.publishedAt && h.updatedAt > h.publishedAt && !h.cancelled && soon && <p className="mt-2 text-xs text-amber-200">Changed here since it went on the web. Open Change it, then update its page.</p>}
        {h.url && soon && <div className="mt-3 flex flex-wrap gap-2"><a className={quiet} href={h.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" /> See its page</a><button className={quiet} onClick={() => act(async () => { try { await navigator.clipboard.writeText(h.url!); return 'Copied.'; } catch { window.prompt('Copy this:', h.url); } })}><Copy className="h-3.5 w-3.5" /> Copy the link</button></div>}</div>
      {msg && <p role="status" className="text-sm text-emerald-300">{msg}</p>}{error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {h.after ? <p className="text-sm text-slate-300">{h.after.booked} booked and {h.after.came} came. The guest list has been deleted, as you asked.</p> : <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-200"><p><b>{taken(all)}</b> of {h.places} places taken{waiting.length > 0 && <>, <b>{waiting.length}</b> waiting</>}</p>{came > 0 && <p><b>{came}</b> here</p>}{h.url && connected && soon && <button className={quiet} disabled={busy} onClick={() => act(async () => { await syncGuests(h.id); return 'Up to date.'; })}><RefreshCw className="h-3.5 w-3.5" /> Check for bookings</button>}</div>
        <div className="flex flex-wrap gap-2">
          {h.url && soon && !h.cancelled && connected && <button className={quiet} onClick={() => setAdding({ name: '', email: '', phone: '', note: '', n: 1 })}><Plus className="h-3.5 w-3.5" /> Add someone</button>}
          <button className={quiet} disabled={!canSend || !all.length} onClick={() => setWriting(h.cancelled ? 'cancelled' : 'booked')}><Mail className="h-3.5 w-3.5" /> Write to people</button>
          <button className={quiet} disabled={!coming.length} onClick={print}><Printer className="h-3.5 w-3.5" /> Print the list</button>
          {!h.cancelled && soon && h.url && <button className={`${quiet} text-rose-300`} disabled={busy || !connected} onClick={() => { if (window.confirm(`Cancel “${h.title}”? Its page will say so straight away, and this can’t be undone. Then write to everyone.`)) act(async () => { await cancelHappening(h.id); return all.length ? 'It’s cancelled, and its page says so. Now press Write to people, because nobody has been told yet.' : 'It’s cancelled, and its page says so.'; }); }}>Cancel the event</button>}
          <button className={`${quiet} text-rose-300`} disabled={busy} onClick={() => { if (window.confirm(`Delete “${h.title}” and its guest list? This can’t be undone.`)) act(() => deleteHappening(h.id)); }}>Delete</button></div>
        {!canSend && all.length > 0 && <p className="text-xs text-slate-400">To write to people from here, sign in with Google or Microsoft and allow email sending.</p>}
        {adding && <form className={`${card} grid gap-3 sm:grid-cols-2`} onSubmit={(e) => { e.preventDefault(); act(async () => { await addGuest(h.id, adding); setAdding(null); return `${adding.name} is on the list.`; }); }}><label className={label}>Name<input autoFocus className={input} maxLength={200} value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></label><label className={label}>Places<input type="number" min={1} max={MAX_EACH} className={input} value={adding.n} onChange={(e) => setAdding({ ...adding, n: Math.max(1, Math.min(MAX_EACH, Math.floor(Number(e.target.value)) || 1)) })} /></label><label className={label}>Email (optional)<input className={input} maxLength={200} value={adding.email} onChange={(e) => setAdding({ ...adding, email: e.target.value })} /></label><label className={label}>Phone (optional)<input className={input} maxLength={200} value={adding.phone} onChange={(e) => setAdding({ ...adding, phone: e.target.value })} /></label><label className={`${label} sm:col-span-2`}>Anything to know (optional)<input className={input} maxLength={1000} value={adding.note} onChange={(e) => setAdding({ ...adding, note: e.target.value })} /></label><div className="flex gap-2"><button className={go} disabled={busy || !adding.name.trim()}>Add them</button><button type="button" className={quiet} onClick={() => setAdding(null)}>Cancel</button></div></form>}
        {waiting.length > 0 && <div className="space-y-2"><h3 className="text-sm font-bold text-amber-200">Waiting, longest first</h3>{left > 0 && <p className="text-xs text-slate-300">{placesOf(left)} free. While anyone’s waiting, new people join the back of the list. You decide who’s next, then tell them.</p>}<ul className="space-y-2">{waiting.map((g) => row(g, <><button className={go} disabled={busy || !connected || g.n > left || h.cancelled} onClick={() => act(async () => { await givePlace(g); if (canSend && isEmail(g.email)) { setPlace(g.id); setWriting('place'); } else return `${g.name} has a place. Let them know, because Biscuit hasn’t.`; })}>Give them {g.n > 1 ? 'places' : 'the place'}</button>{off(g)}</>))}</ul></div>}
        <div className="space-y-2"><h3 className="text-sm font-bold text-slate-100">Coming</h3>{coming.length > 8 && <input aria-label="Find someone" placeholder="Find someone" className={input} value={find} onChange={(e) => setFind(e.target.value)} />}{!coming.length ? <p className="text-sm text-slate-400">Nobody yet.</p> : <ul className="space-y-2">{shown.map((g) => row(g, <><label className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-100"><input type="checkbox" aria-label={`${g.name} is here`} checked={!!g.came} onChange={(e) => void setCame(g.id, e.target.checked)} />Here</label>{soon && off(g)}</>))}</ul>}</div>
        {gone.length > 0 && <details className="text-sm text-slate-400"><summary className="cursor-pointer">Cancelled or taken off ({gone.length})</summary><ul className="mt-2 list-disc pl-5">{gone.map((g) => <li key={g.id}>{g.name}, {placesOf(g.n)}</li>)}</ul></details>}
      </>}
    </section>
  );
}

function Write({ h, kind: first, only, guests, onClose }: { h: Happening; kind: MailKind; only: Guest[] | null; guests: Guest[]; onClose: (msg?: string) => void }) {
  const [kind, setKind] = useState(first), [subject, setSubject] = useState(MAILS[first].subject), [text, setText] = useState(MAILS[first].text), [who, setWho] = useState<'in' | 'new' | 'wait' | 'all'>(h.cancelled ? 'all' : 'in'), [batch] = useState(newRecordId), [done, setDone] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const can = guests.filter((g) => g.state !== 'gone'), chosen = (only ?? can.filter((g) => (who === 'all' ? true : who === 'wait' ? g.state === 'wait' : g.state === 'in' && (who === 'in' || !Object.keys(g.mails ?? {}).length)))), to = chosen.filter((g) => isEmail(g.email)), none = chosen.length - to.length;
  const p = toPublic(h), eg = to[0], words = { name: eg?.name.split(/\s+/)[0] ?? 'Sam', event: h.title, when: sayWhen(p.start, p.end), where: h.where, places: placesOf(eg?.n ?? 1), business: h.business, link: '[their own link]' };
  const wrong = who !== 'wait' && who !== 'all' ? false : kind !== 'cancelled' && !only;
  return (
    <section aria-label="Write to people" className={`${card} max-w-3xl space-y-3`}>
      <h2 className="text-base font-bold text-white">{only ? `Tell ${only[0]?.name} they have a place` : 'Write to people'}</h2>
      {!only && <div className="grid gap-3 sm:grid-cols-2"><label className={label}>To<select className={input} value={who} onChange={(e) => setWho(e.target.value as typeof who)}><option value="in">Everyone who’s coming</option><option value="new">Coming, and not written to yet</option><option value="wait">People waiting</option><option value="all">Everyone, waiting or not</option></select></label><label className={label}>Start from<select className={input} value={kind} onChange={(e) => { const k = e.target.value as MailKind; setKind(k); setSubject(MAILS[k].subject); setText(MAILS[k].text); }}>{(Object.keys(MAILS) as MailKind[]).map((k) => <option key={k} value={k}>{MAILS[k].name}</option>)}</select></label></div>}
      <label className={label}>Subject<input className={input} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className={label}>Message<textarea rows={11} className={input} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <details open className="rounded-xl border border-slate-800 p-3 text-sm text-slate-200"><summary className="cursor-pointer text-xs text-slate-400">What {eg?.name ?? 'someone'} will get</summary><p className="mt-2 font-semibold">{fillMail(subject, words)}</p><p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{fillMail(text, words)}</p></details>
      {wrong && <p className="text-sm text-amber-200">Some of these people are only waiting. Check the message doesn’t say they have a place.</p>}
      {none > 0 && <p className="text-sm text-amber-200">{none} {none === 1 ? 'person has' : 'people have'} no email address, so you’ll need to ring them: {chosen.filter((g) => !isEmail(g.email)).map((g) => g.name).join(', ')}.</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2"><button className={go} disabled={busy || !to.length} onClick={async () => { setBusy(true); setError(''); try { const r = await writeToGuests(h.id, to.map((g) => g.id), subject, text, batch, setDone); if (r.failed.length) setError(`${r.sent} sent. ${r.stopped ? `Then it stopped: ${r.stopped} ` : ''}It didn’t go to ${r.failed.join(', ')}. Press Send again to try the rest. Nobody gets it twice.`); else onClose(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`); } catch (e) { setError(why(e)); } finally { setBusy(false); } }}>{busy ? `Sending, ${done} of ${to.length}` : `Send to ${to.length} ${to.length === 1 ? 'person' : 'people'}`}</button><button className={quiet} disabled={busy} onClick={() => onClose(only ? `${only[0]?.name} has a place, but hasn’t been told.` : undefined)}>{only ? 'Don’t send it' : 'Cancel'}</button><span className="text-xs text-slate-400">One email each, from your own mailbox.</span></div>
    </section>
  );
}
