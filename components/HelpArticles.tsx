'use client';

// Customer Services → Help articles: write answers once, put them on the
// business's own relay, and see which ones help (helpArticles.ts).

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { BookOpen, Check, Copy, ExternalLink, Plus, RefreshCw, X } from 'lucide-react';
import { db } from '../packages/storage/src/db';
import { cleanArticle, Counts, findArticles, HelpArticle, HelpSite, renderArticle } from '../packages/storage/src/helpArticles';
import { helpUrl, loadCounts, newArticle, publishArticle, saveArticle, saveSite, siteOr, takeDownArticle } from '../packages/storage/src/helpStore';
import { BUSINESS_DETAILS_EVENT, loadInvoiceSettings } from '../packages/storage/src/invoiceSettings';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import type { WebForm } from '../packages/storage/src/webForms';
import { ConnectRelay } from './WebForms';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
const changed = (a: HelpArticle) => !!a.publishedAt && a.updatedAt > a.publishedAt;

interface Data { articles: HelpArticle[]; site?: HelpSite; forms: WebForm[] }
function useHelp(): Data | null | 'failed' {
  const [d, setD] = useState<Data | null | 'failed'>(null);
  useEffect(() => {
    const s = liveQuery(async () => { const [articles, site, forms] = await Promise.all([db.helpArticles.toArray(), db.helpSite.get('site'), db.webForms.toArray()]); return { articles, site, forms }; }).subscribe({ next: setD, error: () => setD('failed') });
    return () => s.unsubscribe();
  }, []);
  return d;
}

function CopyLink({ url, label = 'Copy link' }: { url: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 2000); } catch { prompt('Copy this:', url); } }} className={`${btn} bg-slate-800 text-slate-200`}>{done ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {done ? 'Copied' : label}</button>;
}

/** On a ticket: articles that might answer it, with a link to send. */
export function SuggestedArticles({ text }: { text: string }) {
  const d = useHelp();
  const found = useMemo(() => (d && d !== 'failed' ? findArticles(d.articles.filter(a => a.publishedAt), text, { every: false, most: 3 }) : []), [d, text]);
  if (!found.length || !helpUrl()) return null;
  return (
    <section aria-label="Articles that might help" className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <h4 className="text-[11px] font-semibold text-slate-400">Articles that might help</h4>
      <ul className="space-y-1.5">{found.map(a => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-xs"><a href={helpUrl(a.id)!} target="_blank" rel="noopener noreferrer" className="text-slate-200 underline">{a.title}</a><CopyLink url={helpUrl(a.id)!} /></li>)}</ul>
    </section>
  );
}

export default function HelpArticles() {
  const d = useHelp();
  const [business, setBusiness] = useState('');
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  const [counts, setCounts] = useState<Map<string, Counts>>(new Map());
  const [editing, setEditing] = useState<HelpArticle | null>(null);
  const [details, setDetails] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const live = d && d !== 'failed' ? d.articles.filter(a => a.publishedAt).length : 0;
  useEffect(() => {
    const read = () => { loadInvoiceSettings().then(s => setBusiness(s.company.name)).catch(() => {}); };
    read(); window.addEventListener(BUSINESS_DETAILS_EVENT, read);
    return () => window.removeEventListener(BUSINESS_DETAILS_EVENT, read);
  }, []);
  // Only once there's something to count.
  useEffect(() => { if (relay && live) loadCounts().then(setCounts).catch(() => {}); }, [relay, live]);
  if (d === 'failed') return <p role="alert" className="text-xs text-rose-300">Your articles couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading articles…</p>;

  const site = siteOr(d.site, business), home = helpUrl();
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: said(e) }); } finally { setBusy(false); } };
  const list = [...d.articles].sort((a, b) => (a.topic || '~').localeCompare(b.topic || '~') || a.title.localeCompare(b.title));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-xs text-slate-400">Write an answer once and customers can find it themselves, on a page of your own with a search box. Anyone can read what you publish, so keep customers’ details and anything private out of it.</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setDetails(true)} className={`${btn} bg-slate-800 text-slate-200`}>Page details</button>
          <button onClick={() => setEditing(newArticle())} className={`${btn} bg-amber-500 text-slate-950`}><Plus className="w-3.5 h-3.5" /> New article</button>
        </div>
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</div>}
      {!relay && <ConnectRelay onDone={() => setRelay(true)} />}
      {live > 0 && home && (
        <div className={`${card} flex flex-wrap items-center gap-2`}>
          <span className="mr-auto text-xs text-slate-300">Your help page is live, with {live} {live === 1 ? 'article' : 'articles'}.</span>
          <a href={home} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open it</a><CopyLink url={home} label="Copy its link" />
          <button disabled={busy} onClick={() => act(async () => { setCounts(await loadCounts()); return 'Up to date.'; })} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Update counts</button>
        </div>
      )}
      {!list.length ? (
        <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-xs text-slate-400"><BookOpen className="mx-auto mb-2 h-5 w-5" />No articles yet. Start with the question you’re asked most.</div>
      ) : (
        <ul className="space-y-2">{list.map(a => {
          const c = counts.get(a.id), votes = c ? c.yes + c.no : 0;
          return (
            <li key={a.id} className={`${card} flex flex-wrap items-center justify-between gap-2`}>
              <div className="min-w-0"><h3 className="break-words text-sm font-bold text-white">{a.title}</h3>
                <p className="text-[11px] text-slate-400">{[a.topic, a.publishedAt ? (changed(a) ? 'Live, with changes not published yet' : 'Live') : 'Not live', c && a.publishedAt ? `opened ${c.seen} ${c.seen === 1 ? 'time' : 'times'}` : '', votes ? `${c!.yes} of ${votes} said it helped` : ''].filter(Boolean).join(' · ')}</p></div>
              <div className="flex flex-wrap gap-1">
                {a.publishedAt && helpUrl(a.id) && <CopyLink url={helpUrl(a.id)!} />}
                <button onClick={() => setEditing(a)} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
                {a.publishedAt ? <button disabled={busy} onClick={() => { if (confirm(`Take “${a.title}” off the web? You keep it here, but its counts go.`)) act(async () => { await takeDownArticle(a.id); return 'It’s off the web.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take down</button>
                  : <button onClick={() => { if (confirm(`Delete “${a.title}”? It can’t be brought back.`)) db.helpArticles.delete(a.id); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Delete</button>}
              </div>
            </li>
          );
        })}</ul>
      )}
      {editing && <Editor initial={editing} site={site} topics={[...new Set(d.articles.map(a => a.topic).filter(Boolean))]} relay={relay} onClose={() => setEditing(null)} onDone={text => { setEditing(null); setNote({ ok: true, text }); }} />}
      {details && <Details initial={site} forms={d.forms.filter(f => f.url)} onClose={() => setDetails(false)} onDone={text => { setDetails(false); setNote({ ok: true, text }); }} />}
    </div>
  );
}

function Dialog({ label, title, wide, onClose, children }: { label: string; title: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4" role="dialog" aria-modal="true" aria-label={label}>
      <div className={`mt-6 w-full ${wide ? 'max-w-5xl' : 'max-w-lg'} rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl`}>
        <div className="mb-3 flex items-center justify-between gap-2"><h2 className="break-words text-sm font-bold text-white">{title}</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        {children}
      </div>
    </div>
  );
}

function Editor({ initial, site, topics, relay, onClose, onDone }: { initial: HelpArticle; site: HelpSite; topics: string[]; relay: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [a, setA] = useState(initial), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const { article, problems } = useMemo(() => cleanArticle(a), [a]);
  const dirty = a.title !== initial.title || a.topic !== initial.topic || a.body !== initial.body;
  const set = (p: Partial<HelpArticle>) => setA(x => ({ ...x, ...p }));
  const go = async (f: () => Promise<string>) => { setBusy(true); setError(''); try { onDone(await f()); } catch (e) { setError(said(e)); setBusy(false); } };
  return (
    <Dialog label="Help article" title={a.title || 'New article'} wide onClose={() => { if (!dirty || confirm('Close without saving your changes?')) onClose(); }}>
      {error && <div role="alert" className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">{error}</div>}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-3 text-[11px] text-slate-400">
          <label className="block space-y-1">Title<input className={input} maxLength={140} placeholder="How do I change my delivery address?" value={a.title} onChange={e => set({ title: e.target.value })} /></label>
          <label className="block space-y-1">Topic (optional)<input className={input} maxLength={60} list="help-topics" placeholder="Delivery" value={a.topic} onChange={e => set({ topic: e.target.value })} /></label>
          <datalist id="help-topics">{topics.map(t => <option key={t} value={t} />)}</datalist>
          <label className="block space-y-1">Answer<textarea rows={16} className={input} value={a.body} onChange={e => set({ body: e.target.value })} /></label>
          <p>Leave a blank line between paragraphs. Start a line with <b>##</b> for a heading, <b>-</b> for a bullet or <b>1.</b> for a step. Put <b>**</b> either side of words to make them bold. Links starting https:// work by themselves.</p>
        </div>
        <div className="space-y-3">
          <iframe title="How it will look" sandbox="" srcDoc={renderArticle({ ...site, business: site.business || 'Your business' }, { ...article, title: article.title || 'Your title', id: a.id }, { preview: true })} className="h-[480px] w-full rounded-xl border border-slate-700 bg-white" />
          {dirty && problems.length > 0 && <ul className="list-disc pl-4 text-xs text-amber-200">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
          <div className="flex justify-end gap-2">
            <button disabled={busy} onClick={() => go(async () => { await saveArticle(a); return a.publishedAt ? 'Saved. Customers still see the last version you published.' : 'Saved. It isn’t live yet.'; })} className={`${btn} bg-slate-800 text-slate-200`}>Save, not live</button>
            <button disabled={busy || !relay || problems.length > 0} onClick={() => go(async () => { await publishArticle(a, site); return `“${a.title.trim()}” is live.`; })} className={`${btn} bg-emerald-600 text-white`}>{a.publishedAt ? 'Publish changes' : 'Put it live'}</button>
          </div>
          {!relay && <p className="text-right text-[11px] text-slate-400">Connect your relay to put it live.</p>}
        </div>
      </div>
    </Dialog>
  );
}

function Details({ initial, forms, onClose, onDone }: { initial: HelpSite; forms: WebForm[]; onClose: () => void; onDone: (text: string) => void }) {
  const [s, setS] = useState(initial), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const set = (p: Partial<HelpSite>) => setS(x => ({ ...x, ...p }));
  const save = async () => { setBusy(true); setError(''); try { await saveSite(s); onDone('Page details saved.'); } catch (e) { setError(said(e)); setBusy(false); } };
  return (
    <Dialog label="Page details" title="Page details" onClose={onClose}>
      <div className="space-y-3 text-[11px] text-slate-400">
        {error && <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">{error}</div>}
        <label className="block space-y-1">Your business name<input className={input} maxLength={120} value={s.business} onChange={e => set({ business: e.target.value })} /></label>
        <label className="block space-y-1">Introduction (optional)<input className={input} maxLength={300} value={s.intro} onChange={e => set({ intro: e.target.value })} /></label>
        <label className="block space-y-1">Colour<input type="color" className="block h-9 w-16 rounded-lg border border-slate-800 bg-slate-950" value={s.colour} onChange={e => set({ colour: e.target.value })} /></label>
        <label className="block space-y-1">If they’re still stuck, send them to<select className={input} value={s.form} onChange={e => set({ form: e.target.value })}><option value="">Nowhere</option>{forms.map(f => <option key={f.id} value={f.id}>{f.name} (website form)</option>)}{s.form && !forms.some(f => f.id === s.form) && <option value={s.form}>A form that isn’t live</option>}</select></label>
        {!forms.length && <p>Put a form live in Marketing → Website forms, and you can choose it here.</p>}
        <div className="flex justify-end"><button disabled={busy} onClick={save} className={`${btn} bg-amber-500 text-slate-950`}>Save</button></div>
      </div>
    </Dialog>
  );
}
