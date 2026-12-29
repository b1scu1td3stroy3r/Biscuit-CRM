'use client';

// Customer Services → Customer portal: who can see their own quotes, invoices
// and visits online. Also a card on the customer's own panel.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Eye, KeyRound, Laptop, Mail, RefreshCw, Trash2, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { isEmail, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { partyFor, Who } from '../packages/storage/src/outsideChat';
import { accessFor, checkCustomer, connectPortal, copyFor, disconnectPortal, giveAccess, keepPortal, loadPortal, PortalAccess, portalRun, removeAccess, removeCustomer, removeStranger, switchOffPortal, withActs } from '../packages/storage/src/portalClient';
import { copyHtml, pageHtml, sayer } from '../packages/storage/src/portalPage';
import { collectReplies, confirmReply, PortalReply, quoteFor, setAside, whoHas } from '../packages/storage/src/portalReplies';
import { OfferList, OrderingSwitch, PortalOrderCard, useOrderRequests } from './PortalOrders';
import { ContractAnswer } from './PortalSigning';
import type { Quote } from '../packages/storage/src/quoting';
import { LINK_LIFE } from '../packages/storage/src/portalStore';
import { homeSign } from '../packages/storage/src/homeCurrency';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400';
const card = 'p-4 rounded-xl border border-slate-800 bg-slate-900/60';
const GUIDE = 'https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/workers/customer-portal/README.md';
const day = (t: number | string) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = (c: Contact) => c.company || c.name;
const ENDED = {
  email: 'Their email address was changed, so their access was removed. Before giving it again, ring them on a number you already had: changing the address is how someone would try to get at another customer’s page.',
  gone: 'The customer was deleted, so their access was removed.',
  over: 'They signed out, or it ran out.',
};
type Note = { ok: boolean; text: string } | null;
const NoteBox = ({ note }: { note: Note }) => (note ? <div role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</div> : null);

function useAct() {
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  return { note, busy, act };
}
function useAccess(who?: Who): PortalAccess[] | null {
  const [rows, setRows] = useState<PortalAccess[] | null>(null);
  useEffect(() => {
    const s = liveQuery(() => (who == null ? db.portalAccess.toArray() : accessFor(who))).subscribe({ next: setRows, error: () => setRows([]) });
    return () => s.unsubscribe();
  }, [who]);
  return rows;
}

/** Whoever the page is for. */
export interface PageFor { who: Who; name: string; email: string; supplier?: boolean; /** A customer, who can be let order. */ contact?: Contact }
const pageFor = (c: Contact): PageFor => ({ who: c.id!, name: nameOf(c), email: String(c.email || '').trim(), contact: c });

function Preview({ to, onClose }: { to: PageFor; onClose: () => void }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { copyFor(to.who).then((c) => withActs(c, 'preview', 'preview')).then((c) => setHtml(pageHtml(c.business.name || 'Your page', copyHtml(c, Date.now(), '', { token: '', answers: {} }), '', sayer(c.place).lang))).catch((e) => setError(e.message)); }, [to.who]);
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/70 p-4" role="dialog" aria-modal="true" aria-label={`What ${to.name} will see`}>
      <div className="mt-6 w-full max-w-2xl space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-white">What {to.name} will see</h2><button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button></div>
        <p className="text-xs text-slate-400">Read it through. Job titles, quote notes and the wording on each line are shown as you typed them. Notes on a customer or a job, costs and photos never are. Everything in the channel you share with them is.</p>
        {error ? <p role="alert" className="text-xs text-rose-300">{error}</p> : <iframe title="Their page" sandbox="" srcDoc={html} className="h-[65vh] w-full rounded-xl border border-slate-700 bg-white" />}
      </div>
    </div>
  );
}

/** One customer's access: who's in, and buttons to give or remove it. */
function Access({ to, by, rows }: { to: PageFor; by?: string; rows: PortalAccess[] }) {
  const { note, busy, act } = useAct();
  const [canSend, setCanSend] = useState(false);
  const [preview, setPreview] = useState(false);
  const [strangers, setStrangers] = useState<{ portalId: string; id: string; made: number }[]>([]);
  const live = rows.filter((a) => !a.ended), ended = rows.filter((a) => a.ended);
  const places = [...new Set(live.map((a) => a.portalId))].join();
  const { email } = to, sees = to.supplier ? 'this supplier’s orders and messages' : 'this customer’s quotes, invoices, visits and messages';
  useEffect(() => { mailStatus().then((m) => setCanSend(m.canSend)).catch(() => {}); }, []);
  const look = async () => { const out: typeof strangers = []; for (const p of places.split(',').filter(Boolean)) out.push(...(await checkCustomer(p)).map((x) => ({ portalId: p, id: x.id, made: Number(x.made) }))); setStrangers(out); };
  useEffect(() => { if (places) look().catch(() => {}); else setStrangers([]); }, [places]);
  const give = () => {
    const again = ended.some((a) => a.ended === 'email');
    if (!confirm(`${again ? 'Their email address was changed. Have you rung them on a number you already had, to check it was them?\n\n' : ''}Email a sign-in link to ${email}?\n\nWhoever uses it first can see ${sees}. Check the address is right.`)) return;
    act(async () => {
      const m = await giveAccess(to.who, by);
      if (!canSend) { window.location.href = mailtoLink({ ...m, to: [m.to] }); return `An email to ${email} has opened in your mail app. Press send there. If you don’t send it, remove the link below.`; }
      try { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); } catch (e) { await m.undo().catch(() => {}); throw e; }
      return `Link sent to ${email}. It works once, for 7 days.`;
    });
  };
  return (
    <div className="space-y-2 text-xs">
      <NoteBox note={note} />
      {strangers.map((x) => (
        <div key={x.id} role="alert" className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-100">
          <p className="flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /> The portal has a link or device for this customer that isn’t in your records, added {day(x.made)}. It can’t read anything. If a colleague didn’t just add it, someone else has your publishing token: remove it, then change the token.</p>
          <button disabled={busy} onClick={() => act(async () => { await removeStranger(x.portalId, x.id); await look(); return 'Removed. Now change the publishing token: the set-up guide says how.'; })} className={`${btn} bg-rose-600 text-white`}>Remove it</button>
        </div>
      ))}
      {ended.map((a) => (
        <div key={a.id} className="flex items-start justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-100">
          <span>{a.email}: {ENDED[a.ended!]}{!a.cleared && ' The portal hasn’t been told yet, so it may still work. Biscuit CRM keeps trying.'}</span>
          <button disabled={busy} aria-label={`Dismiss the message about ${a.email}`} onClick={() => act(async () => { await removeAccess(a.id); return 'Dismissed.'; })} className="hover:text-white"><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      {live.length > 0 && <ul className="divide-y divide-slate-800">{live.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-2 py-1.5">
          <span className="flex min-w-0 items-start gap-1.5 text-slate-200">{a.entered ? <Laptop className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />}
            <span className="min-w-0 break-words">{a.entered ? `Signed in ${day(a.entered)}, last used ${day(a.seen || a.entered)}` : `Link sent ${day(a.madeAt)}, not used. Stops working ${day(Date.parse(a.madeAt) + LINK_LIFE)}`}<span className="block text-[11px] text-slate-500">{a.email}{a.by ? ` · by ${a.by}` : ''}</span></span></span>
          <button disabled={busy} onClick={() => act(async () => { await removeAccess(a.id); return 'Removed. It can’t be used any more.'; })} className={`${btn} text-slate-400 hover:text-rose-300`}><Trash2 className="h-3 w-3" /> Remove</button>
        </li>
      ))}</ul>}
      <div className="flex flex-wrap gap-1.5">
        <button onClick={() => setPreview(true)} className={`${btn} bg-slate-800 text-slate-200`}><Eye className="h-3 w-3" /> See what they’ll see</button>
        <button disabled={busy || !isEmail(email) || live.length >= 5} onClick={give} className={`${btn} bg-amber-500 text-slate-950`}><KeyRound className="h-3 w-3" /> {live.length ? 'Send another link' : 'Give access'}</button>
        {live.length > 1 && <button disabled={busy} onClick={() => { if (confirm(`Remove all ${to.name}’s links and devices?`)) act(async () => { await removeCustomer(to.who); return 'All removed.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Remove all</button>}
      </div>
      {to.contact && (live.length > 0 || to.contact.ordering) && <OrderingSwitch contact={to.contact} by={by} />}
      {!isEmail(email) && <p className="text-slate-500">Add their email address to give access.</p>}
      {live.length >= 5 && <p className="text-slate-500">They have 5 links and devices, which is the most. Remove one first.</p>}
      {preview && <Preview to={to} onClose={() => setPreview(false)} />}
    </div>
  );
}

/** In the channel shared with a customer or supplier. */
export function PageAccess({ who, by }: { who: Who; by?: string }) {
  const rows = useAccess(who), [to, setTo] = useState<PageFor | null>(null), [on, setOn] = useState(() => !!loadPortal());
  useEffect(() => { const s = liveQuery(() => partyFor(who)).subscribe({ next: (p) => setTo(p && { who, name: p.name, email: p.email, supplier: p.kind === 'supplier' }), error: () => {} }); return () => s.unsubscribe(); }, [who]);
  if (!rows || !to) return null;
  return on ? <Access key={String(who)} to={to} by={by} rows={rows} /> : rows.some((a) => !a.ended) ? <p className="text-xs text-slate-400">They have access. To change it, connect this computer to your portal.</p> : <Connect onDone={() => setOn(true)} />;
}

/** On the customer's own panel. Nothing unless a portal is connected. */
export function CustomerPortalCard({ contact, by }: { contact: Contact; by?: string }) {
  const rows = useAccess(contact.id ?? -1);
  if (!rows || contact.id == null || !loadPortal()) return null;
  return <div><span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Customer portal</span><Access key={contact.id} to={pageFor(contact)} by={by} rows={rows} /></div>;
}

function useReplies(): PortalReply[] {
  const [rows, setRows] = useState<PortalReply[]>([]);
  useEffect(() => {
    const s = liveQuery(() => db.portalReplies.where('state').equals('new').toArray()).subscribe({ next: (r) => setRows(r.sort((a, b) => a.at.localeCompare(b.at))), error: () => setRows([]) });
    return () => s.unsubscribe();
  }, []);
  return rows;
}
/** How many are waiting, for the tab. */
export function PortalWaiting() { const n = useReplies().length + useOrderRequests().length; return n ? <> ({n})</> : null; }

/** What a customer said about a quote, and whether it can be acted on. */
function Answer({ reply: r, name, by, onDone }: { reply: PortalReply; name: string; by?: string; onDone?: (said: string) => void }) {
  const { note, busy, act } = useAct();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const s = liveQuery(() => quoteFor(r)).subscribe({ next: (f) => setProblem('problem' in f ? f.problem : ''), error: () => setProblem('This couldn’t be checked. Reload the page to try again.') });
    return () => s.unsubscribe();
  }, [r]);
  const q = r.quote!, yes = r.kind === 'yes';
  return (
    <div role="status" className={`space-y-2 rounded-lg border p-3 text-xs ${yes ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-700 bg-slate-950/60'}`}>
      <p className="break-words text-slate-100"><b>{name} says {yes ? 'yes' : 'no'}</b> to {q.number}{q.version > 1 ? ` version ${q.version}` : ''}, {homeSign()}{q.total.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, on {day(r.at)}{r.name ? `. The name typed was “${r.name}”` : ''}.</p>
      {problem ? <p className="text-amber-200">{problem}</p> : yes && <p className="text-slate-400">A typed name doesn’t prove who agreed. For a big job, ring them first.</p>}
      <NoteBox note={note} />
      <div className="flex flex-wrap gap-1.5">
        {problem === '' && <button disabled={busy} onClick={() => act(async () => { await confirmReply(r.id, by); onDone?.(yes ? 'Accepted.' : 'Marked as declined.'); return 'Done.'; })} className={`${btn} ${yes ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-white'}`}>{yes ? 'Confirm: it’s accepted' : 'Mark it declined'}</button>}
        <button disabled={busy} onClick={() => act(async () => { await setAside(r.id, by); return 'Set aside.'; })} className={`${btn} bg-slate-800 text-slate-200`}>{problem ? 'Dismiss' : 'Set aside, so they can answer again'}</button>
      </div>
    </div>
  );
}
/** On the quote itself. */
export function CustomerSaid({ quote, by, onDone }: { quote: Quote; by?: string; onDone: (said: string) => void }) {
  const mine = useReplies().filter((r) => r.quote && r.contactId != null && r.contactId === quote.contactId && r.quote.number === quote.number && r.quote.version === quote.version);
  return <>{mine.map((r) => <Answer key={r.id} reply={r} name={quote.customerName} by={by} onDone={onDone} />)}</>;
}

/** Someone who isn't signed in wants a new link. Anyone can type any address. */
function Asked({ reply: r, contacts, by, onOpen }: { reply: PortalReply; contacts: Contact[]; by?: string; onOpen: (c: Contact) => void }) {
  const { note, busy, act } = useAct();
  const who = whoHas(r.email, contacts);
  return (
    <div role="status" className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/60 p-3 text-xs">
      <p className="break-words text-slate-100">Someone typed <b>{r.email}</b> on {day(r.at)} and asked for a new link.</p>
      <p className="text-slate-400">{who.length ? `That’s the address on ${who.map(nameOf).join(' and ')}. A link only ever goes to the address on their record.` : 'No customer has that address. Don’t add it to one because of this: if someone says it’s theirs, ring them on a number you already have.'}</p>
      <NoteBox note={note} />
      <div className="flex flex-wrap gap-1.5">{who.map((c) => <button key={c.id} disabled={busy} onClick={() => act(async () => { onOpen(c); await setAside(r.id, by); return ''; })} className={`${btn} bg-amber-500 text-slate-950`}>Open {nameOf(c)}</button>)}<button disabled={busy} onClick={() => act(async () => { await setAside(r.id, by); return ''; })} className={`${btn} bg-slate-800 text-slate-200`}>Dismiss</button></div>
    </div>
  );
}

/** One answer or request, for the shared inbox. */
export function PortalItem({ reply: r, contacts, by, onOpen }: { reply: PortalReply; contacts: Contact[]; by?: string; onOpen: (c: Contact) => void }) {
  const c = contacts.find((x) => x.id === r.contactId);
  return r.kind === 'ask' ? <Asked reply={r} contacts={contacts} by={by} onOpen={onOpen} /> : r.contract ? <ContractAnswer reply={r} name={c ? nameOf(c) : 'The customer'} by={by} /> : <Answer reply={r} name={c ? nameOf(c) : 'The customer'} by={by} />;
}

function Connect({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const { note, busy, act } = useAct();
  return (
    <form onSubmit={(e) => { e.preventDefault(); act(async () => { await connectPortal(url, token); onDone(); return 'Connected.'; }); }} className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <h3 className="text-sm font-bold text-amber-100">Connect your portal</h3>
      <p className="text-xs text-amber-100/90">It runs on your own free Cloudflare account, apart from your relay. Setting it up takes someone who’s comfortable with a command line about 10 minutes: <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="underline">set-up steps</a>.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input required aria-label="Portal address" className={input} placeholder="https://….workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input required aria-label="PUBLISH_TOKEN" type="password" autoComplete="off" className={input} placeholder="PUBLISH_TOKEN" value={token} onChange={(e) => setToken(e.target.value)} />
      </div>
      <NoteBox note={note} />
      <button disabled={busy} className={`${btn} bg-amber-500 text-slate-950`}>Connect</button>
    </form>
  );
}

export default function CustomerPortal({ contacts, by, me }: { contacts: Contact[]; by?: string; me?: EmployeeProfile }) {
  const rows = useAccess();
  const [suppliers, setSuppliers] = useState<{ id: string; name: string; email: string }[]>([]);
  useEffect(() => { const s = liveQuery(() => db.table('procurementVendors').toArray()).subscribe({ next: (v) => setSuppliers(v.filter((x: any) => !x.isDeleted && typeof x.name === 'string').sort((a: any, b: any) => a.name.localeCompare(b.name)) as any), error: () => {} }); return () => s.unsubscribe(); }, []);
  const replies = useReplies();
  const orders = useOrderRequests();
  const [on, setOn] = useState(() => !!loadPortal());
  const [chosen, setChosen] = useState('');
  const [run, setRun] = useState(portalRun);
  const { note, busy, act } = useAct();
  useEffect(() => { const f = () => setRun(portalRun()); window.addEventListener('biscuit-portal', f); return () => window.removeEventListener('biscuit-portal', f); }, []);
  if (!rows) return <p className="text-xs text-slate-400">Loading…</p>;
  const mine = (c: Contact) => rows.filter((a) => a.contactId === c.id);
  const people = contacts.filter((c) => c.id != null && !c.isDeleted).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  // The one just chosen has the same card before and after they get access, so a message about sending the email isn't lost.
  const listed = people.filter((c) => mine(c).length || String(c.id) === chosen).sort((a, b) => Number(String(b.id) === chosen) - Number(String(a.id) === chosen));
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-xs text-slate-400">Give a customer a private page with their own quotes, invoices and visits. They sign in with a link you email them, so there’s no password. Biscuit CRM sends their page a fresh copy while it’s open here; nothing on the page can change your records. If they say yes to a quote, a person here confirms it. Messages become support tickets, unless you share a channel with them in Messages. Suppliers get a page from their channel too. Business customers can also order stock, if you switch it on for them.</p>
      <p role="note" className="flex max-w-2xl gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100"><AlertTriangle className="h-4 w-4 shrink-0" /> Experimental. It holds real invoices on the internet, and nobody outside the project has tried to break in yet. Until they have, try it with made-up customers only.</p>
      <NoteBox note={note} />
      {!on ? <Connect onDone={() => setOn(true)} /> : (
        <>
          <div className={`${card} flex flex-wrap items-center gap-2 text-xs`}>
            <span className={`mr-auto ${run?.error ? 'text-rose-300' : 'text-slate-300'}`}>{run?.error ? `Pages aren’t being updated. ${run.error}` : run ? `Pages checked at ${new Date(run.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}.` : 'Pages are checked every minute while Biscuit CRM is open.'}</span>
            <button disabled={busy} onClick={() => act(async () => { const n = await keepPortal(true); await collectReplies(true); return n ? `Sent ${n} fresh ${n === 1 ? 'copy' : 'copies'}.` : 'Nobody has access yet.'; })} className={`${btn} bg-slate-800 text-slate-200`}><RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Update now</button>
            <button disabled={busy} onClick={() => { if (confirm('Disconnect this computer? Customers keep their access, but their pages stop updating from here.')) { disconnectPortal(); setOn(false); } }} className={`${btn} bg-slate-800 text-slate-200`}>Disconnect</button>
            <button disabled={busy} onClick={() => { if (confirm('Switch the portal off for everyone? Every customer is signed out and their page is deleted. You’d have to send new links.')) act(async () => { await switchOffPortal(); setOn(false); return 'It’s off, and every page has been deleted.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Switch off</button>
          </div>
          {replies.length + orders.length > 0 && <section className="space-y-2" aria-label="Waiting for you"><h3 className="text-sm font-bold text-white">Waiting for you</h3>{orders.map((o) => <PortalOrderCard key={o.id} request={o} by={by || 'Customer Services'} me={me} />)}{replies.map((r) => (r.kind === 'ask' ? <Asked key={r.id} reply={r} contacts={people} by={by} onOpen={(c) => setChosen(String(c.id))} /> : r.contract ? <ContractAnswer key={r.id} reply={r} name={nameOf(people.find((c) => c.id === r.contactId) ?? ({ name: 'A customer' } as Contact))} by={by} /> : <Answer key={r.id} reply={r} name={nameOf(people.find((c) => c.id === r.contactId) ?? ({ name: 'A customer' } as Contact))} by={by} />))}</section>}
          <OfferList />
          <section className={`${card} space-y-3`} aria-label="Give someone access">
            <h3 className="text-sm font-bold text-white">Give someone access</h3>
            <select aria-label="Choose a customer" className={`${input} max-w-sm`} value={listed.some((c) => String(c.id) === chosen && !mine(c).length) ? chosen : ''} onChange={(e) => setChosen(e.target.value)}><option value="">Choose a customer…</option>{people.filter((c) => !mine(c).length).map((c) => <option key={c.id} value={c.id}>{nameOf(c)}</option>)}</select>
          </section>
          {listed.map((c) => <article key={c.id} className={`${card} space-y-2`}><h3 className="break-words text-sm font-bold text-white">{nameOf(c)}</h3><Access to={pageFor(c)} by={by} rows={mine(c)} /></article>)}
          {suppliers.filter((v) => rows.some((a) => a.vendorId === v.id)).map((v) => <article key={v.id} className={`${card} space-y-2`}><h3 className="break-words text-sm font-bold text-white">{v.name} <span className="text-xs font-normal text-slate-400">Supplier</span></h3><Access to={{ who: v.id, name: v.name, email: String(v.email || '').trim(), supplier: true }} by={by} rows={rows.filter((a) => a.vendorId === v.id)} /></article>)}
        </>
      )}
    </div>
  );
}
