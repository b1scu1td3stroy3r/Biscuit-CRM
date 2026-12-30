'use client';

// Marketing → Website forms: build a form, put it live on the business's own
// relay, and deal with what people send.

import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { ArrowDown, ArrowUp, Check, Copy, ExternalLink, Globe, Inbox, Plus, RefreshCw, Trash2, UserCheck, X } from 'lucide-react';
import { country, dayHere, locale } from '../packages/storage/src/country';
import { db, Contact } from '../packages/storage/src/db';
import type { Campaign } from '../packages/storage/src/marketing';
import { loadRelaySettings, saveRelaySettings, testRelay } from '../packages/storage/src/relayClient';
import { newTest, Openings, Side, SideResult, testResult } from '../packages/storage/src/abTest';
import { cleanForm, FieldType, FormTest, FormField, MAX_FIELDS, renderForm, POSTCODE_FIELD, STANDARD_FIELDS, versionB, WebForm } from '../packages/storage/src/webForms';
import { Booking, LENGTHS, newBooking, sayDay, sayTime } from '../packages/storage/src/booking';
import { calendarChoices, calendarHere, chooseCalendar, sendBusyNow } from '../packages/storage/src/bookings';
import { useOwnFields } from './OwnFields';
import ResultEditor, { newCalc, newQuiz } from './ResultEditor';
import { ourBankHolidays } from '../packages/storage/src/leaveSettings';
import { tagOf } from '../packages/storage/src/visits';
import { bookingLink, chatCode, collectEnquiries, embedCode, endTest, Enquiry, loadOpenings, markSpam, newField, newWebForm, ownQuestion, publishForm, takeDown } from '../packages/storage/src/webFormStore';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-rose-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const SOURCES = ['Website', 'Event', 'Social media', 'Advert', 'Other'];
const TYPES: [FieldType, string][] = [['text', 'Short answer'], ['long', 'Long answer'], ['choice', 'Choice'], ['number', 'Number']];
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const GUIDE = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM/tree/main/workers/webhook-relay#deploy';

function useLive<T>(query: () => Promise<T[]>): T[] | undefined {
  const [rows, setRows] = useState<T[]>();
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setRows, error: () => setRows([]) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return rows;
}

export default function WebForms({ campaigns, business, contacts, onOpenContact }: { campaigns: Campaign[]; business: string; contacts: Contact[]; onOpenContact?: (c: Contact) => void }) {
  const forms = useLive<WebForm>(() => db.webForms.toArray());
  const enquiries = useLive<Enquiry>(() => db.enquiries.filter((e) => !e.via).toArray());
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  const [editing, setEditing] = useState<WebForm | null>(null);
  const [show, setShow] = useState<'new' | 'done' | 'spam'>('new');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openings, setOpenings] = useState<{ list: Openings[] | null; problem: string }>({ list: null, problem: '' });
  const testing = (forms || []).filter(f => f.url && f.test?.id).map(f => f.test!.id).join();
  const fetchOpenings = () => { if (loadRelaySettings()) loadOpenings().then(list => setOpenings({ list, problem: '' }), e => setOpenings({ list: null, problem: e.message })); };
  useEffect(() => { if (testing) fetchOpenings(); }, [testing]);
  if (!forms || !enquiries) return <div className="text-xs text-slate-400">Loading website forms…</div>;

  const act = async (f: () => Promise<string | void>) => {
    setBusy(true); setNote(null);
    try { const text = await f(); if (text) setNote({ ok: true, text }); } catch (e: any) { setNote({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const check = () => act(async () => { const n = await collectEnquiries(); return n ? `${n} new ${n === 1 ? 'enquiry' : 'enquiries'}.` : 'Nothing new.'; });
  const list = enquiries.filter(e => e.status === show).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const count = (s: Enquiry['status']) => enquiries.filter(e => e.status === s).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs text-slate-400 max-w-2xl">A form for your website, or a page of its own to link to. Each enquiry becomes a lead here. It waits, encrypted, on your own relay until Biscuit CRM is next open, for up to 7 days.</p>
        <div className="flex flex-wrap gap-2"><button onClick={() => setEditing(newWebForm(business))} className={`${btn} bg-rose-600 hover:bg-rose-500 text-white`}><Plus className="w-3.5 h-3.5" /> New form</button><button onClick={() => setEditing(newQuiz(business))} className={`${btn} bg-slate-800 text-slate-200`}><Plus className="w-3.5 h-3.5" /> New quiz</button><button onClick={() => setEditing(newCalc(business))} className={`${btn} bg-slate-800 text-slate-200`}><Plus className="w-3.5 h-3.5" /> New calculator</button></div>
      </div>
      {note && <div role="status" className={`p-2.5 rounded-lg text-xs border ${note.ok ? 'bg-emerald-500/10 text-emerald-200 border-emerald-500/30' : 'bg-rose-500/10 text-rose-200 border-rose-500/30'}`}>{note.text}</div>}
      {!relay && <ConnectRelay onDone={() => setRelay(true)} />}

      {forms.length === 0 ? (
        <div className="p-10 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">No forms yet. You can design one and see how it looks before connecting a relay.</div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {[...forms].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(f => (
            <article key={f.id} className={`${card} space-y-3`}>
              <div className="flex items-start justify-between gap-2">
                <div><h3 className="text-sm font-bold text-white">{f.name}</h3><p className="text-[11px] text-slate-400">{f.url ? ['Live', f.chat && (f.answers ? 'with chat and automatic replies' : 'with chat'), f.booking && 'with bookings', f.result && (f.result.kind === 'quiz' ? 'a quiz' : 'a calculator'), f.test?.id && 'trying two versions'].filter(Boolean).join(', ') : 'Not live'} · {(n => `${n} ${n === 1 ? 'enquiry' : 'enquiries'}`)(enquiries.filter(e => e.formId === f.id && e.status !== 'spam').length)}{f.url && f.updatedAt > (f.publishedAt || '') ? ' · changes not published yet' : ''}</p></div>
                <button onClick={() => setEditing(f)} className={`${btn} bg-slate-800 text-slate-200`}>Edit</button>
              </div>
              {f.url ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <a href={f.url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open the page</a>
                    <CopyButton label="Copy the link" text={f.url} /><CopyButton label="Copy the code for my website" text={embedCode(f)} />
                    {f.booking && f.publishedAt && <><a href={bookingLink(f)} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800 text-slate-200`}><ExternalLink className="w-3 h-3" /> Open the booking page</a><CopyButton label="Copy the booking link" text={bookingLink(f)} /></>}
                    {f.chat && f.publishedAt && <CopyButton label="Copy the chat button code" text={chatCode(f)} />}
                    <TaggedLink url={f.url} booking={f.booking && f.publishedAt ? bookingLink(f) : undefined} />
                    <button disabled={busy} onClick={() => { if (confirm(`Take “${f.name}” off the web? Anyone with the link will see that it’s gone. Enquiries you already have are kept.`)) act(async () => { await takeDown(f.id); return 'It’s off the web.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Take down</button>
                  </div>
                </div>
              ) : <button onClick={() => { if (confirm(`Delete “${f.name}”? Enquiries you already have are kept.`)) db.webForms.delete(f.id); }} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="w-3.5 h-3.5" /> Delete</button>}
              {f.url && f.test?.id && <TestCard f={f} enquiries={enquiries} openings={openings} busy={busy} onUpdate={fetchOpenings} onKeep={side => act(async () => { await endTest(f.id, side, openings.list || []); return `Everyone now gets version ${side.toUpperCase()}.`; })} />}
              {!!f.pastTests?.length && <details className="text-[11px] text-slate-400"><summary className="cursor-pointer">Finished tests ({f.pastTests.length})</summary><ul className="mt-1.5 space-y-1.5">{f.pastTests.map(t => <li key={t.endedAt}><b className="text-slate-300">{when(t.endedAt)}: kept version {t.kept.toUpperCase()}</b><br />A, “{t.was.a}”: {t.a.enquiries} from {t.a.opened.toLocaleString(locale())} openings. B, “{t.was.b}”: {t.b.enquiries} from {t.b.opened.toLocaleString(locale())}.</li>)}</ul></details>}
            </article>
          ))}
        </div>
      )}

      <section className={`${card} space-y-3`} aria-label="Enquiries">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Inbox className="w-4 h-4 text-rose-400" /> Enquiries</h3>
          <div className="flex flex-wrap gap-1">
            {([['new', 'New'], ['done', 'Dealt with'], ['spam', 'Spam']] as const).map(([s, label]) => <button key={s} aria-pressed={show === s} onClick={() => setShow(s)} className={`${btn} ${show === s ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>{label} ({count(s)})</button>)}
            {relay && <button disabled={busy} onClick={check} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Check now</button>}
          </div>
        </div>
        {list.length === 0 ? <p className="text-xs text-slate-500">Nothing here.</p> : (
          <ul className="space-y-2">
            {list.slice(0, 100).map(e => {
              const c = contacts.find(x => x.id === e.contactId);
              return (
                <li key={e.id} className="p-3 rounded-lg bg-slate-950/60 border border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs"><b className="text-white">{e.name}</b> <span className="text-slate-500">· {e.chat ? `Chat, ${e.formName}` : e.booking ? `Meeting, ${e.formName}` : e.formName} · {when(e.receivedAt)}</span></div>
                    <div className="flex gap-1">
                      {c && onOpenContact && <button onClick={() => onOpenContact(c)} className={`${btn} bg-slate-800 text-slate-200`}>Open customer</button>}
                      {e.status !== 'done' && <button onClick={() => db.enquiries.update(e.id, { status: 'done', updatedAt: new Date().toISOString() })} className={`${btn} bg-emerald-600 text-white`}><Check className="w-3 h-3" /> Dealt with</button>}
                      {e.status !== 'spam' && <button onClick={() => act(async () => ((await markSpam(e.id)).removed ? `Marked as spam, and ${e.name} is off your customer list.` : 'Marked as spam.'))} className={`${btn} text-slate-400 hover:text-rose-300`}>Spam</button>}
                    </div>
                  </div>
                  {c?.accountManager && <p className="text-[11px] text-slate-400">With {c.accountManager}</p>}
                  {!e.added && <p className="text-[11px] text-amber-200 flex items-center gap-1"><UserCheck className="w-3.5 h-3.5" /> Matches a customer you already have. Nothing about them was changed, as anyone can type someone’s details.</p>}
                  <dl className="grid sm:grid-cols-[160px_1fr] gap-x-3 gap-y-1 text-xs">{e.answers.filter(a => a.key !== 'name').map(a => <React.Fragment key={a.key}><dt className="text-slate-500">{a.label}</dt><dd className="text-slate-200 whitespace-pre-wrap break-words">{a.value}</dd></React.Fragment>)}{e.marketing && <><dt className="text-slate-500">Ticked</dt><dd className="text-slate-200">{e.marketing}</dd></>}</dl>
                  {e.booking && <p className={`text-xs font-bold ${e.booking.cancelledAt ? 'text-slate-400' : 'text-emerald-300'}`}>{e.booking.cancelledAt ? <><s>{sayDay(Date.parse(e.booking.start))}, {sayTime(Date.parse(e.booking.start))}</s> · they cancelled</> : <>{sayDay(Date.parse(e.booking.start))}, {sayTime(Date.parse(e.booking.start))} to {sayTime(Date.parse(e.booking.end))}{e.booking.calendarId ? ' · in the calendar' : ''}{e.booking.link && <> · <a className="underline" href={e.booking.link} target="_blank" rel="noopener noreferrer">change or cancel</a></>}</>}</p>}
                  {e.chat && <details className="text-xs" open={e.chat.length < 5}><summary className="cursor-pointer text-slate-400">What was said ({e.chat.length})</summary><ol className="mt-1.5 space-y-1">{e.chat.map(l => <li key={l.id} className="text-slate-200 whitespace-pre-wrap break-words"><b className={l.from === 'us' ? 'text-emerald-300' : 'text-slate-400'}>{l.name}:</b> {l.text}</li>)}</ol></details>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {editing && <Editor initial={editing} relay={relay} campaigns={campaigns} onClose={() => setEditing(null)} onLive={text => setNote({ ok: true, text })} />}
    </div>
  );
}

/** How the two versions are doing, and ending it. */
function TestCard({ f, enquiries, openings, busy, onUpdate, onKeep }: { f: WebForm; enquiries: Enquiry[]; openings: { list: Openings[] | null; problem: string }; busy: boolean; onUpdate: () => void; onKeep: (s: Side) => void }) {
  if (openings.problem) return <p role="alert" className="text-[11px] text-amber-200">{openings.problem}</p>;
  if (!openings.list) return <p className="text-[11px] text-slate-500">Counting how the two versions are doing…</p>;
  const r = testResult(openings.list.find(o => o.form === f.id && o.id === f.test!.id), f.id, f.test!.id, enquiries);
  const better = r.verdict === 'a' || r.verdict === 'b' ? r.verdict : null;
  const says = r.verdict === 'early' ? 'Too early to say. It needs at least 100 openings of each, and 20 enquiries between them.'
    : better ? `Version ${better.toUpperCase()} is bringing in more enquiries, by more than chance is likely to explain.`
    : r.verdict === 'same' ? 'After this many openings, they’re doing about the same. Keep whichever you like.'
    : `No clear winner yet: a gap this size could easily be chance.${r.more ? ` If it stays like this, about ${r.more.toLocaleString(locale())} more openings would settle it.` : ''}`;
  const row = (side: Side, title: string, x: SideResult) => <tr key={side}><th scope="row" className="py-1.5 pr-2 text-left font-semibold text-slate-200 break-words">{side.toUpperCase()}: {title}</th><td className="py-1.5 px-2 text-right tabular-nums">{x.opened.toLocaleString(locale())}</td><td className="py-1.5 px-2 text-right tabular-nums">{x.enquiries}</td><td className="py-1.5 pl-2 text-right tabular-nums">{x.opened ? `${x.rate}%` : '–'}</td></tr>;
  return (
    <section aria-label={`Two versions of ${f.name}`} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px] text-slate-300">
      <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-bold text-white">Trying two versions</h4><button onClick={onUpdate} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className="w-3 h-3" /> Update</button></div>
      <table className="w-full"><thead className="text-slate-500"><tr><th className="text-left font-normal">Version</th><th className="px-2 text-right font-normal">Opened</th><th className="px-2 text-right font-normal">Enquiries</th><th className="pl-2 text-right font-normal">Rate</th></tr></thead><tbody className="divide-y divide-slate-800">{row('a', f.title, r.a)}{row('b', f.test!.title, r.b)}</tbody></table>
      <p role="status" className={better ? 'text-emerald-300' : 'text-slate-300'}>{says}</p>
      <div className="flex flex-wrap gap-2">{(['a', 'b'] as const).map(s => <button key={s} disabled={busy} onClick={() => { if (confirm(`End the test and show everyone version ${s.toUpperCase()}?${better && better !== s ? `\n\nVersion ${better.toUpperCase()} is doing better.` : r.verdict === 'early' || r.verdict === 'close' ? '\n\nIt’s too soon to know which is better.' : ''}`)) onKeep(s); }} className={`${btn} ${better === s ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-200'}`}>Keep version {s.toUpperCase()}</button>)}</div>
    </section>
  );
}

/** Version B: starts as a copy, so you change only what you're trying. */
function TestEditor({ f, set }: { f: WebForm; set: (p: Partial<WebForm>) => void }) {
  const t = f.test, put = (p: Partial<FormTest>) => set({ test: { ...t!, ...p } });
  return (
    <section aria-label="Version B" className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-slate-300 space-y-2">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={!!t} onChange={e => set({ test: e.target.checked ? newTest(f) : undefined })} /><span><b className="text-white">Try two versions</b><span className="block text-[10px] text-slate-500">About half your visitors get this version instead, and Biscuit CRM shows which brings in more enquiries. Change one thing at a time, so you know what made the difference.</span></span></label>
      {t && <>
        <label className="block space-y-1">Heading in version B<input className={input} value={t.title} onChange={e => put({ title: e.target.value })} /></label>
        <label className="block space-y-1">Introduction in version B<textarea rows={3} className={input} value={t.intro} onChange={e => put({ intro: e.target.value })} /></label>
        <label className="block space-y-1">Reasons in version B, one on each line<textarea rows={3} className={input} value={t.points.join('\n')} onChange={e => put({ points: e.target.value.split('\n').slice(0, 6) })} /></label>
        <label className="block space-y-1">Button in version B<input className={input} value={t.button} onChange={e => put({ button: e.target.value })} /></label>
        <fieldset className="space-y-1"><legend>Questions version B leaves out</legend><div className="flex flex-wrap gap-x-4 gap-y-1">{f.fields.filter(x => x.key !== 'name').map(x => <label key={x.key} className="flex items-center gap-1.5"><input type="checkbox" checked={t.hide.includes(x.key)} onChange={e => put({ hide: e.target.checked ? [...t.hide, x.key] : t.hide.filter(k => k !== x.key) })} /> {x.label || 'New question'}</label>)}</div></fieldset>
        <p className="text-[10px] text-slate-500">On your website, visitors only see the questions and the button, so only those are tried there. Changing either version starts the count again. There are no cookies, so someone who comes back may see the other one.</p>
      </>}
    </section>
  );
}

/** The page's address with a name on it, so Results can tell one advert from another. */
export function TaggedLink({ url, booking }: { url: string; booking?: string }) {
  const [open, setOpen] = useState(false), [name, setName] = useState('');
  const tag = tagOf(name);
  if (!open) return <button onClick={() => setOpen(true)} className={`${btn} bg-slate-800 text-slate-200`}>Link for an advert or post</button>;
  return (
    <div className="w-full space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <label className="block space-y-1 text-[11px] text-slate-400">Where will it go? Such as facebook-january or van-sign<input autoFocus className={input} maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label>
      {tag && <p className="break-all font-mono text-[11px] text-slate-300">{url}?from={tag}</p>}
      <div className="flex flex-wrap gap-2">{tag && <CopyButton label="Copy this link" text={`${url}?from=${tag}`} />}{tag && booking && <CopyButton label="Copy it for the booking page" text={`${booking}?from=${tag}`} />}<button onClick={() => { setOpen(false); setName(''); }} className={`${btn} text-slate-400`}>Close</button></div>
      <p className="text-[11px] text-slate-500">Everyone can see the name, so don’t put a customer’s in it.</p>
    </div>
  );
}

export function CopyButton({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return <button onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); } catch { prompt('Copy this:', text); } }} className={`${btn} bg-slate-800 text-slate-200`}>{done ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {done ? 'Copied' : label}</button>;
}

export function ConnectRelay({ onDone }: { onDone: () => void }) {
  const [s, setS] = useState({ url: '', pullToken: '', storageKey: '' });
  const [error, setError] = useState('');
  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = { url: s.url.trim(), pullToken: s.pullToken.trim(), storageKey: s.storageKey.trim() };
    const problem = await testRelay(t);
    if (problem) return setError(problem);
    try { saveRelaySettings(t); } catch (err: any) { return setError(err.message); }
    onDone();
  };
  return (
    <form onSubmit={connect} className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
      <h3 className="text-sm font-bold text-amber-100 flex items-center gap-1.5"><Globe className="w-4 h-4" /> To go live, connect your relay</h3>
      <p className="text-xs text-amber-100/90">Biscuit CRM has no server of its own, so your forms run on your own free Cloudflare account. It’s a one-off job of about 10 minutes for someone who’s comfortable with a command line: <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="underline">set-up steps</a>. If you use incoming-call pop-ups, it’s the same relay.</p>
      <div className="grid sm:grid-cols-3 gap-2">
        <input required aria-label="Relay address" className={input} placeholder="https://….workers.dev" value={s.url} onChange={e => setS({ ...s, url: e.target.value })} />
        <input required aria-label="PULL_TOKEN" type="password" autoComplete="off" className={input} placeholder="PULL_TOKEN" value={s.pullToken} onChange={e => setS({ ...s, pullToken: e.target.value })} />
        <input required aria-label="STORAGE_KEY" type="password" autoComplete="off" className={input} placeholder="STORAGE_KEY" value={s.storageKey} onChange={e => setS({ ...s, storageKey: e.target.value })} />
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <button className={`${btn} bg-amber-500 text-slate-950`}>Connect</button>
    </form>
  );
}

function Editor({ initial, relay, campaigns, onClose, onLive }: { initial: WebForm; relay: boolean; campaigns: Campaign[]; onClose: () => void; onLive: (text: string) => void }) {
  const [f, setF] = useState(initial);
  const [embed, setEmbed] = useState(false);
  const [seeB, setSeeB] = useState(false);
  const [cal, setCal] = useState(() => calendarChoices()[initial.id] || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, problems } = useMemo(() => cleanForm(f), [f]);
  const set = (p: Partial<WebForm>) => setF(x => ({ ...x, ...p }));
  const setField = (key: string, p: Partial<FormField>) => set({ fields: f.fields.map(x => (x.key === key ? { ...x, ...p } : x)) });
  const shift = (i: number, by: number) => { const l = [...f.fields]; [l[i], l[i + by]] = [l[i + by], l[i]]; set({ fields: l }); };
  const own = useOwnFields('customer') ?? [];
  const spare = [...STANDARD_FIELDS, POSTCODE_FIELD, ...own.flatMap(o => ownQuestion(o) ?? [])].filter(s => !f.fields.some(x => x.key === s.key));
  const save = async () => { await db.webForms.put({ ...f, name: f.name.trim() || 'Untitled form', updatedAt: new Date().toISOString() }); onClose(); };
  const live = async () => {
    setBusy(true); setError('');
    try {
      chooseCalendar(f.id, f.booking?.calendar && cal ? cal : null);
      const today = dayHere();
      const holidays = f.booking?.skipHolidays ? [...await ourBankHolidays()].filter(d => d >= today) : [];
      if (f.booking?.skipHolidays && !holidays.length) throw new Error(country() === 'GB' ? 'The bank holiday dates couldn’t be fetched from GOV.UK. Try again in a minute, or untick “Not on bank holidays”.' : 'Biscuit CRM has no public holidays for this company. Add them in Leave settings, or untick “Not on public holidays”.');
      const saved = await publishForm(f.booking ? { ...f, booking: { ...f.booking, holidays, daysOff: f.booking.daysOff.filter(d => d >= today) } } : f);
      onLive(`“${f.name}” is live.`);
      if (saved.booking?.calendar) await sendBusyNow(saved).catch((e: any) => { onLive(`“${f.name}” is live, but the booking page isn’t offering times yet. ${e?.message || 'Your calendar couldn’t be read.'}`); });
      onClose();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const codes = campaigns.filter(c => c.code);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Website form">
      <div className="w-full max-w-5xl mt-6 rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-3"><h2 className="text-sm font-bold text-white">{f.name || 'New form'}</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button></div>
        {error && <div role="alert" className="mb-3 p-2.5 rounded-lg text-xs bg-rose-500/10 text-rose-200 border border-rose-500/30">{error}</div>}
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-3 text-[11px] text-slate-400">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">Name (for you)<input className={input} value={f.name} onChange={e => set({ name: e.target.value })} /></label>
              <label className="space-y-1">Record leads as<select className={input} value={f.source} onChange={e => { const c = codes.find(x => x.code === e.target.value); set({ source: e.target.value, campaignId: c?.id }); }}>{[...new Set([f.source, ...SOURCES, ...codes.map(c => c.code)])].map(s => <option key={s}>{s}</option>)}</select></label>
            </div>
            <label className="block space-y-1">Heading<input className={input} value={f.title} onChange={e => set({ title: e.target.value })} /></label>
            <label className="block space-y-1">Introduction (optional)<textarea rows={3} className={input} value={f.intro} onChange={e => set({ intro: e.target.value })} /></label>
            <label className="block space-y-1">Reasons to get in touch, one on each line (optional)<textarea rows={3} className={input} value={f.points.join('\n')} onChange={e => set({ points: e.target.value.split('\n').slice(0, 6) })} /></label>

            <div className="space-y-2">
              <div className="text-xs font-bold text-white">Questions</div>
              {f.fields.map((x, i) => (
                <div key={x.key} className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input aria-label={`Question ${i + 1}`} placeholder="Your question" className={input} value={x.label} onChange={e => setField(x.key, { label: e.target.value })} />
                    <button disabled={i === 0} onClick={() => shift(i, -1)} aria-label={`Move question ${i + 1} up`} className="p-1 disabled:opacity-30 hover:text-white"><ArrowUp className="w-3.5 h-3.5" /></button>
                    <button disabled={i === f.fields.length - 1} onClick={() => shift(i, 1)} aria-label={`Move question ${i + 1} down`} className="p-1 disabled:opacity-30 hover:text-white"><ArrowDown className="w-3.5 h-3.5" /></button>
                    {x.key !== 'name' && <button onClick={() => set({ fields: f.fields.filter(y => y.key !== x.key) })} aria-label={`Remove question ${i + 1}`} className="p-1 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>}
                  </div>
                  {own.some(o => o.id === x.key) && <p className="text-[10px] text-slate-500">For new customers, the answer goes in “{own.find(o => o.id === x.key)!.label}”{x.type === 'choice' ? ' if it matches one of its choices' : ''}. It never changes a customer you already have.</p>}
                  {x.type === 'choice' && <label className="block space-y-1">Choices, one on each line<textarea rows={3} className={input} value={(x.options || []).join('\n')} onChange={e => setField(x.key, { options: e.target.value.split('\n').slice(0, 20) })} /></label>}
                  {x.key !== 'name' && <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={x.required} onChange={e => setField(x.key, { required: e.target.checked })} /> They must answer this</label>}
                </div>
              ))}
              {f.fields.length < MAX_FIELDS && <div className="flex flex-wrap items-center gap-1.5">Add:{spare.map(s => <button key={s.key} onClick={() => set({ fields: [...f.fields, { ...s }] })} className={`${btn} bg-slate-800 text-slate-200`}>{s.label}</button>)}{TYPES.map(([t, label]) => <button key={t} onClick={() => set({ fields: [...f.fields, newField(t)] })} className={`${btn} bg-slate-800 text-slate-200`}>{label}</button>)}</div>}
              <p className="text-[10px] text-slate-500">Don’t ask for card details, passwords or anything medical. A form like this isn’t the place for them.</p>
            </div>

            <label className="block space-y-1">Marketing tick box (optional)<input className={input} placeholder="e.g. Email me offers and news from Oak & Ember" value={f.marketing} onChange={e => set({ marketing: e.target.value })} /><span className="block text-[10px] text-slate-500">It starts unticked. New people who tick it are recorded as opted in, with this wording. Without it, you can reply but not send them campaigns.</span></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">Your business name<input className={input} value={f.business} onChange={e => set({ business: e.target.value })} /></label>
              <label className="space-y-1">Link to your privacy notice<input className={input} type="url" placeholder="https://" value={f.privacyUrl} onChange={e => set({ privacyUrl: e.target.value })} /></label>
              <label className="space-y-1">Button<input className={input} value={f.button} onChange={e => set({ button: e.target.value })} /></label>
              <label className="space-y-1">Colour<input className="block w-full h-8 rounded-lg bg-slate-950 border border-slate-800" type="color" value={f.colour} onChange={e => set({ colour: e.target.value })} /></label>
            </div>
            {f.result ? <ResultEditor f={f} set={set} /> : <>
            <label className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-slate-300"><input type="checkbox" className="mt-0.5" checked={!!f.chat} onChange={e => set({ chat: e.target.checked || undefined, ...(e.target.checked ? {} : { answers: undefined }) })} /><span><b className="text-white">Live chat too</b><span className="block text-[10px] text-slate-500">A button for your website. Visitors can chat while someone in Biscuit CRM has said they’re here. The rest of the time it opens this form.</span></span></label>
            {f.chat && <label className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-slate-300"><input type="checkbox" className="mt-0.5" checked={!!f.answers} onChange={e => set({ answers: e.target.checked || undefined })} /><span><b className="text-white">Answer from your help articles first</b><span className="block text-[10px] text-slate-500">Visitors get an automatic reply from the articles you’ve published, even when nobody’s here. It matches words and isn’t AI, so it only says what you’ve written. Anyone can ask for a person.</span></span></label>}
            <BookingEditor f={f} set={set} cal={cal} setCal={setCal} />
            <TestEditor f={f} set={set} />
            </>}
            <label className="block space-y-1">{f.result ? 'Under their result' : 'What they see afterwards'}<textarea rows={2} className={input} value={f.thanks} onChange={e => set({ thanks: e.target.value })} /></label>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-bold text-white">Preview</span><span className="flex flex-wrap gap-1">{f.test && (['A', 'B'] as const).map(v => <button key={v} aria-pressed={seeB === (v === 'B')} onClick={() => setSeeB(v === 'B')} className={`${btn} ${seeB === (v === 'B') ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>Version {v}</button>)}{[[false, 'Its own page'], [true, 'On your website']].map(([v, label]) => <button key={String(v)} aria-pressed={embed === v} onClick={() => setEmbed(v as boolean)} className={`${btn} ${embed === v ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>{label as string}</button>)}</span></div>
            {/* No scripts, forms or links work in here: it's a picture of the page. */}
            <iframe title="Preview" sandbox="" srcDoc={renderForm(f.test && seeB ? versionB(form) : form, { embed })} className="w-full h-[640px] rounded-xl bg-white" />
            {problems.length > 0 && <p className="text-[11px] text-amber-300">Before it goes live: {problems.join(' ')}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button onClick={save} className={`${btn} bg-slate-800 text-slate-200`}>{f.url ? 'Save, publish later' : 'Save, not live yet'}</button>
              <button onClick={live} disabled={busy || !relay || problems.length > 0} title={relay ? undefined : 'Connect your relay first'} className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}><Globe className="w-3.5 h-3.5" /> {busy ? 'Publishing…' : f.url ? 'Publish changes' : 'Put it live'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m || 0; };

/** Times people can book, and whose calendar they go in. */
function BookingEditor({ f, set, cal, setCal }: { f: WebForm; set: (p: Partial<WebForm>) => void; cal: ReturnType<typeof calendarChoices>[string] | null; setCal: (c: ReturnType<typeof calendarChoices>[string] | null) => void }) {
  const b = f.booking, here = calendarHere();
  const [off, setOff] = useState('');
  const put = (p: Partial<Booking>) => set({ booking: { ...b!, ...p } });
  return (
    <div className="p-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-slate-300 space-y-2">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={!!b} onChange={e => set({ booking: e.target.checked ? newBooking() : undefined })} /><span><b className="text-white">Let people book a meeting</b><span className="block text-[10px] text-slate-500">A page of its own to link to, where they choose a free time.</span></span></label>
      {b && <>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">Length<select className={input} value={b.minutes} onChange={e => put({ minutes: Number(e.target.value) })}>{LENGTHS.map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label>
          <label className="space-y-1">Gap after each (minutes)<input className={input} type="number" min={0} max={120} value={b.gap} onChange={e => put({ gap: Number(e.target.value) })} /></label>
          <label className="space-y-1">Notice you need (hours)<input className={input} type="number" min={0} max={336} value={b.noticeHours} onChange={e => put({ noticeHours: Number(e.target.value) })} /></label>
          <label className="space-y-1">How many days ahead<input className={input} type="number" min={1} max={60} value={b.aheadDays} onChange={e => put({ aheadDays: Number(e.target.value) })} /></label>
        </div>
        <label className="block space-y-1">Where or how you’ll meet<input className={input} value={b.where} onChange={e => put({ where: e.target.value })} /></label>
        <div className="space-y-1">{DAYS.map((d, i) => <div key={d} className="flex items-center gap-2"><label className="flex items-center gap-2 w-28"><input type="checkbox" checked={!!b.week[i]} onChange={e => put({ week: b.week.map((x, j) => (j === i ? (e.target.checked ? [540, 1020] : null) : x)) })} /> {d}</label>{b.week[i] && <><input aria-label={`${d} from`} type="time" className={`${input} w-28!`} value={hm(b.week[i]![0])} onChange={e => put({ week: b.week.map((x, j) => (j === i ? [mins(e.target.value), x![1]] : x)) })} /> to <input aria-label={`${d} until`} type="time" className={`${input} w-28!`} value={hm(b.week[i]![1])} onChange={e => put({ week: b.week.map((x, j) => (j === i ? [x![0], mins(e.target.value)] : x)) })} /></>}</div>)}</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={b.skipHolidays} onChange={e => put({ skipHolidays: e.target.checked })} /> Not on {country() === 'GB' ? 'bank' : 'public'} holidays</label>
        <div className="flex flex-wrap items-center gap-1.5"><label className="flex items-center gap-2">Add a day off<input type="date" className={`${input} w-36!`} value={off} onChange={e => setOff(e.target.value)} /></label><button type="button" disabled={!off} onClick={() => { put({ daysOff: [...new Set([...b.daysOff, off])].sort() }); setOff(''); }} className={`${btn} bg-slate-800 text-slate-200`}>Add</button>{b.daysOff.map(d => <button key={d} type="button" aria-label={`Remove ${d}`} onClick={() => put({ daysOff: b.daysOff.filter(x => x !== d) })} className={`${btn} bg-slate-800 text-slate-300`}>{new Date(`${d}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })} <X className="w-3 h-3" /></button>)}</div>
        {here || b.calendar ? <>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={b.calendar} disabled={!here} onChange={e => { put({ calendar: e.target.checked }); setCal(e.target.checked && here ? { provider: here, invite: false } : null); }} /><span>Use my {here === 'microsoft' ? 'Outlook' : 'Google'} calendar<span className="block text-[10px] text-slate-500">Busy times aren’t offered, and bookings are added to it. Only when you’re busy goes to your relay, never what you’re doing. It’s kept up to date while Biscuit CRM is open on this computer. After 7 days without it, the page stops offering times.</span></span></label>
          {b.calendar && cal && <label className="flex items-start gap-2 pl-5"><input type="checkbox" className="mt-0.5" checked={cal.invite} onChange={e => setCal({ ...cal, invite: e.target.checked })} /><span>Send them a calendar invitation<span className="block text-[10px] text-slate-500">It comes from your account to whatever email they typed, once Biscuit CRM has collected the booking.</span></span></label>}
          {b.calendar && !cal && <p className="text-amber-300 text-[11px]">Somebody else’s calendar is used for this, from their computer. Tick it off and on again to use yours.</p>}
        </> : <p className="text-[10px] text-slate-500">Sign in with Google or Microsoft to leave out times you’re busy.</p>}
      </>}
    </div>
  );
}
