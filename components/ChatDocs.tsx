'use client';

// Documents written together in a channel (chatDocs.ts), with what people say
// about them alongside.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, Copy, FileText, Plus, Trash2 } from 'lucide-react';
import { addPart, asText, deleteDoc, Doc, DOC_TEMPLATES, inOrder, makeDoc, MAX_PART, movePart, Part, PartKind, removePart, renameDoc, savePart } from '../packages/storage/src/chatDocs';
import type { Room } from '../packages/storage/src/messages';
import { canManage, Chat, isMine, roomFor, sendMessage } from '../packages/storage/src/messageStore';
import { findRef, refTo } from '../packages/storage/src/workBoardStore';
import { Act, btn, Composer, dayOf, input, MessageRow, quiet, Records } from './MessageParts';

const NAMES: Record<PartKind, string> = { heading: 'Heading', text: 'Text', bullet: 'Bullet', todo: 'To do' };

export function DocList({ room, chat, act, onOpen }: { room: Room; chat: Chat; act: Act; onOpen: (id: string) => void }) {
  const [title, setTitle] = useState(''), [template, setTemplate] = useState('blank');
  const docs = chat.docs.filter((d) => d.room === room.id).sort((a, b) => b.at.localeCompare(a.at));
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    await act(async () => { const id = await makeDoc(await refTo('person', chat.me.id!), await roomFor(room.id), title, template); await sendMessage(chat.me, room.id, '', { doc: id }); onOpen(id); });
  };
  return (
    <div className="space-y-4">
      {!docs.length ? <p className="text-sm text-slate-400">No documents here yet. Use one for notes, a plan, or how something’s done.</p>
        : <ul className="space-y-1">{docs.map((d) => <li key={d.id}><button onClick={() => onOpen(d.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-slate-800"><FileText className="h-4 w-4 shrink-0 text-amber-300" /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{d.title}</span><span className="text-xs text-slate-400">{findRef(chat.people, d.by)?.name ?? d.by.name}, {dayOf(d.at)}</span></span></button></li>)}</ul>}
      {!room.closed && !room.removed && (
        <form onSubmit={make} className="space-y-2 rounded-xl border border-slate-700 bg-slate-950/50 p-3">
          <label className="block space-y-1 text-xs text-slate-300">New document<input className={input} maxLength={200} placeholder="Site meeting, 4 January" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="flex items-center gap-2 text-xs text-slate-300">Start with<select className={`${input} !w-auto !py-1.5 text-xs`} value={template} onChange={(e) => setTemplate(e.target.value)}>{DOC_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <button disabled={!title.trim()} className={`${btn} bg-emerald-500 text-slate-950`}><Plus className="h-3.5 w-3.5" /> Make it</button>
        </form>
      )}
    </div>
  );
}

export function DocView({ doc, room, chat, records, act, onBack }: { doc: Doc; room: Room; chat: Chat; records: Records; act: Act; onBack: () => void }) {
  const parts = useMemo(() => chat.parts.filter((p) => p.docId === doc.id).sort(inOrder), [chat.parts, doc.id]);
  const [title, setTitle] = useState(doc.title), [focus, setFocus] = useState<string | null>(null), [copied, setCopied] = useState(false);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setTitle(doc.title); }, [doc.title]);
  const by = () => refTo('person', chat.me.id!), can = !room.closed && !room.removed;
  const said = chat.messages.find((m) => m.doc === doc.id && m.room === room.id), replies = said ? chat.messages.filter((m) => m.room === room.id && m.replyTo === said.id).sort((a, b) => a.at.localeCompare(b.at)) : [];
  const add = (after: string | null, kind: PartKind) => act(async () => setFocus(await addPart(await by(), await roomFor(room.id), doc.id, after, kind)));
  const remove = (p: Part) => act(async () => { const i = parts.findIndex((x) => x.id === p.id); await removePart(p.id); setFocus(parts[i - 1]?.id ?? parts[i + 1]?.id ?? null); });
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white"><ChevronLeft className="h-4 w-4" /> All documents</button>
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_18rem] xl:gap-5">
        <article aria-label={doc.title} className="min-w-0 space-y-1">
          <input aria-label="Document name" readOnly={!can} className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-xl font-bold hover:border-slate-700 focus:border-amber-400 focus:outline-hidden" maxLength={200} value={title} onFocus={() => { typing.current = true; }} onChange={(e) => setTitle(e.target.value)} onBlur={() => { typing.current = false; if (title.trim() && title.trim() !== doc.title) act(async () => renameDoc(await by(), (await roomFor(room.id)).secret, doc.id, title)); else setTitle(doc.title); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          {parts.map((p, i) => <PartRow key={p.id} p={p} first={i === 0} last={i === parts.length - 1} can={can} chat={chat} focus={focus === p.id} onFocused={() => setFocus(null)} act={act}
            save={async (t, kind, done, before) => savePart(await by(), (await roomFor(room.id)).secret, { id: p.id, kind, text: t, done }, before)}
            onAdd={(kind) => add(p.id, kind)} onRemove={() => remove(p)} onMove={(d) => act(() => movePart(doc.id, p.id, d))} />)}
          {can && <div className="flex flex-wrap gap-1.5 pt-2">{(Object.keys(NAMES) as PartKind[]).map((k) => <button key={k} onClick={() => add(parts.at(-1)?.id ?? null, k)} className={quiet}><Plus className="h-3 w-3" /> {NAMES[k]}</button>)}</div>}
          <div className="flex flex-wrap items-center gap-2 pt-3 text-xs">
            <button className={quiet} onClick={() => navigator.clipboard.writeText(asText(doc.title, parts)).then(() => setCopied(true), () => {})}><Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy the text'}</button>
            {can && (isMine(chat.me)(doc.by) || canManage(chat.me)) && <button className="font-semibold text-rose-300 hover:underline" onClick={() => { if (confirm(`Delete “${doc.title}” for everyone? This can’t be undone.`)) act(async () => { await deleteDoc(doc.id); onBack(); }); }}>Delete document</button>}
            <span className="text-slate-400">Saved as you go. Enter starts a new line, Shift and Enter stays in the same one.</span>
          </div>
        </article>
        <aside aria-label="What people say about it" className="mt-5 min-w-0 space-y-2 border-t border-slate-800 pt-4 xl:mt-0 xl:border-l xl:border-t-0 xl:pl-4 xl:pt-0">
          <h3 className="text-sm font-bold">About this document</h3>
          {!said ? <p className="text-xs text-slate-400">The message about it has been deleted, so there’s nowhere to talk about it here.</p> : <>
            <div className="max-h-96 space-y-1 overflow-y-auto">{replies.length ? replies.map((m) => <MessageRow key={m.id} m={m} chat={chat} records={records} act={act} />) : <p className="text-xs text-slate-400">Nobody’s said anything yet.</p>}</div>
            {can && <Composer room={room} chat={chat} records={records} act={act} replyTo={said.id} placeholder="Say something about it" />}</>}
        </aside>
      </div>
    </div>
  );
}

function PartRow({ p, first, last, can, chat, focus, onFocused, act, save, onAdd, onRemove, onMove }: { p: Part; first: boolean; last: boolean; can: boolean; chat: Chat; focus: boolean; onFocused: () => void; act: Act; save: (text: string, kind: PartKind, done: boolean | undefined, before: string) => Promise<string>; onAdd: (k: PartKind) => void; onRemove: () => void; onMove: (by: -1 | 1) => void }) {
  const [text, setText] = useState(p.text);
  const el = useRef<HTMLTextAreaElement>(null), before = useRef(p.text), now = useRef(p.text), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), latest = useRef(save);
  useEffect(() => { latest.current = save; });
  const show = (t: string) => { now.current = t; setText(t); };
  // A colleague's change shows straight away, unless there's something here that hasn't been saved. Then saving puts the two together.
  useEffect(() => { if (now.current === before.current) { before.current = p.text; show(p.text); } }, [p.text]);
  useLayoutEffect(() => { const t = el.current; if (t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; } }, [text, p.kind]);
  useEffect(() => { if (focus && el.current) { el.current.focus(); el.current.setSelectionRange(text.length, text.length); onFocused(); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = async (kind = p.kind, done = p.done) => {
    clearTimeout(timer.current);
    const mine = now.current, was = before.current;
    if (mine === was && kind === p.kind && done === p.done) return;
    before.current = mine;
    const good = await act(async () => { const got = await latest.current(mine, kind, done, was); if (now.current === mine) { before.current = got; show(got); } });
    if (!good) before.current = was; // still to be saved
  };
  const keepRef = useRef(keep);
  useEffect(() => { keepRef.current = keep; });
  // Leaving the screen part-way through a sentence mustn't lose it.
  useEffect(() => () => { clearTimeout(timer.current); if (now.current !== before.current) void latest.current(now.current, p.kind, p.done, before.current).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const type = (v: string) => {
    const short = p.kind === 'text' ? ({ '# ': 'heading', '- ': 'bullet', '* ': 'bullet', '[] ': 'todo' } as Record<string, PartKind>)[v] : undefined;
    show(short ? '' : v);
    clearTimeout(timer.current);
    if (short) void keep(short); else timer.current = setTimeout(() => void keepRef.current(), 1500);
  };
  const who = p.by && !isMine(chat.me)(p.by) ? findRef(chat.people, p.by)?.name ?? p.by.name : '';
  return (
    <div className="group flex items-start gap-1.5" title={who && p.changedAt ? `Last changed by ${who}, ${dayOf(p.changedAt)}` : undefined}>
      <span className="flex w-6 shrink-0 justify-center pt-2">{p.kind === 'bullet' ? <span aria-hidden="true">•</span> : p.kind === 'todo' ? <input type="checkbox" aria-label={`Done: ${text || 'empty'}`} disabled={!can} checked={!!p.done} onChange={(e) => void keep(p.kind, e.target.checked || undefined)} className="mt-1" /> : null}</span>
      <textarea ref={el} rows={1} readOnly={!can} maxLength={MAX_PART} aria-label={NAMES[p.kind]} placeholder={p.kind === 'text' ? 'Write something' : NAMES[p.kind]} value={text}
        className={`min-w-0 flex-1 resize-none overflow-hidden rounded-lg border border-transparent bg-transparent px-2 py-1.5 hover:border-slate-700 focus:border-amber-400 focus:outline-hidden ${p.kind === 'heading' ? 'text-base font-bold text-amber-200' : 'text-sm'} ${p.done ? 'text-slate-400 line-through' : ''}`}
        onChange={(e) => type(e.target.value)} onBlur={() => void keep()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void keep().then(() => onAdd(p.kind === 'heading' ? 'text' : p.kind)); }
          else if (e.key === 'Backspace' && !text && !(first && last)) { e.preventDefault(); now.current = before.current = ''; onRemove(); }
          else if (e.key === 'Escape') e.currentTarget.blur();
        }} />
      {can && <span className="flex shrink-0 items-center pt-1 md:opacity-0 md:focus-within:opacity-100 md:group-hover:opacity-100">
        <select aria-label="Kind" value={p.kind} onChange={(e) => void keep(e.target.value as PartKind)} className="rounded bg-slate-800 px-1 py-1 text-xs text-slate-300">{(Object.keys(NAMES) as PartKind[]).map((k) => <option key={k} value={k}>{NAMES[k]}</option>)}</select>
        <button aria-label="Move up" disabled={first} onClick={() => onMove(-1)} className="p-1 text-slate-400 hover:text-white disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
        <button aria-label="Move down" disabled={last} onClick={() => onMove(1)} className="p-1 text-slate-400 hover:text-white disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
        <button aria-label="Delete this part" onClick={onRemove} className="p-1 text-slate-400 hover:text-rose-300"><Trash2 className="h-3.5 w-3.5" /></button>
      </span>}
    </div>
  );
}
