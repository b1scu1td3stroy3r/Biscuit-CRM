'use client';

// Marketing → Social posts: write them, see how they fit each network, plan
// the month, then post by hand with the words and pictures ready to go.
// Rules in packages/storage/src/socialPosts.ts.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Plus, Share2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { ukDate } from '../packages/storage/src/invoicing';
import { allPosted, byWhen, check, firstWords, IDEAS, isOurs, MAX_PICS, monthDays, moveMonth, NetId, netOf, NETS, notReady, results, SocialPic, SocialPost, stageOf, Stage, textFor } from '../packages/storage/src/socialPosts';
import { addPic, deletePost, describePic, markPosted, newPost, removePic, savePost, setReady, undoPosted, useAgain as copyPost } from '../packages/storage/src/socialPostStore';
import { newsFromPost } from '../packages/storage/src/websiteStore';
import type { Visits } from '../packages/storage/src/visits';
import { bookingLink, Enquiry, loadVisits } from '../packages/storage/src/webFormStore';
import type { WebForm } from '../packages/storage/src/webForms';
import { loadRelaySettings } from '../packages/storage/src/relayClient';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-rose-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-rose-600 text-white hover:bg-rose-500`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const nowHere = () => { const d = new Date(); return `${d.toLocaleDateString('sv-SE')}T${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
const STAGE: Record<Stage, [string, string]> = { late: ['Should have gone out', 'text-rose-300'], today: ['Today', 'text-amber-300'], coming: ['Coming up', 'text-slate-200'], idea: ['No day yet', 'text-slate-300'], posted: ['Posted', 'text-emerald-300'] };
const when = (p: SocialPost) => (p.day ? `${ukDate(p.day)}${p.time ? `, ${p.time}` : ''}` : 'No day yet');

interface Data { posts: SocialPost[]; pics: SocialPic[]; forms: WebForm[]; enquiries: Enquiry[] }
function useSocial(): Data | null | 'error' {
  const [d, setD] = useState<Data | null | 'error'>(null);
  useEffect(() => { const s = liveQuery(async () => { const [posts, pics, forms, enquiries] = await Promise.all([db.socialPosts.toArray(), db.socialPics.toArray(), db.webForms.toArray(), db.enquiries.toArray()]); return { posts: posts.sort(byWhen), pics: pics.sort((a, b) => a.at - b.at), forms, enquiries }; }).subscribe({ next: setD, error: () => setD('error') }); return () => s.unsubscribe(); }, []);
  return d;
}

/** A phone's photo, small enough to keep. Drawing it again also leaves out where it was taken. */
async function readPic(file: File): Promise<string> {
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That picture couldn’t be opened. Try a JPEG or PNG.'); });
  const scale = Math.min(1, 2048 / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(pic.width * scale)); c.height = Math.max(1, Math.round(pic.height * scale));
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height); pic.close();
  for (const quality of [0.85, 0.7, 0.5]) { const data = c.toDataURL('image/jpeg', quality); if (data.length < 1_500_000 || quality === 0.5) return data; }
  throw new Error('That picture couldn’t be used.');
}
const asFile = (p: SocialPic, i: number) => new File([Uint8Array.from(atob(p.data.split(',')[1]), (c) => c.charCodeAt(0))], `picture-${i + 1}.jpg`, { type: 'image/jpeg' });

export default function SocialPosts({ by }: { by: string }) {
  const d = useSocial(), [view, setView] = useState<'list' | 'month'>('list'), [month, setMonth] = useState(() => nowHere().slice(0, 7)), [editing, setEditing] = useState<SocialPost | null>(null), [open, setOpen] = useState<string | null>(null), [visits, setVisits] = useState<Visits[] | null>(null), [old, setOld] = useState(false), [now, setNow] = useState(nowHere);
  useEffect(() => { if (loadRelaySettings()) loadVisits().then(setVisits).catch(() => {}); const t = setInterval(() => setNow(nowHere()), 30_000); return () => clearInterval(t); }, []);
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">Your posts couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading your posts…</p>;
  const shown = open ? d.posts.find((p) => p.id === open) : undefined;
  if (editing) return <Editor key={editing.id} start={editing} d={d} onClose={(id) => { setEditing(null); setOpen(id ?? null); }} />;
  if (shown) return <One p={shown} d={d} by={by} now={now} visits={visits} onBack={() => setOpen(null)} onEdit={() => setEditing(shown)} onOpen={setOpen} />;
  const groups = (['late', 'today', 'coming', 'idea', 'posted'] as Stage[]).map((s) => [s, d.posts.filter((p) => stageOf(p, now) === s)] as const);
  return (
    <section aria-label="Social posts" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl text-sm text-slate-300">Write and plan posts here, then put them up yourself. Biscuit CRM keeps the words and pictures ready, and reminds you.</p>
        <div className="flex gap-2"><button aria-pressed={view === 'list'} className={quiet} onClick={() => setView(view === 'list' ? 'month' : 'list')}>{view === 'list' ? 'Show the month' : 'Show the list'}</button><button className={main} onClick={() => setEditing(newPost(by))}><Plus className="h-3.5 w-3.5" /> New post</button></div>
      </div>
      {view === 'month' ? <Month month={month} setMonth={setMonth} posts={d.posts} now={now} onOpen={setOpen} onNew={(day) => setEditing(newPost(by, day))} /> : <>
        {!d.posts.length && <div className={`${card} space-y-2 text-sm`}><h2 className="font-bold">Not sure what to post?</h2><ul className="flex flex-wrap gap-2">{IDEAS.map((i) => <li key={i}><button className={`${quiet} text-left font-normal`} onClick={() => setEditing({ ...newPost(by), note: i })}>{i}</button></li>)}</ul></div>}
        {groups.map(([s, list]) => list.length > 0 && <div key={s} className="space-y-2"><h2 className={`text-sm font-bold ${STAGE[s][1]}`}>{STAGE[s][0]}</h2><ul className="space-y-2">{(s === 'posted' ? [...list].reverse().slice(0, old ? undefined : 5) : list).map((p) => <li key={p.id}><Row p={p} pic={d.pics.find((x) => x.postId === p.id)} visits={visits} enquiries={d.enquiries} onOpen={() => setOpen(p.id)} /></li>)}</ul>{s === 'posted' && list.length > 5 && <button className="text-xs text-slate-300 underline" onClick={() => setOld(!old)}>{old ? 'Show fewer' : `Show all ${list.length}`}</button>}</div>)}
      </>}
    </section>
  );
}

function Row({ p, pic, visits, enquiries, onOpen }: { p: SocialPost; pic?: SocialPic; visits: Visits[] | null; enquiries: Enquiry[]; onOpen: () => void }) {
  const r = Object.keys(p.posted).length ? results(p, visits ?? [], enquiries) : null;
  return (
    <button onClick={onOpen} className="flex w-full items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-left text-sm hover:border-rose-400">
      {pic && <img src={pic.data} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />}
      <span className="min-w-0 flex-1"><b className="line-clamp-2 break-words">{firstWords(p)}</b><span className="block text-xs text-slate-400">{when(p)}. {p.nets.length ? p.nets.map((n) => `${netOf(n).name}${p.posted[n] ? ' ✓' : ''}`).join(', ') : 'Nowhere chosen yet'}{r && (r.opened || r.enquiries) ? `. ${r.opened} opened its link, ${r.enquiries} got in touch` : ''}</span></span>
      {!allPosted(p) && <span className={`shrink-0 text-xs font-semibold ${p.ready ? 'text-emerald-300' : 'text-slate-400'}`}>{p.ready ? 'Ready' : 'Draft'}</span>}
    </button>
  );
}

function Month({ month, setMonth, posts, now, onOpen, onNew }: { month: string; setMonth: (m: string) => void; posts: SocialPost[]; now: string; onOpen: (id: string) => void; onNew: (day: string) => void }) {
  const days = monthDays(month), name = new Date(`${month}-01T12:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2"><button aria-label="The month before" className={quiet} onClick={() => setMonth(moveMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></button><h2 className="min-w-36 text-center font-bold" aria-live="polite">{name}</h2><button aria-label="The month after" className={quiet} onClick={() => setMonth(moveMonth(month, 1))}><ChevronRight className="h-4 w-4" /></button></div>
      <div className="overflow-x-auto"><div className="grid min-w-[44rem] grid-cols-7 gap-1 text-xs">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => <div key={x} className="px-1 text-slate-400">{x}</div>)}
        {days.map((day) => { const mine = posts.filter((p) => p.day === day); return <div key={day} className={`min-h-24 space-y-1 rounded-lg border p-1.5 ${day === now.slice(0, 10) ? 'border-rose-400' : 'border-slate-800'} ${day.startsWith(month) ? 'bg-slate-900/60' : 'opacity-50'}`}><div className="flex justify-between"><span>{Number(day.slice(8))}</span><button aria-label={`New post on ${ukDate(day)}`} className="rounded px-1 text-slate-400 hover:bg-slate-800" onClick={() => onNew(day)}><Plus className="h-3 w-3" /></button></div>{mine.map((p) => <button key={p.id} onClick={() => onOpen(p.id)} className={`line-clamp-2 w-full break-words rounded bg-slate-800 px-1.5 py-1 text-left ${STAGE[stageOf(p, now)][1]}`}>{p.time && <b>{p.time} </b>}{firstWords(p)}</button>)}</div>; })}
      </div></div>
    </div>
  );
}

function Editor({ start, d, onClose }: { start: SocialPost; d: Data; onClose: (id?: string) => void }) {
  const [p, setP] = useState(start), [error, setError] = useState(''), [busy, setBusy] = useState(false), [apart, setApart] = useState<NetId[]>(() => Object.keys(start.own) as NetId[]);
  const [fresh] = useState(() => !d.posts.some((x) => x.id === start.id)), pics = d.pics.filter((x) => x.postId === p.id), pages = d.forms.filter((f) => f.url);
  const set = (to: Partial<SocialPost>) => setP((x) => ({ ...x, ...to }));
  const act = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(why(e)); } finally { setBusy(false); } };
  const own = (n: NetId, on: boolean) => { setApart((a) => (on ? [...a, n] : a.filter((x) => x !== n))); setP((x) => { const { [n]: _g, ...rest } = x.own; return { ...x, own: on ? { ...rest, [n]: x.text } : rest }; }); };
  const cancel = () => { if (JSON.stringify(p) !== JSON.stringify(start) && !window.confirm('Leave without saving your changes?')) return; if (fresh) deletePost(p.id).catch(() => {}); onClose(fresh ? undefined : p.id); };
  return (
    <form aria-label="Social post" className="max-w-3xl space-y-4" onSubmit={(e) => { e.preventDefault(); act(async () => { const s = await savePost({ ...p, own: Object.fromEntries(Object.entries(p.own).filter(([n]) => p.nets.includes(n as NetId))) }); onClose(s.id); }); }}>
      {p.note && <p className="text-sm text-slate-300">Idea: {p.note}</p>}
      <fieldset className={card}><legend className="px-1 text-sm font-bold">Where it’s going</legend><div className="flex flex-wrap gap-2">{NETS.map((n) => <label key={n.id} className={`${quiet} cursor-pointer ${p.nets.includes(n.id) ? 'ring-2 ring-rose-400' : ''}`}><input type="checkbox" className="accent-rose-500" checked={p.nets.includes(n.id)} disabled={!!p.posted[n.id]} onChange={(e) => set({ nets: e.target.checked ? [...p.nets, n.id] : p.nets.filter((x) => x !== n.id) })} /> {n.name}{p.posted[n.id] && ' (posted)'}</label>)}</div></fieldset>
      <div className={`${card} space-y-3`}>
        <label className={label}>What it says<textarea rows={6} maxLength={5000} className={input} value={p.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <label className={label}>Link (optional)<input className={input} inputMode="url" placeholder="https://" value={p.link} onChange={(e) => set({ link: e.target.value })} /></label>
        {pages.length > 0 && <label className={label}>Or one of your own pages<select className={input} value="" onChange={(e) => e.target.value && set({ link: e.target.value })}><option value="">Choose…</option>{pages.flatMap((f) => [<option key={f.id} value={f.url}>{f.name}</option>, ...(f.booking ? [<option key={`${f.id}b`} value={bookingLink(f)}>{f.name}: book a meeting</option>] : [])])}</select></label>}
        {p.link && <p className="text-xs text-slate-400">{isOurs(p.link, d.forms) ? 'Biscuit CRM will count who opens this link and gets in touch from each network.' : 'Biscuit CRM can only follow links to its own forms and booking pages, so this one won’t have results.'}</p>}
      </div>
      <div className={`${card} space-y-3`}>
        <h2 className="text-sm font-bold">Pictures</h2>
        {pics.length > 0 && <ul className="grid gap-3 sm:grid-cols-2">{pics.map((x, i) => <li key={x.id} className="space-y-1.5"><div className="relative"><img src={x.data} alt={x.alt || `Picture ${i + 1}`} className="max-h-56 w-full rounded-lg bg-slate-950 object-contain" /><button type="button" aria-label={`Take out picture ${i + 1}`} className="absolute right-1.5 top-1.5 rounded-full bg-slate-950/80 p-1.5" onClick={() => act(() => removePic(x.id))}><X className="h-4 w-4" /></button></div><input aria-label={`What’s in picture ${i + 1}`} placeholder="What’s in it, for people who can’t see it" className={input} defaultValue={x.alt} onBlur={(e) => describePic(x.id, e.target.value)} /></li>)}</ul>}
        {pics.length < MAX_PICS && <label className={`${quiet} cursor-pointer`}><Plus className="h-3.5 w-3.5" /> Add pictures<input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; act(async () => { /* So a picture never outlives a post nobody saved. */ if (!d.posts.some((x) => x.id === p.id)) await savePost({ ...p, link: '' }); for (const f of files) await addPic(p.id, await readPic(f)); }); }} /></label>}
        <p className="text-xs text-slate-400">Ask before you post a picture of a customer, their home or a child. Biscuit CRM takes out where a photo was taken.</p>
      </div>
      {p.nets.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{p.nets.map((n) => { const net = netOf(n), c = check(p, n, pics, d.forms), mine = apart.includes(n); return <section key={n} aria-label={net.name} className={`${card} space-y-2`}><div className="flex items-baseline justify-between gap-2"><h3 className="text-sm font-bold">{net.name}</h3><span className={`text-xs ${c.used > net.limit ? 'text-rose-300' : 'text-slate-400'}`}>{c.used.toLocaleString(locale())} of {net.limit.toLocaleString(locale())}</span></div>
        {mine ? <textarea aria-label={`What it says on ${net.name}`} rows={5} maxLength={5000} className={input} value={p.own[n] ?? ''} onChange={(e) => set({ own: { ...p.own, [n]: e.target.value } })} /> : <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-slate-200">{textFor(p, n, d.forms) || 'Nothing yet.'}</p>}
        {c.stop.map((x) => <p key={x} className="text-xs text-rose-300">{x}</p>)}{c.note.map((x) => <p key={x} className="text-xs text-slate-400">{x}</p>)}
        {!p.posted[n] && <button type="button" className="text-xs text-slate-300 underline" onClick={() => own(n, !mine)}>{mine ? 'Use the same words as the rest' : 'Say it differently here'}</button>}</section>; })}</div>}
      <div className={`${card} grid gap-3 sm:grid-cols-2`}><label className={label}>Day<input type="date" className={input} value={p.day} onChange={(e) => set({ day: e.target.value, ...(e.target.value ? {} : { time: '' }) })} /></label><label className={label}>Time (optional)<input type="time" className={input} disabled={!p.day} value={p.time} onChange={(e) => set({ time: e.target.value })} /></label></div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={main}>Save</button><button type="button" className={quiet} onClick={cancel}>Cancel</button></div>
    </form>
  );
}

function One({ p, d, by, now, visits, onBack, onEdit, onOpen }: { p: SocialPost; d: Data; by: string; now: string; visits: Visits[] | null; onBack: () => void; onEdit: () => void; onOpen: (id: string) => void }) {
  const [said, setSaid] = useState(''), [error, setError] = useState(''), pics = d.pics.filter((x) => x.postId === p.id), stop = notReady(p, pics, d.forms), r = results(p, visits ?? [], d.enquiries), stage = stageOf(p, now);
  const act = async (f: () => Promise<unknown>) => { setError(''); try { await f(); } catch (e) { setError(why(e)); } };
  return (
    <section aria-label="Post" className="max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center gap-2"><button className={quiet} onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> All posts</button>{!allPosted(p) && <button className={quiet} onClick={onEdit}>Change it</button>}<button className={quiet} onClick={() => act(async () => onOpen((await copyPost(p.id, by)).id))}>Use it again</button><button className={quiet} onClick={() => act(async () => { setSaid(''); const yes = pics.length > 0 && window.confirm(`Take its ${pics.length === 1 ? 'picture' : `${pics.length} pictures`} too?\n\nPress OK only if nobody’s in ${pics.length === 1 ? 'it' : 'them'}, or they’ve agreed to it being on your website. Press Cancel to take just the words.`), r = await newsFromPost(p.id, yes); setSaid(`It’s a draft under Website → News.${yes && r.left ? ` ${r.left === 1 ? 'One picture was' : `${r.left} pictures were`} left out: say what’s in each first.` : ''}`); })}>Make it website news</button><button className={`${quiet} text-rose-300`} onClick={() => { if (window.confirm(Object.keys(p.posted).length ? 'Delete it from Biscuit CRM? It stays wherever it was posted.' : 'Delete this post?')) act(async () => { await deletePost(p.id); onBack(); }); }}>Delete</button></div>
      <p className="text-sm"><b className={STAGE[stage][1]}>{STAGE[stage][0]}</b> <span className="text-slate-400">{when(p)}</span></p>
      {!allPosted(p) && <div className={`${card} flex flex-wrap items-center justify-between gap-2 text-sm`}>{p.ready ? <><span className="text-emerald-300">Ready to go{p.readyBy && `, checked by ${p.readyBy}`}.</span><button className={quiet} onClick={() => act(() => setReady(p.id, false, by))}>Not ready after all</button></> : stop.length ? <ul className="space-y-1 text-amber-200">{stop.map((x) => <li key={x}>{x}</li>)}</ul> : <><span className="text-slate-300">Read it through. Is it right, and are you happy for everyone to see it?</span><button className={go} onClick={() => act(() => setReady(p.id, true, by))}><Check className="h-3.5 w-3.5" /> It’s ready</button></>}</div>}
      {said && <p role="status" className="text-sm text-emerald-300">{said}</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {pics.length > 0 && <div className="flex flex-wrap gap-2">{pics.map((x, i) => <a key={x.id} href={x.data} download={`picture-${i + 1}.jpg`} title="Save this picture"><img src={x.data} alt={x.alt || `Picture ${i + 1}`} className="h-32 rounded-lg" /></a>)}</div>}
      {p.nets.map((n) => <PostIt key={n} p={p} net={n} pics={pics} d={d} by={by} act={act} />)}
      {Object.keys(p.posted).length > 0 && isOurs(p.link, d.forms) && <p className="text-sm text-slate-300">{visits || !loadRelaySettings() ? `Its link has been opened ${r.opened} time${r.opened === 1 ? '' : 's'}, and ${r.enquiries} ${r.enquiries === 1 ? 'person has' : 'people have'} got in touch.` : 'Counting who opened its link…'}</p>}
    </section>
  );
}

function PostIt({ p, net: id, pics, d, by, act }: { p: SocialPost; net: NetId; pics: SocialPic[]; d: Data; by: string; act: (f: () => Promise<unknown>) => void }) {
  const net = netOf(id), had = p.posted[id], text = had?.text ?? textFor(p, id, d.forms), c = check(p, id, pics, d.forms), [copied, setCopied] = useState(''), [url, setUrl] = useState('');
  const files = useMemo(() => pics.slice(0, net.pics).map(asFile), [pics, net.pics]);
  const shares = typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare(files.length ? { files, text } : { text });
  const copy = async (what: string, words: string) => { try { await navigator.clipboard.writeText(words); setCopied(what); setTimeout(() => setCopied(''), 2500); } catch { window.prompt('Copy this:', words); } };
  // Sharing pictures drops the words on some networks, so they're on the clipboard as well.
  const share = () => act(async () => { /* Not waited for: a phone only shares straight after a press. */ navigator.clipboard?.writeText(text).catch(() => {}); try { await navigator.share(files.length ? { files, text } : { text }); } catch (e: any) { if (e?.name !== 'AbortError') throw new Error('Sharing didn’t work here. Copy the words instead.'); } });
  return (
    <section aria-label={net.name} className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-bold">{net.name}</h2>{had ? <span className="text-xs text-emerald-300">Posted {ukDate(had.at.slice(0, 10))} by {had.by}</span> : <span className="text-xs text-slate-400">{c.used.toLocaleString(locale())} of {net.limit.toLocaleString(locale())}</span>}</div>
      <p className="whitespace-pre-wrap break-words text-sm text-slate-200">{text}</p>
      {had ? <div className="flex flex-wrap gap-2">{had.url && <a className={quiet} href={had.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" /> See it</a>}<button className={quiet} onClick={() => act(() => undoPosted(p.id, id))}>It isn’t posted</button></div> : p.ready ? <>
        {c.note.map((x) => <p key={x} className="text-xs text-slate-400">{x}</p>)}
        <div className="flex flex-wrap gap-2">
          {shares && <button className={main} onClick={share}><Share2 className="h-3.5 w-3.5" /> Share to the app</button>}
          <button className={shares ? quiet : main} onClick={() => copy('words', text)}><Copy className="h-3.5 w-3.5" /> {copied === 'words' ? 'Copied' : 'Copy the words'}</button>
          {pics.slice(0, net.pics).map((x, i) => <React.Fragment key={x.id}><a className={quiet} href={x.data} download={`picture-${i + 1}.jpg`}><Download className="h-3.5 w-3.5" /> Picture {i + 1}</a>{x.alt && <button className={quiet} onClick={() => copy(x.id, x.alt)}>{copied === x.id ? 'Copied' : `Copy its description`}</button>}</React.Fragment>)}
          <a className={quiet} href={net.open(text)} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" /> Open {net.name}</a>
        </div>
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-800 pt-3"><label className={`${label} min-w-0 flex-1 basis-56`}>Its address, once it’s up (optional)<input className={input} inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></label><button className={go} onClick={() => act(() => markPosted(p.id, id, by, url))}><Check className="h-3.5 w-3.5" /> I’ve posted it</button></div>
      </> : <p className="text-xs text-slate-400">Once it’s marked ready, everything you need to post it shows here.</p>}
    </section>
  );
}
