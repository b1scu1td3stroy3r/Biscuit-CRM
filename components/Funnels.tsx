'use client';

// Marketing → Funnels: join pages into steps, put them live on the business's
// own relay, and see where people drop out.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, ExternalLink, FileText, ListChecks, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { dayAt } from '../packages/storage/src/booking';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { cleanFunnel, Funnel, FunnelStep, MAX_STEPS, renderStep } from '../packages/storage/src/funnels';
import { funnelFigures, funnelProblems, loadFunnelVisits, newFunnel, newStep, publishFunnel, takeDownFunnel } from '../packages/storage/src/funnelStore';
import { home } from '../packages/storage/src/homeCurrency';
import { formatMoney, Invoice } from '../packages/storage/src/invoicing';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import type { Visits } from '../packages/storage/src/visits';
import { bookingLink, Enquiry } from '../packages/storage/src/webFormStore';
import { renderForm, WebForm } from '../packages/storage/src/webForms';
import { ConnectRelay, CopyButton, TaggedLink } from './WebForms';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const PERIODS: [number | null, string][] = [[30, '30 days'], [90, '90 days'], [null, 'All time']];
const n = (x: number) => x.toLocaleString(locale());

interface Data { funnels: Funnel[]; forms: WebForm[]; enquiries: Enquiry[] }
const titleOf = (s: FunnelStep, forms: WebForm[]) => (s.kind === 'form' ? forms.find((f) => f.id === s.formId)?.title || 'A form that’s gone' : s.title || 'No heading yet');

export default function Funnels({ business, contacts, invoices }: { business: string; contacts: Contact[]; invoices: Invoice[] }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  const [editing, setEditing] = useState<Funnel | null>(null);
  const [visits, setVisits] = useState<{ list: Visits[] | null; problem: string }>({ list: null, problem: '' });
  const [days, setDays] = useState<number | null>(30);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [funnels, forms, enquiries] = await Promise.all([db.funnels.toArray(), db.webForms.toArray(), db.enquiries.filter((e) => !!e.funnel).toArray()]);
      return { funnels: funnels.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), forms, enquiries };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  const live = !!d?.funnels.some((f) => f.publishedAt);
  const count = () => { if (loadRelaySettings()) loadFunnelVisits().then((list) => setVisits({ list, problem: '' }), (e) => setVisits({ list: null, problem: e.message })); };
  useEffect(() => { if (live) count(); }, [live]);
  if (failed) return <p role="alert" className="text-xs text-rose-300">Funnels couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading funnels…</p>;
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const since = days === null ? null : new Date(Date.parse(dayAt(Date.now(), 'Europe/London')) - (days - 1) * 86_400_000).toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-400 max-w-2xl">Lead people through a few pages, one at a time: an offer, one of your forms, then a page to pay or book. Biscuit CRM shows how many reach each page, so you can see where they give up. There are no cookies, and nobody’s followed.</p>
        <button onClick={() => setEditing(newFunnel(business))} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New funnel</button>
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} className={`p-2.5 rounded-lg text-xs border ${note.ok ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/30' : 'bg-rose-500/10 text-rose-200 border-rose-500/30'}`}>{note.text}</div>}
      {!relay && <ConnectRelay onDone={() => setRelay(true)} />}
      {live && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Period" className="flex gap-1">{PERIODS.map(([x, label]) => <button key={label} aria-pressed={days === x} onClick={() => setDays(x)} className={`${btn} ${days === x ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>{label}</button>)}</div>
          <button onClick={count} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className="w-3 h-3" /> Update</button>
        </div>
      )}
      {visits.problem && <p role="alert" className="text-xs text-amber-200">{visits.problem}</p>}
      {!d.funnels.length && <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No funnels yet. Start one: it comes with three pages, and you can see how they look before connecting a relay.</div>}

      {d.funnels.map((f) => (
        <article key={f.id} aria-label={f.name} className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="text-sm font-bold text-white">{f.name}</h3><p className="text-[11px] text-slate-400">{f.publishedAt ? 'Live' : 'Not live'} · {f.steps.length} pages{f.publishedAt && f.updatedAt > f.publishedAt ? ' · changes not published yet' : ''}</p></div>
            <button onClick={() => setEditing(f)} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
          </div>
          {f.publishedAt && f.url ? <>
            <Figures f={f} forms={d.forms} visits={visits.list} enquiries={d.enquiries} contacts={contacts} invoices={invoices} since={since} />
            <div className="flex flex-wrap gap-2">
              <a href={f.url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open it</a>
              <CopyButton label="Copy the link" text={f.url} />
              <TaggedLink url={f.url} />
              <button disabled={busy} onClick={() => { if (confirm(`Take “${f.name}” off the web? Anyone part-way through will see that it’s gone. Your forms stay live, and enquiries are kept.`)) act(async () => { await takeDownFunnel(f.id); return 'It’s off the web.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take down</button>
            </div>
          </> : <button onClick={() => { if (confirm(`Delete “${f.name}”?`)) db.funnels.delete(f.id); }} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /> Delete</button>}
        </article>
      ))}
      {editing && <Editor initial={editing} forms={d.forms} relay={relay} onClose={() => setEditing(null)} onLive={(text) => { setNote({ ok: true, text }); count(); }} />}
    </div>
  );
}

function Figures({ f, forms, visits, enquiries, contacts, invoices, since }: { f: Funnel; forms: WebForm[]; visits: Visits[] | null; enquiries: Enquiry[]; contacts: Contact[]; invoices: Invoice[]; since: string | null }) {
  if (!visits) return <p className="text-[11px] text-slate-400">Counting…</p>;
  const r = funnelFigures(f, { visits, enquiries, contacts, invoices }, since), most = Math.max(1, ...r.steps.map((s) => s.opened));
  return (
    <div className="space-y-2">
      <ol className="space-y-2 text-xs">{r.steps.map((s, i) => (
        <li key={s.key} className="space-y-1">
          <div className="flex flex-wrap justify-between gap-x-3"><span className="font-semibold text-slate-200">{i + 1}. {titleOf(f.steps[i], forms)}</span><span className="tabular-nums text-slate-400">{n(s.opened)} opened{s.enquiries !== undefined ? ` · ${n(s.enquiries)} sent` : ''}{s.wentOn !== null ? ` · ${s.wentOn}% went on` : ''}</span></div>
          <div aria-hidden="true" className="h-2 rounded bg-slate-800"><div className={`h-2 rounded ${s.key === r.worst ? 'bg-amber-400' : 'bg-rose-500'}`} style={{ width: `${(s.opened / most) * 100}%` }} /></div>
          {s.key === r.worst && <p className="text-[11px] text-amber-200">This page loses the biggest share of people, so try changing it first.</p>}
        </li>
      ))}</ol>
      <p className="text-xs text-slate-300">{r.out !== null && <>{n(r.out)} pressed the last button · </>}{n(r.enquiries)} {r.enquiries === 1 ? 'enquiry' : 'enquiries'} · {n(r.bought)} bought since · {formatMoney(r.paid, home())} paid</p>
      <p className="text-[11px] text-slate-500">Openings, not people: someone who comes back counts twice. Percentages appear after 30 openings.</p>
    </div>
  );
}

function Editor({ initial, forms, relay, onClose, onLive }: { initial: Funnel; forms: WebForm[]; relay: boolean; onClose: () => void; onLive: (text: string) => void }) {
  const [f, setF] = useState(initial);
  const [at, setAt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = forms.filter((x) => x.publishedAt), booking = ready.filter((x) => x.booking && x.url);
  const problems = funnelProblems(f);
  const step = f.steps[Math.min(at, f.steps.length - 1)], i = f.steps.indexOf(step);
  const put = (p: object) => setF((was) => ({ ...was, steps: was.steps.map((s, k) => (k === i ? { ...s, ...p } as FunnelStep : s)) }));
  const move = (by: number) => { const steps = [...f.steps]; [steps[i], steps[i + by]] = [steps[i + by], steps[i]]; setF({ ...f, steps }); setAt(i + by); };
  // Before a last page that leaves, because nothing can come after it.
  const add = (kind: FunnelStep['kind']) => { const s = newStep(kind), end = kind !== 'link' && f.steps[f.steps.length - 1]?.kind === 'link' ? f.steps.length - 1 : f.steps.length; setF({ ...f, steps: [...f.steps.slice(0, end), s, ...f.steps.slice(end)] }); setAt(end); };
  const save = async () => { await db.funnels.put({ ...f, name: f.name.trim() || 'Untitled funnel', updatedAt: new Date().toISOString() }); onClose(); };
  const live = async () => { setBusy(true); setError(''); try { await publishFunnel(f); onLive(`“${f.name.trim()}” is live.`); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const { funnel } = cleanFunnel(f), shown = funnel.steps[i], form = step?.kind === 'form' ? forms.find((x) => x.id === step.formId) : undefined;
  const preview = !shown ? '' : shown.kind === 'form' ? (form ? renderForm(form) : '') : renderStep(funnel, shown, shown.kind === 'link' || i < f.steps.length - 1 ? '#' : null);
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Funnel">
      <div className="w-full max-w-5xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl text-[11px] text-slate-400">
        <div className="flex items-center justify-between mb-3"><h2 className="text-sm font-bold text-white">{f.name || 'New funnel'}</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button></div>
        {error && <div role="alert" className="mb-3 p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <label className="block space-y-1">Name, for you<input className={input} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
              <label className="block space-y-1">Your business name<input className={input} value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} /></label>
              <label className="block space-y-1">Colour<input type="color" className="block h-8 w-12 rounded border border-slate-800 bg-slate-950" value={f.colour} onChange={(e) => setF({ ...f, colour: e.target.value })} /></label>
            </div>
            <ol className="space-y-1" aria-label="Pages">{f.steps.map((s, k) => <li key={s.key}><button aria-pressed={k === i} onClick={() => setAt(k)} className={`w-full text-left rounded-lg border px-3 py-2 text-xs ${k === i ? 'border-rose-400 bg-slate-950 text-white' : 'border-slate-800 text-slate-300'}`}>{k + 1}. {s.kind === 'form' && !s.formId ? 'A form: choose which' : titleOf(s, forms)}</button></li>)}</ol>
            {f.steps.length < MAX_STEPS && <div className="flex flex-wrap items-center gap-1.5">Add:<button onClick={() => add('page')} className={`${btn} bg-slate-800 text-slate-200`}><FileText className="w-3 h-3" /> A page</button><button onClick={() => add('form')} className={`${btn} bg-slate-800 text-slate-200`}><ListChecks className="w-3 h-3" /> A form</button>{f.steps[f.steps.length - 1]?.kind !== 'link' && <button onClick={() => add('link')} className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> A last page to pay or book</button>}</div>}
            {step && <section aria-label={`Page ${i + 1}`} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between"><b className="text-xs text-white">Page {i + 1}</b><span className="flex gap-1">
                <button disabled={i === 0} onClick={() => move(-1)} aria-label={`Move page ${i + 1} up`} className={`${btn} bg-slate-800 text-slate-200`}><ArrowUp className="w-3 h-3" /></button>
                <button disabled={i === f.steps.length - 1} onClick={() => move(1)} aria-label={`Move page ${i + 1} down`} className={`${btn} bg-slate-800 text-slate-200`}><ArrowDown className="w-3 h-3" /></button>
                <button disabled={f.steps.length < 2} onClick={() => { setF({ ...f, steps: f.steps.filter((_, k) => k !== i) }); setAt(Math.max(0, i - 1)); }} aria-label={`Remove page ${i + 1}`} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /></button>
              </span></div>
              {step.kind === 'form' ? (
                ready.length ? <label className="block space-y-1">Which form<select className={input} value={step.formId} onChange={(e) => put({ formId: e.target.value })}><option value="">Choose…</option>{ready.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}{step.formId && !ready.some((x) => x.id === step.formId) && <option value={step.formId}>{form ? `${form.name} (not live)` : 'A form that’s gone'}</option>}</select><span className="block">Change its questions under Website forms. If you’re trying two versions of it, people here only see version A.</span></label>
                  : <p className="text-xs text-amber-200">You haven’t got a live form yet. Save this for later, then make one under Website forms.</p>
              ) : <>
                <label className="block space-y-1">Heading<input className={input} maxLength={120} placeholder="What you’re offering, in one line" value={step.title} onChange={(e) => put({ title: e.target.value })} /></label>
                <label className="block space-y-1">Words<textarea rows={4} maxLength={3000} className={input} placeholder="Who it’s for, and what they get" value={step.words} onChange={(e) => put({ words: e.target.value })} /></label>
                <label className="block space-y-1">Short points, one on each line (optional)<textarea rows={3} className={input} value={step.points.join('\n')} onChange={(e) => put({ points: e.target.value.split('\n').slice(0, 8) })} /></label>
                {(step.kind === 'link' || i < f.steps.length - 1) && <label className="block space-y-1">What the button says<input className={input} maxLength={40} value={step.button} onChange={(e) => put({ button: e.target.value })} /></label>}
                {step.kind === 'link' && <>
                  <label className="block space-y-1">Where the button goes<input type="url" className={input} placeholder="https://" value={step.url} onChange={(e) => put({ url: e.target.value })} /><span className="block">For a payment, make a Payment Link in your own Stripe account and paste it here. Say the full price on this page, including VAT.</span></label>
                  {booking.length > 0 && <div className="flex flex-wrap items-center gap-1.5">Or your booking page:{booking.map((x) => <button key={x.id} onClick={() => put({ url: bookingLink(x) })} className={`${btn} bg-slate-800 text-slate-200`}>{x.name}</button>)}</div>}
                </>}
              </>}
            </section>}
          </div>
          <div className="space-y-3">
            {preview ? <iframe title="How it will look" sandbox="" srcDoc={preview} className="w-full h-[520px] rounded-xl border border-slate-700 bg-white" /> : <p className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-xs">Choose a form to see this page.</p>}
            {problems.length > 0 && <ul className="list-disc pl-4 text-xs text-amber-200">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            <div className="flex justify-end gap-2"><button onClick={save} className={`${btn} bg-slate-800 text-slate-200`}>Save for later</button><button disabled={busy || !relay || problems.length > 0} onClick={live} className={`${btn} bg-rose-600 text-white`}>{f.publishedAt ? 'Publish changes' : 'Put it live'}</button></div>
            {!relay && <p className="text-right">Connect your relay to put it live.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
