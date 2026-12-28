'use client';

// Employee Hub → Handbook: how things are done here, for staff only. Rules in
// packages/storage/src/handbook.ts.

import React, { useEffect, useRef, useState } from 'react';
import { Listen } from './ReadingTools';
import { useOpenRecord } from './openRecord';
import { liveQuery } from 'dexie';
import { BookOpen, CheckCircle2, ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { db, EmployeeProfile } from '../packages/storage/src/db';
import { Bit, blocks, cleanPage, findPages, markRead, MAX_PAGE, mayWrite, Page, PageInput, PageRead, removePage, savePage, toRead, whoRead } from '../packages/storage/src/handbook';
import { ukDate } from '../packages/storage/src/invoicing';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const main = `${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`;
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Data { pages: Page[]; reads: PageRead[]; people: EmployeeProfile[] }
function useHandbook(): { d: Data | null; failed: boolean } {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => { const [pages, reads, people] = await Promise.all([db.handbook.toArray(), db.handbookReads.toArray(), db.employees.toArray()]); return { pages: pages.flatMap((p) => cleanPage(p) ?? []), reads, people }; }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  return { d, failed };
}
/** How many pages someone still has to read, for the tab. */
export function HandbookCount({ me }: { me: EmployeeProfile }) {
  const { d } = useHandbook(), n = d ? toRead(d.pages, d.reads, me).length : 0;
  return n ? <span aria-label={`${n} to read`} className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{n}</span> : null;
}

const Line = ({ bits }: { bits: Bit[] }) => <>{bits.map((b, i) => (b.link ? <a key={i} href={b.link} target="_blank" rel="noopener noreferrer" className="break-all text-amber-300 underline">{b.text}</a> : b.bold ? <strong key={i}>{b.text}</strong> : <React.Fragment key={i}>{b.text}</React.Fragment>))}</>;
const Body = ({ text }: { text: string }) => <div className="space-y-3 break-words text-sm leading-relaxed">{blocks(text).map((b, i) => {
  if (b.kind === 'heading') return <h3 key={i} className="pt-2 text-base font-bold"><Line bits={b.lines[0]} /></h3>;
  const items = b.lines.map((l, j) => <li key={j}><Line bits={l} /></li>);
  if (b.kind === 'bullets') return <ul key={i} className="list-disc space-y-1 pl-5">{items}</ul>;
  if (b.kind === 'steps') return <ol key={i} className="list-decimal space-y-1 pl-5">{items}</ol>;
  return <p key={i}>{b.lines.map((l, j) => <React.Fragment key={j}>{j > 0 && <br />}<Line bits={l} /></React.Fragment>)}</p>;
})}</div>;

export default function Handbook({ me }: { me: EmployeeProfile }) {
  const { d, failed } = useHandbook();
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Page | 'new' | null>(null);
  useOpenRecord('page', (id) => { setEditing(null); setOpen(id); });
  const [find, setFind] = useState('');
  if (failed) return <p role="alert" className="text-sm text-rose-300">The handbook couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-sm text-slate-400">Loading the handbook…</p>;
  const writes = mayWrite(d.people.find((p) => p.id === me.id)), seen = d.pages.filter((p) => writes || p.publishedAt), topics = [...new Set(d.pages.flatMap((p) => p.topic ?? []))].sort();
  if (editing && writes) return <Write me={me} was={editing === 'new' ? null : editing} topics={topics} onClose={(id) => { setEditing(null); if (id) setOpen(id); }} />;
  const one = seen.find((p) => p.id === open);
  if (one) return <Read key={one.id} me={me} p={one} d={d} writes={writes} onBack={() => setOpen(null)} onEdit={() => setEditing(one)} />;
  const need = new Set(toRead(d.pages, d.reads, me).map((p) => p.id)), rows = findPages(seen, find), other = 'Everything else';
  const by = new Map<string, Page[]>();
  for (const p of [...rows].sort((a, b) => a.title.localeCompare(b.title, 'en-GB', { numeric: true }))) by.set(p.topic ?? other, [...(by.get(p.topic ?? other) ?? []), p]);
  const groups = [...by].sort(([a], [b]) => Number(a === other) - Number(b === other) || a.localeCompare(b));
  return (
    <section aria-label="Handbook" className="space-y-4 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-base font-bold">Handbook</h2><p className="text-xs text-slate-400">How things are done here. Only your team sees it.</p></div>
        {writes && <button onClick={() => setEditing('new')} className={main}><Plus className="h-4 w-4" /> New page</button>}
      </div>
      {need.size > 0 && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">{need.size === 1 ? 'There’s a page you need to read.' : `There are ${need.size} pages you need to read.`}</p>}
      {!seen.length ? <p className={`${card} text-sm text-slate-400`}>{writes ? 'Nothing yet. Start with what new people ask most: who to ring when you’re ill, how to claim expenses, how to lock up.' : 'Nothing has been published yet.'}</p> : <>
        <label className={label}><span>Find</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} className={`${input} block max-w-md`} /></label>
        {!rows.length && <p className={`${card} text-sm text-slate-400`}>Nothing matches.</p>}
        {groups.map(([topic, list]) => <div key={topic} className={card}>{(groups.length > 1 || topic !== other) && <h3 className="mb-2 text-sm font-semibold">{topic}</h3>}<ul className="space-y-1.5">{list.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2"><button onClick={() => setOpen(p.id)} className="inline-flex items-start gap-1.5 text-left text-sm text-amber-200 underline"><BookOpen className="mt-0.5 h-4 w-4 shrink-0" /> <span className="break-words">{p.title}</span></button>{!p.publishedAt && <span className="text-xs text-slate-400">Draft</span>}{need.has(p.id) && <span className="rounded-full bg-amber-500/20 px-2 text-xs font-semibold text-amber-200">To read</span>}</li>)}</ul></div>)}
      </>}
    </section>
  );
}

function Read({ me, p, d, writes, onBack, onEdit }: { me: EmployeeProfile; p: Page; d: Data; writes: boolean; onBack: () => void; onEdit: () => void }) {
  const page = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const run = async (f: () => Promise<unknown>) => { setError(''); try { await f(); } catch (e) { setError(why(e)); } };
  const mine = d.reads.find((r) => r.pageId === p.id && r.version === p.version && r.employeeId === me.id), all = whoRead(p, d.reads, d.people);
  return (
    <section aria-label={p.title} className="max-w-3xl space-y-4 text-slate-100">
      <button onClick={onBack} className={quiet}><ChevronLeft className="h-4 w-4" /> All pages</button>
      <article className={`${card} space-y-3`}>
        <h2 className="break-words text-lg font-bold">{p.title}</h2>
        <Listen target={page} name="this page" />
        <div ref={page}><Body text={p.body} /></div>
        <p className="border-t border-slate-800 pt-3 text-xs text-slate-400">{p.publishedAt ? `Updated ${ukDate(p.updatedAt.slice(0, 10))}` : 'Draft: only on this computer'}{p.version > 1 ? `, version ${p.version}` : ''}.</p>
        {p.mustRead && p.publishedAt && (mine ? <p role="status" className="flex items-center gap-1.5 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4" /> You said you’d read this on {ukDate(mine.at.slice(0, 10))}.</p> : <button onClick={() => run(() => markRead(me, p))} className={main}>I’ve read this</button>)}
      </article>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      {writes && <>
        {p.mustRead && p.publishedAt && <div className={`${card} space-y-2 text-sm`}><h3 className="font-semibold">Who’s read it</h3>
          {all.not.length ? <p>Not yet: {all.not.join(', ')}.</p> : <p className="text-emerald-300">Everyone.</p>}
          {all.read.length > 0 && <ul className="text-xs text-slate-300">{all.read.map((r) => <li key={r.name + r.at}>{r.name}, {ukDate(r.at.slice(0, 10))}</li>)}</ul>}
          <p className="text-xs text-slate-400">It shows that someone signed in as them pressed the button, not that they took it in.</p></div>}
        {p.old.length > 0 && <details className={`${card} text-sm`}><summary className="cursor-pointer font-semibold">Earlier versions</summary><div className="mt-3 space-y-4">{p.old.map((o) => { const n = new Set(d.reads.filter((r) => r.pageId === p.id && r.version === o.version).map((r) => r.employeeName)); return <div key={o.version} className="space-y-2 border-t border-slate-800 pt-3"><p className="text-xs text-slate-400">Version {o.version}: “{o.title}”, until {ukDate(o.until.slice(0, 10))}. {n.size ? `Read by ${[...n].join(', ')}.` : ''}</p><Body text={o.body} /></div>; })}</div></details>}
        <div className="flex flex-wrap gap-2"><button onClick={onEdit} className={main}>Change it</button>{!p.publishedAt && <button onClick={() => run(() => savePage(me, p, { id: p.id, seen: p.updatedAt, publish: true }))} className={quiet}>Publish to the team</button>}<button onClick={() => run(async () => { if (window.confirm(`Delete “${p.title}”, its earlier versions and who’s read it?`)) { await removePage(me, p.id); onBack(); } })} className={`${quiet} text-rose-300`}><Trash2 className="h-4 w-4" /> Delete</button></div>
      </>}
    </section>
  );
}

function Write({ me, was, topics, onClose }: { me: EmployeeProfile; was: Page | null; topics: string[]; onClose: (id?: string) => void }) {
  const [f, setF] = useState<PageInput>({ title: was?.title ?? '', topic: was?.topic, body: was?.body ?? '', mustRead: was?.mustRead });
  const [again, setAgain] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seen = useRef(was?.updatedAt), live = !!was?.publishedAt, changed = live && (f.body.trim() !== was!.body || f.title.trim() !== was!.title);
  const save = async (publish: boolean) => { setBusy(true); setError(''); try { onClose((await savePage(me, f, { id: was?.id, seen: seen.current, publish, again: again && changed })).id); } catch (e) { setError(why(e)); setBusy(false); } };
  return (
    <section aria-label={was ? 'Change a page' : 'New page'} className="space-y-3 text-slate-100">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${card} space-y-3`}>
          <label className={label}><span>Title</span><input maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={input} /></label>
          <label className={label}><span>Topic (optional)</span><input list="hb-topics" maxLength={80} value={f.topic ?? ''} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="Time off" className={input} /></label><datalist id="hb-topics">{topics.map((t) => <option key={t} value={t} />)}</datalist>
          <label className={label}><span>Page</span><textarea rows={16} maxLength={MAX_PAGE} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} className={input} /></label>
          <p className="text-xs text-slate-400">Leave a blank line between paragraphs. ## starts a heading, - a bullet, 1. a step, and ** goes either side of bold words.</p>
          <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={!!f.mustRead} onChange={(e) => setF({ ...f, mustRead: e.target.checked })} className="mt-0.5" /><span>Everyone has to read this, and say they have</span></label>
          {changed && f.mustRead && <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} className="mt-0.5" /><span>Ask everyone to read it again. Leave this off for a spelling fix.</span></label>}
        </div>
        <div className={`${card} space-y-3`}><h3 className="text-xs font-semibold text-slate-400">How it’ll look</h3><h2 className="break-words text-lg font-bold">{f.title || 'Untitled'}</h2><Body text={f.body} /></div>
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2">{live ? <button disabled={busy} onClick={() => save(false)} className={main}>Save</button> : <><button disabled={busy} onClick={() => save(true)} className={main}>Publish to the team</button><button disabled={busy} onClick={() => save(false)} className={quiet}>Save as a draft</button></>}<button disabled={busy} onClick={() => onClose(was?.id)} className={quiet}>Cancel</button></div>
    </section>
  );
}
