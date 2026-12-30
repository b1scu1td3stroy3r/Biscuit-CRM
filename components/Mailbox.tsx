'use client';

// Emails with customers from the person's own Outlook (mailbox.ts): switching it
// on in Customer service → Inbox, and the emails on a customer's panel.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Mail as MailIcon } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { loadIdentity } from '../packages/storage/src/identity';
import { sameAddress } from '../packages/storage/src/mailer';
import { DAYS_BACK, loadMailbox, Mail, Mailbox, neverRead, readAgain, readMail, readOlder, setJoin, startReading, stopReading } from '../packages/storage/src/mailbox';
import { connectMicrosoftInbox, ensureMicrosoftSession } from '../packages/storage/src/microsoftSync';
import { isSample } from '../packages/storage/src/workspace';

const btn = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-40';
const when = (at: string) => new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function useMailbox(): Mailbox | null | undefined {
  const [m, setM] = useState<Mailbox | null | undefined>(undefined);
  useEffect(() => { const s = liveQuery(loadMailbox).subscribe({ next: setM, error: () => setM(null) }); return () => s.unsubscribe(); }, []);
  return m;
}

export function MailboxCard({ me }: { me: string }) {
  const box = useMailbox(), [allowed, setAllowed] = useState<boolean | null>(null), [open, setOpen] = useState(false), [join, setJ] = useState(true), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const microsoft = loadIdentity()?.provider === 'microsoft';
  useEffect(() => { if (microsoft) ensureMicrosoftSession().then((s) => setAllowed(!!s?.inbox)).catch(() => setAllowed(false)); }, [microsoft]);
  // Only offered where it can work.
  if (box === undefined || !microsoft || isSample()) return null;
  const run = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const said = note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{note.text}</p>;
  if (box?.on) return (
    <details className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300" open={!!box.error || undefined}>
      <summary className="cursor-pointer"><MailIcon className="mr-1 inline h-3.5 w-3.5 text-amber-400" /> Reading customers’ emails from {box.account}{box.readAt && `, last at ${when(box.readAt)}`}</summary>
      <div className="mt-2 space-y-2">
        {box.error && <p role="alert" className="text-amber-300">{box.error} {/Allow it again/.test(box.error) && <button onClick={connectMicrosoftInbox} className="underline">Allow it</button>}</p>}
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={box.join} onChange={(e) => run(async () => { await setJoin(e.target.checked); return 'Saved.'; })} /> <span>Put a customer’s answer with their enquiry or ticket, where your colleagues can see it</span></label>
        {box.never.length > 0 && <p>Never read: {box.never.map((a) => <button key={a} onClick={() => run(async () => { await readAgain(a); return `New emails with ${a} will be read.`; })} className="mr-2 underline" title="Read them again">{a}</button>)}</p>}
        <div className="flex gap-2"><button disabled={busy} onClick={() => run(async () => { const n = await readMail(me); return n ? `${n} new.` : 'Nothing new.'; })} className={`${btn} bg-slate-800 text-slate-200`}>Look now</button><button disabled={busy} onClick={() => { if (confirm('Stop reading your Outlook, and take customers’ emails off this computer? They stay in Outlook, and anything put with an enquiry or ticket stays there.')) run(async () => { await stopReading(); return 'Stopped, and the emails are off this computer.'; }); }} className={`${btn} text-slate-400 hover:text-rose-300`}>Stop, and remove them</button></div>{said}
      </div>
    </details>);
  return (
    <section aria-label="Read customers’ emails" className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2"><p><MailIcon className="mr-1 inline h-3.5 w-3.5 text-amber-400" /> Have customers’ emails come in here from your Outlook.</p><button aria-expanded={open} onClick={() => setOpen(!open)} className={`${btn} bg-slate-800 text-slate-200`}>{open ? 'Not now' : 'Set it up'}</button></div>
      {open && <div className="space-y-2">
        <ul className="ml-4 list-disc space-y-1">
          <li><b>Only customers’ emails are opened.</b> Biscuit CRM sees who each email is to and from. It opens the ones with an address on your customer list, and leaves the rest shut.</li>
          <li><b>Microsoft will say Biscuit CRM can read all your mail,</b> because it has no smaller permission. Keeping to customers is Biscuit CRM’s doing, not Microsoft’s.</li>
          <li><b>They’re kept on this computer,</b> and never go through a Biscuit CRM server. They aren’t in backups or shared with colleagues, except for what you tick below.</li>
          <li>It starts with the last {DAYS_BACK} days. Junk, drafts and deleted emails are left out.</li>
        </ul>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={join} onChange={(e) => setJ(e.target.checked)} /> <span>Put a customer’s answer with their enquiry or ticket, where your colleagues can see it</span></label>
        {allowed ? <button disabled={busy} onClick={() => run(async () => { await startReading(join); const n = await readMail(me); setOpen(false); return n ? `Reading. ${n} emails with customers so far.` : 'Reading. None with customers yet.'; })} className={`${btn} bg-emerald-600 text-white`}>{busy ? 'Reading…' : 'Start reading'}</button>
          : <><button disabled={allowed === null} onClick={connectMicrosoftInbox} className={`${btn} bg-emerald-600 text-white`}>Allow Biscuit CRM to read it</button><p className="text-slate-400">Come back here afterwards to start. If Microsoft says you need an admin’s approval, whoever runs your Microsoft 365 has to allow it: <a href="https://github.com/b1scu1td3stroy3r/Biscuit-CRM/blob/main/docs/customer-inbox.md#if-microsoft-asks-for-an-admin" target="_blank" rel="noopener noreferrer" className="underline">what to send them</a>.</p></>}
      </div>}
      {said}
    </section>
  );
}

/** On a customer's panel. */
export function CustomerEmails({ contact, by }: { contact: Contact; by: string }) {
  const box = useMailbox(), [mails, setMails] = useState<Mail[]>([]), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [all, setAll] = useState(false);
  useEffect(() => { const s = liveQuery(() => db.customerMail.where('contactId').equals(contact.id ?? -1).toArray()).subscribe({ next: (l) => setMails(l.sort((a, b) => b.at.localeCompare(a.at))), error: () => {} }); return () => s.unsubscribe(); }, [contact.id]);
  if (!box?.on || contact.id === undefined || !contact.email) return null;
  const run = async (f: () => Promise<string>) => { setBusy(true); setNote(''); try { setNote(await f()); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const never = box.never.some((a) => sameAddress(a, contact.email));
  return (
    <section aria-label="Emails with them" className="space-y-2">
      <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">Your emails with them</span>
      {never ? <p className="text-xs text-slate-400">Biscuit CRM doesn’t read emails with {contact.email}. <button onClick={() => run(async () => { await readAgain(contact.email); return 'New ones will be read.'; })} className="underline">Read them again</button></p> : <>
        {mails.length === 0 && <p className="text-xs text-slate-400">None in the last {DAYS_BACK} days.</p>}
        <ul className="space-y-1.5">{mails.slice(0, all ? 200 : 5).map((m) => <li key={m.id}><details className={`rounded-lg border p-2 text-xs ${m.from === 'us' ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-slate-700 bg-slate-950/60'}`}><summary className="cursor-pointer break-words text-slate-200">{m.from === 'us' ? 'You' : 'Them'}: {m.subject || 'No subject'} <span className="text-[11px] text-slate-500">{when(m.at)}</span></summary><p className="mt-1.5 whitespace-pre-wrap break-words text-slate-300">{m.text || 'Nothing written, or only a picture. Read it in Outlook.'}</p></details></li>)}</ul>
        <div className="flex flex-wrap gap-2 text-[11px]">{mails.length > 5 && !all && <button onClick={() => setAll(true)} className="text-slate-300 underline">Show all {mails.length}</button>}<button disabled={busy} onClick={() => run(async () => { const n = await readOlder(contact, by); return n ? `Found ${n} more.` : 'No more found.'; })} className="text-slate-300 underline">{busy ? 'Looking…' : 'Look for older ones'}</button><button disabled={busy} onClick={() => { if (confirm(`Never read emails with ${contact.email}, and take these off this computer?`)) run(async () => { await neverRead(contact.email); return 'Done.'; }); }} className="text-slate-500 underline">Never read these</button></div>
        <p className="text-[10px] text-slate-500">Only you can see these, on this computer.</p></>}
      {note && <p role="status" className="text-xs text-slate-300">{note}</p>}
    </section>
  );
}
