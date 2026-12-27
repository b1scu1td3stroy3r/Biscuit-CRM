'use client';

// What colleagues have said about a record, on the record itself. These are
// ordinary messages with a link to it, so they're in their channel too, and
// anything from a private channel only shows to the people in it.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { MessagesSquare, X } from 'lucide-react';
import { about, GENERAL, LinkKind } from '../packages/storage/src/messages';
import { idsOf, linkTo } from '../packages/storage/src/messageStore';
import { Composer, input, MessageRow, useAct } from './MessageParts';
import { useChat } from './useChat';

/** The same, in a window, for screens that are one long table. */
export function RecordTalkWindow({ kind, id, name, onClose }: { kind: LinkKind; id: number | string; name: string; onClose: () => void }) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div role="dialog" aria-modal="true" aria-label={`Messages about ${name}`} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4">
      <div className="mt-10 w-full max-w-xl space-y-2 rounded-2xl border border-slate-700 bg-slate-950 p-3 shadow-2xl">
        <div className="flex items-center justify-between px-1"><h2 className="text-sm font-bold text-white">{name}</h2><button aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800"><X className="h-4 w-4" /></button></div>
        <RecordTalk kind={kind} id={id} />
      </div>
    </div>
  );
}

export default function RecordTalk({ kind, id }: { kind: LinkKind; id: number | string }) {
  const chat = useChat();
  const [act, error] = useAct();
  const [room, setRoom] = useState(GENERAL);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => { const s = liveQuery(() => idsOf(kind, id)).subscribe({ next: setIds, error: () => {} }); return () => s.unsubscribe(); }, [kind, id]);
  if (!chat) return null;
  const said = [...new Set(ids.flatMap((x) => about(chat.messages, kind, x)))];
  const rooms = chat.rooms.filter((r) => !r.closed && !r.removed && !r.outside), to = rooms.find((r) => r.id === room) ?? rooms[0];
  const none = { rows: {}, kinds: [], money: false };
  const name = (id: string) => { const r = chat.rooms.find((x) => x.id === id); return r ? (r.kind === 'direct' ? `your conversation with ${r.name}` : r.name) : 'another channel'; };
  return (
    <section aria-label="Messages about this" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-slate-100">
      <h3 className="flex items-center gap-2 text-sm font-bold"><MessagesSquare className="h-4 w-4 text-amber-300" /> Messages about this</h3>
      {!said.length ? <p className="text-xs text-slate-400">Nobody’s said anything about this yet.</p>
        : <div className="max-h-80 space-y-1 overflow-y-auto">{said.map((m) => <div key={`${m.room}${m.id}`} className={m.replyTo ? 'ml-4 border-l border-slate-700' : ''}><MessageRow m={{ ...m, links: m.links?.filter((l) => !(l.kind === kind && ids.includes(l.id))) }} chat={chat} records={none} act={act} where={name(m.room)} /></div>)}</div>}
      <label className="flex items-center gap-2 text-xs text-slate-300">Say it in<select className={`${input} !w-auto !py-1.5 text-xs`} value={to.id} onChange={(e) => setRoom(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.kind === 'direct' ? `Direct: ${r.name}` : r.kind === 'private' ? `${r.name} (private)` : r.name}</option>)}</select></label>
      <Composer key={to.id} room={to} chat={chat} records={none} act={act} fixed={() => linkTo(kind, id)} placeholder="Say something about this" />
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </section>
  );
}
