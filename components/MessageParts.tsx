'use client';

// The pieces of a conversation: one message, the box to write in, and links to
// records. Used on the Messages screen and on the records themselves.

import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CheckSquare, Gavel, Link2, MessageSquare, Pencil, Send, SmilePlus, Trash2, X } from 'lucide-react';
import { invoiceTotals, daysOverdue, formatMoney, ukDate } from '../packages/storage/src/invoicing';
import { JOB_STATUS } from '../packages/storage/src/jobs';
import { DECISION, EMOJI, LINK_KINDS, LINK_NAME, LinkKind, MAX_MESSAGE, Message, RecordLink, Room } from '../packages/storage/src/messages';
import { Chat, deleteMessage, editMessage, findRecord, isDecision, isMine, linkTo, makeTask, nameOf, peopleIn, react, Rows, sendMessage, taskTitle, writtenBySomeoneElse } from '../packages/storage/src/messageStore';
import { findRef } from '../packages/storage/src/workBoardStore';
import { syncSoon } from '../packages/storage/src/sync/teamSync';

export const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-hidden';
export const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50';
export const quiet = `${btn} bg-slate-800 text-slate-200 hover:bg-slate-700`;
const tool = 'rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100';
export const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const today = () => new Date().toLocaleDateString('sv-SE');
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE');
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const dayOf = (iso: string) => {
  const d = new Date(iso).toLocaleDateString('sv-SE');
  return d === today() ? 'Today' : d === inDays(-1) ? 'Yesterday' : new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(d.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) });
};

/** What this person's screens let them see of a record, and where opening one goes. */
export interface Records { rows: Rows; kinds: LinkKind[]; money: boolean; onOpen?: (kind: LinkKind, row: any) => void }

/** How a record stands now, not when it was linked. */
export function describe(kind: LinkKind, r: any, money: boolean): string {
  switch (kind) {
    case 'customer': return r.stage || '';
    case 'invoice': {
      if (r.status === 'void') return 'Void';
      if (r.status === 'draft') return 'Draft';
      if (r.status === 'paid') return 'Paid';
      const late = daysOverdue(r, today());
      return [money ? `${formatMoney(invoiceTotals(r).balance, r.currency)} owed` : 'Not paid yet', late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} late` : r.dueDate ? `due ${ukDate(r.dueDate)}` : ''].filter(Boolean).join(', ');
    }
    case 'quote': return String(r.status || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    case 'job': return `${JOB_STATUS[r.status as keyof typeof JOB_STATUS] ?? r.status}, ${ukDate(r.date)} at ${r.startTime}, ${r.employeeName || 'nobody yet'}`;
    case 'ticket': return [r.status, r.priority !== 'Normal' ? r.priority : '', r.assignedTo ? `with ${r.assignedTo}` : 'nobody on it'].filter(Boolean).join(', ');
    case 'purchase': return r.status || '';
  }
}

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
  return [async (f) => { try { setError(''); await f(); syncSoon(); return true; } catch (e) { setError(why(e)); return false; } }, error, () => setError('')];
}

export function MessageRow({ m, chat, records, act, replies, onReplies, where, fresh }: { m: Message; chat: Chat; records: Records; act: Act; replies?: number; onReplies?: () => void; /** Which channel it's in, when that isn't obvious. */ where?: string; fresh?: boolean }) {
  const [doing, setDoing] = useState<'edit' | 'react' | 'task' | null>(null);
  const [text, setText] = useState(m.text);
  const mine = isMine(chat.me)(m.by), name = mine ? 'You' : findRef(chat.people, m.by)?.name ?? m.by.name;
  const said = chat.reactions.filter((r) => r.messageId === m.id && r.room === m.room);
  const groups = EMOJI.map((e) => ({ e, by: said.filter((r) => r.kind === e) })).filter((g) => g.by.length);
  const decided = isDecision(chat, m), other = writtenBySomeoneElse(m, chat.people);
  const names = (by: typeof said) => by.map((r) => (isMine(chat.me)(r.by) ? 'you' : findRef(chat.people, r.by)?.name ?? r.by.name)).join(', ');
  return (
    <div className={`group rounded-xl px-2.5 py-2 hover:bg-slate-900 ${decided ? 'border-l-2 border-emerald-400 bg-emerald-500/5' : fresh ? 'border-l-2 border-amber-400' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-xs text-slate-400"><b className="text-sm text-slate-100">{name}</b> <time dateTime={m.at} title={new Date(m.at).toLocaleString('en-GB')}>{where ? `${dayOf(m.at)}, ` : ''}{clock(m.at)}</time>{m.editedAt && ' (edited)'}{where && <> in {where}</>}</p>
        <div className="flex shrink-0 opacity-100 focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100">
          <button aria-label="React" aria-expanded={doing === 'react'} title="React" onClick={() => setDoing(doing === 'react' ? null : 'react')} className={tool}><SmilePlus className="h-4 w-4" /></button>
          {onReplies && <button aria-label="Reply" title="Reply" onClick={onReplies} className={tool}><MessageSquare className="h-4 w-4" /></button>}
          <button aria-label={decided ? 'Not a decision' : 'Mark as decided'} title={decided ? 'Not a decision' : 'Mark as decided'} onClick={() => act(() => react(chat.me, chat, m, DECISION))} className={tool}><Gavel className="h-4 w-4" /></button>
          <button aria-label="Make a task" title="Make a task" onClick={() => setDoing(doing === 'task' ? null : 'task')} className={tool}><CheckSquare className="h-4 w-4" /></button>
          {mine && <button aria-label="Edit" title="Edit" onClick={() => { setText(m.text); setDoing('edit'); }} className={tool}><Pencil className="h-4 w-4" /></button>}
          {mine && <button aria-label="Delete" title="Delete" onClick={() => { if (confirm('Delete this message? This can’t be undone.')) act(() => deleteMessage(chat.me, m.id)); }} className={`${tool} hover:text-rose-300`}><Trash2 className="h-4 w-4" /></button>}
        </div>
      </div>
      {other && <p role="note" className="my-1 flex items-start gap-1.5 text-xs text-rose-300"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> This was last saved from {other}, which isn’t {findRef(chat.people, m.by)?.name ?? m.by.name}’s email on the team list. Check with them before acting on it.</p>}
      {doing === 'edit' ? (
        <form className="mt-1 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => editMessage(chat.me, m.id, text))) setDoing(null); }}>
          <textarea aria-label="Change your message" autoFocus rows={3} maxLength={MAX_MESSAGE} className={input} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" className={quiet} onClick={() => setDoing(null)}>Cancel</button></div>
        </form>
      ) : <Words m={m} />}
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

function TaskForm({ m, chat, act, onClose }: { m: Message; chat: Chat; act: Act; onClose: () => void }) {
  const [title, setTitle] = useState(taskTitle(m));
  const [who, setWho] = useState(findRef(chat.people, m.to?.[0])?.name ?? chat.me.name);
  const [due, setDue] = useState(inDays(7));
  const [done, setDone] = useState(false);
  const secret = chat.private.some((r) => r.id === m.room);
  if (done) return <p role="status" className="mt-2 flex items-center gap-1.5 text-xs text-emerald-200"><CheckCircle2 className="h-4 w-4" /> Added to Tasks for {who}. <button className="underline" onClick={onClose}>Close</button></p>;
  return (
    <form aria-label="Make a task" className="mt-2 space-y-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3" onSubmit={async (e) => { e.preventDefault(); if (await act(() => makeTask(title, who, due))) setDone(true); }}>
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
  const box = useRef<HTMLTextAreaElement>(null);
  const others = peopleIn(room, chat.people).filter((p) => p.id !== chat.me.id);
  // The name being typed after an @, for suggestions.
  const typing = text.match(/(?:^|\s)@([^\s@]*(?: [^\s@]*)?)$/)?.[1];
  const close = typing === undefined ? [] : others.filter((p) => p.name.toLowerCase().startsWith(typing.toLowerCase()) && p.name.toLowerCase() !== typing.toLowerCase()).slice(0, 5);
  const pick = (name: string) => { setText(text.slice(0, text.length - typing!.length) + `${name} `); box.current?.focus(); };
  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    if (await act(async () => sendMessage(chat.me, room.id, text, { replyTo, links: fixed ? [await fixed(), ...links] : links }))) { setText(''); setLinks([]); setLinking(false); onSent?.(); }
    setBusy(false);
    box.current?.focus();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} className="space-y-2">
      {links.length > 0 && <div className="flex flex-wrap gap-2">{links.map((l) => <RecordChip key={l.id} link={l} records={records} onRemove={() => setLinks(links.filter((x) => x !== l))} />)}</div>}
      {close.length > 0 && <div role="group" aria-label="People" className="flex flex-wrap gap-1">{close.map((p) => <button key={p.id} type="button" onClick={() => pick(p.name)} className="rounded-full bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700">@{p.name}</button>)}</div>}
      <textarea ref={box} aria-label={placeholder ?? 'Write a message'} rows={2} maxLength={MAX_MESSAGE} className={input} value={text} placeholder={placeholder ?? (others.length ? 'Write a message. Use @ and a name to point someone out.' : 'Write a message')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (close.length && typing) pick(close[0].name); else send(); } else if (e.key === 'Escape' && text.trim()) e.stopPropagation(); }} />
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={busy || !text.trim()} className={`${btn} bg-emerald-500 text-slate-950`}><Send className="h-3.5 w-3.5" /> Send</button>
        {records.kinds.length > 0 && links.length < 5 && <button type="button" aria-expanded={linking} onClick={() => setLinking(!linking)} className={quiet}><Link2 className="h-3.5 w-3.5" /> Link a record</button>}
      </div>
      {linking && <Picker records={records} onPick={async (kind, row) => { await act(async () => { const l = await linkTo(kind, row.id); setLinks((x) => (x.some((y) => y.id === l.id) ? x : [...x, l])); }); setLinking(false); }} />}
    </form>
  );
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
