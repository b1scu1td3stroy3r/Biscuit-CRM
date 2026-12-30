'use client';

// Messages between colleagues: channels, private channels, direct messages,
// threads, what's waiting for you, search and a catch-up. See docs/messages.md.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Bell, ChevronLeft, FileText, Handshake, ListChecks, Mail, Hash, Phone, Zap, Lock, MessagesSquare, Plus, Search, ShieldAlert, Sparkles, User, Users, X } from 'lucide-react';
import { AiState, aiState, summariseWithAi } from '../packages/storage/src/askAi';
import { catchUp, forMe, GENERAL, isUnread, LINK_KINDS, LINK_NAME, LinkKind, Message, Room, inShort, search, Tell, threads, unreadIn } from '../packages/storage/src/messages';
import { addChannel, addPrivateChannel, addToRoom, canClose, Chat, closeChannel, confirmComputer, directWith, isMine, markRead, setTell, standing, takeOut } from '../packages/storage/src/messageStore';
import { loadTeamSyncSettings, syncClosely, syncSoon } from '../packages/storage/src/sync/teamSync';
import { findRef } from '../packages/storage/src/workBoardStore';
import { canManage } from '../packages/storage/src/messageStore';
import { callIn, joinCall, useHub } from './CallBar';
import { DocList, DocView } from './ChatDocs';
import ChatSetup from './ChatSetup';
import { PageAccess } from './CustomerPortal';
import { db } from '../packages/storage/src/db';
import { actionPoints } from '../packages/storage/src/actionPoints';
import { openOutside, partyOf, Party } from '../packages/storage/src/outsideChat';
import { accessFor, keepPortal, loadPortal, nudgeFor, portalRun } from '../packages/storage/src/portalClient';
import { collectReplies } from '../packages/storage/src/portalReplies';
import { mailStatus, mailtoLink, sendMail } from '../packages/storage/src/mailer';
import { liveQuery } from 'dexie';
import { Act, btn, Composer, dayOf, input, MessageRow, quiet, RecordChip, Records, TaskForm, useAct, why } from './MessageParts';
import { useChat, useRecordRows } from './useChat';

type View = { room: string; thread?: string; at?: string; /** A document, or the list of them. */ doc?: string } | 'setup' | 'forme' | 'search' | 'catchup' | 'new';
interface Props { records: Omit<Records, 'rows'>; onTeamSync: () => void; /** A message to go straight to. */ start?: { room: string; id?: string; doc?: string } | null; onStarted?: () => void }

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const icon = (r: Room) => (r.outside ? Handshake : r.kind === 'direct' ? User : r.kind === 'private' ? Lock : Hash);
const placeOf = (chat: Chat, room: string) => { const r = chat.rooms.find((x) => x.id === room); return r?.kind === 'direct' ? `your conversation with ${r.name}` : r?.name ?? 'a channel'; };
const tellIn = (chat: Chat, room: string): Tell => chat.tell[room] ?? 'mentions';
/** Channels someone's turned off don't count. */
const counted = (chat: Chat, r: Room) => (tellIn(chat, r.id) === 'none' || r.closed ? 0 : unreadIn(chat.messages, r.id, chat.seen, isMine(chat.me)));

export default function Messages({ records: r, onTeamSync, start, onStarted }: Props) {
  const chat = useChat();
  const rows = useRecordRows(r.kinds);
  const records: Records = { ...r, rows, onDoc: (room, doc) => go({ room, doc }) };
  const [view, setView] = useState<View>({ room: GENERAL });
  /** On a phone the list and the conversation are separate screens. */
  const [list, setList] = useState(true);
  const [act, error, clear] = useAct();
  const shared = !!loadTeamSyncSettings()?.enabled;
  useEffect(() => syncClosely(), []);
  useEffect(() => { syncSoon(0); }, []);
  const go = (v: View) => { clear(); setView(v); setList(false); };
  const jump = (m: Pick<Message, 'room' | 'id' | 'replyTo'>) => go({ room: m.room, thread: m.replyTo, at: m.id });
  useEffect(() => {
    if (!start || !chat) return;
    const m = chat.messages.find((x) => x.id === start.id && x.room === start.room);
    if (m) jump(m); else if (!start.id && chat.rooms.some((x) => x.id === start.room)) go({ room: start.room, doc: start.doc });
    onStarted?.();
  }, [start, !!chat]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!chat) return <p className="text-sm text-slate-400">Loading messages…</p>;

  const waiting = forMe(chat.messages, chat.rooms, chat.seen, isMine(chat.me));
  const room = typeof view === 'object' ? chat.rooms.find((x) => x.id === view.room) ?? chat.rooms[0] : null;
  const live = chat.rooms.filter((x) => !x.closed), closed = chat.rooms.filter((x) => x.closed);
  const item = (on: boolean) => `flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${on ? 'bg-slate-800 font-semibold text-white' : 'text-slate-300 hover:bg-slate-900'}`;
  const count = (n: number) => (n ? <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-xs font-bold text-slate-950">{n > 99 ? '99+' : n}<span className="sr-only"> new</span></span> : null);
  const entry = (x: Room) => { const I = icon(x), n = counted(chat, x), on = room?.id === x.id; return <li key={x.id}><button onClick={() => go({ room: x.id })} aria-current={on ? 'page' : undefined} className={`${item(on)} ${n ? 'font-semibold text-white' : ''}`}><I className="h-4 w-4 shrink-0 text-slate-400" /><span className="truncate">{x.name}</span>{count(n)}</button></li>; };
  const group = (title: string, all: Room[]) => all.length > 0 && <div><h3 className="px-2.5 pb-1 text-xs font-bold text-slate-400">{title}</h3><ul>{all.map(entry)}</ul></div>;

  return (
    <section aria-label="Messages" className="text-slate-100">
      {!shared && <p className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">Team sync is off, so only this computer has these messages. <button onClick={onTeamSync} className="font-bold underline">Share with your team</button></p>}
      <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Conversations" className={`${list ? '' : 'hidden'} space-y-4 md:block`}>
          <ul>
            <li><button onClick={() => go('forme')} className={item(view === 'forme')}><AtSign className="h-4 w-4 text-slate-400" /> For you {count(waiting.length)}</button></li>
            <li><button onClick={() => go('catchup')} className={item(view === 'catchup')}><Sparkles className="h-4 w-4 text-slate-400" /> Catch up</button></li>
            <li><button onClick={() => go('search')} className={item(view === 'search')}><Search className="h-4 w-4 text-slate-400" /> Search</button></li>
            <li><button onClick={() => go('new')} className={item(view === 'new')}><Plus className="h-4 w-4 text-slate-400" /> New channel or message</button></li>
            {canManage(chat.me) && <li><button onClick={() => go('setup')} className={item(view === 'setup')}><Zap className="h-4 w-4 text-slate-400" /> Automations and bots</button></li>}
          </ul>
          {group('Channels', live.filter((x) => x.kind === 'open' && !x.outside))}
          {group('Customers and suppliers', live.filter((x) => x.outside))}
          {group('Private', live.filter((x) => x.kind === 'private'))}
          {group('Direct messages', live.filter((x) => x.kind === 'direct'))}
          {closed.length > 0 && <details><summary className="cursor-pointer px-2.5 text-xs font-bold text-slate-400">Closed</summary><ul>{closed.map(entry)}</ul></details>}
          <Alerts />
        </nav>
        <div className={`${list ? 'hidden' : ''} min-w-0 md:block`}>
          <button onClick={() => setList(true)} className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-slate-300 md:hidden"><ChevronLeft className="h-4 w-4" /> All conversations</button>
          {error && <p role="alert" className="mb-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">{error}</p>}
          {room && typeof view === 'object' && <Conversation key={room.id} room={room} chat={chat} records={records} act={act} thread={view.thread} at={view.at} doc={view.doc} onDoc={(doc) => setView({ room: room.id, doc })} onThread={(thread) => setView({ room: room.id, thread })} />}
          {view === 'setup' && canManage(chat.me) && <ChatSetup chat={chat} act={act} shared={shared} />}
          {view === 'forme' && (
            <div className={`${card} space-y-2`}>
              <div className="flex items-center justify-between gap-2"><h2 className="font-bold">For you</h2>{waiting.length > 0 && <button className={quiet} onClick={() => act(async () => { for (const id of new Set(waiting.filter((w) => w.why === 'direct' || w.why === 'outside').map((w) => w.message.room))) await markRead(id); await markRead(null, waiting.map((w) => w.message.id)); })}>Mark all as seen</button>}</div>
              {!waiting.length ? <p className="text-sm text-slate-400">Nothing’s waiting. Mentions, direct messages and replies to you show here.</p>
                : <ul className="space-y-1">{waiting.map(({ message: m, why: w }) => <li key={`${m.room}${m.id}`}><button onClick={() => { markRead(null, [m.id]); jump(m); }} className="w-full rounded-xl px-2.5 py-2 text-left hover:bg-slate-800"><span className="block text-xs text-slate-400">{w === 'mention' ? `${m.by.name} mentioned you in ${placeOf(chat, m.room)}` : w === 'reply' ? `${m.by.name} replied in ${placeOf(chat, m.room)}` : w === 'outside' ? `${m.by.name} wrote to you from their page` : `${m.by.name} sent you a message`}</span><span className="line-clamp-2 text-sm">{inShort(m)}</span></button></li>)}</ul>}
            </div>
          )}
          {view === 'search' && <Find chat={chat} records={records} act={act} onJump={jump} />}
          {view === 'catchup' && <CatchUpView chat={chat} records={records} act={act} onJump={jump} />}
          {view === 'new' && <NewRoom records={records} chat={chat} shared={shared} act={act} onMade={(id) => go({ room: id })} onTeamSync={onTeamSync} />}
        </div>
      </div>
    </section>
  );
}

function Conversation({ room, chat, records, act, thread, at, doc, onDoc, onThread }: { doc?: string; onDoc: (id?: string) => void; room: Room; chat: Chat; records: Records; act: Act; thread?: string; at?: string; onThread: (id?: string) => void }) {
  const [people, setPeople] = useState(false);
  const hub = useHub(), going = callIn(chat, room.id, hub), docs = chat.docs.filter((d) => d.room === room.id), shownDoc = doc && docs.find((d) => d.id === doc);
  const mine = isMine(chat.me);
  /** What had been read when this was opened, to show where the new ones start. */
  const [before] = useState(chat.seen);
  const all = useMemo(() => threads(chat.messages, room.id), [chat.messages, room.id]);
  const [shown, setShown] = useState(60);
  const place = at ? all.findIndex((t) => t.message.id === (thread ?? at)) : -1;
  const from = Math.max(0, Math.min(all.length - shown, place >= 0 ? place - 5 : Infinity));
  const open = thread && !doc ? all.find((t) => t.message.id === thread) : undefined;
  const box = useRef<HTMLDivElement>(null), last = all.at(-1)?.message.id, atEnd = useRef(true);
  /** A picture or clip that's just loaded pushes the newest message off the bottom. */
  const pin = () => { const el = box.current; if (el && atEnd.current) el.scrollTop = el.scrollHeight; };
  useEffect(() => { const el = box.current; if (el && !at && (atEnd.current || chat.messages.some((m) => m.id === last && mine(m.by)))) el.scrollTop = el.scrollHeight; }, [last, all.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (at) document.getElementById(`msg-${at}`)?.scrollIntoView({ block: 'center' }); }, [at]);
  // Seen once it's on screen. A reply only counts once its thread is open.
  const newOnes = chat.messages.filter((m) => m.room === room.id && isUnread(m, chat.seen, mine)).length;
  const toMe = forMe(chat.messages, chat.rooms, chat.seen, mine).filter((w) => w.message.room === room.id && (!w.message.replyTo || w.message.replyTo === thread)).map((w) => w.message.id).join();
  useEffect(() => {
    const look = () => { if (!doc && document.visibilityState === 'visible' && (newOnes || toMe)) markRead(room.id, toMe ? toMe.split(',') : []).catch(() => {}); };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [newOnes, toMe, room.id, doc]);
  const I = icon(room), tell = tellIn(chat, room.id);
  const [access, setAccess] = useState(false);
  const out = room.outside;
  const waiting = room.mine && room.members ? standing(chat, room).reduce((n, s) => n + s.waiting.length, 0) : 0;
  let day = '', marked = false;
  return (
    <div className={`${open ? 'xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:gap-4' : ''}`}>
      <div className={`${card} ${open ? 'hidden xl:flex' : 'flex'} min-w-0 flex-col gap-3`}>
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0"><h2 className="flex items-center gap-2 font-bold"><I className="h-4 w-4 shrink-0 text-amber-300" /> <span className="truncate">{room.name}</span></h2>
            <p className="text-xs text-slate-400">{out ? `Your team and ${out.name} can read this.` : room.kind === 'open' ? `${room.about ? `${room.about}. ` : ''}Everyone in your team can read this.` : `Encrypted for ${room.members!.length === 1 ? 'you' : `the ${room.members!.length} people in it`}.${room.mine ? '' : ` Made by ${chat.private.find((x) => x.id === room.id)?.owner.startsWith('key:') ? room.members![0].name : chat.private.find((x) => x.id === room.id)?.owner}.`}`}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            {!out && !room.closed && !room.removed && hub.call?.room !== room.id && <button disabled={hub.busy} onClick={() => void joinCall(chat, room.id, going)} className={going ? `${btn} bg-emerald-500 text-slate-950` : quiet}><Phone className="h-3.5 w-3.5" /> {hub.busy ? 'Joining…' : going ? `Join the call (${going.people.length})` : 'Call'}</button>}
            {out && <button aria-expanded={access} onClick={() => setAccess(!access)} className={quiet}><Users className="h-3.5 w-3.5" /> Their page</button>}
            {!out && <button aria-pressed={!!doc} onClick={() => onDoc(doc ? undefined : 'list')} className={`${quiet} aria-pressed:text-amber-300 aria-pressed:hover:bg-slate-800`}><FileText className="h-3.5 w-3.5" /> Documents{docs.length ? ` (${docs.length})` : ''}</button>}
            <label className="flex items-center gap-1 text-xs text-slate-300"><Bell className="h-3.5 w-3.5" /><span className="sr-only">Tell me about</span><select className={`${input} !w-auto !py-1.5 text-xs`} value={tell} onChange={(e) => setTell(room.id, e.target.value as Tell)}><option value="all">Everything</option><option value="mentions">Mentions and replies</option><option value="none">Nothing</option></select></label>
            {room.members && <button aria-expanded={people} onClick={() => setPeople(!people)} className={quiet}><Users className="h-3.5 w-3.5" /> {room.members.length}{waiting > 0 && <span className="text-amber-300">, {waiting} to check</span>}</button>}
            {canClose(room, chat.me) && <button className={quiet} onClick={() => { if (room.closed || confirm(out ? `Close this channel? It comes off ${out.name}’s page, and anything they send becomes a ticket. Your team can still read it, and you can open it again.` : 'Close this channel? Nobody can write in it, but it can still be read, and you can open it again.')) act(() => closeChannel(chat.me, room.id, !room.closed)); }}>{room.closed ? 'Open again' : 'Close channel'}</button>}
          </div>
        </header>
        {people && <People room={room} chat={chat} act={act} />}
        {out && <Outside room={room} chat={chat} open={access} last={all.at(-1)?.message} />}
        {shownDoc ? <DocView key={shownDoc.id} doc={shownDoc} room={room} chat={chat} records={records} act={act} onBack={() => onDoc('list')} /> : doc ? <DocList room={room} chat={chat} act={act} onOpen={onDoc} /> : <>
        <div ref={box} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} onLoadCapture={pin} onLoadedMetadataCapture={pin} role="log" aria-label={`Messages in ${room.name}`} tabIndex={0} className="max-h-[58vh] min-h-48 overflow-y-auto">
          {from > 0 && <button onClick={() => { atEnd.current = false; setShown(all.length - from + 60); }} className={`${quiet} mx-auto mb-2 block`}>Show earlier messages</button>}
          {!all.length && <p className="p-4 text-sm text-slate-400">{out ? `Nothing here yet. Everything you write goes on ${out.name}’s page.` : room.kind === 'open' ? 'Nothing here yet. Say what’s going on, and link the customer, job or invoice it’s about.' : 'Nothing here yet. Only the people in it can read what’s said.'}</p>}
          {all.slice(from).map(({ message: m, replies, orphan }) => {
            const d = dayOf(m.at), newDay = d !== day; day = d;
            const fresh = isUnread(m, before, mine), line = fresh && !marked; marked ||= fresh;
            return (
              <div key={m.id} id={`msg-${m.id}`}>
                {newDay && <p className="my-2 text-center text-xs text-slate-400"><span className="rounded-full bg-slate-800 px-3 py-0.5">{d}</span></p>}
                {line && <p className="my-1 border-t border-amber-500/50 pt-0.5 text-right text-xs font-semibold text-amber-300">New</p>}
                {orphan && <p className="px-2.5 text-xs italic text-slate-400">In reply to a message that’s been deleted</p>}
                <MessageRow m={m} chat={chat} records={records} act={act} replies={replies.length} onReplies={orphan ? undefined : () => onThread(m.id)} fresh={at === m.id} />
              </div>
            );
          })}
        </div>
        {room.removed ? <p className="text-sm text-slate-400">You’re no longer in this channel. You can still read what was said while you were.</p> : room.closed ? <p className="text-sm text-slate-400">This channel is closed.</p> : <Composer room={room} chat={chat} records={records} act={act} />}
        </>}
      </div>
      {open && (
        <aside aria-label="Replies" className={`${card} flex min-w-0 flex-col gap-3`}>
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold">Replies</h3><button aria-label="Close replies" onClick={() => onThread(undefined)} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800"><X className="h-4 w-4" /></button></div>
          <div className="max-h-[52vh] space-y-1 overflow-y-auto"><MessageRow m={open.message} chat={chat} records={records} act={act} /><div className="ml-2 border-l border-slate-700 pl-1">{open.replies.map((m) => <div key={m.id} id={`msg-${m.id}`}><MessageRow m={m} chat={chat} records={records} act={act} fresh={at === m.id} /></div>)}</div></div>
          {!room.closed && !room.removed && <Composer room={room} chat={chat} records={records} act={act} replyTo={open.message.id} placeholder="Reply" />}
        </aside>
      )}
    </div>
  );
}

/** The channel's other side: whether they can see it, and telling them there's something new. While it's open, their page is kept up closely. */
function Outside({ room, chat, open, last }: { room: Room; chat: Chat; open: boolean; last?: Message }) {
  const [p, setP] = useState<Party | null | undefined>(undefined), [here, setHere] = useState(0), [on, setOn] = useState(() => !!loadPortal()), [run, setRun] = useState(portalRun), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { const s = liveQuery(async () => { const x = await partyOf(room.id); return { x, n: x ? (await accessFor(x.who)).filter((a) => !a.ended).length : 0 }; }).subscribe({ next: ({ x, n }) => { setP(x); setHere(n); }, error: () => setP(null) }); return () => s.unsubscribe(); }, [room.id]);
  useEffect(() => { const f = () => { setRun(portalRun()); setOn(!!loadPortal()); }; window.addEventListener('biscuit-portal', f); return () => window.removeEventListener('biscuit-portal', f); }, []);
  useEffect(() => {
    if (!on || !here) return;
    const go = () => { if (document.visibilityState === 'visible') void collectReplies().catch(() => {}).then(() => keepPortal()).catch(() => {}); };
    go(); // straight away when something's said, or it's closed
    if (room.closed) return;
    const t = setInterval(go, 12_000);
    return () => clearInterval(t);
  }, [on, here, room.closed, last?.id]);
  if (p === undefined) return null;
  if (!p) return <p className="text-xs text-amber-200">{room.outside!.name} isn’t in your records any more, so nothing here reaches them.</p>;
  const tell = async () => {
    setBusy(true); setSaid(null);
    try {
      const m = await nudgeFor(p.who), sends = (await mailStatus()).canSend;
      if (sends) { await sendMail({ to: [m.to], subject: m.subject, text: m.text }); setSaid({ ok: true, text: `Emailed ${m.to}.` }); } else { window.location.href = mailtoLink({ ...m, to: [m.to] }); setSaid({ ok: true, text: 'An email has opened in your mail app. Press send there.' }); }
    } catch (e) { setSaid({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  return (
    <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-100">
      <p><b>{p.name} sees everything written here</b>, with the name of whoever wrote it. Reactions, decisions and tasks stay with your team.</p>
      {!here ? <p className="text-amber-200">They can’t see it yet. {open ? 'Give them access below.' : 'Press Their page to give them access.'}</p>
        : !on ? <p className="text-amber-200">This computer isn’t connected to your portal, so messages go once one that is has them.</p>
          : run?.error ? <p role="alert" className="text-rose-200">Their page isn’t being updated. {run.error}</p>
            : <p className="flex flex-wrap items-center gap-2">Biscuit CRM doesn’t tell them by itself. <button disabled={busy} onClick={tell} className={quiet}><Mail className="h-3.5 w-3.5" /> Email them to say there’s a message</button></p>}
      {said && <p role={said.ok ? 'status' : 'alert'} className={said.ok ? 'text-emerald-200' : 'text-rose-200'}>{said.text}</p>}
      {open && <div className="rounded-lg border border-slate-700 bg-slate-950/50 p-3"><PageAccess who={p.who} by={chat.me.name} /></div>}
    </div>
  );
}

/** Who's in a private channel, and whose computers can open it. */
function People({ room, chat, act }: { room: Room; chat: Chat; act: Act }) {
  const accounts = !!chat.team?.account.includes('@');
  const canAdd = room.mine && room.kind === 'private';
  const free = chat.people.filter((p) => p.status !== 'Dormant' && !room.members!.some((m) => findRef([p], m)));
  const self = chat.team?.computers.find((c) => c.account === chat.team!.account && isMine(chat.me)(c.person));
  return (
    <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-xs">
      <ul className="space-y-2">{standing(chat, room).map(({ member: m, ready, waiting }) => {
        const p = findRef(chat.people, m), left = !p || p.status === 'Dormant', me = isMine(chat.me)(m);
        return (
          <li key={m.id} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b className="text-slate-100">{p?.name ?? m.name}{me ? ' (you)' : ''}</b> <span className="text-slate-400">{m.account ?? ''}{!me && (ready.length ? '' : waiting.length ? ' can’t open it until you’ve checked their code' : ' hasn’t opened this version of Biscuit CRM yet. They’ll be let in once they have')}</span>{left && <span className="font-semibold text-rose-300"> has left the team</span>}</span>
              {canAdd && !me && <button className="font-semibold text-rose-300 hover:underline" onClick={() => { if (confirm(`Take ${m.name} out? They keep what they’ve already received, and won’t be able to read anything new.`)) act(() => takeOut(room.id, m)); }}>Take out</button>}
            </div>
            {room.mine && !me && waiting.map((c) => (
              <div key={c.fp} className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
                {accounts ? <p>A computer on <b>{c.account}</b> says it’s {m.name}’s, but you added them as {m.account ?? 'someone without an email'}. Only let it in if you’ve checked with them.</p> : <p>Ring {m.name} or ask in person: does their computer show <b className="font-mono">{c.code}</b>? They’ll find it in Messages, under New channel or message.</p>}
                {!(accounts && m.account) && <button className={`${btn} mt-1.5 bg-amber-500 text-slate-950`} onClick={() => act(() => confirmComputer(c.fp))}>It’s the same code</button>}
              </div>
            ))}
          </li>
        );
      })}</ul>
      {canAdd && free.length > 0 && <select aria-label="Add someone" className={`${input} text-xs`} value="" onChange={(e) => { const p = free.find((x) => String(x.id) === e.target.value); if (p && confirm(`Add ${p.name}${p.email ? ` (${p.email})` : ''}? They’ll be able to read everything said here so far.`)) act(() => addToRoom(room.id, p)); }}><option value="">Add someone…</option>{free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.email ? `, ${p.email}` : ''}</option>)}</select>}
      {!room.mine && room.kind === 'private' && <p className="text-slate-400">Only whoever made it can change who’s in it.</p>}
      {self && !accounts && <p className="text-slate-400">This computer’s code: <b className="font-mono text-slate-200">{self.code}</b></p>}
    </div>
  );
}

const IDEAS = ['Sales', 'Finance', 'Operations', 'Projects'];
/** Starting a channel with a customer or supplier. */
function WithOutside({ chat, make, records }: { chat: Chat; make: (f: () => Promise<string>) => Promise<void>; records: Records }) {
  const [words, setWords] = useState(''), [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { const s = liveQuery(() => db.table('procurementVendors').toArray()).subscribe({ next: (v) => setVendors(v.filter((x: any) => !x.isDeleted && typeof x.name === 'string') as any), error: () => {} }); return () => s.unsubscribe(); }, []);
  const q = words.trim().toLowerCase(), hit = (...v: unknown[]) => v.some((x) => String(x ?? '').toLowerCase().includes(q));
  const found = q.length < 2 ? [] : [...(records.rows.customer ?? []).filter((c) => hit(c.name, c.company)).slice(0, 6).map((c) => ({ who: c.id as number | string, name: c.company || c.name, what: 'Customer' })), ...vendors.filter((v) => hit(v.name)).slice(0, 6).map((v) => ({ who: v.id as number | string, name: v.name, what: 'Supplier' }))];
  return (
    <div className={`${card} space-y-2`}>
      <h2 className="flex items-center gap-2 font-bold"><Handshake className="h-4 w-4 text-amber-300" /> Message a customer or supplier</h2>
      <p className="text-xs text-slate-400">They read it and answer on a private page of their own, with no account to set up. Your whole team can see the conversation. They never see anything else in Biscuit CRM.</p>
      <input type="search" aria-label="Find a customer or supplier" className={input} placeholder="Start typing their name" value={words} onChange={(e) => setWords(e.target.value)} />
      {q.length >= 2 && (found.length ? <div className="flex flex-wrap gap-2">{found.map((f) => <button key={`${f.what}${f.who}`} className={quiet} onClick={() => make(() => openOutside(chat.me, f.who))}>{f.name} <span className="font-normal text-slate-400">{f.what}</span></button>)}</div> : <p className="text-xs text-slate-400">Nobody by that name in your customers or suppliers.</p>)}
    </div>
  );
}

function NewRoom({ chat, shared, act, onMade, onTeamSync, records }: { records: Records; chat: Chat; shared: boolean; act: Act; onMade: (id: string) => void; onTeamSync: () => void }) {
  const [name, setName] = useState(''), [about, setAbout] = useState(''), [secret, setSecret] = useState(false), [who, setWho] = useState<number[]>([]);
  const others = chat.people.filter((p) => p.status !== 'Dormant' && p.id !== chat.me.id).sort((a, b) => a.name.localeCompare(b.name));
  const ideas = IDEAS.filter((i) => !chat.rooms.some((r) => r.name.toLowerCase() === i.toLowerCase()));
  const self = chat.team?.computers.find((c) => c.account === chat.team!.account && isMine(chat.me)(c.person));
  const make = async (f: () => Promise<string>) => { await act(async () => onMade(await f())); };
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-2`}>
        <h2 className="flex items-center gap-2 font-bold"><User className="h-4 w-4 text-amber-300" /> Message someone</h2>
        {!others.length ? <p className="text-sm text-slate-400">There’s nobody else on your team list yet.</p> : !shared ? <p className="text-sm text-slate-400">Direct messages are encrypted for each person’s computer, so they need team sync. <button className="font-semibold text-amber-300 underline" onClick={onTeamSync}>Turn it on</button></p>
          : <div className="flex flex-wrap gap-2">{others.map((p) => <button key={p.id} className={quiet} onClick={() => make(() => directWith(chat.me, p))}>{p.name}</button>)}</div>}
        {self && !self.account.includes('@') && <p className="text-xs text-slate-400">If someone asks for this computer’s code, it’s <b className="font-mono text-slate-200">{self.code}</b>. It isn’t a secret.</p>}
      </div>
      <WithOutside chat={chat} make={make} records={records} />
      <form className={`${card} space-y-3`} onSubmit={(e) => { e.preventDefault(); make(() => (secret ? addPrivateChannel(chat.me, name, others.filter((p) => who.includes(p.id!))) : addChannel(chat.me, name, about))); }}>
        <h2 className="flex items-center gap-2 font-bold"><Hash className="h-4 w-4 text-amber-300" /> New channel</h2>
        <label className="block space-y-1 text-xs text-slate-300">Name<input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Sales" /></label>
        {!secret && ideas.length > 0 && <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">Ideas: {ideas.map((i) => <button key={i} type="button" className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700" onClick={() => setName(i)}>{i}</button>)}</p>}
        <fieldset className="space-y-1.5 text-sm"><legend className="mb-1 text-xs text-slate-300">Who can read it</legend>
          <label className="flex items-start gap-2"><input type="radio" name="who" className="mt-1" checked={!secret} onChange={() => setSecret(false)} /><span>Everyone in your team<span className="block text-xs text-slate-400">Anyone who can open your shared space.</span></span></label>
          <label className="flex items-start gap-2"><input type="radio" name="who" className="mt-1" checked={secret} disabled={!shared} onChange={() => setSecret(true)} /><span>Only people I choose<span className="block text-xs text-slate-400">{shared ? 'Encrypted, so nobody else can read it even in the shared folder. For HR, pay and anything sensitive.' : 'Needs team sync.'}</span></span></label>
        </fieldset>
        {secret ? <fieldset className="space-y-1 text-sm"><legend className="mb-1 text-xs text-slate-300">People, besides you</legend>{others.map((p) => <label key={p.id} className="flex items-center gap-2"><input type="checkbox" checked={who.includes(p.id!)} onChange={(e) => setWho(e.target.checked ? [...who, p.id!] : who.filter((x) => x !== p.id))} /> {p.name} <span className="text-xs text-slate-400">{p.email}</span></label>)}
          <p className="pt-1 text-xs text-slate-400">The keys stay in each person’s browser. If everyone in it clears their browser or loses their computer, nobody can get these messages back, and Biscuit CRM can’t either.</p></fieldset>
          : <label className="block space-y-1 text-xs text-slate-300">What it’s for (optional)<input className={input} maxLength={300} value={about} onChange={(e) => setAbout(e.target.value)} /></label>}
        <button disabled={!name.trim()} className={`${btn} bg-emerald-500 text-slate-950`}>Make the channel</button>
      </form>
    </div>
  );
}

const docWords = (chat: Chat) => new Map(chat.docs.map((d) => [d.id, [d.title, ...chat.parts.filter((p) => p.docId === d.id).map((p) => p.text)].join(' ')]));
function Find({ chat, records, act, onJump }: { chat: Chat; records: Records; act: Act; onJump: (m: Message) => void }) {
  const [q, setQ] = useState<{ words: string; room: string; by: string; kind: string; from: string; to: string }>({ words: '', room: '', by: '', kind: '', from: '', to: '' });
  const found = search(chat.messages, { words: q.words, room: q.room || undefined, by: q.by || undefined, kind: (q.kind || undefined) as LinkKind | undefined, from: q.from, to: q.to }, docWords(chat));
  const people = [...new Map(chat.messages.map((m) => [m.by.id, m.by])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const some = `${input} !w-auto !py-1.5 text-xs`;
  const asked = !!(q.words.trim() || q.by || q.kind || q.from || q.to);
  return (
    <div className={`${card} space-y-3`}>
      <h2 className="font-bold">Search messages</h2>
      <input autoFocus type="search" aria-label="Words to find" className={input} placeholder="What was said, who said it, or a record, file or document" value={q.words} onChange={(e) => setQ({ ...q, words: e.target.value })} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Channel" className={some} value={q.room} onChange={(e) => setQ({ ...q, room: e.target.value })}><option value="">Anywhere</option>{chat.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <select aria-label="From" className={some} value={q.by} onChange={(e) => setQ({ ...q, by: e.target.value })}><option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select aria-label="About" className={some} value={q.kind} onChange={(e) => setQ({ ...q, kind: e.target.value })}><option value="">About anything</option>{LINK_KINDS.map((k) => <option key={k} value={k}>{LINK_NAME[k]}</option>)}</select>
        <label className="flex items-center gap-1 text-xs text-slate-400">From<input type="date" className={some} value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} /></label>
        <label className="flex items-center gap-1 text-xs text-slate-400">to<input type="date" className={some} value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} /></label>
      </div>
      {asked && <p role="status" className="text-xs text-slate-400">{found.length ? `${found.length} found${found.length > 50 ? ', newest 50 shown' : ''}` : 'Nothing found.'}</p>}
      <div className="space-y-1">{found.slice(0, 50).map((m) => <div key={`${m.room}${m.id}`}><MessageRow m={m} chat={chat} records={records} act={act} where={placeOf(chat, m.room)} /><button onClick={() => onJump(m)} className="ml-2.5 text-xs font-semibold text-sky-300 hover:underline">See it in the conversation</button></div>)}</div>
    </div>
  );
}

function CatchUpView({ chat, records, act, onJump }: { act: Act; chat: Chat; records: Records; onJump: (m: Message) => void }) {
  const [days, setDays] = useState(1), [room, setRoom] = useState('');
  const [ai, setAi] = useState<AiState>('none'), [summary, setSummary] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { aiState().then(setAi).catch(() => {}); }, []);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const some = chat.messages.filter((m) => m.at >= since && (!room || m.room === room)).sort((a, b) => a.at.localeCompare(b.at));
  const c = catchUp(some, chat.reactions, chat.messages);
  const [made, setMade] = useState<Set<string>>(new Set()), [doing, setDoing] = useState<string | null>(null);
  useEffect(() => { const s = liveQuery(() => db.tasks.toCollection().primaryKeys()).subscribe({ next: (k) => setMade(new Set((k as string[]).filter((x) => String(x).startsWith('msg-')))), error: () => {} }); return () => s.unsubscribe(); }, []);
  // In a direct message, "can you" means the other person.
  const other = (m: Message) => { const r = chat.rooms.find((x) => x.id === m.room); return r?.kind === 'direct' && r.members?.length === 2 ? r.members.find((x) => !findRef([findRef(chat.people, m.by)].filter((p) => !!p), x)) ?? null : null; };
  const todo = actionPoints(some, made, other, (id) => !!chat.rooms.find((r) => r.id === id)?.outside);
  const again = (f: () => void) => { setSummary(''); f(); };
  const ask = async () => { setBusy(true); try { setSummary((await summariseWithAi(some.map((m) => `${m.by.name}: ${inShort(m).replace(/\s+/g, ' ')}`))) || 'It couldn’t sum these up. Try fewer messages.'); } catch (e) { setSummary(why(e)); } setBusy(false); };
  const part = (title: string, list: Message[], none: string) => <section><h3 className="text-sm font-bold">{title}</h3>{!list.length ? <p className="text-xs text-slate-400">{none}</p> : <ul>{list.map((m) => <li key={`${m.room}${m.id}`}><button onClick={() => onJump(m)} className="w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-800"><b>{m.by.name}</b>: <span className="text-slate-200">{inShort(m)}</span> <span className="text-xs text-slate-400">in {placeOf(chat, m.room)}</span></button></li>)}</ul>}</section>;
  return (
    <div className={`${card} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">Catch up</h2>
        <div className="flex gap-2"><select aria-label="How far back" className={`${input} !w-auto !py-1.5 text-xs`} value={days} onChange={(e) => again(() => setDays(Number(e.target.value)))}><option value={1}>Last 24 hours</option><option value={3}>Last 3 days</option><option value={7}>Last week</option><option value={30}>Last 30 days</option></select>
          <select aria-label="Channel" className={`${input} !w-auto !py-1.5 text-xs`} value={room} onChange={(e) => again(() => setRoom(e.target.value))}><option value="">Everywhere</option>{chat.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div></div>
      {!c.count ? <p className="text-sm text-slate-400">No messages in that time.</p> : <>
        <p className="text-sm text-slate-300">{c.count} {c.count === 1 ? 'message' : 'messages'} from {c.people.join(', ')}.</p>
        {part('Decided', c.decisions, 'Nothing was marked as decided.')}
        {part('Questions nobody’s answered', c.questions, 'None.')}
        <section className="space-y-1"><h3 className="flex items-center gap-1.5 text-sm font-bold"><ListChecks className="h-4 w-4 text-amber-300" /> Things people said they’d do</h3>
          {!todo.length ? <p className="text-xs text-slate-400">None spotted.</p> : <ul>{todo.slice(0, 30).map((t) => { const key = `${t.message.room}${t.message.id}`, who = t.who && findRef(chat.people, t.who)?.name; return (
            <li key={key} className="rounded-lg px-2 py-1.5 hover:bg-slate-800/60">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"><button onClick={() => onJump(t.message)} className="min-w-0 flex-1 text-left"><b>{who ?? 'Nobody named'}</b>: {t.title}{t.due && <span className="text-amber-200">, {dayOf(`${t.due}T12:00:00`)}</span>} <span className="text-xs text-slate-400">in {placeOf(chat, t.message.room)}</span></button><button className={quiet} aria-expanded={doing === key} onClick={() => setDoing(doing === key ? null : key)}>Make a task</button></div>
              {doing === key && <TaskForm m={t.message} chat={chat} act={act} onClose={() => setDoing(null)} start={{ title: t.title, who: who ?? undefined, due: t.due ?? undefined }} />}
            </li>); })}</ul>}
          {todo.length > 0 && <p className="text-xs text-slate-400">Picked out by the way they’re worded, so check them. It will miss some.</p>}</section>
        {c.records.length > 0 && <section className="space-y-1.5"><h3 className="text-sm font-bold">Records that came up</h3><div className="flex flex-wrap gap-2">{c.records.map((l) => <RecordChip key={`${l.kind}${l.id}`} link={l} records={records} />)}</div></section>}
        {ai === 'ready' && <section className="space-y-2 border-t border-slate-800 pt-3"><button disabled={busy} onClick={ask} className={quiet}><Sparkles className="h-3.5 w-3.5" /> {busy ? 'Reading…' : 'Sum it up with this computer’s AI'}</button>{summary && <div role="status" className="rounded-xl border border-slate-700 bg-slate-950/50 p-3"><p className="whitespace-pre-wrap text-sm">{summary}</p><p className="mt-2 text-xs text-slate-400">Written by your browser’s own AI, on this computer. It can be wrong, so check what matters.</p></div>}</section>}
      </>}
    </div>
  );
}

// ------------------------------------------------------------ on every screen

const canTell = () => typeof Notification !== 'undefined';
function Alerts() {
  const [state, setState] = useState(canTell() ? Notification.permission : 'denied');
  if (!canTell() || state === 'granted') return null;
  return state === 'denied' ? <p className="flex gap-1.5 px-2.5 text-xs text-slate-400"><ShieldAlert className="h-3.5 w-3.5 shrink-0" /> Pop-ups are blocked for Biscuit CRM in this browser’s settings.</p>
    : <button className={`${quiet} w-full`} onClick={async () => setState(await Notification.requestPermission())}><Bell className="h-3.5 w-3.5" /> Tell me on this computer</button>;
}

/** The way in to Messages, with how many are waiting. Also shows the pop-ups, so it's on every screen. */
export function MessagesButton({ onOpen, on }: { onOpen: (m?: Message) => void; on: boolean }) {
  const chat = useChat();
  const told = useRef<Set<string> | null>(null);
  const mine = chat && isMine(chat.me);
  const waiting = chat && mine ? forMe(chat.messages, chat.rooms, chat.seen, mine) : [];
  const unread = chat ? chat.rooms.reduce((n, r) => n + counted(chat, r), 0) : 0;
  useEffect(() => {
    if (!chat || !mine) return;
    const tell = (m: Message) => tellIn(chat, m.room);
    const toMe = new Set(waiting.map((w) => w.message));
    const fresh = chat.messages.filter((m) => !mine(m.by) && (tell(m) === 'all' ? isUnread(m, chat.seen, mine) : tell(m) === 'mentions' && toMe.has(m)));
    const first = !told.current;
    told.current ??= new Set();
    for (const m of fresh) {
      if (told.current.has(m.id)) continue;
      told.current.add(m.id);
      // Not for what was already there when Biscuit opened, or while it's being looked at.
      if (first || !canTell() || Notification.permission !== 'granted' || (on && document.visibilityState === 'visible' && document.hasFocus())) continue;
      const room = chat.rooms.find((r) => r.id === m.room);
      // Pop-ups can show on a locked screen, so a private one doesn't say what it says.
      try { const n = new Notification(room?.kind === 'open' ? `${m.by.name} in ${room.name}` : `${m.by.name} sent a private message`, { body: room?.kind === 'open' ? inShort(m).slice(0, 140) : 'Open Biscuit CRM to read it.', tag: m.id }); n.onclick = () => { window.focus(); onOpen(m); n.close(); }; } catch { /* some phones don't allow these */ }
    }
  }, [chat]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = waiting.length;
  return (
    <button onClick={() => onOpen()} aria-current={on ? 'page' : undefined} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold ${on ? 'border-amber-400 bg-amber-500 text-slate-950' : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'}`}>
      <MessagesSquare className="h-3.5 w-3.5" /> Messages
      {n > 0 ? <span className={`rounded-full px-1.5 font-bold ${on ? 'bg-slate-950 text-amber-300' : 'bg-amber-500 text-slate-950'}`}>{n}<span className="sr-only"> for you</span></span> : unread > 0 ? <span aria-label={`${unread} unread`} className="h-2 w-2 rounded-full bg-sky-400" /> : null}
    </button>
  );
}
