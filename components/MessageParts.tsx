'use client';

// The pieces of a conversation: one message, the box to write in, and links to
// records. Used on the Messages screen and on the records themselves.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { AlertTriangle, Bot as BotIcon, CheckCircle2, CheckSquare, FileText, Gavel, Link2, MessageSquare, Mic, Monitor, Paperclip, Pencil, Phone, Send, SmilePlus, Trash2, Video, X } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { describe } from '../packages/storage/src/recordNow';
import { addFile, forgetFile, sendFiles, sizeText } from '../packages/storage/src/chatFiles';
import { allowed, asMessage, readCommand, reply as answerTo, Reply } from '../packages/storage/src/chatCommands';
import { FileRef, isBot, isOutsider, MAX_FILES, DECISION, EMOJI, LINK_KINDS, LINK_NAME, LinkKind, MAX_MESSAGE, Message, RecordLink, Room } from '../packages/storage/src/messages';
import { canManage, Chat, deleteMessage, editMessage, findRecord, isDecision, isMine, linkTo, makeTask, nameOf, peopleIn, react, Rows, sendMessage, taskTitle, writtenBySomeoneElse } from '../packages/storage/src/messageStore';
import { findRef } from '../packages/storage/src/workBoardStore';
import { syncSoon } from '../packages/storage/src/sync/teamSync';
import { canRecord, ClipRecorder, FileCard } from './ChatMedia';
import { callIn, joinCall, useHub } from './CallBar';

export const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
export const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
export const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const tool = 'rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100';
export const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Date().toLocaleDateString('sv-SE');
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE');
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
export const dayOf = (iso: string) => {
  const d = new Date(iso).toLocaleDateString('sv-SE');
  return d === today() ? 'Today' : d === inDays(-1) ? 'Yesterday' : new Date(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', ...(d.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
};

/** What this person's screens let them see of a record, and where opening one goes. */
export interface Records { rows: Rows; kinds: LinkKind[]; money: boolean; onOpen?: (kind: LinkKind, row: any) => void; /** Stock levels, if they have a screen for them. */ stock?: boolean; /** Opens a document in a channel. */ onDoc?: (room: string, id: string) => void }

export function RecordChip({ link, records, onRemove }: { link: RecordLink; records: Records; onRemove?: () => void }) {
  const row = records.kinds.includes(link.kind) ? findRecord(records.rows, link) : undefined;
  const body = <><span className="text-[10px] font-bold uppercase tracking-wide text-amber-300">{LINK_NAME[link.kind]}</span><span className="block truncate font-semibold text-slate-100">{row ? nameOf(link.kind, row) : link.name}</span>{row && <span className="block truncate text-slate-400">{describe(link.kind, row, records.money)}</span>}</>;
  const look = 'max-w-72 min-w-0 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-left text-xs';
  return (
    <span className="inline-flex max-w-full items-start gap-1">
      {row && records.onOpen ? <button type="button" onClick={() => records.onOpen!(link.kind, row)} className={`${look} hover:border-amber-400`}>{body}</button> : <span className={look}>{body}</span>}
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove the link to ${link.name}`} className={tool}><X className="h-3.5 w-3.5" /></button>}
    </span>
  );
}

/** Text with web addresses you can press and names picked out. Never treated as HTML. */
function Words({ m }: { m: Message }) {
  const names = (m.to ?? []).map((p) => p.name).sort((a, b) => b.length - a.length).map((n) => `@${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  const parts = m.text.split(new RegExp(`(https?://[^\\s<>"]+${names.length ? `|${names.join('|')}` : ''})`, 'gi'));
  return <p className="whitespace-pre-wrap break-words text-sm text-slate-200">{parts.map((p, i) => {
    if (i % 2 === 0) return p;
    if (p.startsWith('@')) return <b key={i} className="rounded bg-amber-500/15 px-0.5 text-amber-200">{p}</b>;
    const end = p.match(/[.,;:!?)\]]+$/)?.[0] ?? '', url = p.slice(0, p.length - end.length);
    return <React.Fragment key={i}><a href={url} target="_blank" rel="noopener noreferrer" className="text-sky-300 underline">{url}</a>{end}</React.Fragment>;
  })}</p>;
}

export type Act = (f: () => Promise<unknown>) => Promise<boolean>;
/** Runs something, shows what went wrong, and sends it on to the team. */
export function useAct(): [Act, string, () => void] {
  const [error, setError] = useState('');
  return [async (f) => { try { setError(''); await f(); syncSoon(); void sendFiles().then((n) => { if (n) syncSoon(0); }).catch(() => {}); return true; } catch (e) { setError(why(e)); return false; } }, error, () => setError('')];
}

export function MessageRow({ m, chat, records, act, replies, onReplies, where, fresh }: { m: Message; chat: Chat; records: Records; act: Act; replies?: number; onReplies?: () => void; /** Which channel it's in, when that isn't obvious. */ where?: string; fresh?: boolean }) {
  const hub = useHub(), bot = isBot(m.by), call = m.call ? callIn(chat, m.room, hub) : null, going = call?.call === m.call, inIt = hub.call?.id === m.call, doc = m.doc ? chat.docs.find((d) => d.id === m.doc) : undefined;
  const [doing, setDoing] = useState<'edit' | 'react' | 'task' | null>(null);
  const [text, setText] = useState(m.text);
  const mine = isMine(chat.me)(m.by), name = mine ? 'You' : findRef(chat.people, m.by)?.name ?? m.by.name;
  const said = chat.reactions.filter((r) => r.messageId === m.id && r.room === m.room);
  const groups = EMOJI.map((e) => ({ e, by: said.filter((r) => r.kind === e) })).filter((g) => g.by.length);
  const outside = isOutsider(m.by), shared = chat.rooms.find((r) => r.id === m.room)?.outside;
  const decided = isDecision(chat, m), other = writtenBySomeoneElse(m, chat.people);
  const names = (by: typeof said) => by.map((r) => (isMine(chat.me)(r.by) ? 'you' : findRef(chat.people, r.by)?.name ?? r.by.name)).join(', ');
  return (
    <div className={`group rounded-xl px-2.5 py-2 hover:bg-slate-900 ${decided ? 'border-l-2 border-emerald-400 bg-emerald-500/5' : fresh ? 'border-l-2 border-amber-400' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-xs text-slate-400"><b className="text-sm text-slate-100">{name}</b>{bot && <span className="ml-1 inline-flex items-center gap-0.5 rounded bg-slate-700 px-1 text-[10px] font-bold text-slate-200"><BotIcon className="h-3 w-3" /> Bot</span>}{outside && <span className="ml-1 rounded bg-sky-500/20 px-1 text-[10px] font-bold text-sky-200">{shared?.kind === 'supplier' ? 'Supplier' : 'Customer'}</span>} <time dateTime={m.at} title={new Date(m.at).toLocaleString(locale())}>{where ? `${dayOf(m.at)}, ` : ''}{clock(m.at)}</time>{m.editedAt && ' (edited)'}{where && <> in {where}</>}</p>
        <div className="flex shrink-0 opacity-100 focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100">
          <button aria-label="React" aria-expanded={doing === 'react'} title="React" onClick={() => setDoing(doing === 'react' ? null : 'react')} className={tool}><SmilePlus className="h-4 w-4" /></button>
          {onReplies && !shared && <button aria-label="Reply" title="Reply" onClick={onReplies} className={tool}><MessageSquare className="h-4 w-4" /></button>}
          <button aria-label={decided ? 'Not a decision' : 'Mark as decided'} title={decided ? 'Not a decision' : 'Mark as decided'} onClick={() => act(() => react(chat.me, chat, m, DECISION))} className={tool}><Gavel className="h-4 w-4" /></button>
          <button aria-label="Make a task" title="Make a task" onClick={() => setDoing(doing === 'task' ? null : 'task')} className={tool}><CheckSquare className="h-4 w-4" /></button>
          {mine && !m.call && !m.doc && <button aria-label="Edit" title="Edit" onClick={() => { setText(m.text); setDoing('edit'); }} className={tool}><Pencil className="h-4 w-4" /></button>}
          {(mine || ((bot || outside) && canManage(chat.me))) && <button aria-label="Delete" title="Delete" onClick={() => { if (confirm(shared ? 'Delete this message? It comes off their page as well. This can’t be undone.' : 'Delete this message? This can’t be undone.')) act(() => deleteMessage(chat.me, m.id)); }} className={`${tool} hover:text-rose-300`}><Trash2 className="h-4 w-4" /></button>}
        </div>
      </div>
      {other && <p role="note" className="my-1 flex items-start gap-1.5 text-xs text-rose-300"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> This was last saved from {other}, which isn’t {findRef(chat.people, m.by)?.name ?? m.by.name}’s email on the team list. Check with them before acting on it.</p>}
      {doing === 'edit' ? (
        <form className="mt-1 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => editMessage(chat.me, m.id, text))) setDoing(null); }}>
          <textarea aria-label="Change your message" autoFocus rows={3} maxLength={MAX_MESSAGE} className={input} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" className={quiet} onClick={() => setDoing(null)}>Cancel</button></div>
        </form>
      ) : m.text && <Words m={m} />}
      {m.call && <p className="flex flex-wrap items-center gap-2 text-sm text-slate-200"><Phone className={`h-4 w-4 ${going ? 'text-emerald-300' : 'text-slate-500'}`} /> {going ? `Call going on, with ${call!.people.map((p) => (isMine(chat.me)(p.by) ? 'you' : findRef(chat.people, p.by)?.name ?? p.by.name)).join(', ')}` : 'Started a call. It’s over now.'}{going && !inIt && <button disabled={hub.busy} onClick={() => void joinCall(chat, m.room, call)} className={`${btn} !py-1 bg-emerald-500 text-slate-950`}>Join</button>}</p>}
      {m.doc && (doc ? <button onClick={() => records.onDoc?.(m.room, doc.id)} disabled={!records.onDoc} className="mt-1 flex max-w-sm items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-2 text-left text-sm hover:border-amber-400 disabled:hover:border-slate-700"><FileText className="h-4 w-4 shrink-0 text-amber-300" /><span className="min-w-0"><span className="block text-xs text-slate-400">Document</span><span className="block truncate font-semibold">{doc.title}</span></span></button> : <p className="text-sm italic text-slate-400">Made a document that’s since been deleted.</p>)}
      {!!m.files?.length && <div className="mt-1.5 flex flex-wrap gap-2">{m.files.map((f) => <FileCard key={f.id} f={f} />)}</div>}
      {!!m.links?.length && <div className="mt-1.5 flex flex-wrap gap-2">{m.links.map((l) => <RecordChip key={`${l.kind}${l.id}`} link={l} records={records} />)}</div>}
      {doing === 'react' && <div className="mt-1.5 flex gap-1" role="group" aria-label="Choose a reaction">{EMOJI.map((e) => <button key={e} aria-label={`React ${e}`} onClick={() => { setDoing(null); act(() => react(chat.me, chat, m, e)); }} className="rounded-lg bg-slate-800 px-2 py-1 text-base hover:bg-slate-700">{e}</button>)}</div>}
      {doing === 'task' && <TaskForm m={m} chat={chat} act={act} onClose={() => setDoing(null)} />}
      {(groups.length > 0 || decided || !!replies) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          {decided && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-200" title={`Marked by ${names(said.filter((r) => r.kind === DECISION))}`}><Gavel className="h-3 w-3" /> Decided</span>}
          {groups.map((g) => <button key={g.e} title={names(g.by)} aria-label={`${g.e} from ${names(g.by)}`} aria-pressed={g.by.some((r) => isMine(chat.me)(r.by))} onClick={() => act(() => react(chat.me, chat, m, g.e))} className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 hover:border-slate-500 aria-pressed:border-amber-400">{g.e} {g.by.length}</button>)}
          {!!replies && onReplies && <button onClick={onReplies} className="font-semibold text-sky-300 hover:underline">{replies} {replies === 1 ? 'reply' : 'replies'}</button>}
        </div>
      )}
    </div>
  );
}

export function TaskForm({ m, chat, act, onClose, start }: { m: Message; chat: Chat; act: Act; onClose: () => void; start?: { title: string; who?: string; due?: string } }) {
  const [title, setTitle] = useState(start?.title ?? taskTitle(m));
  const [who, setWho] = useState(start?.who ?? findRef(chat.people, m.to?.[0])?.name ?? chat.me.name);
  const [due, setDue] = useState(start?.due ?? inDays(7));
  const [done, setDone] = useState(false);
  const secret = chat.private.some((r) => r.id === m.room);
  if (done) return <p role="status" className="mt-2 flex items-center gap-1.5 text-xs text-emerald-200"><CheckCircle2 className="h-4 w-4" /> Added to Tasks for {who}. <button className="underline" onClick={onClose}>Close</button></p>;
  return (
    <form aria-label="Make a task" className="mt-2 space-y-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3" onSubmit={async (e) => { e.preventDefault(); if (await act(() => makeTask(title, who, due, m.id))) setDone(true); }}>
      <label className="block space-y-1 text-xs text-slate-300">Task<input className={input} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <label className="flex-1 space-y-1 text-xs text-slate-300">Who<select className={input} value={who} onChange={(e) => setWho(e.target.value)}>{chat.people.filter((p) => p.status !== 'Dormant').map((p) => <option key={p.id}>{p.name}</option>)}</select></label>
        <label className="flex-1 space-y-1 text-xs text-slate-300">Due<input type="date" required className={input} value={due} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
      {secret && <p className="text-xs text-amber-200">Tasks aren’t private: everyone in the team can read this one, so check what it says.</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Add the task</button><button type="button" className={quiet} onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** The box to write in. Enter sends; Shift and Enter starts a new line. */
export function Composer({ room, chat, records, act, replyTo, fixed, placeholder, onSent }: { room: Room; chat: Chat; records: Records; act: Act; replyTo?: string; /** A record every message here is about. */ fixed?: () => Promise<RecordLink>; placeholder?: string; onSent?: () => void }) {
  const [text, setText] = useState('');
  const [links, setLinks] = useState<RecordLink[]>([]);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<FileRef[]>([]), [clip, setClip] = useState<'voice' | 'video' | 'screen' | null>(null), [told, setTold] = useState<Reply | null>(null);
  const box = useRef<HTMLTextAreaElement>(null), pickFile = useRef<HTMLInputElement>(null), unsent = useRef<FileRef[]>([]);
  useEffect(() => { unsent.current = files; }, [files]);
  // Left on a half-written message: they'd sit on this computer for nothing.
  useEffect(() => () => { for (const f of unsent.current) void forgetFile(f.id); }, []);
  const [stock, setStock] = useState<any[] | null>(null), [leave, setLeave] = useState<any[]>([]);
  const slash = text.startsWith('/');
  useEffect(() => { if (!slash) return; const s = liveQuery(() => Promise.all([records.stock ? db.inventory.toArray() : null, db.leaveRequests.toArray()])).subscribe({ next: ([a, b]) => { setStock(a); setLeave(b); }, error: () => {} }); return () => s.unsubscribe(); }, [slash, records.stock]);
  const asked = { rows: records.rows, kinds: records.kinds, money: records.money, stock: records.stock ? stock ?? [] : null, leave, today: today() };
  const others = peopleIn(room, chat.people).filter((p) => p.id !== chat.me.id);
  // The name being typed after an @, for suggestions.
  const typing = text.match(/(?:^|\s)@([^\s@]*(?: [^\s@]*)?)$/)?.[1];
  const close = typing === undefined ? [] : others.filter((p) => p.name.toLowerCase().startsWith(typing.toLowerCase()) && p.name.toLowerCase() !== typing.toLowerCase()).slice(0, 5);
  const pick = (name: string) => { setText(text.slice(0, text.length - typing!.length) + `${name} `); box.current?.focus(); };
  const take = (list: Iterable<File>) => void act(async () => {
    for (const f of list) { if (unsent.current.length >= MAX_FILES) throw new Error(`Up to ${MAX_FILES} files in one message.`); const r = await addFile({ name: f.name, type: f.type, bytes: await f.arrayBuffer() }); unsent.current = [...unsent.current, r]; setFiles(unsent.current); }
  });
  const words = /^\/([a-z-]*)$/i.exec(text)?.[1].toLowerCase();
  /** In a channel shared with a customer or supplier: only their own records can be linked. */
  const linkable = theirsIn(room, records);
  const commands = fixed ? [] : [...allowed(asked).map((c) => ({ word: c.word, does: c.does, more: !!c.ask })), ...chat.bots.filter((b) => b.command && !b.off && b.room === room.id).map((b) => ({ word: b.command!, does: `Asks ${b.name}`, more: true }))];
  const offers = words === undefined ? [] : commands.filter((c) => c.word.startsWith(words));
  const send = async () => {
    // What's in the box now. On a busy computer Enter can come before the last few letters have been drawn.
    const text = box.current?.value ?? '';
    if (busy || (!text.trim() && !files.length)) return;
    if (!fixed && readCommand(text)) {
      const r = answerTo(text, asked);
      if (r?.task && !(await act(() => makeTask(r.task!, chat.me.name, inDays(7))))) return;
      setTold(r); setText(''); return;
    }
    setBusy(true);
    if (await act(async () => sendMessage(chat.me, room.id, text, { replyTo, files, links: fixed ? [await fixed(), ...links] : links }))) { unsent.current = []; setFiles([]); setTold(null); setClip(null); setText(''); setLinks([]); setLinking(false); onSent?.(); }
    setBusy(false);
    box.current?.focus();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} className="space-y-2">
      {told && <div role="status" className="space-y-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 text-sm"><p className="flex items-start justify-between gap-2"><b>{told.title}</b><button type="button" aria-label="Close" onClick={() => setTold(null)} className={tool}><X className="h-3.5 w-3.5" /></button></p>{told.lines.map((l, i) => <p key={i} className="text-xs text-slate-200">{l}</p>)}{!!told.found?.length && <div className="flex flex-wrap gap-2">{told.found.map(({ kind, row }) => <RecordChip key={row.id} link={{ kind, id: row.syncId ?? '', name: nameOf(kind, row) }} records={{ ...records, rows: { [kind]: [{ ...row, syncId: row.syncId ?? '' }] }, onOpen: records.onOpen && ((k) => records.onOpen!(k, row)) }} />)}</div>}
        <p className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Only you can see this. {!told.task && !room.outside && (told.lines.length > 0 || !!told.found?.length) && <button type="button" className="font-semibold text-sky-300 hover:underline" onClick={async () => { const t = told; if (await act(async () => sendMessage(chat.me, room.id, asMessage(t), { links: await Promise.all((t.found ?? []).map(({ kind, row }) => linkTo(kind, row.id))) }))) setTold(null); }}>{room.kind === 'open' ? 'Share it with everyone here' : 'Share it here'}</button>}</p></div>}
      {files.length > 0 && <ul className="flex flex-wrap gap-2">{files.map((f) => <li key={f.id} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/70 px-2 py-1 text-xs"><span className="max-w-48 truncate">{f.name}</span> <span className="text-slate-400">{sizeText(f.size)}</span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => { void forgetFile(f.id); setFiles(files.filter((x) => x !== f)); }} className={tool}><X className="h-3 w-3" /></button></li>)}</ul>}
      {clip && <ClipRecorder key={clip} kind={clip} onClose={() => setClip(null)} onDone={(c) => act(async () => { const r = await addFile(c); setFiles([...files, r]); setClip(null); })} />}
      {offers.length > 0 && <ul aria-label="Commands" className="max-h-56 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/80 p-1 text-xs">{offers.map((c) => <li key={c.word}><button type="button" onClick={() => { setText(`/${c.word}${c.more ? ' ' : ''}`); box.current?.focus(); }} className="flex w-full gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800"><b className="text-amber-300">/{c.word}</b> <span className="text-slate-300">{c.does}</span></button></li>)}{!words && <li className="px-2 py-1.5 text-slate-400">Your quick actions work here too: type / and its shortcut.</li>}</ul>}
      {links.length > 0 && <div className="flex flex-wrap gap-2">{links.map((l) => <RecordChip key={l.id} link={l} records={records} onRemove={() => setLinks(links.filter((x) => x !== l))} />)}</div>}
      {close.length > 0 && <div role="group" aria-label="People" className="flex flex-wrap gap-1">{close.map((p) => <button key={p.id} type="button" onClick={() => pick(p.name)} className="rounded-full bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700">@{p.name}</button>)}</div>}
      <textarea ref={box} data-quick-own={commands.map((c) => c.word).join(' ')} aria-label={placeholder ?? (room.outside ? `Write to ${room.outside.name}` : 'Write a message')} rows={2} maxLength={MAX_MESSAGE} className={input} value={text} placeholder={room.outside ? `Write to ${room.outside.name}. They’ll see this.` : placeholder ?? (others.length ? 'Write a message. Use @ to point someone out, or / to ask Biscuit CRM.' : 'Write a message')}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); take([...e.clipboardData.files]); } }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (close.length && typing) pick(close[0].name); else send(); } else if (e.key === 'Escape' && text.trim()) e.stopPropagation(); }} />
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={busy || (!text.trim() && !files.length)} className={`${btn} bg-emerald-500 text-slate-950`}><Send className="h-3.5 w-3.5" /> Send</button>
        {linkable.kinds.length > 0 && links.length < 5 && <button type="button" aria-expanded={linking} onClick={() => setLinking(!linking)} className={quiet}><Link2 className="h-3.5 w-3.5" /> Link a record</button>}
        <input ref={pickFile} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; take(l); }} />
        <span className="flex items-center"><button type="button" title="Attach files" aria-label="Attach files" onClick={() => pickFile.current?.click()} className={tool}><Paperclip className="h-4 w-4" /></button>
          {canRecord() && ([['voice', 'Record your voice', Mic], ['video', 'Record a video', Video], ['screen', 'Record your screen', Monitor]] as const).map(([k, what, I]) => <button key={k} type="button" title={what} aria-label={what} aria-pressed={clip === k} onClick={() => setClip(clip === k ? null : k)} className={`${tool} aria-pressed:text-amber-300`}><I className="h-4 w-4" /></button>)}</span>
      </div>
      {linking && <Picker records={linkable} onPick={async (kind, row) => { await act(async () => { const l = await linkTo(kind, row.id); setLinks((x) => (x.some((y) => y.id === l.id) ? x : [...x, l])); }); setLinking(false); }} />}
    </form>
  );
}

/** In a channel shared with a customer or supplier, only what could be on their page: their own invoices, quotes, jobs or orders. */
function theirsIn(room: Room, records: Records): Records {
  const o = room.outside;
  if (!o) return records;
  const kinds = records.kinds.filter((k) => (o.kind === 'supplier' ? k === 'purchase' : k === 'invoice' || k === 'quote' || k === 'job')), them = findRecord(records.rows, { kind: 'customer', id: o.id, name: '' });
  return { ...records, kinds, rows: Object.fromEntries(kinds.map((k) => [k, (records.rows[k] ?? []).filter((r) => (o.kind === 'supplier' ? String(r.vendorName).trim().toLowerCase() === o.name.trim().toLowerCase() : them && r.contactId === them.id))])) };
}
function Picker({ records, onPick }: { records: Records; onPick: (kind: LinkKind, row: any) => void }) {
  const [words, setWords] = useState('');
  const found = useMemo(() => {
    const q = words.trim().toLowerCase();
    return LINK_KINDS.filter((k) => records.kinds.includes(k)).flatMap((kind) => (records.rows[kind] ?? []).filter((r) => !q || `${nameOf(kind, r)} ${r.name ?? ''} ${r.customerName ?? ''}`.toLowerCase().includes(q)).slice(-4).reverse().map((row) => ({ kind, row }))).slice(0, 12);
  }, [words, records]);
  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3">
      <input autoFocus aria-label="Find a record" className={input} placeholder="Customer, invoice, quote, job, ticket or order" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (found[0]) onPick(found[0].kind, found[0].row); } }} />
      {!found.length ? <p className="text-xs text-slate-400">Nothing matches.</p> : <ul className="max-h-48 space-y-1 overflow-y-auto">{found.map(({ kind, row }) => <li key={`${kind}${row.id}`}><button type="button" onClick={() => onPick(kind, row)} className="w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-800"><span className="text-amber-300">{LINK_NAME[kind]}</span> {nameOf(kind, row)}</button></li>)}</ul>}
    </div>
  );
}
