'use client';

// Marketing → Surveys: ask customers how it went by a link of their own, see
// what they said, and call back the ones who weren't happy.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { Check, Mail, PhoneCall, Plus, RefreshCw, Star, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { openTicket } from '../packages/storage/src/customerTickets';
import { newRecordId } from '../packages/storage/src/contract/ids';
import type { Job } from '../packages/storage/src/jobs';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import type { Suppression } from '../packages/storage/src/marketing';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { cleanSurvey, MAX_QUESTIONS, renderSurvey, Survey, SurveyQuestion } from '../packages/storage/src/surveys';
import { askBlock, inviteCustomer, needsCall, newSurvey, publishSurvey, surveyProblems, SurveyInvite, SurveyResponse, surveyResult, takeDownSurvey, whoToAsk } from '../packages/storage/src/surveyStore';
import { collectEnquiries } from '../packages/storage/src/webFormStore';
import { ConnectRelay } from './WebForms';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const when = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = (c: Contact) => c.company || c.name;
const tone = (n: number) => (n <= 2 ? 'text-rose-300' : n === 3 ? 'text-amber-300' : 'text-emerald-300');

interface Data { surveys: Survey[]; invites: SurveyInvite[]; responses: SurveyResponse[]; jobs: Job[]; orders: any[]; suppressions: Suppression[] }

export default function Surveys({ business, contacts, by, onOpenContact }: { business: string; contacts: Contact[]; by: string; onOpenContact?: (c: Contact) => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  const [editing, setEditing] = useState<Survey | null>(null);
  const [chosen, setChosen] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [canSend, setCanSend] = useState(false);
  useEffect(() => { mailStatus().then((m) => setCanSend(m.canSend)).catch(() => {}); }, []);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [surveys, invites, responses, jobs, orders, suppressions] = await Promise.all([db.surveys.toArray(), db.surveyInvites.toArray(), db.surveyResponses.toArray(), db.jobs.toArray(), db.table('dispatchOrders').toArray(), db.marketingSuppressions.toArray()]);
      return { surveys, invites, responses, jobs, orders, suppressions };
    }).subscribe({ next: setD, error: () => setFailed(true) });
    return () => s.unsubscribe();
  }, []);
  if (failed) return <p role="alert" className="text-xs text-rose-300">Surveys couldn’t be loaded. Reload the page to try again.</p>;
  if (!d) return <p className="text-xs text-slate-400">Loading surveys…</p>;

  const live = d.surveys.filter((s) => s.publishedAt);
  const survey = live.find((s) => s.id === chosen) ?? live[0];
  const due = whoToAsk({ ...d, contacts });
  const suppressed = new Set(d.suppressions.map((s) => s.id));
  const others = contacts.filter((c) => !askBlock(c, d.invites, suppressed) && !due.some((x) => x.contact.id === c.id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  /** Sends one, or opens it in their mail app. */
  const send = async (c: Contact, about?: string) => {
    const m = await inviteCustomer(survey.id, c.id!, about, by);
    if (!canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return; }
    try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); } catch (e) { await m.forget(); throw e; }
  };
  const ask = (c: Contact, about?: string) => act(async () => { await send(c, about); return canSend ? `Sent to ${nameOf(c)}.` : `An email to ${nameOf(c)} has opened in your mail app. Press send there.`; });
  const askAll = () => act(async () => {
    let n = 0;
    for (const x of due) { try { await send(x.contact, x.about); n++; } catch (e) { throw new Error(`Sent ${n}, then stopped at ${nameOf(x.contact)}: ${e instanceof Error ? e.message : e}`); } }
    return `Sent ${n}.`;
  });
  const invite = new Map(d.invites.map((i) => [i.id, i]));
  const replies = [...d.responses].sort((a, b) => Number(needsCall(b)) - Number(needsCall(a)) || b.receivedAt.localeCompare(a.receivedAt));
  const handled = (r: SurveyResponse) => db.surveyResponses.update(r.id, { handled: true, updatedAt: new Date().toISOString() });
  const ticket = (r: SurveyResponse, i?: SurveyInvite) => act(async () => {
    const c = contacts.find((x) => x.id === i?.contactId);
    const t = await openTicket({ contactId: c?.id, customerName: i?.customerName || 'Customer', company: c?.company, accountNumber: c?.accountNumber, type: 'Complaint', priority: 'High', description: [`Scored us ${r.score} out of 5${i?.about ? ` for ${i.about}` : ''}.`, ...r.answers.map((a) => `${a.label} ${a.value}`)].join('\n') }, by);
    await handled(r);
    return `Ticket ${t.ticketNumber} opened for Customer Services.`;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-400 max-w-2xl">Ask customers how it went. Each gets a link of their own by email, and their answers come back here and to their record. Nobody is asked more than once in 30 days, and people who’ve asked not to be emailed are left out.</p>
        <button onClick={() => setEditing(newSurvey(business))} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New survey</button>
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} className={`p-2.5 rounded-lg text-xs border ${note.ok ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/30' : 'bg-rose-500/10 text-rose-200 border-rose-500/30'}`}>{note.text}</div>}
      {!relay && <ConnectRelay onDone={() => setRelay(true)} />}

      {!d.surveys.length ? <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No surveys yet. Start one: it’s already written, so you only need to check it.</div> : (
        <div className="grid md:grid-cols-2 gap-3">{[...d.surveys].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((s) => {
          const r = surveyResult(s.id, d.invites, d.responses);
          return (
            <article key={s.id} className={`${card} flex items-start justify-between gap-2`}>
              <div><h3 className="text-sm font-bold text-white">{s.title}</h3><p className="text-[11px] text-slate-400">{s.publishedAt ? 'Live' : 'Not live'} · {r.asked} asked, {r.replied} replied{r.average != null ? ` · average ${r.average} out of 5` : ''}{s.publishedAt && s.updatedAt > s.publishedAt ? ' · changes not published yet' : ''}</p></div>
              <div className="flex gap-1">
                <button onClick={() => setEditing(s)} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
                {s.publishedAt ? <button disabled={busy} onClick={() => { if (confirm(`Take “${s.title}” off the web? Links already sent will say it has finished. Replies are kept.`)) act(async () => { await takeDownSurvey(s.id); return 'It’s off the web.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take down</button>
                  : !r.asked && <button aria-label={`Delete ${s.title}`} onClick={() => { if (confirm(`Delete “${s.title}”?`)) db.surveys.delete(s.id); }} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /></button>}
              </div>
            </article>
          );
        })}</div>
      )}

      {survey && (
        <section className={`${card} space-y-3`} aria-label="Who to ask">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Mail className="w-4 h-4 text-rose-400" /> Who to ask</h3>
            <div className="flex flex-wrap gap-2">
              {live.length > 1 && <select aria-label="Which survey" className={`${input} !w-auto`} value={survey.id} onChange={(e) => setChosen(e.target.value)}>{live.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>}
              {canSend && due.length > 1 && <button disabled={busy} onClick={() => { if (confirm(`Email all ${due.length} of them now?`)) askAll(); }} className={`${btn} bg-rose-600 text-white`}>Ask all {due.length}</button>}
            </div>
          </div>
          {!due.length ? <p className="text-xs text-slate-500">Nobody waiting. Customers appear here once a job is finished or an order goes out.</p> : (
            <ul className="divide-y divide-slate-800 text-xs">{due.map((x) => <li key={x.about} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><b className="text-white">{nameOf(x.contact)}</b> <span className="text-slate-400">· {x.what}, {when(x.on)}</span></span><button disabled={busy} onClick={() => ask(x.contact, x.about)} className={`${btn} bg-slate-800 text-slate-200`}>Ask</button></li>)}</ul>
          )}
          {others.length > 0 && <div className="flex gap-2"><select aria-label="Ask someone else" className={`${input} max-w-xs`} value={other} onChange={(e) => setOther(e.target.value)}><option value="">Ask someone else…</option>{others.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select><button disabled={busy || !other} onClick={() => { const c = others.find((x) => String(x.id) === other); setOther(''); if (c) ask(c); }} className={`${btn} bg-slate-800 text-slate-200`}>Ask</button></div>}
        </section>
      )}

      <section className={`${card} space-y-3`} aria-label="Replies">
        <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Star className="w-4 h-4 text-rose-400" /> Replies</h3>{relay && <button disabled={busy} onClick={() => act(async () => { const n = d.responses.length; await collectEnquiries(); const m = (await db.surveyResponses.count()) - n; return m ? `${m} new.` : 'Nothing new.'; })} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Check now</button>}</div>
        {!replies.length ? <p className="text-xs text-slate-500">None yet.</p> : <ul className="space-y-2">{replies.slice(0, 100).map((r) => {
          const i = invite.get(r.id), c = contacts.find((x) => x.id === i?.contactId);
          return (
            <li key={r.id} className={`p-3 rounded-lg bg-slate-950/60 border text-xs space-y-2 ${needsCall(r) ? 'border-rose-500/40' : 'border-slate-800'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><b className={tone(r.score)}>{r.score} out of 5</b> <b className="text-white">{i?.customerName ?? 'A customer'}</b> <span className="text-slate-500">{i?.about ? `· ${i.about} ` : ''}· {when(r.receivedAt)}</span></span>
                <span className="flex flex-wrap gap-1">
                  {c && onOpenContact && <button onClick={() => onOpenContact(c)} className={`${btn} bg-slate-800 text-slate-200`}>Open customer</button>}
                  {needsCall(r) && <><button disabled={busy} onClick={() => ticket(r, i)} className={`${btn} bg-slate-800 text-slate-200`}>Open a ticket</button><button onClick={() => handled(r)} className={`${btn} bg-emerald-600 text-white`}><Check className="w-3 h-3" /> Dealt with</button></>}
                </span>
              </div>
              {needsCall(r) && <p className="flex items-center gap-1 text-rose-200"><PhoneCall className="w-3.5 h-3.5" /> Not happy. Give them a call{c?.phone ? ` on ${c.phone}` : ''}.</p>}
              {r.answers.map((a) => <p key={a.key} className="whitespace-pre-wrap break-words text-slate-200"><span className="text-slate-500">{a.label}</span> {a.value}</p>)}
            </li>
          );
        })}</ul>}
      </section>
      {editing && <Editor initial={editing} relay={relay} onClose={() => setEditing(null)} onLive={(text) => setNote({ ok: true, text })} />}
    </div>
  );
}

function Editor({ initial, relay, onClose, onLive }: { initial: Survey; relay: boolean; onClose: () => void; onLive: (text: string) => void }) {
  const [s, setS] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { survey } = useMemo(() => cleanSurvey(s), [s]);
  const problems = surveyProblems(s);
  const set = (p: Partial<Survey>) => setS((x) => ({ ...x, ...p }));
  const setQ = (key: string, p: Partial<SurveyQuestion>) => set({ questions: s.questions.map((q) => (q.key === key ? { ...q, ...p } : q)) });
  const add = (type: SurveyQuestion['type']) => set({ questions: [...s.questions, { key: `x${newRecordId().replace(/-/g, '').slice(-10)}`, label: '', type, ...(type === 'choice' ? { options: ['', ''] } : {}) }] });
  const save = async () => { await db.surveys.put({ ...s, title: s.title.trim() || 'Untitled survey', updatedAt: new Date().toISOString() }); onClose(); };
  const live = async () => { setBusy(true); setError(''); try { await publishSurvey(s); onLive(`“${s.title}” is live. Choose who to ask below.`); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const text = (k: 'title' | 'question' | 'low' | 'high' | 'business' | 'privacyUrl' | 'subject', label: string, placeholder = '') => <label className="block space-y-1">{label}<input className={input} placeholder={placeholder} value={s[k]} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Survey">
      <div className="w-full max-w-5xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-3"><h2 className="text-sm font-bold text-white">{s.title || 'New survey'}</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button></div>
        {error && <div role="alert" className="mb-3 p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-3 text-[11px] text-slate-400">
            {text('title', 'Heading')}
            <label className="block space-y-1">Introduction (optional)<textarea rows={2} className={input} value={s.intro} onChange={(e) => set({ intro: e.target.value })} /></label>
            {text('question', 'Question scored from 1 to 5')}
            <div className="grid grid-cols-2 gap-2">{text('low', 'What 1 means')}{text('high', 'What 5 means')}</div>
            <div className="space-y-2">
              <div className="text-xs font-bold text-white">More questions (they can skip these)</div>
              {s.questions.map((q, i) => (
                <div key={q.key} className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 space-y-2">
                  <div className="flex items-center gap-1.5"><input aria-label={`Question ${i + 2}`} placeholder="Your question" className={input} value={q.label} onChange={(e) => setQ(q.key, { label: e.target.value })} /><button onClick={() => set({ questions: s.questions.filter((x) => x.key !== q.key) })} aria-label={`Remove question ${i + 2}`} className="p-1 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button></div>
                  {q.type === 'choice' && <label className="block space-y-1">Choices, one on each line<textarea rows={3} className={input} value={(q.options || []).join('\n')} onChange={(e) => setQ(q.key, { options: e.target.value.split('\n').slice(0, 12) })} /></label>}
                </div>
              ))}
              {s.questions.length < MAX_QUESTIONS && <div className="flex items-center gap-1.5">Add:<button onClick={() => add('long')} className={`${btn} bg-slate-800 text-slate-200`}>Written answer</button><button onClick={() => add('choice')} className={`${btn} bg-slate-800 text-slate-200`}>Choice</button></div>}
              <p className="text-[10px] text-slate-500">Don’t ask about anything medical, or for passwords or card details.</p>
            </div>
            <label className="block space-y-1">What they see afterwards<textarea rows={2} className={input} value={s.thanks} onChange={(e) => set({ thanks: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-2">{text('business', 'Your business name')}{text('privacyUrl', 'Link to your privacy notice', 'https://')}</div>
            <div className="text-xs font-bold text-white">The email</div>
            {text('subject', 'Subject')}
            <label className="block space-y-1">Message<textarea rows={8} className={input} value={s.message} onChange={(e) => set({ message: e.target.value })} /><span className="block text-[10px] text-slate-500">{'{name}'} becomes their first name, {'{business}'} your business name and {'{link}'} their link. Keep it to asking how it went: adding an offer makes it marketing, which needs their consent.</span></label>
          </div>
          <div className="space-y-3">
            <iframe title="How it will look" sandbox="" srcDoc={renderSurvey(survey)} className="w-full h-[560px] rounded-xl border border-slate-700 bg-white" />
            {problems.length > 0 && <ul className="list-disc pl-4 text-xs text-amber-200">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            <div className="flex justify-end gap-2"><button onClick={save} className={`${btn} bg-slate-800 text-slate-200`}>Save for later</button><button disabled={busy || !relay || problems.length > 0} onClick={live} className={`${btn} bg-rose-600 text-white`}>{s.publishedAt ? 'Publish changes' : 'Put it live'}</button></div>
            {!relay && <p className="text-right text-[11px] text-slate-400">Connect your relay to put it live.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What this customer has said, for their own panel. Nothing if they haven't replied. */
export function CustomerSurveys({ contactId }: { contactId?: number }) {
  const [rows, setRows] = useState<{ r: SurveyResponse; about?: string }[]>([]);
  useEffect(() => {
    if (contactId == null) { setRows([]); return; }
    const s = liveQuery(async () => {
      const invites = await db.surveyInvites.where('contactId').equals(contactId).toArray();
      const got = await db.surveyResponses.bulkGet(invites.map((i) => i.id));
      return got.flatMap((r, i) => (r ? [{ r, about: invites[i].about }] : [])).sort((a, b) => b.r.receivedAt.localeCompare(a.r.receivedAt));
    }).subscribe({ next: setRows, error: () => setRows([]) });
    return () => s.unsubscribe();
  }, [contactId]);
  if (!rows.length) return null;
  return (
    <div>
      <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">Survey replies</span>
      <ul className="space-y-1.5 text-xs text-slate-200">{rows.slice(0, 5).map(({ r, about }) => <li key={r.id}><b className={tone(r.score)}>{r.score} out of 5</b>{about ? ` for ${about}` : ''}, {when(r.receivedAt)}{r.answers.map((a) => <span key={a.key} className="block whitespace-pre-wrap break-words text-slate-400">{a.label} {a.value}</span>)}</li>)}</ul>
    </div>
  );
}
