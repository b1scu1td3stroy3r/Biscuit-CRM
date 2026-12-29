'use client';

// Customer service → Inbox: enquiries, chats, bookings, tickets, portal answers
// and unhappy surveys in one list, with who's looking after each and replies
// from the business's own mailbox.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, ArrowLeft, Check, Globe, Inbox, KeyRound, LifeBuoy, MessageCircle, CalendarClock, Star, Send, ShoppingCart, MessagesSquare, PhoneMissed, MessageSquare, Mail as MailIcon } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { CallLog, Contact, db, EmployeeProfile } from '../packages/storage/src/db';
import { addTheirs, AnsweredAlready, giveItem, InboxItem, inboxItems, InboxKind, InboxWorld, Past, pastWith, recordSent, saidSoFar, sendReply } from '../packages/storage/src/customerInbox';
import { missedCallers, notePerson, PhoneEvent } from '../packages/storage/src/missedCalls';
import { sendText } from '../packages/storage/src/phoneLine';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { newRecordId } from '../packages/storage/src/contract/ids';
import { usePhonePlan, Voicemail } from './PhoneSystem';
import { outsideTalks } from '../packages/storage/src/outsideChat';
import { mailStatus, MailStatus, mailtoLink } from '../packages/storage/src/mailer';
import { connectGoogleMail } from '../packages/storage/src/googleSession';
import { connectMicrosoftMail } from '../packages/storage/src/microsoftSync';
import { finishMail, loadMailbox, mailsIn, replyingTo } from '../packages/storage/src/mailbox';
import { MailboxCard } from './Mailbox';
import { AddChatCard, copyThen, PasteChat } from './ChatApps';
import { addChat, APP, ChatApp, onlyNew, PAGE_INBOX, whatsappLink } from '../packages/storage/src/chatApps';
import { markSpam } from '../packages/storage/src/webFormStore';
import { PortalItem } from './CustomerPortal';
import { PortalOrderCard } from './PortalOrders';
import { SuggestedArticles } from './HelpArticles';
import { Asked, InboxAi } from './EmailHelp';
import { conversation, gapIn, Said } from '../packages/storage/src/emailHelp';

const btn = 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-hidden focus:border-amber-400';
const KIND: Record<InboxKind, [string, typeof Inbox]> = { enquiry: ['Enquiry', Globe], chat: ['Chat', MessageCircle], meeting: ['Meeting', CalendarClock], ticket: ['Ticket', LifeBuoy], survey: ['Survey', Star], portal: ['Portal', KeyRound], order: ['Order', ShoppingCart], talk: ['Shared channel', MessagesSquare], call: ['Missed call', PhoneMissed], email: ['Email', MailIcon] };
const when = (at: string) => new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const waited = (at: string, now: number) => { const m = Math.max(0, Math.round((now - Date.parse(at)) / 60_000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} hr` : `${Math.floor(m / 1440)} day${m < 2880 ? '' : 's'}`; };
type World = InboxWorld & { calls: CallLog[] };

function useWorld(contacts: Contact[]): World | null | 'failed' {
  const [w, setW] = useState<(Omit<World, 'contacts'> & { phone: PhoneEvent[] }) | null | 'failed'>(null);
  useEffect(() => {
    const s = liveQuery(async () => {
      const [enquiries, tickets, responses, invites, portal, calls, orders, phone, mails, box] = await Promise.all([db.enquiries.toArray(), db.customerTickets.toArray(), db.surveyResponses.toArray(), db.surveyInvites.toArray(), db.portalReplies.toArray(), db.callLogs.toArray(), db.portalOrders.toArray(), db.phoneEvents.toArray(), db.customerMail.toArray(), loadMailbox()]);
      return { enquiries, tickets, responses, invites, portal, calls, orders, phone, mails, mailFrom: box?.on ? box.startedAt : undefined, talks: await outsideTalks() };
    }).subscribe({ next: setW, error: () => setW('failed') });
    return () => s.unsubscribe();
  }, []);
  return useMemo(() => (w && w !== 'failed' ? { ...w, contacts, missed: missedCallers(w.phone, w.calls, contacts).waiting } : (w as null | 'failed')), [w, contacts]);
}

/** How many still need an answer, for the tab. */
export function InboxCount({ contacts }: { contacts: Contact[] }) {
  const w = useWorld(contacts), n = w && w !== 'failed' ? inboxItems(w).filter((i) => !i.answered).length : 0;
  return n ? <> ({n})</> : null;
}

export default function CustomerInbox({ me, profile, contacts, onOpenContact, onTickets, onTalk }: { me: string; profile?: EmployeeProfile; contacts: Contact[]; onOpenContact?: (c: Contact) => void; onTickets: () => void; onTalk?: (room: string) => void }) {
  const w = useWorld(contacts);
  const [show, setShow] = useState<'waiting' | 'mine' | 'answered'>('waiting');
  const [key, setKey] = useState<string | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { db.employees.toArray().then((all) => setPeople(all.filter((p) => p.status !== 'Dormant').map((p) => p.name).sort())).catch(() => {}); const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  const items = useMemo(() => (w && w !== 'failed' ? inboxItems(w) : []), [w]);
  if (w === 'failed') return <p role="alert" className="text-xs text-rose-300">The inbox couldn’t be opened. Reload the page to try again.</p>;
  if (!w) return <p className="text-xs text-slate-400">Loading the inbox…</p>;
  const sets = { waiting: items.filter((i) => !i.answered), mine: items.filter((i) => i.owner === me), answered: items.filter((i) => i.answered) };
  const open = items.find((i) => i.key === key);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-xs text-slate-400">Everything customers are waiting on, longest wait first. Replies go from your own mailbox.{w.mailFrom ? ' Emails from customers come in from your Outlook every couple of minutes.' : ' Biscuit CRM can’t see what comes back to it, so add their answer here when it does.'}</p>
        <div className="flex gap-1" role="group" aria-label="Show">{([['waiting', 'To answer'], ['mine', 'Mine'], ['answered', 'Answered']] as const).map(([id, label]) => <button key={id} aria-pressed={show === id} onClick={() => setShow(id)} className={`${btn} ${show === id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`}>{label} ({sets[id].length})</button>)}</div>
      </div>
      <MailboxCard me={me} />
      <AddChatCard me={me} contacts={contacts} onAdded={(id) => { setShow('waiting'); setKey(`enquiry:${id}`); }} />
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <ul aria-label="Inbox" className={`space-y-1.5 lg:max-h-[70vh] lg:overflow-y-auto ${open ? 'hidden lg:block' : ''}`}>
          {sets[show].length === 0 && <li className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">{show === 'waiting' ? 'Nobody’s waiting for an answer.' : show === 'mine' ? 'Nothing’s down to you.' : 'Nothing answered and still open.'}</li>}
          {sets[show].slice(0, 200).map((i) => { const [label, Icon] = i.via ? KIND.chat : KIND[i.kind]; return (
            <li key={i.key}><button onClick={() => setKey(i.key)} aria-current={key === i.key} className={`block w-full space-y-1 rounded-lg border p-2.5 text-left ${key === i.key ? 'border-amber-500/60 bg-slate-800' : 'border-slate-800 bg-slate-900/60 hover:border-slate-600'}`}>
              <span className="flex items-center justify-between gap-2 text-xs"><b className="truncate text-white">{i.name}</b><span className="shrink-0 text-[11px] text-slate-400">{waited(i.at, now)}</span></span>
              <span className="block truncate text-xs text-slate-300">{i.about}</span>
              <span className="flex items-center gap-1 text-[11px] text-slate-400"><Icon className="h-3 w-3" /> {i.via ? APP[i.via] : label}{i.owner ? ` · ${i.owner}` : ''}</span>
            </button></li>); })}
        </ul>
        {open ? <Item key={open.key} i={open} w={w} me={me} profile={profile} people={people} contact={contacts.find((c) => c.id === open.contactId)} onOpenContact={onOpenContact} onTickets={onTickets} onTalk={onTalk} onBack={() => setKey(null)} /> : <p className="hidden rounded-xl border border-dashed border-slate-800 p-10 text-center text-xs text-slate-400 lg:block">Choose one to read it and reply.</p>}
      </div>
    </div>
  );
}

const Line = ({ who, at, us, children }: { who: string; at?: string; us?: boolean; children: React.ReactNode }) => (
  <li className={`max-w-[90%] rounded-xl border p-2.5 text-xs ${us ? 'ml-auto border-emerald-500/30 bg-emerald-500/10' : 'border-slate-700 bg-slate-950/60'}`}><span className="block text-[11px] text-slate-400">{who}{at ? `, ${when(at)}` : ''}</span><span className="whitespace-pre-wrap break-words text-slate-100">{children}</span></li>
);

function Item({ i, w, me, profile, people, contact, onOpenContact, onTickets, onTalk, onBack }: { onTalk?: (room: string) => void; i: InboxItem; w: World; me: string; profile?: EmployeeProfile; people: string[]; contact?: Contact; onOpenContact?: (c: Contact) => void; onTickets: () => void; onBack: () => void }) {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const act = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const e = w.enquiries.find((x) => x.id === i.id), t = i.kind === 'ticket' ? w.tickets.find((x) => x.id === i.id) : undefined, r = i.kind === 'survey' ? w.responses.find((x) => x.id === i.id) : undefined, p = i.kind === 'portal' ? w.portal.find((x) => x.id === i.id) : undefined, o = i.kind === 'order' ? w.orders?.find((x) => x.id === i.id) : undefined;
  const m = i.kind === 'call' ? w.missed?.find((x) => x.key === i.id) : undefined;
  const asked = !!e && !t && !r && !p && !o && i.kind !== 'talk' && i.kind !== 'email';
  const past = i.contactId === undefined ? [] : pastWith(i.contactId, w, i.key);
  const said = useMemo(() => conversation(i, w), [i, w]);
  const stamp = () => new Date().toISOString();
  return (
    <section aria-label={`From ${i.name}`} data-quick-customer={i.contactId} className="min-w-0 space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><button onClick={onBack} className={`${btn} mb-1 -ml-2 text-slate-300 lg:hidden`}><ArrowLeft className="h-3 w-3" /> Back to the list</button><h3 className="break-words text-sm font-bold text-white">{i.name}</h3><p className="text-[11px] text-slate-400">{asked ? e!.formName : t ? `${t.ticketNumber}, ${t.status}` : KIND[i.kind][0]} · {when(i.at)}</p></div>
        <div className="flex flex-wrap items-center gap-1.5">
          {i.kind !== 'talk' && i.kind !== 'email' && <label className="flex items-center gap-1.5 text-[11px] text-slate-400">With<select value={i.owner || ''} disabled={busy} onChange={(ev) => { const to = ev.target.value; act(async () => { await giveItem(i, to, me); return to ? `${to === me ? 'You’re' : `${to} is`} looking after it.` : 'Nobody’s looking after it now.'; }); }} className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200">{!(t && i.owner) && <option value="">Nobody yet</option>}{[...new Set([me, ...(i.owner ? [i.owner] : []), ...people])].map((x) => <option key={x}>{x}</option>)}</select></label>}
          {contact && onOpenContact && <button onClick={() => onOpenContact(contact)} className={`${btn} bg-slate-800 text-slate-200`}>Open customer</button>}
        </div>
      </div>
      {note && <div role={note.ok ? 'status' : 'alert'} className={`rounded-lg border p-2.5 text-xs ${note.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/30 bg-rose-500/10 text-rose-200'}`}>{note.text}</div>}

      <ol className="space-y-2">
        {asked && !e!.via && <Line who={e!.name} at={e!.receivedAt}>{e!.answers.filter((a) => a.key !== 'name').map((a) => `${a.label}: ${a.value}`).join('\n')}{e!.booking ? `\nMeeting: ${when(e!.booking.start)}${e!.booking.cancelledAt ? ' (they cancelled)' : ''}` : ''}</Line>}
        {asked && (e!.chat || []).map((l) => <Line key={`c${l.id}`} who={l.name} at={l.at} us={l.from === 'us'}>{l.text}</Line>)}
        {asked && (e!.said || []).map((s, n) => <Line key={`s${n}`} who={s.from === 'us' ? (s.to === 'Text' ? `${s.by}, by text` : `${s.by}, to ${s.to || 'them'}`) : e!.name} at={s.at} us={s.from === 'us'}>{s.text}{s.failed && <span role="alert" className="mt-1 block text-[11px] font-semibold text-rose-300">This text didn’t arrive: {s.failed}.</span>}</Line>)}
        {t && <Line who={t.customerName} at={t.openedAt}>{t.description}</Line>}
        {t && t.history.slice(1).map((h, n) => { const us = /^Replied to the customer(: )?/.exec(h.text), them = /^The customer wrote: /.exec(h.text); return us || them ? <Line key={n} who={us ? h.by : t.customerName} at={h.at} us={!!us}>{h.text.slice((us || them)![0].length) || 'Replied'}</Line> : <li key={n} className="text-center text-[11px] text-slate-500">{h.text}, {h.by}, {when(h.at)}</li>; })}
        {r && <Line who={i.name} at={r.receivedAt}>{[`${r.score} out of 5`, ...r.answers.map((a) => `${a.label}: ${a.value}`)].join('\n')}</Line>}
      </ol>
      {i.kind === 'email' && <ol className="space-y-2">{mailsIn(i.id, w.mails).map((x) => <Line key={x.id} who={x.from === 'us' ? `You, to ${x.address}` : `${i.name} (${x.address})`} at={x.at} us={x.from === 'us'}>{x.text || 'Nothing written, or only a picture. Read it in Outlook.'}</Line>)}</ol>}
      {i.kind === 'talk' && <><ol className="space-y-2"><Line who={i.name} at={i.at}>{i.about}</Line></ol><p className="text-xs text-slate-400">From the channel you share with them.</p>{onTalk && <button onClick={() => onTalk(i.id)} className={`${btn} bg-emerald-500 text-slate-950`}>{i.answered ? 'Open the conversation' : 'Answer in Messages'}</button>}</>}
      {p && <PortalItem reply={p} contacts={contact ? [contact] : w.contacts} by={me} onOpen={(c) => onOpenContact?.(c)} />}
      {o && <PortalOrderCard request={o} by={me} me={profile} />}
      {m && <div className="space-y-2 text-xs text-slate-300"><p>{i.about}. First at {when(m.first)}{m.last !== m.first ? `, last at ${when(m.last)}` : ''}.</p>{m.messages.map((v) => <Voicemail key={v.id} message={v} />)}{m.phone ? <p>Ring <a className="font-semibold underline" href={`tel:${m.phone}`}>{m.phone}</a>. When a call with them is logged they come off this list by themselves.</p> : <p>They hid their number, so there’s nothing to ring back.</p>}<button disabled={busy} onClick={() => act(async () => { await notePerson(m, 'done', me); return 'Done.'; })} className={`${btn} bg-emerald-600 text-white`}><Check className="h-3 w-3" /> Dealt with</button></div>}
      {i.kind === 'survey' && <p className="text-xs text-slate-300">They’re not happy, so a call will do more than an email.{contact?.phone ? <> Ring <a className="underline" href={`tel:${contact.phone}`}>{contact.phone}</a>.</> : ''}</p>}

      {(asked || t || i.kind === 'email') && <Reply i={i} me={me} contact={contact} act={act} busy={busy} text={i.about} said={said} past={past} />}

      <div className="flex flex-wrap gap-1.5 border-t border-slate-800 pt-3">
        {i.kind === 'email' && <button disabled={busy} onClick={() => act(async () => { await finishMail(i.id); return 'Done.'; })} className={`${btn} bg-emerald-600 text-white`}><Check className="h-3 w-3" /> Dealt with</button>}
        {asked && <button disabled={busy} onClick={() => act(async () => { await db.enquiries.update(i.id, { status: 'done', updatedAt: stamp() }); return 'Done.'; })} className={`${btn} bg-emerald-600 text-white`}><Check className="h-3 w-3" /> Dealt with</button>}
        {asked && <button disabled={busy} onClick={() => act(async () => ((await markSpam(i.id)).removed ? 'Marked as spam, and they’re off your customer list.' : 'Marked as spam.'))} className={`${btn} text-slate-400 hover:text-rose-300`}>Spam</button>}
        {r && <button disabled={busy} onClick={() => act(async () => { await db.surveyResponses.update(r.id, { handled: true, updatedAt: stamp() }); return 'Done.'; })} className={`${btn} bg-emerald-600 text-white`}><Check className="h-3 w-3" /> Dealt with</button>}
        {t && <button onClick={onTickets} className={`${btn} bg-slate-800 text-slate-200`}>Resolve or move it in Tickets</button>}
      </div>

      {past.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-300">Earlier with {i.name} ({past.length})</summary><ol className="mt-2 space-y-1.5 border-l border-slate-800 pl-3">{past.slice(0, 50).map((x, n) => <li key={n} className="break-words text-slate-400"><b className="text-slate-300">{x.what}</b>, {when(x.at)}{x.text && <span className="line-clamp-3 block whitespace-pre-wrap">{x.text}</span>}</li>)}</ol></details>}
    </section>
  );
}

function Reply({ i, me, contact, act, busy, text: about, said, past }: { said: Said[]; past: Past[]; i: InboxItem; me: string; contact?: Contact; act: (f: () => Promise<string>) => Promise<void>; busy: boolean; text: string }) {
  const first = (contact?.name && !i.unsure ? contact.name : i.kind === 'ticket' || i.name.startsWith('+') ? '' : i.name).trim().split(/\s+/)[0];
  const hello = `Hi${first ? ` ${first}` : ''},\n\n`;
  const [mail, setMail] = useState<MailStatus | null>(null);
  const [subject, setSubject] = useState(i.kind === 'ticket' ? 'About your question' : i.kind === 'meeting' ? 'About your meeting' : 'Your enquiry');
  const [text, setText] = useState(hello), [adding, setAdding] = useState(false), [opened, setOpened] = useState<'mail' | ChatApp | null>(null), [warned, setWarned] = useState('');
  const seen = useRef(0), ours = said.filter((s) => s.from === 'us').length, oursSeen = useRef(ours);
  useEffect(() => { mailStatus().then(setMail).catch(() => {}); saidSoFar(i).then((n) => { seen.current = n; }).catch(() => {}); replyingTo(i).then((a) => { if (a) setSubject(a.subject.slice(0, 200)); }).catch(() => {}); }, [i.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const clear = () => { setText(hello); setOpened(null); seen.current++; oursSeen.current++; };
  const written = text.trim() !== hello.trim() && !!text.trim();
  const send = () => act(async () => {
    // A gap such as [new date] is easy to miss. Asked about once for each wording.
    const gap = gapIn(`${subject}\n${text}`);
    if (gap && warned !== text) { setWarned(text); throw new Error(`It still says ${gap}. Fill that in, or press again if it’s meant to be there.`); }
    if (!mail?.canSend) { window.location.href = mailtoLink({ to: [i.to!], subject, text }); setOpened('mail'); return 'It’s opened in your mail app. Once you’ve sent it, press “I’ve sent it” so it’s kept here.'; }
    try { await sendReply(i, { subject, text }, me, seen.current); } catch (e) { if (e instanceof AnsweredAlready) seen.current = await saidSoFar(i); throw e; }
    clear();
    return `Sent to ${i.to}.`;
  });
  // The app has to open straight from the click, or the browser blocks it.
  const inApp = (app: ChatApp) => act(async () => {
    const words = text.trim(), gap = gapIn(words);
    if (gap && warned !== text) { setWarned(text); throw new Error(`It still says ${gap}. Fill that in, or press again if it’s meant to be there.`); }
    if (ours > oursSeen.current) { oursSeen.current = ours; seen.current = await saidSoFar(i); throw new AnsweredAlready(); }
    if (app === 'whatsapp') { window.open(whatsappLink(i.phone!, words), '_blank', 'noopener,noreferrer'); setOpened(app); return 'WhatsApp should have opened with it written. Press send there, then “I’ve sent it” here.'; }
    await copyThen(words, () => window.open(PAGE_INBOX, '_blank', 'noopener,noreferrer')); setOpened(app);
    return 'It’s copied, and your Page’s inbox should have opened. Find their chat, paste it and send, then press “I’ve sent it” here.';
  });
  const plan = usePhonePlan(), canSms = i.kind !== 'ticket' && !!i.phone && !!plan?.texts && !!loadRelaySettings(), textId = useRef({ text: '', id: '' });
  const sms = () => act(async () => {
    const words = text.trim(), gap = gapIn(words);
    if (gap && warned !== text) { setWarned(text); throw new Error(`It still says ${gap}. Fill that in, or press again if it’s meant to be there.`); }
    if ((await saidSoFar(i)) !== seen.current) { seen.current = await saidSoFar(i); throw new AnsweredAlready(); }
    // The same words keep their ID, so trying again after a lost connection can't send it twice.
    if (textId.current.text !== words) textId.current = { text: words, id: newRecordId() };
    const ref = await sendText({ id: textId.current.id, to: i.phone!, text: words });
    textId.current = { text: '', id: '' };
    try { await recordSent(i, words, me, 'Text', ref); } catch { throw new Error('It’s been sent, but Biscuit CRM couldn’t note it down. Don’t send it again.'); }
    clear();
    return `Texted ${i.phone}.`;
  });
  const apps = i.kind !== 'email' && <>
    {canSms && <button type="button" disabled={busy || !written} onClick={sms} className={`${btn} ${i.via === 'sms' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-200'}`}><MessageSquare className="h-3 w-3" /> Text</button>}
    {i.phone && i.via !== 'messenger' && <button type="button" disabled={busy || !written} onClick={() => inApp('whatsapp')} className={`${btn} ${i.via === 'whatsapp' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-200'}`}><MessageCircle className="h-3 w-3" /> WhatsApp</button>}
    {i.via !== 'whatsapp' && i.via !== 'sms' && <button type="button" disabled={busy || !written} onClick={() => inApp('messenger')} title="Copies it, and opens your Facebook Page’s inbox" className={`${btn} ${i.via ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-200'}`}><MessagesSquare className="h-3 w-3" /> Messenger</button>}
  </>;
  return (
    <div className="space-y-2">
      {i.unsurePhone && <p className="flex gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100"><AlertTriangle className="h-4 w-4 shrink-0" /> A message would go to {i.phone}, which isn’t the number on {contact?.company || contact?.name}’s record. Don’t send anything private until you’ve checked it’s them.</p>}
      {i.unsure && <p className="flex gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100"><AlertTriangle className="h-4 w-4 shrink-0" /> They typed {i.to}, which isn’t the address on {contact?.company || contact?.name}’s record. Anyone can type someone’s name or number, so don’t send anything private.</p>}
      <Asked said={said} reply={written ? text : ''} name={i.name} me={me} />
      <InboxAi said={said} past={past} contactId={i.unsure ? undefined : i.contactId} first={first} me={me} written={written} text={text} onText={setText} />
        <form onSubmit={(e) => { e.preventDefault(); if (i.via === 'sms' && !i.to) { if (canSms) sms(); } else if (i.via && !i.to) inApp(i.via); else if (i.to) send(); }} aria-label="Reply" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <p className="break-words text-[11px] text-slate-400">{i.to ? <>Reply to {i.to}{mail?.canSend && mail.from ? `, from ${mail.from}` : ''}</> : i.via ? `Reply ${i.via === 'sms' ? 'by text' : `on ${APP[i.via]}`}${i.via !== 'messenger' && i.phone ? `, to ${i.phone}` : ''}` : 'There’s no email address for them. Message them, or ring.'}</p>
          {i.to && <input aria-label="Subject" className={input} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />}
          <textarea aria-label="Message" className={input} rows={6} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-center gap-1.5">
            {i.to && <button disabled={busy || !written || !subject.trim()} className={`${btn} bg-emerald-600 text-white`}><Send className="h-3 w-3" /> {mail?.canSend ? 'Send' : 'Open in my mail app'}</button>}
            {apps}
            {opened && <button type="button" disabled={busy} onClick={() => act(async () => { await recordSent(i, text, me, opened === 'mail' ? i.to : APP[opened]); clear(); return 'Kept here.'; })} className={`${btn} bg-slate-700 text-white`}><Check className="h-3 w-3" /> I’ve sent it</button>}
            {i.to && mail?.provider && !mail.canSend && <button type="button" onClick={() => (mail.provider === 'google' ? connectGoogleMail() : connectMicrosoftMail())} className={`${btn} text-slate-300 underline`}>Allow Biscuit CRM to send email</button>}
            {i.kind !== 'email' && <button type="button" onClick={() => setAdding((v) => !v)} aria-expanded={adding} className={`${btn} text-slate-300`}>Add what they wrote back</button>}
          </div>
        </form>
      {adding && <PasteChat customer={{ name: contact?.name || i.name, company: contact?.company, phone: i.phone }} me={me} app={i.via} busy={busy} onAdd={(them, chat) => act(async () => {
        if (!chat) { await addTheirs(i, them, me); setAdding(false); return 'Added. It’s back under To answer.'; }
        let n: number, us: number;
        if (i.kind === 'ticket') { const fresh = onlyNew(said.map((s) => ({ at: s.at || '', from: s.from, by: '', text: s.text })), chat, true); for (const s of fresh) await (s.from === 'them' ? addTheirs(i, s.text, me) : recordSent(i, s.text, me)); n = fresh.length; us = fresh.filter((s) => s.from === 'us').length; } else ({ added: n, us } = await addChat(i.id, chat));
        seen.current = await saidSoFar(i); oursSeen.current += us; setAdding(false);
        return n ? `Added ${n} new ${n === 1 ? 'message' : 'messages'}.` : 'Nothing new: they’re all here already.';
      })} />}
      <SuggestedArticles text={about} />
    </div>
  );
}
