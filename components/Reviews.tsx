'use client';

// Marketing → Reviews: ask customers for a public review once the work's done,
// and keep track of what's been said and what still needs an answer.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Check, Copy, ExternalLink, Mail, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import type { Job } from '../packages/storage/src/jobs';
import { mailtoLink, sendMail } from '../packages/storage/src/mailer';
import type { Suppression } from '../packages/storage/src/marketing';
import { addReview, askForReview, needsReply, newPlace, placeProblems, placeResult, PublicReview, ReviewAsk, reviewBlock, reviewLink, ReviewPlace, savePlace, saveReply, whoToAskForReview, wordingWarnings } from '../packages/storage/src/reviews';
import { nowHere } from './SocialPosts';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const when = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = (c: Contact) => c.company || c.name;
const tone = (n: number) => (n <= 2 ? 'text-rose-300' : n === 3 ? 'text-amber-300' : 'text-emerald-300');
const stars = (n: number) => `${n} star${n === 1 ? '' : 's'}`;

interface Data { places: ReviewPlace[]; asks: ReviewAsk[]; reviews: PublicReview[]; jobs: Job[]; orders: any[]; suppressions: Suppression[] }

export default function Reviews({ business, contacts, by, canSend }: { business: string; contacts: Contact[]; by: string; canSend: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<ReviewPlace | null>(null);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [places, asks, reviews, jobs, orders, suppressions] = await Promise.all([db.reviewPlaces.toArray(), db.reviewAsks.toArray(), db.publicReviews.toArray(), db.jobs.toArray(), db.table('dispatchOrders').toArray(), db.marketingSuppressions.toArray()]);
      return { places: places.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), asks, reviews, jobs, orders, suppressions };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  if (failed) return <p role="alert" className="text-xs text-rose-300">Reviews couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading reviews…</p>;

  const place = d.places.find((p) => p.id === chosen) ?? d.places[0];
  const due = whoToAskForReview({ ...d, contacts });
  const suppressed = new Set(d.suppressions.map((s) => s.id));
  const others = contacts.filter((c) => !reviewBlock(c, d.asks, suppressed) && !due.some((x) => x.contact.id === c.id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  /** Sends one, or opens it in their mail app. */
  const send = async (c: Contact, about?: string) => {
    const m = await askForReview(place.id, c.id!, about, business, by);
    if (!canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return; }
    try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); } catch (e) { await m.forget(); throw e; }
  };
  const ask = (c: Contact, about?: string) => act(async () => { await send(c, about); return canSend ? `Sent to ${nameOf(c)}.` : `An email to ${nameOf(c)} has opened in your mail app. Press send there.`; });
  const askAll = () => act(async () => {
    let n = 0;
    for (const x of due) { try { await send(x.contact, x.about); n++; } catch (e) { throw new Error(`Sent ${n}, then stopped at ${nameOf(x.contact)}: ${e instanceof Error ? e.message : e}`); } }
    return `Sent ${n}.`;
  });
  const remove = (p: ReviewPlace) => { if (confirm(`Remove ${p.name}? The reviews you’ve added from it go too. Nothing changes on ${p.name} itself.`)) act(async () => { await db.transaction('rw', db.reviewPlaces, db.publicReviews, async () => { await db.publicReviews.where('placeId').equals(p.id).delete(); await db.reviewPlaces.delete(p.id); }); return `${p.name} removed.`; }); };
  const reviews = [...d.reviews].sort((a, b) => Number(needsReply(b)) - Number(needsReply(a)) || b.on.localeCompare(a.on));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-400 max-w-2xl">Ask customers for a public review once the work’s done. Ask everyone, not only the happy ones, and don’t offer anything for it: Google can take your reviews down for either. Nobody is asked more than once in 90 days, and people who’ve asked not to be emailed are left out.</p>
        <button onClick={() => setEditing(newPlace())} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> Add a review page</button>
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} className={`p-2.5 rounded-lg text-xs border ${note.ok ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/30' : 'bg-rose-500/10 text-rose-200 border-rose-500/30'}`}>{note.text}</div>}

      {!d.places.length ? <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">Add the page where customers leave reviews, such as Google or Trustpilot. The email’s already written, so you only need the link.</div> : (
        <div className="grid md:grid-cols-2 gap-3">{d.places.map((p) => {
          const r = placeResult(p.id, d.asks, d.reviews), link = reviewLink(p.url);
          return (
            <article key={p.id} className={`${card} flex items-start justify-between gap-2`}>
              <div><h3 className="text-sm font-bold text-white">{p.name}</h3><p className="text-[11px] text-slate-400">{r.asked} asked · {r.added} added here{r.average != null ? ` · those average ${r.average} out of 5` : ''}</p></div>
              <div className="flex gap-1">
                {link && <a href={link} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open</a>}
                <button aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)} className={`${btn} bg-slate-800 text-slate-200`}><Pencil className="w-3 h-3" /></button>
                <button aria-label={`Remove ${p.name}`} onClick={() => remove(p)} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </article>
          );
        })}</div>
      )}

      {place && (
        <section className={`${card} space-y-3`} aria-label="Who to ask">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Mail className="w-4 h-4 text-rose-400" /> Who to ask</h3>
            <div className="flex flex-wrap gap-2">
              {d.places.length > 1 && <select aria-label="Which review page" className={`${input} !w-auto`} value={place.id} onChange={(e) => setChosen(e.target.value)}>{d.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
              {canSend && due.length > 1 && <button disabled={busy} onClick={() => { if (confirm(`Email all ${due.length} of them now?`)) askAll(); }} className={`${btn} bg-rose-600 text-white`}>Ask all {due.length}</button>}
            </div>
          </div>
          {!due.length ? <p className="text-xs text-slate-400">Nobody waiting. Customers appear here once a job is finished or an order goes out.</p> : (
            <ul className="divide-y divide-slate-800 text-xs">{due.map((x) => <li key={x.about} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><b className="text-white">{nameOf(x.contact)}</b> <span className="text-slate-400">· {x.what}, {when(x.on)}</span></span><button disabled={busy} aria-label={`Ask ${nameOf(x.contact)}`} onClick={() => ask(x.contact, x.about)} className={`${btn} bg-slate-800 text-slate-200`}>Ask</button></li>)}</ul>
          )}
          {others.length > 0 && <div className="flex gap-2"><select aria-label="Ask someone else" className={`${input} max-w-xs`} value={other} onChange={(e) => setOther(e.target.value)}><option value="">Ask someone else…</option>{others.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select><button disabled={busy || !other} onClick={() => { const c = others.find((x) => String(x.id) === other); setOther(''); if (c) ask(c); }} className={`${btn} bg-slate-800 text-slate-200`}>Ask</button></div>}
        </section>
      )}

      {place && (
        <section className={`${card} space-y-3`} aria-label="What’s been said">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Star className="w-4 h-4 text-rose-400" /> What’s been said</h3><button onClick={() => setAdding(true)} className={`${btn} bg-slate-800 text-slate-200`}><Plus className="w-3 h-3" /> Add one you’ve had</button></div>
          {adding && <AddReview places={d.places} start={place.id} onClose={() => setAdding(false)} onAdd={(r) => act(async () => { await addReview(r, by); setAdding(false); return 'Added.'; })} />}
          {!reviews.length ? <p className="text-xs text-slate-400">None added yet. Biscuit CRM can’t read review sites, so copy them in when you get one, and it’ll remind you to answer.</p> : <ul className="space-y-2">{reviews.slice(0, 100).map((r) => <OneReview key={r.id} r={r} place={d.places.find((p) => p.id === r.placeId)} act={act} busy={busy} />)}</ul>}
        </section>
      )}
      {editing && <Editor initial={editing} onClose={() => setEditing(null)} onSaved={(n) => setNote({ ok: true, text: `${n} saved.` })} />}
    </div>
  );
}

function OneReview({ r, place, act, busy }: { r: PublicReview; place?: ReviewPlace; act: (f: () => Promise<string>) => void; busy: boolean }) {
  const [reply, setReply] = useState<string | null>(null);
  const link = place && reviewLink(place.url);
  return (
    <li className={`p-3 rounded-lg bg-slate-950/60 border text-xs space-y-2 ${needsReply(r) ? 'border-amber-500/40' : 'border-slate-800'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><b className={tone(r.stars)}>{stars(r.stars)}</b> <b className="text-white">{r.who}</b> <span className="text-slate-400">· {place?.name ?? 'A page you’ve removed'} · {when(r.on)}</span></span>
        <span className="flex flex-wrap gap-1">
          {reply === null && <button onClick={() => setReply(r.reply || '')} className={`${btn} bg-slate-800 text-slate-200`}>{needsReply(r) ? 'Answer it' : 'Change your answer'}</button>}
          <button aria-label={`Remove the review from ${r.who}`} onClick={() => { if (confirm('Remove it from Biscuit CRM? It stays on the review site.')) act(async () => { await db.publicReviews.delete(r.id); return 'Removed.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /></button>
        </span>
      </div>
      {r.text && <p className="whitespace-pre-wrap break-words text-slate-200">{r.text}</p>}
      {reply === null ? r.reply && <p className="whitespace-pre-wrap break-words text-slate-400"><b>{needsReply(r) ? 'Your answer so far:' : 'You said:'}</b> {r.reply}</p> : (
        <div className="space-y-2">
          <label className="block space-y-1 text-slate-400">Your answer<textarea rows={4} className={input} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
          <p className="text-[11px] text-slate-400">Everyone can read this. Don’t say what they bought or anything private about them. If something went wrong, offer to sort it out by phone.</p>
          <div className="flex flex-wrap gap-1">
            <button disabled={!reply.trim() || busy} onClick={() => act(async () => { await saveReply(r.id, reply, false); await navigator.clipboard.writeText(reply.trim()); return 'Copied. Paste it on the review site, then press I’ve posted it.'; })} className={`${btn} bg-slate-800 text-slate-200`}><Copy className="w-3 h-3" /> Copy it</button>
            {link && <a href={link} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open {place!.name}</a>}
            <button disabled={busy} onClick={() => act(async () => { await saveReply(r.id, reply, true); setReply(null); return 'Done.'; })} className={`${btn} bg-emerald-600 text-white`}><Check className="w-3 h-3" /> {reply.trim() ? 'I’ve posted it' : 'No answer needed'}</button>
            <button onClick={() => setReply(null)} className={`${btn} text-slate-400`}>Cancel</button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddReview({ places, start, onAdd, onClose }: { places: ReviewPlace[]; start: string; onAdd: (r: Pick<PublicReview, 'placeId' | 'stars' | 'who' | 'text' | 'on'>) => void; onClose: () => void }) {
  const today = nowHere().slice(0, 10);
  const [r, setR] = useState({ placeId: start, stars: 0, who: '', text: '', on: today });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onAdd(r); }} className="grid sm:grid-cols-2 gap-2 p-3 rounded-lg border border-slate-800 bg-slate-950/60 text-[11px] text-slate-400">
      <label className="block space-y-1">Where<select className={input} value={r.placeId} onChange={(e) => setR({ ...r, placeId: e.target.value })}>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="block space-y-1">Stars<select required className={input} value={r.stars || ''} onChange={(e) => setR({ ...r, stars: Number(e.target.value) })}><option value="">Choose…</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{stars(n)}</option>)}</select></label>
      <label className="block space-y-1">Name on it<input className={input} maxLength={120} value={r.who} onChange={(e) => setR({ ...r, who: e.target.value })} /></label>
      <label className="block space-y-1">Day it was left<input type="date" required max={today} className={input} value={r.on} onChange={(e) => setR({ ...r, on: e.target.value })} /></label>
      <label className="block space-y-1 sm:col-span-2">What they said<textarea rows={3} maxLength={5000} className={input} value={r.text} onChange={(e) => setR({ ...r, text: e.target.value })} /></label>
      <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" onClick={onClose} className={`${btn} bg-slate-800 text-slate-200`}>Cancel</button><button type="submit" className={`${btn} bg-rose-600 text-white`}>Add it</button></div>
    </form>
  );
}

function Editor({ initial, onClose, onSaved }: { initial: ReviewPlace; onClose: () => void; onSaved: (name: string) => void }) {
  const [p, setP] = useState(initial);
  const [error, setError] = useState('');
  const problems = placeProblems(p), warnings = wordingWarnings(p);
  const set = (x: Partial<ReviewPlace>) => setP((was) => ({ ...was, ...x }));
  const save = async () => { setError(''); try { await savePlace(p); onSaved(p.name.trim()); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Review page">
      <div className="w-full max-w-xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3 text-[11px] text-slate-400">
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-white">Where customers leave a review</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button></div>
        {error && <div role="alert" className="p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <label className="block space-y-1">Name<input className={input} maxLength={60} value={p.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="block space-y-1">Link to write a review<input className={input} type="url" placeholder="https://" value={p.url} onChange={(e) => set({ url: e.target.value })} /><span className="block">For Google, open your Business Profile and choose the option to ask for reviews. It gives you a link to copy.</span></label>
        <label className="block space-y-1">Email subject<input className={input} value={p.subject} onChange={(e) => set({ subject: e.target.value })} /></label>
        <label className="block space-y-1">Email<textarea rows={11} className={input} value={p.message} onChange={(e) => set({ message: e.target.value })} /><span className="block">{'{name}'} becomes their first name, {'{business}'} your business name and {'{link}'} the link.</span></label>
        {warnings.map((w) => <p key={w} className="flex gap-1.5 text-xs text-amber-200"><AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {w}</p>)}
        {problems.length > 0 && <ul className="list-disc pl-4 text-xs text-amber-200">{problems.map((x) => <li key={x}>{x}</li>)}</ul>}
        <div className="flex justify-end gap-2"><button onClick={onClose} className={`${btn} bg-slate-800 text-slate-200`}>Cancel</button><button disabled={problems.length > 0} onClick={save} className={`${btn} bg-rose-600 text-white`}>Save</button></div>
      </div>
    </div>
  );
}
