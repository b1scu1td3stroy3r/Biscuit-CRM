'use client';

// Website chats, on whichever screen is open. Shows nothing until a form with
// live chat is published. Being "here" is always a choice, made in this tab.

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import { MessageCircle, Minus, Send } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { Contact, db } from '../packages/storage/src/db';
import { lineText } from '../packages/storage/src/webForms';
import { sameCustomers } from '../packages/storage/src/customerChecks';
import { answerAs, chatState, endChat, goAway, goHere, onChat, say, stepOut, waiting, wasHere, whenSaid } from '../packages/storage/src/liveChat';

const NAME = 'biscuit_chat_name';
const time = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

/** Two short notes, made here so there's no sound file to load. */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((hz, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + i * 0.18;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.12, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(at); o.stop(at + 0.3);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch {}
}

export default function LiveChat({ contacts, onOpenContact, currentUser }: { contacts: Contact[]; onOpenContact: (c: Contact) => void; currentUser: string }) {
  const s = useSyncExternalStore(onChat, chatState, chatState);
  const [live, setLive] = useState(false);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sub = liveQuery(() => db.webForms.filter(f => !!f.chat && !!f.url).count()).subscribe({ next: n => setLive(n > 0), error: () => setLive(false) });
    return () => sub.unsubscribe();
  }, []);

  // Visitors see this, so it starts as a first name and can be changed.
  useEffect(() => {
    let kept = '';
    try { kept = localStorage.getItem(NAME) || ''; } catch {}
    const n = kept || currentUser.trim().split(/\s+/)[0] || 'Us';
    setName(n);
    answerAs(n);
  }, [currentUser]);
  useEffect(() => { if (live && wasHere() && name) goHere(name); }, [live, name]);

  useEffect(() => {
    whenSaid((c, text, first) => {
      if (first) { setOpen(true); setPicked(p => p || c.id); }
      if (first || document.visibilityState !== 'visible') chime();
      // The person's own computer shows this, so only the name goes in it.
      if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(first ? `${c.name} wants to chat` : `${c.name} replied`, { tag: `biscuit-chat-${c.id}` });
        n.onclick = () => { window.focus(); setOpen(true); setPicked(c.id); n.close(); };
      }
    });
    return () => { whenSaid(() => {}); stepOut(); };
  }, []);

  // Back after a reload with a chat still going: show it. Out of the way again when the last one ends.
  const any = s.chats.length > 0;
  useEffect(() => { setOpen(any); }, [any]);
  useEffect(() => { if (s.problem && s.status === 'off') setOpen(true); }, [s.problem, s.status]);

  const chat = s.chats.find(c => c.id === picked) || s.chats[0];
  const lines = chat ? [...chat.lines, ...s.sending.filter(l => l.chat === chat.id).map(l => ({ ...l, sending: true }))] as (typeof chat.lines[number] & { sending?: boolean })[] : [];
  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [chat?.id, lines.length, open]);
  const known = useMemo(() => (chat ? sameCustomers({ name: chat.name, email: chat.email }, contacts)[0]?.customer : undefined), [chat?.name, chat?.email, contacts]);

  const count = s.chats.filter(waiting).length;
  if (!live && s.status === 'off' && !s.problem) return null;
  const on = s.status !== 'off';

  const flip = () => {
    setNote('');
    if (on) return goAway();
    try { localStorage.setItem(NAME, name.trim()); } catch {}
    goHere(name.trim() || 'Us');
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
  };
  const send = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chat) return;
    say(chat.id, drafts[chat.id] || '');
    setDrafts(d => ({ ...d, [chat.id]: '' }));
  };

  if (!open) return (
    <button onClick={() => setOpen(true)} className={`fixed left-4 bottom-20 md:bottom-16 z-40 inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-bold shadow-xl border ${count ? 'bg-rose-600 border-rose-400 text-white' : s.status === 'here' ? 'bg-emerald-700 border-emerald-500 text-white' : 'bg-slate-900 border-slate-700 text-slate-200'}`}>
      <MessageCircle className="w-4 h-4" /> {count ? `${count} waiting to chat` : any ? `${s.chats.length} ${s.chats.length === 1 ? 'chat' : 'chats'} going` : s.status === 'here' ? 'Chat: you’re here' : s.status === 'connecting' ? 'Chat: connecting' : s.problem ? 'Chat: switched off' : 'Chat: off'}
    </button>
  );

  return (
    <section aria-label="Website chat" className="fixed left-4 bottom-20 md:bottom-16 z-40 w-[24rem] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-7rem)] flex flex-col rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl text-xs text-slate-200">
      <header className="flex items-center gap-2 p-3 border-b border-slate-800">
        <h2 className="flex-1 text-sm font-bold text-white">Website chat</h2>
        <button role="switch" aria-checked={on} aria-label="I’m here to answer chats" onClick={flip} className={`px-3 py-1.5 rounded-lg font-bold ${s.status === 'here' ? 'bg-emerald-600 text-white' : on ? 'bg-amber-500 text-slate-950' : 'bg-slate-700 text-white'}`}>{s.status === 'here' ? 'I’m here' : on ? 'Connecting…' : 'I’m away'}</button>
        <button onClick={() => setOpen(false)} aria-label="Hide chat" className="p-1 text-slate-400 hover:text-white"><Minus className="w-4 h-4" /></button>
      </header>
      {(s.problem || note) && <p role="alert" className="m-3 mb-0 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-100">{s.problem || note}</p>}

      {!chat ? (
        <div className="p-3 space-y-3">
          <p className="text-slate-400">{s.status === 'here' ? 'Visitors can see somebody’s here. You’ll hear a chime when one of them starts a chat, on any screen. Leave Biscuit CRM open.' : 'Your website offers the enquiry form. Press “I’m away” when you’re ready to answer, and visitors can chat instead.'}</p>
          <label className="block space-y-1 text-slate-400">Name visitors see<input value={name} maxLength={40} onChange={e => { setName(e.target.value); answerAs(e.target.value.trim() || 'Us'); }} onBlur={() => { try { localStorage.setItem(NAME, name.trim()); } catch {} }} className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200" /></label>
        </div>
      ) : (
        <>
          {s.chats.length > 1 && <div className="flex gap-1 p-2 overflow-x-auto border-b border-slate-800">{s.chats.map(c => <button key={c.id} aria-pressed={c.id === chat.id} onClick={() => setPicked(c.id)} className={`px-2.5 py-1 rounded-lg font-bold whitespace-nowrap ${c.id === chat.id ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>{c.name}{waiting(c) && <span className="text-rose-300"> ●<span className="sr-only"> waiting</span></span>}</button>)}</div>}
          <div className="px-3 py-2 border-b border-slate-800 flex items-center gap-2">
            <div className="flex-1 min-w-0"><b className="text-white">{chat.name}</b> <span className="text-slate-400 break-all">{chat.email}</span>{known && <p className="text-[11px] text-amber-200">Looks like {known.name}, who you already have. Anyone can type an email address, so check before sharing anything private.</p>}{chat.gone && <p className="text-[11px] text-slate-400">They’ve left the page. The chat ends in a few minutes if they don’t come back.</p>}</div>
            {known && <button onClick={() => onOpenContact(known)} className="px-2 py-1 rounded-lg bg-slate-800 font-bold">Open</button>}
            <button onClick={() => setNote(endChat(chat.id) ? '' : 'Biscuit CRM isn’t connected to your relay, so that chat can’t be ended yet.')} className="px-2 py-1 rounded-lg bg-slate-800 font-bold">End chat</button>
          </div>
          <div ref={log} role="log" aria-label={`Chat with ${chat.name}`} tabIndex={0} className="flex-1 min-h-[10rem] overflow-y-auto p-3 space-y-2">
            {lines.map(l => <div key={l.id} className={`max-w-[85%] w-fit px-2.5 py-1.5 rounded-xl whitespace-pre-wrap break-words ${l.auto ? 'ml-auto border border-slate-600 text-slate-200' : l.from === 'us' ? 'ml-auto bg-emerald-800 text-white' : 'bg-slate-800'} ${l.sending ? 'opacity-60' : ''}`}><span className="block text-[10px] text-slate-300">{l.name} · {l.sending ? 'sending' : time(l.at)}</span>{lineText(l)}</div>)}
          </div>
          <form onSubmit={send} className="flex items-end gap-2 p-3 border-t border-slate-800">
            <textarea data-quick-customer={known?.id} aria-label={`Reply to ${chat.name}`} rows={2} maxLength={1000} value={drafts[chat.id] || ''} onChange={e => setDrafts(d => ({ ...d, [chat.id]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5" />
            <button aria-label="Send" className="p-2.5 rounded-lg bg-emerald-600 text-white"><Send className="w-4 h-4" /></button>
          </form>
        </>
      )}
    </section>
  );
}
