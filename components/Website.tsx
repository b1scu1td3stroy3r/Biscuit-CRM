'use client';

// Marketing → Website: pages, how it looks, and the files to put online.
// Rules in packages/storage/src/website.ts.

import { ukTax } from '../packages/storage/src/homeCurrency';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowLeft, ArrowUp, Download, ImagePlus, Monitor, Plus, Smartphone, Trash2, Upload } from 'lucide-react';
import { locale, taxWord, TaxWord, here, inUK } from '../packages/storage/src/country';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { Block, blockProblems, BlockKind, BLOCKS, allNews, byOrder, canPublish, changesSince, checkSite, Details, eventsNow, detailProblems, fileName, gapsIn, isHome, isLink, isNews, jobsNow, Kind, KINDS, Last, Legal, longDay, newBlock, pathOf, Problem, Site, slugOf, target, WebPage, WebPic, World } from '../packages/storage/src/website';
import { connectWebsite, forgetWebsiteLink, loadWebsiteLink, lookAtWebsite, SiteState, updateWebsite, WebsiteError } from '../packages/storage/src/websitePublish';
import { preview, safePic } from '../packages/storage/src/websitePages';
import { addPic, deletePage, detailsFromInvoices, download, fillIn, movePage, newPage, postFromNews, prepare, readAll, savePage, saveSite, startSite, tidyPics } from '../packages/storage/src/websiteStore';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-rose-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const main = `${btn} bg-rose-600 text-white hover:bg-rose-500`;
const go = `${btn} bg-emerald-500 text-slate-950`;
const icon = 'p-2 text-slate-400 hover:text-slate-100 disabled:opacity-30';
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const LEGAL: Record<Legal, string> = { company: 'A limited company', sole: 'A sole trader', partners: 'A partnership', other: 'Something else, such as a club or charity' };
type Me = Pick<EmployeeProfile, 'id' | 'name' | 'department'>;
type All = Awaited<ReturnType<typeof readAll>>;

function useSite(): All | null | 'error' {
  const [d, setD] = useState<All | null | 'error'>(null);
  useEffect(() => { const s = liveQuery(readAll).subscribe({ next: setD, error: () => setD('error') }); return () => s.unsubscribe(); }, []);
  return d;
}

/** Small enough to keep and quick to load. Drawing it again also leaves out where it was taken. */
async function shrink(file: File, logo: boolean): Promise<string> {
  const pic = await createImageBitmap(file).catch(() => { throw new Error('That picture couldn’t be opened. Try a JPEG or PNG.'); });
  const most = logo ? 500 : 1600, scale = Math.min(1, most / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(pic.width * scale)); c.height = Math.max(1, Math.round(pic.height * scale));
  const g = c.getContext('2d')!;
  if (!logo) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(pic, 0, 0, c.width, c.height); pic.close();
  if (logo) return c.toDataURL('image/png');
  for (const q of [0.8, 0.65, 0.5]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 500_000 || q === 0.5) return d; }
  return '';
}

export default function Website({ me }: { me: Me }) {
  const d = useSite(), [view, setView] = useState<'pages' | 'news' | 'look' | 'details' | 'out'>('pages'), [editing, setEditing] = useState<WebPage | null>(null), [msg, setMsg] = useState('');
  if (d === 'error') return <p role="alert" className="text-sm text-rose-300">Your website couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading your website…</p>;
  if (!d.site) return <Start />;
  const site = d.site;
  if (editing && isLink(editing)) return <LinkEditor key={editing.id} start={editing} d={d} onClose={(m) => { setEditing(null); setMsg(m ?? ''); }} />;
  if (editing) return <PageEditor key={editing.id} start={editing} d={d} site={site} onClose={(m) => { setEditing(null); setMsg(m ?? ''); }} />;
  return (
    <section aria-label="Website" className="space-y-4">
      <div role="tablist" aria-label="Website" className="flex flex-wrap gap-1">{([['pages', 'Pages'], ['news', 'News'], ['look', 'How it looks'], ['details', 'Business details'], ['out', 'Check and publish']] as const).map(([v, t]) => <button key={v} role="tab" aria-selected={view === v} className={view === v ? `${btn} bg-slate-200 text-slate-950` : quiet} onClick={() => { setView(v); setMsg(''); }}>{t}</button>)}</div>
      {msg && <p role="status" className="text-sm text-emerald-300">{msg}</p>}
      {view === 'pages' && <Pages d={d} site={site} onEdit={(p) => { setMsg(''); setEditing(p); }} />}
      {view === 'news' && <News d={d} me={me} onEdit={(p) => { setMsg(''); setEditing(p); }} onSaid={setMsg} />}
      {view === 'look' && <Look site={site} d={d} me={me} />}
      {view === 'details' && <DetailsForm site={site} me={me} />}
      {view === 'out' && <Out d={d} me={me} onEdit={setEditing} onDetails={() => setView('details')} />}
    </section>
  );
}

function Start() {
  const [kind, setKind] = useState<Kind>('trade'), [legal, setLegal] = useState<Legal | ''>(''), [error, setError] = useState('');
  return (
    <section aria-label="Website" className={`${card} max-w-xl space-y-4`}>
      <h2 className="text-base font-bold text-white">Make a website</h2>
      <p className="text-sm text-slate-300">You get a draft with a home page and four more, and Biscuit CRM asks for the parts only you know. When you’re happy, you put it on your own hosting. It’s yours, and it’s free apart from your own web address.</p>
      <label className={label}>What kind of business is it?<select className={input} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{Object.entries(KINDS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <label className={label}>What is it legally? The law asks different businesses to show different things.<select className={input} value={legal} onChange={(e) => setLegal(e.target.value as Legal)}><option value="">Choose one</option>{Object.entries(LEGAL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <button className={main} disabled={!legal} onClick={() => startSite(kind, legal as Legal).catch((e) => setError(why(e)))}>Start my website</button>
    </section>
  );
}

function Pages({ d, site, onEdit }: { d: All; site: Site; onEdit: (p: WebPage) => void }) {
  const pages = d.pages.filter((p) => !isNews(p)).sort(byOrder), gaps = gapsIn(pages), [say, setSay] = useState<Record<string, string>>({}), [error, setError] = useState(''), [at, setAt] = useState('');
  const seen = pages.filter((p) => !isLink(p)), shown = seen.find((p) => p.id === at) ?? seen[0], run = (f: () => Promise<unknown>) => { setError(''); f().catch((e) => setError(why(e))); };
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,26rem)_1fr]">
      <div className="space-y-4">
        <ul className="space-y-2">{pages.map((p, i) => <li key={p.id} className={`${card} flex items-center gap-1 py-2 pl-4 pr-2`}>
          <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(p)}><span className="block truncate text-sm font-semibold text-slate-100">{p.title}</span><span className="text-xs text-slate-400">{isLink(p) ? 'A link in the menu' : `/${p.slug}`}{isLink(p) && !target(p.to ?? '', d.pages, d.world) ? <span className="text-amber-300"> · doesn’t work now</span> : ''}{isLink(p) ? '' : p.draft ? ' · draft' : p.menu ? '' : ' · not in the menu'}{gapsIn([p]).length ? <span className="text-amber-300"> · to fill in</span> : ''}</span></button>
          {!isHome(p) && <><button className={icon} aria-label={`Move ${p.title} up`} disabled={i <= 1} onClick={() => run(() => movePage(p.id, -1))}><ArrowUp className="h-4 w-4" /></button><button className={icon} aria-label={`Move ${p.title} down`} disabled={i === pages.length - 1} onClick={() => run(() => movePage(p.id, 1))}><ArrowDown className="h-4 w-4" /></button><button className={icon} aria-label={`Delete ${p.title}`} onClick={() => { if (window.confirm(`Delete the page “${p.title}”? This can’t be undone.`)) run(() => deletePage(p.id)); }}><Trash2 className="h-4 w-4" /></button></>}
        </li>)}</ul>
        <div className="flex flex-wrap gap-2"><button className={main} onClick={() => run(async () => onEdit(await newPage()))}><Plus className="h-4 w-4" /> New page</button><button className={quiet} onClick={() => run(async () => onEdit(await newPage('link')))}><Plus className="h-4 w-4" /> Add a link to the menu</button></div>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        {gaps.length > 0 && <form aria-label="For you to fill in" className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4" onSubmit={(e) => { e.preventDefault(); run(async () => { await fillIn(say); setSay({}); }); }}>
          <h3 className="text-sm font-bold text-amber-200">{gaps.length} {gaps.length === 1 ? 'thing' : 'things'} to fill in</h3>
          {gaps.map((g) => <label key={g} className={label}>{g[0].toUpperCase() + g.slice(1)}<textarea rows={1} className={input} maxLength={1500} value={say[g] ?? ''} onChange={(e) => setSay({ ...say, [g]: e.target.value })} /></label>)}
          <button className={go} disabled={!gaps.some((g) => say[g]?.trim())}>Put these in</button><p className="text-xs text-slate-400">If one doesn’t apply, open the page and take that line out.</p>
        </form>}
      </div>
      {shown && <Preview site={site} pages={d.pages} page={shown} pics={d.pics} world={d.world} choose={{ pages: seen, onChange: setAt }} />}
    </div>
  );
}

function Preview({ site, pages, page, pics, world, choose }: { world: World; site: Site; pages: WebPage[]; page: WebPage; pics: WebPic[]; choose?: { pages: WebPage[]; onChange: (id: string) => void } }) {
  const [phone, setPhone] = useState(() => window.innerWidth < 700), now = useMemo(() => preview(site, pages, page, pics, world), [site, pages, page, pics, world]), [html, setHtml] = useState(now), box = useRef<HTMLDivElement>(null), [w, setW] = useState(0);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(el.clientWidth)); o.observe(el); return () => o.disconnect(); }, []);
  // Changed again while it's still loading, a frame can keep the old page. So it waits for a pause.
  useEffect(() => { const t = setTimeout(() => setHtml(now), 200); return () => clearTimeout(t); }, [now]);
  // A computer's width, made to fit.
  const full = phone ? 390 : 1200, scale = w ? Math.min(1, w / full) : 1;
  return (
    <div className="min-w-0 space-y-2 xl:sticky xl:top-4">
      <div className="flex flex-wrap items-center gap-2">{choose && <select aria-label="Page to look at" className={`${input} w-auto`} value={page.id} onChange={(e) => choose.onChange(e.target.value)}>{choose.pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select>}
        <button className={quiet} aria-pressed={!phone} onClick={() => setPhone(false)}><Monitor className="h-4 w-4" /> Computer</button><button className={quiet} aria-pressed={phone} onClick={() => setPhone(true)}><Smartphone className="h-4 w-4" /> Phone</button><span className="text-xs text-slate-400">Links don’t work in here.</span></div>
      <div ref={box} className="overflow-hidden rounded-xl border border-slate-700 bg-white" style={{ height: 680 }}><iframe title="How it will look" sandbox="" srcDoc={html} style={{ width: full, height: 680 / scale, transform: `scale(${scale})`, transformOrigin: 'top left', border: 0, marginInline: phone && w > full ? (w - full) / 2 : 0 }} /></div>
    </div>
  );
}

function AddPic({ text, logo, onAdd }: { text: string; logo?: boolean; onAdd: (id: string) => void }) {
  const [p, setP] = useState<{ data: string; alt: string; ok: boolean } | null>(null), [error, setError] = useState('');
  return (
    <div className="space-y-2">
      {p ? <div className="space-y-2 rounded-xl border border-slate-700 p-3"><img src={p.data} alt="" className="max-h-40 rounded-lg bg-white" />
        <label className={label}>What’s in it? People who can’t see it hear this.<input autoFocus className={input} maxLength={300} value={p.alt} onChange={(e) => setP({ ...p, alt: e.target.value })} /></label>
        <label className="flex items-start gap-2 text-xs text-slate-200"><input type="checkbox" className="mt-0.5" checked={p.ok} onChange={(e) => setP({ ...p, ok: e.target.checked })} />It’s ours to use, and nobody’s in it, or they’ve agreed to it being on the web.</label>
        <div className="flex gap-2"><button type="button" className={go} disabled={!p.alt.trim() || !p.ok} onClick={async () => { setError(''); try { onAdd(await addPic(p.data, p.alt, p.ok)); setP(null); } catch (e) { setError(why(e)); } }}>Use it</button><button type="button" className={quiet} onClick={() => setP(null)}>Cancel</button></div></div>
        : <label className={`${quiet} cursor-pointer`}><ImagePlus className="h-4 w-4" /> {text}<input type="file" accept="image/*" className="sr-only" aria-label={text} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setError(''); try { setP({ data: await shrink(f, !!logo), alt: '', ok: false }); } catch (x) { setError(why(x)); } }} /></label>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </div>
  );
}
const Thumb = ({ pic, onRemove }: { pic?: WebPic; onRemove: () => void }) => <span className="relative inline-block">{pic && safePic(pic.data) ? <img src={pic.data} alt={pic.alt} className="h-24 rounded-lg bg-white" /> : <span className="grid h-24 w-32 place-items-center rounded-lg border border-slate-700 p-2 text-center text-xs text-slate-400">Not on this computer yet</span>}<button type="button" aria-label={`Take out the picture${pic ? `: ${pic.alt}` : ''}`} className="absolute right-1 top-1 rounded-md bg-slate-950/80 p-1.5 text-slate-100" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></button></span>;

function PageEditor({ start, d, site, onClose }: { start: WebPage; d: All; site: Site; onClose: (msg?: string) => void }) {
  const [p, setP] = useState(start), [error, setError] = useState(''), [open, setOpen] = useState<string | null>(null), home = !!start.updatedAt && isHome(start), news = isNews(start), dirty = JSON.stringify(p) !== JSON.stringify(start);
  const set = (x: Partial<WebPage>) => setP({ ...p, ...x }), put = (blocks: Block[]) => set({ blocks }), change = (b: Block) => put(p.blocks.map((x) => (x.id === b.id ? b : x)));
  const shift = (i: number, by: number) => { const to = [...p.blocks]; [to[i], to[i + by]] = [to[i + by], to[i]]; put(to); };
  const pages = useMemo(() => [...d.pages.filter((x) => x.id !== p.id), { ...p, title: p.title || 'New page', slug: home ? '' : p.slug || slugOf(p.title) || 'new' }], [d.pages, p, home]);
  const save = async (draft: boolean) => { setError(''); try { await savePage({ ...p, draft }); await tidyPics(); onClose(draft ? 'Saved as a draft. It won’t be in the website until you say it’s ready.' : news && p.day! > d.world.today ? `Saved. It goes in when you publish the website on or after ${longDay(p.day!)}.` : 'Saved. It goes out the next time you publish the website.'); } catch (e) { setError(why(e)); } };
  const vat = !!site.details.vat.trim();
  return (
    <section aria-label={start.title || (news ? 'New piece of news' : 'New page')} className="space-y-4">
      <button className={quiet} onClick={() => { if (!dirty || window.confirm('Leave without saving what you’ve changed?')) onClose(); }}><ArrowLeft className="h-4 w-4" /> {news ? 'Back to the news' : 'Back to the pages'}</button>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,32rem)_1fr]">
        <div className="min-w-0 space-y-4">
          <div className={`${card} space-y-3`}>
            <label className={label}>{news ? 'Title' : 'Name in the menu'}<input className={input} maxLength={news ? 120 : 60} value={p.title} onChange={(e) => set({ title: e.target.value })} /></label>
            {news && <label className={label}>Date<input type="date" className={`${input} w-auto`} value={p.day ?? ''} onChange={(e) => set({ day: e.target.value })} /><span className="block text-slate-400">It isn’t in the website before this day.</span></label>}
            {!home && <label className={label}>Address<span className="flex items-center gap-1 text-sm text-slate-400">/{news && 'news/'}<input className={input} maxLength={60} placeholder={slugOf(p.title)} value={p.slug} onChange={(e) => set({ slug: e.target.value })} onBlur={(e) => set({ slug: slugOf(e.target.value) })} /></span></label>}
            {!news && <label className={label}>Heading at the top<input className={input} maxLength={120} placeholder={p.title} value={p.heading} onChange={(e) => set({ heading: e.target.value })} /></label>}
            <label className={label}>{news ? 'What it’s about, in a line or two' : 'A line or two under it'}<textarea rows={2} className={input} maxLength={400} value={p.intro} onChange={(e) => set({ intro: e.target.value })} /></label>
            {p.hero ? <Thumb pic={d.pics.find((x) => x.id === p.hero)} onRemove={() => set({ hero: undefined })} /> : <AddPic text="Picture for the top" onAdd={(hero) => setP((now) => ({ ...now, hero }))} />}
            <label className={label}>One line about it for search engines<input className={input} maxLength={160} value={p.about} onChange={(e) => set({ about: e.target.value })} /></label>
            {!home && !news && <label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" checked={p.menu} onChange={(e) => set({ menu: e.target.checked })} />Show it in the menu</label>}
          </div>
          {p.blocks.map((b, i) => { const name = ('title' in b && b.title) || (b.kind === 'button' && b.text) || BLOCKS[b.kind], bad = blockProblems(b, pages, vat, d.world); return <div key={b.id} className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/60">
            <div className="flex items-center p-2"><button type="button" aria-expanded={open === b.id} className="min-w-0 flex-1 truncate px-2 py-1 text-left text-sm font-semibold text-slate-100" onClick={() => setOpen(open === b.id ? null : b.id)}>{name}{name !== BLOCKS[b.kind] && <span className="font-normal text-slate-400"> · {BLOCKS[b.kind]}</span>}</button>
              <button type="button" className={icon} disabled={!i} aria-label={`Move ${name} up`} onClick={() => shift(i, -1)}><ArrowUp className="h-4 w-4" /></button><button type="button" className={icon} disabled={i === p.blocks.length - 1} aria-label={`Move ${name} down`} onClick={() => shift(i, 1)}><ArrowDown className="h-4 w-4" /></button><button type="button" className={icon} aria-label={`Take out ${name}`} onClick={() => put(p.blocks.filter((x) => x.id !== b.id))}><Trash2 className="h-4 w-4" /></button></div>
            {open === b.id && <div className="space-y-3 border-t border-slate-800 p-4"><BlockEditor b={b} onChange={change} addPicTo={(id) => setP((now) => ({ ...now, blocks: now.blocks.map((x) => (x.id === b.id && x.kind === 'pics' ? { ...x, pics: [...x.pics, id] } : x)) }))} pages={pages.filter((x) => x.id !== p.id)} pics={d.pics} vat={vat} world={d.world} />{bad.map((x) => <p key={x} className="text-xs text-amber-200">{x}</p>)}</div>}
          </div>; })}
          <div className="space-y-2"><p className="text-xs font-semibold text-slate-300">Add to the page</p><div className="flex flex-wrap gap-2">{(Object.keys(BLOCKS) as BlockKind[]).filter((k) => !news || (k !== 'news' && k !== 'jobs' && k !== 'events')).map((k) => <button key={k} type="button" className={quiet} onClick={() => { const b = newBlock(k, newRecordId()); put([...p.blocks, b]); setOpen(b.id); }}><Plus className="h-3.5 w-3.5" /> {BLOCKS[k]}</button>)}</div></div>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex flex-wrap gap-2"><button className={go} onClick={() => save(false)}>{p.draft ? 'It’s ready' : 'Save'}</button>{!home && <button className={quiet} onClick={() => save(true)}>{p.draft ? 'Save as a draft' : 'Make it a draft'}</button>}</div>
        </div>
        <Preview site={site} pages={pages} page={pages[pages.length - 1]} pics={d.pics} world={d.world} />
      </div>
    </section>
  );
}

function Items<T>({ items, blank, name, onChange, children }: { items: T[]; blank: T; name: string; onChange: (to: T[]) => void; children: (item: T, set: (x: Partial<T>) => void, n: number) => React.ReactNode }) {
  return <>{items.map((it, i) => <div key={i} className="flex items-start gap-1 rounded-xl border border-slate-800 p-3"><div className="min-w-0 flex-1 space-y-2">{children(it, (x) => onChange(items.map((y, k) => (k === i ? { ...y, ...x } : y))), i + 1)}</div><button type="button" className={icon} aria-label={`Take out ${name} ${i + 1}`} onClick={() => onChange(items.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></button></div>)}<button type="button" className={quiet} onClick={() => onChange([...items, blank])}><Plus className="h-3.5 w-3.5" /> Add a {name}</button></>;
}
function BlockEditor({ b, onChange, addPicTo, pages, pics, vat, world }: { world: World; b: Block; onChange: (b: Block) => void; addPicTo: (id: string) => void; pages: WebPage[]; pics: WebPic[]; vat: boolean }) {
  const title = 'title' in b && <label className={label}>Heading<input className={input} maxLength={120} value={b.title} onChange={(e) => onChange({ ...b, title: e.target.value })} /></label>;
  switch (b.kind) {
    case 'words': return <label className={label}>Words<textarea rows={10} className={input} value={b.text} onChange={(e) => onChange({ ...b, text: e.target.value })} /><span className="block text-slate-400">Leave a blank line between paragraphs. ## starts a heading, - a bullet, 1. a step, and ** goes either side of bold words.</span></label>;
    case 'pics': return <><div className="flex flex-wrap gap-2">{b.pics.map((id, i) => <Thumb key={`${id}${i}`} pic={pics.find((x) => x.id === id)} onRemove={() => onChange({ ...b, pics: b.pics.filter((_, k) => k !== i) })} />)}</div><AddPic text="Add a picture" onAdd={addPicTo} /></>;
    case 'services': return <>{title}<Items items={b.items} blank={{ name: '', text: '', price: '' }} name="service" onChange={(items) => onChange({ ...b, items })}>{(it, set, n) => <><input aria-label={`Service ${n}`} placeholder="Name" className={input} maxLength={100} value={it.name} onChange={(e) => set({ name: e.target.value })} /><textarea aria-label={`About service ${n}`} placeholder="A line about it" rows={2} className={input} maxLength={400} value={it.text} onChange={(e) => set({ text: e.target.value })} /><input aria-label={`Price of service ${n}`} placeholder="Price, if you want to show one" className={input} maxLength={60} value={it.price} onChange={(e) => set({ price: e.target.value })} /></>}</Items>
      {vat && <label className={label}>Are these prices with {taxWord()}?<select className={input} value={b.vat} onChange={(e) => onChange({ ...b, vat: e.target.value as '' | 'inc' | 'plus' })}><option value="">Choose, if you’ve given prices</option><option value="inc">They include {taxWord()}</option><option value="plus">{TaxWord()} is added</option></select><span className="block text-slate-400">If you sell to the public, prices should include it.</span></label>}</>;
    case 'hours': return <>{title}<Items items={b.items} blank={{ day: '', hours: '' }} name="line" onChange={(items) => onChange({ ...b, items })}>{(it, set, n) => <div className="grid grid-cols-2 gap-2"><input aria-label={`Day ${n}`} placeholder="Monday to Friday" className={input} maxLength={60} value={it.day} onChange={(e) => set({ day: e.target.value })} /><input aria-label={`Hours ${n}`} placeholder="9 am to 5 pm" className={input} maxLength={80} value={it.hours} onChange={(e) => set({ hours: e.target.value })} /></div>}</Items></>;
    case 'questions': return <>{title}<Items items={b.items} blank={{ q: '', a: '' }} name="question" onChange={(items) => onChange({ ...b, items })}>{(it, set, n) => <><input aria-label={`Question ${n}`} placeholder="Question" className={input} maxLength={200} value={it.q} onChange={(e) => set({ q: e.target.value })} /><textarea aria-label={`Answer ${n}`} placeholder="Answer" rows={3} className={input} maxLength={2000} value={it.a} onChange={(e) => set({ a: e.target.value })} /></>}</Items></>;
    case 'quotes': return <>{title}<p className="text-xs text-slate-400">Only real ones, in their own words. Made-up reviews are against the law.</p><Items items={b.items} blank={{ text: '', who: '', agreed: false }} name="quote" onChange={(items) => onChange({ ...b, items })}>{(it, set, n) => <><textarea aria-label={`Quote ${n}`} placeholder="What they said" rows={3} className={input} maxLength={600} value={it.text} onChange={(e) => set({ text: e.target.value, agreed: false })} /><input aria-label={`Who said quote ${n}`} placeholder="Their name, as they want it" className={input} maxLength={100} value={it.who} onChange={(e) => set({ who: e.target.value, agreed: false })} /><label className="flex items-start gap-2 text-xs text-slate-200"><input type="checkbox" className="mt-0.5" checked={it.agreed} onChange={(e) => set({ agreed: e.target.checked })} />They agreed to these words and this name being on the website</label></>}</Items></>;
    case 'button': return <><label className={label}>What it says<input className={input} maxLength={60} value={b.text} onChange={(e) => onChange({ ...b, text: e.target.value })} /></label><Where to={b.to} onChange={(to) => onChange({ ...b, to })} pages={pages} world={world} /></>;
    case 'news': return <>{title}<label className={label}>How much<select className={input} value={b.most} onChange={(e) => onChange({ ...b, most: Number(e.target.value) })}><option value={3}>The newest 3</option><option value={6}>The newest 6</option><option value={0}>All of it</option></select><span className="block text-slate-400">It fills itself in from the News tab.</span></label></>;
    case 'events': return <>{title}<p className="text-xs text-slate-300">{eventsNow(world).length ? `It lists the events people can book now: ${eventsNow(world).map((x) => x.title).join(', ')}.` : 'You have no events on the web now, so it says so. Put one up under Marketing → Events.'} It’s up to date each time you publish the website, and not in between.</p></>;
    case 'jobs': return <>{title}<p className="text-xs text-slate-300">{jobsNow(world).length ? `It lists the jobs you have on the web now: ${jobsNow(world).map((j) => j.title).join(', ')}.` : 'You have no jobs on the web now, so it says so. Put one up under Employee Hub → Hiring, starters & compliance.'} It’s up to date each time you publish the website, and not in between.</p></>;
    case 'place': return <>{title}<label className={label}>Address<textarea rows={4} className={input} maxLength={400} value={b.address} onChange={(e) => onChange({ ...b, address: e.target.value })} /><span className="block text-slate-400">It’s followed by a link to a map. Nothing is loaded from the map’s owner until someone presses it.</span></label></>;
  }
}

/** Somewhere to go: a page of the website, one of their pages in Biscuit, or anywhere else. */
function Where({ to, onChange, pages, world }: { to: string; onChange: (to: string) => void; pages: WebPage[]; world: World }) {
  const inside = /^(page|form|book|job|event|help):/.test(to), go = pages.filter((p) => !isLink(p) && !p.draft), works = inside && !!target(to, pages, world);
  const ours = [...world.forms.flatMap((f) => [[`form:${f.id}`, `Form: ${f.name}`], ...(f.booking ? [[`book:${f.id}`, `Booking: ${f.name}`]] : [])]), ...(world.help ? [['help:', 'Help articles']] : []), ...eventsNow(world).map((x) => [`event:${x.id}`, `Event: ${x.title}`]), ...jobsNow(world).map((j) => [`job:${j.id}`, `Job: ${j.title}`])];
  return <><label className={label}>Where it goes<select className={input} value={!inside ? 'other' : works ? to : 'gone'} onChange={(e) => onChange(e.target.value === 'other' ? '' : e.target.value)}>{inside && !works && <option value="gone" disabled>Something that isn’t there now</option>}<option value="other">Somewhere else</option><optgroup label="Your website">{go.filter((p) => !isNews(p)).map((p) => <option key={p.id} value={`page:${p.id}`}>{p.title}</option>)}{allNews(go).slice(0, 20).map((p) => <option key={p.id} value={`page:${p.id}`}>News: {p.title}</option>)}</optgroup>{ours.length > 0 && <optgroup label="Your pages from Biscuit CRM">{ours.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup>}</select>{!ours.length && <span className="block text-slate-400">Forms, booking, events, help and jobs show here once they’re on the web.</span>}</label>{!inside && <label className={label}>A web address, phone number or email<input className={input} maxLength={500} value={to} onChange={(e) => onChange(e.target.value)} /></label>}</>;
}
function LinkEditor({ start, d, onClose }: { start: WebPage; d: All; onClose: (msg?: string) => void }) {
  const [p, setP] = useState(start), [error, setError] = useState(''), ok = !!target(p.to ?? '', d.pages, d.world);
  return (
    <section aria-label="A link in the menu" className={`${card} max-w-xl space-y-4`}>
      <h2 className="text-base font-bold text-white">A link in the menu</h2>
      <label className={label}>What it’s called<input autoFocus className={input} maxLength={60} placeholder="Book online" value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} /></label>
      <Where to={p.to ?? ''} onChange={(to) => setP({ ...p, to })} pages={d.pages} world={d.world} />
      {p.to && !ok && <p className="text-xs text-amber-200">That doesn’t work yet. A web address has to start with https://.</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={go} disabled={!ok || !p.title.trim()} onClick={async () => { setError(''); try { await savePage(p); onClose('Saved. It goes out the next time you publish the website.'); } catch (e) { setError(why(e)); } }}>Save</button><button className={quiet} onClick={() => onClose()}>Cancel</button></div>
    </section>
  );
}
function News({ d, me, onEdit, onSaid }: { d: All; me: Me; onEdit: (p: WebPage) => void; onSaid: (m: string) => void }) {
  const [error, setError] = useState(''), news = allNews(d.pages), run = (f: () => Promise<unknown>) => { setError(''); onSaid(''); f().catch((e) => setError(why(e))); };
  const state = (p: WebPage) => (p.draft ? 'draft' : p.day! > d.world.today ? 'waiting for its day' : (d.last?.web?.files ?? d.last?.files)?.[`${pathOf(p)}index.html`] ? 'published' : 'ready to publish');
  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-slate-300">Finished jobs, new people, changes to your hours. Each has a page of its own, and goes out when you next publish the website.</p>
      <button className={main} onClick={() => run(async () => onEdit(await newPage('news')))}><Plus className="h-4 w-4" /> Write some news</button>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {!news.length ? <p className="text-sm text-slate-400">Nothing yet. The first one adds a News page to your menu.</p> : <ul className="space-y-2">{news.map((p) => <li key={p.id} className={`${card} flex flex-wrap items-center gap-1 py-2 pl-4 pr-2`}>
        <button className="min-w-0 flex-1 basis-48 text-left" onClick={() => onEdit(p)}><span className="block truncate text-sm font-semibold text-slate-100">{p.title}</span><span className="text-xs text-slate-400">{longDay(p.day!)} · {state(p)}</span></button>
        <button className={quiet} aria-label={`Make a social post from ${p.title}`} onClick={() => run(async () => { await postFromNews(p.id, me.name); onSaid('It’s under Social posts, as an idea with no day yet.'); })}>Make a social post</button>
        <button className={icon} aria-label={`Delete ${p.title}`} onClick={() => { if (window.confirm(`Delete “${p.title}”? This can’t be undone.`)) run(() => deletePage(p.id)); }}><Trash2 className="h-4 w-4" /></button></li>)}</ul>}
    </div>
  );
}

function useSave(me: Me, done: (s: Site) => void) { const [error, setError] = useState(''); return { error, save: async (s: Site) => { setError(''); try { done(await saveSite(s, me)); } catch (e) { setError(why(e)); } } }; }
function Look({ site, d, me }: { site: Site; d: All; me: Me }) {
  const [s, setS] = useState(site), [ok, setOk] = useState(false), { error, save } = useSave(me, (x) => { setS(x); setOk(true); }), home = d.pages.find(isHome), set = (x: Partial<Site>) => { setOk(false); setS({ ...s, ...x }); };
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,26rem)_1fr]">
      <div className={`${card} space-y-4`}>
        <label className={label}>Name at the top<input className={input} maxLength={80} value={s.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className={label}>A few words after it in search results (optional)<input className={input} maxLength={80} placeholder="Plumbing in Leeds" value={s.tagline} onChange={(e) => set({ tagline: e.target.value })} /></label>
        <div className="space-y-1"><p className="text-xs text-slate-300">Logo (optional)</p>{s.logo ? <Thumb pic={d.pics.find((x) => x.id === s.logo)} onRemove={() => set({ logo: undefined })} /> : <AddPic logo text="Add a logo" onAdd={(logo) => setS((now) => ({ ...now, logo }))} />}</div>
        <fieldset className="space-y-2"><legend className="mb-1 text-xs text-slate-300">Style</legend>{([['clean', 'Clean', 'White, with plenty of space'], ['bold', 'Bold', 'A big block of your colour'], ['warm', 'Warm', 'Cream, with rounded corners']] as const).map(([v, t, about]) => <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${s.style === v ? 'border-rose-400 text-white' : 'border-slate-800 text-slate-300'}`}><input type="radio" name="style" checked={s.style === v} onChange={() => set({ style: v })} /><span>{t}<span className="block text-xs text-slate-400">{about}</span></span></label>)}</fieldset>
        <label className={label}>Letters<select className={input} value={s.font} onChange={(e) => set({ font: e.target.value as Site['font'] })}><option value="plain">Plain</option><option value="classic">Classic</option><option value="friendly">Friendly</option></select></label>
        <label className={label}>Your colour<input type="color" className="block h-10 w-24 rounded-lg border border-slate-700 bg-slate-950" value={s.colour} onChange={(e) => set({ colour: e.target.value })} /><span className="block text-slate-400">Biscuit CRM darkens it where words would be hard to read.</span></label>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <button className={go} onClick={() => save(s)}>Save</button>{ok && <span role="status" className="ml-2 text-sm text-emerald-300">Saved</span>}
      </div>
      {home && <Preview site={s} pages={d.pages} page={home} pics={d.pics} world={d.world} />}
    </div>
  );
}

function DetailsForm({ site, me }: { site: Site; me: Me }) {
  const [s, setS] = useState(site), [base, setBase] = useState(site), [people, setPeople] = useState<EmployeeProfile[]>([]), { error, save } = useSave(me, (x) => { setS(x); setBase(x); }), v = s.details;
  useEffect(() => { db.employees.toArray().then(setPeople).catch(() => {}); }, []);
  // A new address needs a new yes.
  const set = (x: Partial<Details>) => setS({ ...s, details: { ...v, ...('address' in x || 'office' in x ? { addressOk: false } : {}), ...x } });
  const field = (k: 'name' | 'owner' | 'companyNumber' | 'place' | 'email' | 'phone' | 'vat' | 'charity', t: string) => <label className={label}>{t}<input className={input} maxLength={200} value={v[k]} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  const left = detailProblems(v);
  return (
    <div className={`${card} max-w-2xl space-y-4`}>
      <p className="text-sm text-slate-300">These go at the foot of every page. {inUK() ? 'The law asks businesses to show most of them.' : 'Check which ones your own law asks for.'} This isn’t legal advice.</p>
      <button type="button" className={quiet} onClick={async () => { const d = await detailsFromInvoices(); set({ ...d, ...(v.legal === 'company' && !v.office ? { office: d.address } : {}) }); }}>Fill them in from my invoices</button>
      <label className={label}>What the business is<select className={input} value={v.legal} onChange={(e) => set({ legal: e.target.value as Legal })}>{Object.entries(LEGAL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      {field('name', v.legal === 'company' ? `Registered name${inUK() ? ', with Ltd or Limited' : ''}` : 'Business name')}
      {v.legal === 'sole' && field('owner', 'Your own name')}{v.legal === 'partners' && field('owner', 'The partners’ names')}
      {v.legal === 'company' && <>{field('companyNumber', here().companyNumber)}{field('place', inUK() ? 'Registered in (England and Wales, Wales, Scotland or Northern Ireland)' : 'Where it’s registered')}<label className={label}>Registered office<textarea rows={3} className={input} maxLength={400} value={v.office} onChange={(e) => set({ office: e.target.value })} /></label></>}
      <label className={label}>Business address<textarea rows={3} className={input} maxLength={400} value={v.address} onChange={(e) => set({ address: e.target.value })} /></label>
      <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-100"><input type="checkbox" className="mt-1" checked={v.addressOk} onChange={(e) => set({ addressOk: e.target.checked })} /><span>I’m happy for {v.legal === 'company' ? 'these addresses' : 'this address'} to be public<span className="block text-xs text-amber-200/80">If you work from home, anyone will be able to see where you live. A website can be copied, so taking it down later may not undo it. Some businesses use an accountant’s or a paid office address instead.</span></span></label>
      <div className="grid gap-3 sm:grid-cols-2">{field('email', 'Email')}{field('phone', 'Phone (optional)')}{field('vat', `${ukTax() ? 'VAT number' : 'Tax number'}, if you have one`)}{field('charity', 'Charity number, if you have one')}</div>
      <label className={label}>Your web address, once you have one<input className={input} placeholder={inUK() ? 'https://www.example.co.uk' : 'https://www.example.com'} maxLength={200} value={s.url} onChange={(e) => setS({ ...s, url: e.target.value })} /></label>
      {me.department === 'MD' && people.some((p) => p.department !== 'MD') && <fieldset className="space-y-1"><legend className="text-xs text-slate-300">Who else can publish it?</legend>{people.filter((p) => p.department !== 'MD' && p.id !== undefined).map((p) => <label key={p.id} className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" checked={s.publishers.includes(p.id!)} onChange={() => setS({ ...s, publishers: s.publishers.includes(p.id!) ? s.publishers.filter((x) => x !== p.id) : [...s.publishers, p.id!] })} />{p.name}</label>)}</fieldset>}
      {left.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-amber-200">{left.map((x) => <li key={x}>{x}</li>)}</ul>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <button className={go} disabled={JSON.stringify(s) === JSON.stringify(base)} onClick={() => save(s)}>{JSON.stringify(s) === JSON.stringify(base) ? 'Saved' : 'Save'}</button>
    </div>
  );
}

function Out({ d, me, onEdit, onDetails }: { d: All; me: Me; onEdit: (p: WebPage) => void; onDetails: () => void }) {
  const [r, setR] = useState<Awaited<ReturnType<typeof prepare>> | null>(null), [error, setError] = useState(''), [ok, setOk] = useState(false), [done, setDone] = useState(false);
  const [link, setLink] = useState(loadWebsiteLink), web = r?.last?.web, last = link ? web : r?.last?.at ? r.last : undefined;
  useEffect(() => { let on = true; setOk(false); prepare().then((x) => on && setR(x)).catch((e) => on && setError(why(e))); return () => { on = false; }; }, [d]);
  if (error && !r) return <p role="alert" className="text-sm text-rose-300">{error}</p>;
  if (!r) return <p className="text-sm text-slate-400">Checking it…</p>;
  const allowed = canPublish(r.site, me), c = changesSince(last, r.prints), some = c.added.length + c.changed.length + c.gone.length;
  const order = [...r.pages.filter((p) => !p.kind).sort(byOrder), ...allNews(r.pages)].map((p) => `${pathOf(p)}index.html`), rank = (f: string) => (order.includes(f) ? order.indexOf(f) : f.endsWith('/index.html') ? 100 : f.startsWith('pics/') ? 101 : f === 'style.css' ? 102 : 103);
  const list = (title: string, paths: string[]) => { const n = new Map<string, number>(); for (const f of [...paths].sort((a, b) => rank(a) - rank(b))) { const t = fileName(f, r.pages); n.set(t, (n.get(t) ?? 0) + 1); } return paths.length > 0 && <div><h4 className="text-xs font-semibold text-slate-300">{title}</h4><ul className="list-disc pl-5 text-sm text-slate-200">{[...n].map(([t, k]) => <li key={t}>{t}{k > 1 ? ` (${k})` : ''}</li>)}</ul></div>; };
  const problems = (l: Problem[]) => <ul className="space-y-1.5 text-sm">{l.map((x, i) => { const p = d.pages.find((y) => y.id === x.page); return <li key={i}>{p ? <button className="text-left underline" onClick={() => onEdit(p)}>{p.title || 'A page with no title'}</button> : null}{p ? ': ' : ''}{x.text}</li>; })}</ul>;
  return (
    <div className="max-w-2xl space-y-4">
      {done && <div role="status" className="space-y-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/5 p-4 text-sm text-emerald-100"><p className="font-bold">Your website has downloaded as biscuit-website.zip.</p><p>It isn’t on the web yet. Put it on your hosting. With Cloudflare, that’s Workers &amp; Pages → Create application → Drag and drop your files. For most other hosts, unzip it first.</p></div>}
      {r.must.length > 0 && <div className="space-y-2 rounded-2xl border border-rose-500/40 bg-rose-500/5 p-4 text-rose-100"><h3 className="text-sm font-bold">To put right first ({r.must.length})</h3>{problems(r.must)}<button className={quiet} onClick={onDetails}>Open business details</button></div>}
      {r.could.length > 0 && <div className="space-y-2 rounded-2xl border border-slate-700 p-4 text-slate-200"><h3 className="text-sm font-bold">Worth a look</h3>{problems(r.could)}</div>}
      <div className={`${card} space-y-3`}><h3 className="text-sm font-bold text-white">{last ? `Since it was last ${link ? 'updated' : 'downloaded'}, on ${new Date(last.at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })} by ${last.by}` : 'What’s going in it'}</h3>
        {some ? <>{list(last ? 'New' : 'Everything', c.added)}{list('Changed', c.changed)}{list('Taken out', c.gone)}</> : <p className="text-sm text-slate-300">Nothing has changed.</p>}
        {last && !link && c.gone.length > 0 && <p className="text-xs text-slate-400">On a host where you upload files one by one, delete the ones taken out. Cloudflare does it for you.</p>}
        {!allowed ? <p className="text-sm text-amber-200">Only the MD, or someone they’ve chosen, can publish it.</p> : <>
          <label className="flex items-start gap-2 text-sm text-slate-200"><input type="checkbox" className="mt-1" checked={ok} disabled={r.must.length > 0} onChange={(e) => setOk(e.target.checked)} />I’ve looked at the pages, and I’m happy for anyone to see them</label>
          {link && <GoLive me={me} prints={r.prints} ready={ok && r.must.length === 0} />}
          <button className={link ? quiet : go} disabled={!ok || r.must.length > 0} onClick={async () => { setError(''); try { const zip = await download(me, r.prints), url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = 'biscuit-website.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); setDone(true); } catch (e) { setError(why(e)); } }}><Download className="h-4 w-4" /> Download my website</button></>}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      </div>
      {allowed && <Connect link={link} onChange={() => { setLink(loadWebsiteLink()); setDone(false); }} />}
    </div>
  );
}

/** The button, once it's connected. */
function GoLive({ me, prints, ready }: { me: Me; prints: Record<string, string>; ready: boolean }) {
  const [state, setState] = useState<SiteState | null>(null), [over, setOver] = useState(false), [doing, setDoing] = useState(''), [said, setSaid] = useState(''), [error, setError] = useState('');
  const url = loadWebsiteLink()?.url;
  const busy = useRef(false);
  useEffect(() => {
    let on = true;
    const look = (first: boolean) => { if (!busy.current) lookAtWebsite().then((x) => { if (!on || busy.current) return; setState(x); if (x === 'other') setSaid(''); }).catch((e) => { if (on && first) setError(why(e)); }); };
    look(true);
    // Somebody else may have updated it while this was left open.
    const back = () => { if (document.visibilityState === 'visible') look(false); };
    window.addEventListener('focus', back); document.addEventListener('visibilitychange', back);
    return () => { on = false; window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, []);
  const run = async () => {
    busy.current = true; setError(''); setSaid(''); setDoing('Checking what’s changed…');
    try {
      const r = await updateWebsite(me, prints, over, setDoing);
      setState('ours'); setOver(false);
      setSaid(r.live ? 'Your website is up to date.' : 'Cloudflare has your new website. The old one was still showing a minute later, so look again shortly.');
    } catch (e) { setError(why(e)); if (e instanceof WebsiteError && e.status === 409) setState('other'); }
    busy.current = false; setDoing('');
  };
  return (
    <div className="space-y-2">
      {state === 'other' && <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-100"><p className="font-bold">The website isn’t what Biscuit CRM last put there.</p><p>A colleague may have just updated it, and it hasn’t reached you yet. Or it was put up another way. If nobody you know changed it, someone else may have the publishing token: look at the website, then run set-keys.sh again for a new one.</p><label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={over} onChange={(e) => setOver(e.target.checked)} />Replace it with this one</label></div>}
      <button className={go} disabled={!ready || !!doing || (state === 'other' && !over)} onClick={run}><Upload className="h-4 w-4" /> Update my website</button>
      <div role="status">{doing ? <p className="text-sm text-slate-300">{doing} Keep this open.</p> : said && <p className="text-sm text-emerald-300">{said} <a className="underline" href={url} target="_blank" rel="noopener noreferrer">Open it</a></p>}</div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </div>
  );
}

/** Joins Biscuit to the website, so it can be updated with one button. */
function Connect({ link, onChange }: { link: ReturnType<typeof loadWebsiteLink>; onChange: () => void }) {
  const [url, setUrl] = useState(''), [token, setToken] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (link) return <div className={`${card} flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300`}><p>This computer can update <a className="underline" href={link.url} target="_blank" rel="noopener noreferrer">{link.url.replace(/^https?:\/\//, '')}</a>.</p><button className={quiet} onClick={() => { if (confirm('Disconnect this computer? The website stays up, but you can’t update it from here until you connect again.')) { forgetWebsiteLink(); onChange(); } }}>Disconnect</button></div>;
  return (
    <details className={card}><summary className="cursor-pointer text-sm font-bold text-white">Update it with one button instead</summary>
      <form className="mt-3 space-y-3" onSubmit={async (e) => { e.preventDefault(); setError(''); setBusy(true); try { await connectWebsite(url, token); onChange(); } catch (x) { setError(why(x)); } setBusy(false); }}>
        <p className="text-sm text-slate-300">Your website can run on your own free Cloudflare account, and Biscuit CRM can update it for you. Setting it up takes about 20 minutes, once. The steps are in the <a className="underline" href="https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/workers/website/README.md" target="_blank" rel="noopener noreferrer">website set-up guide</a>.</p>
        <label className={label}>Its address, ending in .workers.dev<input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://biscuit-website.yourname.workers.dev" /></label>
        <label className={label}>Publishing token<input className={input} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></label>
        <p className="text-xs text-slate-400">The token is in biscuit-website-key.txt, and stays on this computer. Don’t paste your Cloudflare key here: Biscuit CRM never needs it.</p>
        <button className={main} disabled={busy || !url.trim() || !token.trim()}>{busy ? 'Checking…' : 'Connect'}</button>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      </form>
    </details>
  );
}
