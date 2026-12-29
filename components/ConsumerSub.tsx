'use client';

// A repeat invoice for a person who subscribes on a page of their own: putting
// the page up, the emails they have to be sent, and ending it. Rules in
// packages/storage/src/subscriptions.ts.

import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Mail } from 'lucide-react';
import type { Invoice } from '../packages/storage/src/invoicing';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import type { RecurringInvoice } from '../packages/storage/src/recurring';
import { longDay, NoticeKind, PublicSub, renderJoin, ukDay } from '../packages/storage/src/subscriptions';
import { afterItEnded, asksTooMuch, AUTO_KEY, draftSub, endByHand, nextPayment, noticeEmail, noticesDue, noticeSent, offerSub, sendsHere, startsOn, subLink, syncSubs, withdrawOffer } from '../packages/storage/src/subscriptionStore';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const label = 'block space-y-1 text-xs text-slate-300';
type Act = (f: () => Promise<string | null | void>) => void;

export default function ConsumerSub({ r, all, invoices, busy, act }: { r: RecurringInvoice; all: RecurringInvoice[]; invoices: Invoice[]; busy: boolean; act: Act }) {
  const c = r.consumer;
  if (!c) return <Offer r={r} all={all} busy={busy} act={act} />;
  const today = ukDay(Date.now()), due = noticesDue(r, today), stray = invoices.filter((i) => afterItEnded(r, i)), full = invoices.find((i) => asksTooMuch(r, i));
  const mail = async (kind: NoticeKind, on: string) => {
    const m = await noticeEmail(r.id, kind, on);
    if ((await mailStatus()).canSend) { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); await noticeSent(r.id, kind, on); return `Sent to ${m.to}.`; }
    window.location.href = mailtoLink({ to: [m.to], subject: m.subject, text: m.text });
    return kind === 'offer' ? 'An email has opened in your mail app: send it from there.' : 'An email has opened in your mail app. Send it, then press “I’ve sent it”.';
  };
  return (
    <div className="basis-full space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5 text-xs">
      {!c.joined ? <>
        <p className="text-slate-200">Waiting for them to subscribe. Nothing is billed until they do.</p>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} className={`${btn} bg-emerald-600 text-white`} onClick={() => act(() => mail('offer', ''))}><Mail className="h-3.5 w-3.5" /> Email them the page</button>
          <PageLinks id={r.id} />
          <button disabled={busy} className={quiet} onClick={() => act(async () => { const n = await syncSubs(); return n.joined ? 'They’ve subscribed.' : 'Not yet.'; })}>Check now</button>
          <button disabled={busy} className={quiet} onClick={() => { if (confirm('Take the page back? Their link stops working, and you can change the terms.')) act(async () => { await withdrawOffer(r.id); return 'It’s taken back.'; }); }}>Take it back</button>
        </div>
      </> : <>
        <p className="text-slate-200">Subscribed on {longDay(ukDay(c.joined.at))}.{' '}
          {c.ended ? <b>{c.ended.cooling ? `Cancelled on ${longDay(c.ended.lastDay)}, in time to change their mind.` : `Ended. The last day is ${longDay(c.ended.lastDay)}.`}</b> : <>Next payment {longDay(nextPayment(c, today))}. {!c.joined.early && today < startsOn(c, today) && <b className="text-amber-200">They didn’t ask you to start early, so don’t start before {longDay(startsOn(c, today))}.</b>}</>}</p>
        {c.ended?.refund && <p className="text-amber-200">They’ll be told: “{c.ended.refund}” {c.ended.refund.startsWith('We’ll refund') && 'Biscuit CRM doesn’t send the money. Refund it in Stripe or from your bank, then add a credit note.'}</p>}
        {full && <p className="text-rose-300">{full.status === 'draft' ? 'Their draft invoice is still for the full price. Change it to what they owe, or delete it if that’s nothing.' : `${full.number} still asks for the full price. Credit the part they don’t owe.`}</p>}
        {stray.length > 0 && <p className="text-rose-300">{stray.map((i) => i.number || 'A draft').join(', ')} {stray.length === 1 ? 'is' : 'are'} for time after it ended. Void {stray.length === 1 ? 'it' : 'them'}, and refund anything paid.</p>}
        {due.length > 0 && <ul aria-label="Emails to send" className="space-y-1.5">{due.map((n) => <li key={n.kind + n.on} className="flex flex-wrap items-center gap-2"><span className={n.late ? 'text-rose-300' : 'text-slate-300'}>{n.what}: {n.late ? `should have gone by ${longDay(n.by)}` : n.by === today ? 'send it today' : `send it by ${longDay(n.by)}`}</span><button disabled={busy} className={`${btn} bg-emerald-600 text-white`} onClick={() => act(() => mail(n.kind, n.on))}><Mail className="h-3.5 w-3.5" /> Send</button><button disabled={busy} className={quiet} onClick={() => act(() => noticeSent(n.id, n.kind, n.on))}>I’ve sent it</button></li>)}</ul>}
        <div className="flex flex-wrap items-center gap-2"><PageLinks id={r.id} /></div>
        {!c.ended && <EndIt r={r} today={today} busy={busy} act={act} />}
        {c.sent.length > 0 && <p className="text-slate-500">Sent: {c.sent.map((s) => `${({ offer: 'their page', welcome: 'what they agreed to', early: 'first reminder', reminder: 'reminder', cooling: 'new 14 days', ended: 'confirmation it’s ended' } as Record<NoticeKind, string>)[s.kind]}, ${longDay(ukDay(s.at))}`).join('; ')}.</p>}
      </>}
    </div>
  );
}

function PageLinks({ id }: { id: string }) {
  const [url, setUrl] = useState(''), [done, setDone] = useState(false);
  useEffect(() => { subLink(id).then(setUrl).catch(() => setUrl('')); }, [id]);
  if (!url) return <span className="text-slate-500">Connect your relay on this computer to open their page.</span>;
  return <><a href={url} target="_blank" rel="noopener noreferrer" className={quiet}><ExternalLink className="h-3.5 w-3.5" /> Their page</a><button className={quiet} onClick={async () => { try { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 2000); } catch { prompt('Copy this:', url); } }}>{done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {done ? 'Copied' : 'Copy the link'}</button></>;
}

function EndIt({ r, today, busy, act }: { r: RecurringInvoice; today: string; busy: boolean; act: Act }) {
  const [open, setOpen] = useState(false), [day, setDay] = useState(today), [how, setHow] = useState<'told' | 'us'>('told');
  if (!open) return <button className={quiet} onClick={() => setOpen(true)}>End it…</button>;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className={label}>Who’s ending it<select className={input} value={how} onChange={(e) => setHow(e.target.value as typeof how)}><option value="told">They told us, by phone, email or letter</option><option value="us">We are</option></select></label>
      <label className={label}>{how === 'told' ? 'The day they sent or said it' : 'The day you’re ending it'}<input type="date" max={today} className={input} value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <button disabled={busy || !day} className={`${btn} bg-rose-600 text-white`} onClick={() => act(async () => { const left = await endByHand(r.id, day, how); setOpen(false); if (left) throw new Error(left); return how === 'told' ? 'It’s ended. Send them the confirmation below.' : 'It’s ended. Send them the confirmation below, and tell them why if you can.'; })}>End it</button>
      <button className={quiet} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

function Offer({ r, all, busy, act }: { r: RecurringInvoice; all: RecurringInvoice[]; busy: boolean; act: Act }) {
  // What was written for the last one is usually right for the next.
  const last = all.filter((x) => x.consumer).sort((a, b) => b.consumer!.offeredAt.localeCompare(a.consumer!.offeredAt))[0]?.consumer?.copy;
  const [f, setF] = useState({ about: '', complaints: last?.complaints || '', more: last?.more || '', trading: last?.trading || '', legal: last?.legal || '' });
  const [sub, setSub] = useState<PublicSub | null>(null);
  useEffect(() => { draftSub(r, f).then(setSub).catch(() => {}); }, [r, f]);
  if (!loadRelaySettings()) return <p className="basis-full text-xs text-amber-200">Their page to subscribe and cancel lives on your own relay. Connect it under Marketing → Website forms first.</p>;
  return (
    <form aria-label="Their sign-up page" className="basis-full space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5" onSubmit={(e) => { e.preventDefault(); act(async () => { await offerSub(r.id, f); return 'Their page is up. Email it to them.'; }); }}>
      <p className="text-xs text-slate-200">Their page shows what they have to be told before they subscribe. Biscuit CRM writes most of it.</p>
      <label className={label}>What they get, in full<textarea required rows={3} maxLength={1500} className={input} placeholder="A visit on the first Tuesday of each month to…" value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></label>
      <label className={label}>How you deal with complaints<textarea required rows={2} maxLength={800} className={input} placeholder="Email or call us. We reply within two working days and…" value={f.complaints} onChange={(e) => setF({ ...f, complaints: e.target.value })} /></label>
      <label className={label}>Anything else that applies (optional)<textarea rows={2} maxLength={1500} className={input} placeholder="A guarantee, a trade body’s code, or a dispute scheme you belong to" value={f.more} onChange={(e) => setF({ ...f, more: e.target.value })} /></label>
      <p className="text-xs text-slate-400">The page shows {sub?.business ? <b>{sub.business}</b> : 'your business name'} as your legal name, from your invoice settings. If you’re a sole trader, that’s your own name.</p>
      <label className={label}>The name customers know you by, if it’s different (optional)<input maxLength={120} className={input} value={f.trading} onChange={(e) => setF({ ...f, trading: e.target.value })} /></label>
      <label className={label}>Your address for legal documents, if it’s different (optional)<textarea rows={2} maxLength={400} className={input} value={f.legal} onChange={(e) => setF({ ...f, legal: e.target.value })} /></label>
      {sub && <details className="text-xs text-slate-300"><summary className="cursor-pointer">See the page</summary><iframe title="Their page" sandbox="" srcDoc={renderJoin(sub)} className="mt-2 h-[520px] w-full rounded-lg bg-white" /></details>}
      <button disabled={busy} className={`${btn} bg-emerald-600 text-white`}>Put their page up</button>
    </form>
  );
}

/** One switch for the whole list. */
export function SendForMe() {
  const [on, setOn] = useState(sendsHere), [can, setCan] = useState(true);
  useEffect(() => { mailStatus().then((s) => setCan(s.canSend)).catch(() => setCan(false)); }, []);
  return <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" className="mt-0.5" checked={on} onChange={(e) => { try { localStorage.setItem(AUTO_KEY, e.target.checked ? 'on' : 'off'); } catch { /* storage blocked */ } setOn(sendsHere()); }} /><span>Send subscribers’ emails from this computer without asking me<span className="block text-slate-500">What they agreed to, reminders and confirmations, from your own mailbox while Biscuit CRM is open. When someone ends it online, their confirmation is due within 24 hours. Tick this on one computer only.{on && !can && <b className="block text-amber-200">Biscuit CRM isn’t allowed to send email yet, so nothing goes until it is.</b>}</span></span></label>;
}
