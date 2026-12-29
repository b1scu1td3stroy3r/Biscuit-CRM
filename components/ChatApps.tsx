'use client';

// WhatsApp and Messenger (chatApps.ts): adding a chat a customer started,
// pasting in what was said, and messaging someone from their record.

import React, { useMemo, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { Contact } from '../packages/storage/src/db';
import type { Said } from '../packages/storage/src/customerInbox';
import { APP, asSaid, ChatApp, keepChat, likelyCustomer, PAGE_INBOX, readPasted, whatsappLink } from '../packages/storage/src/chatApps';
import { toE164 } from '../packages/storage/src/telephony';

const btn = 'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:cursor-not-allowed disabled:opacity-40';
const input = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-400 focus:outline-hidden';

/** Copies first, because the page can't once another tab is in front. */
export async function copyThen(words: string, open: () => void) {
  try { await navigator.clipboard.writeText(words); } catch { throw new Error('Your browser wouldn’t copy it. Select the words and copy them yourself, then open your Page’s inbox.'); }
  open();
}

/** Words they sent, or a whole chat copied out of WhatsApp. */
export function PasteChat({ customer, me, app = 'whatsapp', busy, onAdd, button = 'Add it' }: { customer: { name?: string; company?: string; phone?: string }; me: string; app?: ChatApp; busy: boolean; button?: string; onAdd: (them: string, chat: Said[] | null) => void }) {
  const [text, setText] = useState(''), [picked, setPicked] = useState('');
  const chat = useMemo(() => readPasted(text), [text]);
  const who = chat ? (chat.people.includes(picked) ? picked : likelyCustomer(chat.people, customer, me)) : '';
  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <textarea aria-label="What they wrote" className={input} rows={4} maxLength={200000} placeholder="Paste or type what they wrote. From WhatsApp on a computer, you can select several messages and paste them together." value={text} onChange={(e) => setText(e.target.value)} />
      {chat && <div className="space-y-1.5 text-xs text-slate-300">
        <label className="flex flex-wrap items-center gap-1.5">{chat.lines.length} {chat.lines.length === 1 ? 'message' : 'messages'}. The customer is<select aria-label="Which one is the customer" value={who} onChange={(e) => setPicked(e.target.value)} className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1"><option value="">Choose…</option>{chat.people.map((p) => <option key={p}>{p}</option>)}</select></label>
        {chat.people.length > 2 && <p className="text-amber-300">There are {chat.people.length} people in this. Everyone but the customer will show as you.</p>}
        {chat.before && <p className="text-amber-300">The first words have no name, so they’ll be left out: “{chat.before.slice(0, 80)}”</p>}
      </div>}
      <button type="button" disabled={busy || !text.trim() || (!!chat && !who)} onClick={() => onAdd(text, chat && asSaid(chat, who, me, app))} className={`${btn} bg-slate-700 text-white`}>{button}</button>
    </div>
  );
}

/** For a chat a customer started. */
export function AddChatCard({ me, contacts, onAdded }: { me: string; contacts: Contact[]; onAdded: (id: string) => void }) {
  const [open, setOpen] = useState(false), [via, setVia] = useState<ChatApp>('whatsapp'), [name, setName] = useState(''), [phone, setPhone] = useState(''), [lead, setLead] = useState(true), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const live = useMemo(() => contacts.filter((c) => !c.isDeleted && c.id !== undefined), [contacts]);
  const label = (c: Contact) => [c.name, c.company].filter(Boolean).join(', ');
  // Two customers with the same name: ask for the number, rather than guess.
  const same = live.filter((c) => label(c).toLowerCase() === name.trim().toLowerCase()), known = same.length === 1 ? same[0] : undefined;
  const add = async (them: string, chat: Said[] | null) => {
    setBusy(true); setNote(null);
    try {
      if (same.length > 1 && !phone.trim()) throw new Error('You have more than one customer called that. Add their number.');
      const r = await keepChat({ via, contactId: known?.id, name, phone, by: me, addLead: lead, said: chat ?? [{ at: new Date().toISOString(), from: 'them', by: me, text: them.trim().slice(0, 5000) }] });
      setNote({ ok: true, text: r.added ? 'Added to the inbox.' : 'Nothing new: it’s all here already.' }); setName(''); setPhone(''); setOpen(false); onAdded(r.id);
    } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  };
  return (
    <section aria-label="WhatsApp and Messenger" className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2"><p><MessageCircle className="mr-1 inline h-3.5 w-3.5 text-amber-400" /> Has a customer messaged you on WhatsApp or Messenger?</p><button aria-expanded={open} onClick={() => setOpen(!open)} className={`${btn} bg-slate-800 text-slate-200`}>{open ? 'Not now' : 'Add it here'}</button></div>
      {open && <div className="space-y-2">
        <p className="text-slate-400">Biscuit CRM can’t see either app, so paste in what they said. Your team can then see it and answer it like anything else.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="space-y-1">On<select className={input} value={via} onChange={(e) => setVia(e.target.value as ChatApp)}><option value="whatsapp">WhatsApp</option><option value="messenger">Messenger</option></select></label>
          <label className="space-y-1">Who from<input className={input} maxLength={120} list="chat-customers" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="space-y-1">Their number{via === 'messenger' && ' (if you have it)'}<input className={input} type="tel" maxLength={30} value={phone} placeholder={known?.phone || ''} onChange={(e) => setPhone(e.target.value)} /></label>
          <datalist id="chat-customers">{live.slice(0, 2000).map((c) => <option key={c.id} value={label(c)} />)}</datalist>
        </div>
        {!known && <label className="flex items-center gap-2"><input type="checkbox" checked={lead} onChange={(e) => setLead(e.target.checked)} /> If they’re new, add them to your customers as a lead</label>}
        <PasteChat customer={{ name: known?.name || name, company: known?.company, phone: phone || known?.phone }} me={me} app={via} busy={busy} onAdd={add} button="Add to the inbox" />
      </div>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'text-emerald-300' : 'text-rose-300'}>{note.text}</p>}
    </section>
  );
}

/** On a customer's panel. */
export function MessageThem({ contact, me }: { contact: Contact; me: string }) {
  const [text, setText] = useState(''), [app, setApp] = useState<ChatApp | null>(null), [pasting, setPasting] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (contact.id === undefined) return null;
  const run = async (f: () => Promise<string>) => { setBusy(true); setNote(null); try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); } };
  const number = toE164(contact.phone ?? ''), words = text.trim();
  const keep = (said: Said[], via: ChatApp) => keepChat({ via, contactId: contact.id, name: contact.name, by: me, said });
  return (
    <section aria-label="Message them" className="space-y-2">
      <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">WhatsApp and Messenger</span>
      <textarea aria-label="Message to send" className={input} rows={2} maxLength={2000} placeholder="Write a message" value={text} onChange={(e) => { setText(e.target.value); setApp(null); }} />
      {contact.marketingConsent === 'opted_out' && <p className="text-[11px] text-amber-300">They’ve asked not to be sent marketing. That covers these messages too, so only write about something they’ve asked for or bought.</p>}
      <div className="flex flex-wrap gap-1.5">
        <button disabled={busy || !words || !number} title={number ? undefined : 'Add their number first'} onClick={() => run(async () => { window.open(whatsappLink(contact.phone!, words), '_blank', 'noopener,noreferrer'); setApp('whatsapp'); return 'WhatsApp should have opened with it written. Press send there, then “I’ve sent it” here.'; })} className={`${btn} bg-emerald-600 text-white`}>WhatsApp</button>
        <button disabled={busy || !words} onClick={() => run(async () => { await copyThen(words, () => window.open(PAGE_INBOX, '_blank', 'noopener,noreferrer')); setApp('messenger'); return 'It’s copied, and your Page’s inbox should have opened. Find their chat, paste it and send, then press “I’ve sent it” here.'; })} className={`${btn} bg-slate-800 text-slate-200`}>Messenger</button>
        {app && <button disabled={busy} onClick={() => run(async () => { await keep([{ at: new Date().toISOString(), from: 'us', by: me, to: APP[app], text: words }], app); setText(''); setApp(null); return 'Kept. It’s in the Inbox under Answered.'; })} className={`${btn} bg-slate-700 text-white`}>I’ve sent it</button>}
        <button aria-expanded={pasting} onClick={() => setPasting(!pasting)} className={`${btn} text-slate-300`}>Paste a WhatsApp chat</button>
      </div>
      {pasting && <PasteChat customer={contact} me={me} busy={busy} onAdd={(them, chat) => run(async () => { const r = await keep(chat ?? [{ at: new Date().toISOString(), from: 'them', by: me, text: them.trim().slice(0, 5000) }], 'whatsapp'); setPasting(false); return r.added ? `Added ${r.added} to the Inbox.` : 'Nothing new: they’re all here already.'; })} />}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-slate-300' : 'text-rose-300'}`}>{note.text}</p>}
    </section>
  );
}
