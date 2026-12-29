'use client';

// An email to one customer, from the person's own Gmail or Outlook, with quick
// actions in it. Once it's sent, their notes say so.

import React, { useEffect, useRef, useState } from 'react';
import { Mail, X } from 'lucide-react';
import type { Contact } from '../packages/storage/src/db';
import { addCustomerNote } from '../packages/storage/src/customerNotes';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';
import { isEmail, MailStatus, mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { gapIn } from '../packages/storage/src/emailHelp';
import { draftEmail, reword, WAYS } from '../packages/storage/src/quickAi';
import { countUse, customerFacts, myFacts } from '../packages/storage/src/quickActionStore';
import BrowserAi from './BrowserAi';
import { QuickButton, USED, UsedDetail } from './QuickType';

const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
const small = 'rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export default function EmailCustomer({ contact, by, onClose, onSent }: { contact: Contact; by: string; onClose: () => void; onSent: (message: string) => void }) {
  const [to, setTo] = useState(String(contact.email || '').trim()), [subject, setSubject] = useState(''), [text, setText] = useState(''), [about, setAbout] = useState('');
  const [mail, setMail] = useState<MailStatus | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [asking, setAsking] = useState(false), [warned, setWarned] = useState('');
  const box = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null), used = useRef<UsedDetail[]>([]);
  useEffect(() => { mailStatus().then(setMail).catch(() => setMail({ provider: null, canSend: false })); }, []);
  useEffect(() => { const f = form.current, note = (e: Event) => { used.current.push((e as CustomEvent<UsedDetail>).detail); }; f?.addEventListener(USED, note); return () => f?.removeEventListener(USED, note); }, []);
  const close = () => { if (busy) return; if (text.trim() && !asking) return setAsking(true); onClose(); };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !mail) return;
    if (!isEmail(to)) return setError('That isn’t an email address.');
    if (!subject.trim()) return setError('Give it a subject.');
    if (!text.trim()) return setError('Write something first.');
    // A gap such as [new date] is easy to miss. Asked about once for each wording.
    const gap = gapIn(`${subject}\n${text}`);
    if (gap && warned !== text) { setWarned(text); return setError(`It still says ${gap}. Fill that in, or press again if it’s meant to be there.`); }
    setBusy(true); setError('');
    const m = { to: [to.trim()], subject: subject.trim(), text: text.trim() };
    try {
      if (mail.canSend) await sendMail(m);
      else { const a = document.createElement('a'); a.href = mailtoLink(m); a.click(); }
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); setBusy(false); return; }
    // It has gone, so nothing below may look as if it hasn't.
    const noted = await addCustomerNote(contact.id!, `${mail.canSend ? 'Emailed' : 'Opened an email to'} ${m.to[0]}${by ? `, by ${by}` : ''}. Subject: ${m.subject}`, 'EMAIL').then(() => true, () => false);
    // Only for text that's still in it: one that was tried and taken out leaves nothing behind.
    const left = used.current.filter((u) => u.later && (!u.text || squash(m.text).includes(squash(u.text).slice(0, 20)))), did: string[] = [];
    for (const u of left) did.push(...(await u.later!().catch(() => ['a note or task couldn’t be added'])));
    for (const u of used.current) { await countUse(u.action, 'emails').catch(() => {}); if (u.text && !squash(m.text).includes(squash(u.text))) await countUse(u.action, 'rewritten').catch(() => {}); }
    onSent(`${mail.canSend ? `Sent to ${m.to[0]}${mail.from ? ` from ${mail.from}` : ''}.` : 'It’s open in your mail app. Send it from there.'}${noted ? '' : ' It couldn’t be added to their notes, so add that yourself.'}${did.length ? ` ${did.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : ''}`);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <form ref={form} onSubmit={send} role="dialog" aria-modal="true" aria-label={`Email ${contact.company || contact.name}`} data-quick-customer={contact.id} data-quick-later className="flex max-h-[94vh] w-full max-w-2xl flex-col rounded-t-2xl border border-slate-700 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 p-4"><h3 className="font-bold text-slate-100">Email {contact.company || contact.name}</h3><button type="button" onClick={close} aria-label="Close" className="p-1 text-slate-400 hover:text-white"><X className="h-5 w-5" /></button></div>
        <div className="space-y-3 overflow-y-auto p-4">
          <label className="block space-y-1 text-xs text-slate-300">To<input type="email" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="block space-y-1 text-xs text-slate-300">Subject<input className={input} maxLength={300} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <div className="space-y-1"><div className="flex items-center justify-between"><label htmlFor="email-customer-text" className="text-xs text-slate-300">Message</label><QuickButton box={box} /></div><textarea id="email-customer-text" ref={box} autoFocus rows={11} className={input} placeholder="Type / for a quick action, or just write" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <BrowserAi what="Help with the wording.">{(run, writing) => (
            <div className="space-y-2">
              <div className="flex gap-2"><input aria-label="What should it say?" className={input} placeholder="What should it say?" value={about} onChange={(e) => setAbout(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /><button type="button" disabled={writing || !about.trim()} onClick={() => run(async (signal) => { const got = await draftEmail(about, { ...(await customerFacts(contact.id!, false)), ...(await myFacts(by ? { name: by } : null)) }, contact.internalNotes || '', signal); setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${got}` : got)); })} className={`${small} shrink-0`}>Write it</button></div>
              {text.trim() && <div className="flex flex-wrap gap-2">{WAYS.map(([name, how]) => <button key={name} type="button" disabled={writing} onClick={() => run(async (signal) => { const was = text, got = await reword(was, how, signal); setText((t) => (t === was ? got : t)); })} className={small}>{name}</button>)}</div>}
            </div>
          )}</BrowserAi>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 p-4">
          {asking ? <><p className="mr-auto text-sm text-slate-200">Throw this email away?</p><button type="button" onClick={() => setAsking(false)} className={`${btn} bg-slate-800 text-slate-200`}>Keep writing</button><button type="button" onClick={onClose} className={`${btn} bg-rose-500 text-white`}>Throw it away</button></> : <>
            <p className="mr-auto text-xs text-slate-400">{!mail ? '' : mail.canSend ? `From ${mail.from || 'your mailbox'}` : 'It opens in your mail app for you to send.'}{mail?.provider && !mail.canSend && !text.trim() && <> <button type="button" onClick={() => (mail.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail())} className="underline">Allow Biscuit CRM to send email</button></>}</p>
            <button disabled={busy || !mail} className={`${btn} bg-amber-500 text-slate-950 hover:bg-amber-400`}><Mail className="h-4 w-4" /> {busy ? 'Sending…' : mail?.canSend === false ? 'Open in my mail app' : 'Send'}</button></>}
        </div>
      </form>
    </div>
  );
}
