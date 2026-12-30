'use client';

// For managers: automations, bots and the quicker connection for Messages.

import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { Bot as BotIcon, Clock, Copy, Plus, Trash2, Zap } from 'lucide-react';
import { locale } from '../packages/storage/src/country';
import { db } from '../packages/storage/src/db';
import { Bot, botKey, cleanShared, howToPost, KEEP_DAYS, KeepFor, linked, newToken, onLink, removeBot, RelayLink, saveBot, shareRelay, unshareRelay } from '../packages/storage/src/chatBots';
import { clearOld, KEEP_NAMES, loadKeep, runOut, saveKeep } from '../packages/storage/src/chatKeep';
import { automationDevice } from '../packages/storage/src/automationRunner';
import { ChatRule, HappenId, HAPPENS, removeChatRule, RuleThen, RuleWhen, loadRules, rulesHere, saveChatRule, sayThen, sayWhen, switchChatRule, WORDS } from '../packages/storage/src/chatRules';
import { GENERAL } from '../packages/storage/src/messages';
import { Chat } from '../packages/storage/src/messageStore';
import { loadRelaySettings } from '../packages/storage/src/relayClient';
import { findRef, refTo } from '../packages/storage/src/workBoardStore';
import { ConnectRelay } from './WebForms';
import { Act, btn, input, quiet, why } from './MessageParts';

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4';
const label = 'block space-y-1 text-xs text-slate-300';
const some = `${input} !w-auto`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const nameIn = (chat: Chat) => (id: string) => chat.rooms.find((r) => r.id === id)?.name ?? 'a channel that’s gone';
const when = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function ChatSetup({ chat, act, shared }: { chat: Chat; act: Act; shared: boolean }) {
  const [relay, setRelay] = useState(() => !!loadRelaySettings());
  return <div className="space-y-5"><Rules chat={chat} act={act} /><Keep chat={chat} act={act} /><Bots chat={chat} act={act} shared={shared} /><Quicker chat={chat} act={act} shared={shared} />{shared && !relay && <ConnectRelay onDone={() => setRelay(true)} />}</div>;
}

// ---------------------------------------------------------------- automations

const IDEAS: { name: string; when: RuleWhen; then: (room: string) => RuleThen }[] = [
  { name: 'Say when an invoice is paid', when: { kind: 'happens', event: 'invoice.paid' }, then: (room) => ({ kind: 'post', room, text: '{{customer}} paid invoice {{number}}' }) },
  { name: 'Say when a quote is accepted', when: { kind: 'happens', event: 'quote.accepted' }, then: (room) => ({ kind: 'post', room, text: '{{customer}} accepted quote {{number}} 🎉' }) },
  { name: 'Say when stock runs low', when: { kind: 'happens', event: 'stock.low' }, then: (room) => ({ kind: 'post', room, text: '{{name}} is running low: {{left}} left' }) },
  { name: 'Ask what everyone’s on each morning', when: { kind: 'time', unit: 'weekday', on: 1, at: '09:00' }, then: (room) => ({ kind: 'post', room, text: 'Morning! What’s everyone on today, and is anything in the way?' }) },
];
function Rules({ chat, act }: { chat: Chat; act: Act }) {
  const [rules, setRules] = useState<ChatRule[] | null>(null), [edit, setEdit] = useState<Pick<ChatRule, 'when' | 'then'> & { id?: string } | null>(null);
  useEffect(() => { const s = liveQuery(loadRules).subscribe({ next: setRules, error: () => setRules([]) }); return () => s.unsubscribe(); }, []);
  const name = nameIn(chat);
  return (
    <section aria-label="Automations" className={`${card} space-y-3`}>
      <div><h2 className="flex items-center gap-2 font-bold"><Zap className="h-4 w-4 text-amber-300" /> Automations</h2><p className="text-xs text-slate-400">They run while Biscuit CRM is open on any of your team’s computers. If the one that switched it on is closed, another takes over within about 10 minutes. One that uses a private channel only runs on the computer that switched it on, so its words stay private.</p></div>
      {!!rules?.length && <ul className="space-y-2">{rules.map((r) => (
        <li key={r.id} className="space-y-1.5 rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-sm">
          <p>{sayWhen(r.when, name)}, {sayThen(r.then, name)}</p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button role="switch" aria-checked={r.enabled} aria-label={r.enabled ? 'On. Switch off' : 'Off. Switch on'} onClick={() => act(() => switchChatRule(r.id, !r.enabled, chat.rooms))} className={`${btn} ${r.enabled ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800'}`}>{r.enabled ? 'On' : 'Off'}</button>
            {r.enabled && !rulesHere(r) && <span className="text-slate-400">{r.team ? 'Switched on from another computer. This one stands in' : 'On another computer'}</span>}{!r.team && <span className="text-slate-400">This computer only</span>}
            <button className={quiet} onClick={() => setEdit(r)}>Change</button>
            <button className="p-1.5 text-slate-400 hover:text-rose-300" aria-label="Delete this automation" onClick={() => { if (confirm('Delete this automation?')) act(() => removeChatRule(r.id)); }}><Trash2 className="h-4 w-4" /></button>
          </div>
          {r.log[0] && <details className="text-xs text-slate-400"><summary className={`cursor-pointer ${r.log[0].bad ? 'text-rose-300' : ''}`}>{when(r.log[0].at)}: {r.log[0].text}</summary><ul className="mt-1 space-y-0.5">{r.log.slice(1).map((l, i) => <li key={i} className={l.bad ? 'text-rose-300' : ''}>{when(l.at)}: {l.text}</li>)}</ul></details>}
        </li>))}</ul>}
      {edit ? <RuleForm key={edit.id ?? 'new'} chat={chat} start={edit} act={act} onClose={() => setEdit(null)} />
        : <div className="flex flex-wrap gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => setEdit({ when: { kind: 'happens', event: 'invoice.paid' }, then: IDEAS[0].then(GENERAL) })}><Plus className="h-3.5 w-3.5" /> New automation</button>{IDEAS.map((i) => <button key={i.name} className={quiet} onClick={() => setEdit({ when: i.when, then: i.then(GENERAL) })}>{i.name}</button>)}</div>}
    </section>
  );
}
function RuleForm({ chat, start, act, onClose }: { chat: Chat; start: Pick<ChatRule, 'when' | 'then'> & { id?: string }; act: Act; onClose: () => void }) {
  const [w, setW] = useState<RuleWhen>(start.when), [t, setT] = useState<RuleThen>(start.then);
  const rooms = chat.rooms.filter((r) => !r.closed && !r.removed);
  const pickRoom = (text: string, value: string, set: (v: string) => void, post = false) => <label className={label}>{text}<select className={input} value={value} onChange={(e) => set(e.target.value)}>{rooms.filter((r) => !post || !r.outside).map((r) => <option key={r.id} value={r.id}>{r.name}{r.kind === 'open' ? '' : ' (private)'}</option>)}</select></label>;
  const words = w.kind === 'happens' ? WORDS[w.event] : w.kind === 'time' ? ['date'] : ['message', 'who'];
  const put = (word: string) => setT(t.kind === 'post' ? { ...t, text: `${t.text}{{${word}}}` } : { ...t, title: `${t.title}{{${word}}}` });
  const hasMoney = words.includes('total') && t.kind === 'post' && t.text.includes('{{total}}') && chat.rooms.find((r) => r.id === t.room)?.kind === 'open';
  const save = async (on: boolean) => { if (await act(async () => { const id = await saveChatRule({ id: start.id, when: w, then: t }, await refTo('person', chat.me.id!)); if (on) await switchChatRule(id, true, chat.rooms); })) onClose(); };
  return (
    <form aria-label="Automation" className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/50 p-3" onSubmit={(e) => { e.preventDefault(); void save(true); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>When<select className={input} value={w.kind} onChange={(e) => { const k = e.target.value; setW(k === 'happens' ? { kind: k, event: 'invoice.paid' } : k === 'time' ? { kind: k, unit: 'weekday', on: 1, at: '09:00' } : k === 'says' ? { kind: k, room: GENERAL, words: '' } : { kind: 'decided', room: GENERAL }); }}><option value="happens">Something happens in the business</option><option value="time">It’s a set time</option><option value="says">Someone says something</option><option value="decided">Something’s marked as decided</option></select></label>
        {w.kind === 'happens' && <label className={label}>What<select className={input} value={w.event} onChange={(e) => { const event = e.target.value as HappenId; setW({ kind: 'happens', event }); if (t.kind === 'post') setT({ ...t, text: HAPPENS.find((h) => h.id === event)!.say }); }}>{HAPPENS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}</select></label>}
        {(w.kind === 'says' || w.kind === 'decided') && pickRoom('In which channel', w.room, (room) => setW({ ...w, room }))}
        {w.kind === 'says' && <label className={label}>Words, with commas between<input className={input} maxLength={200} value={w.words} onChange={(e) => setW({ ...w, words: e.target.value })} placeholder="refund, money back" /></label>}
        {w.kind === 'time' && <div className="flex flex-wrap items-end gap-2">
          <label className={label}>How often<select className={some} value={w.unit} onChange={(e) => setW({ ...w, unit: e.target.value as 'day', on: 1 })}><option value="day">Every day</option><option value="weekday">Monday to Friday</option><option value="week">Every week</option><option value="month">Every month</option></select></label>
          {w.unit === 'week' && <label className={label}>On<select className={some} value={w.on} onChange={(e) => setW({ ...w, on: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>}
          {w.unit === 'month' && <label className={label}>Day<input type="number" min={1} max={31} className={`${some} w-20`} value={w.on} onChange={(e) => setW({ ...w, on: Number(e.target.value) })} /></label>}
          <label className={label}>At<input type="time" required className={some} value={w.at} onChange={(e) => setW({ ...w, at: e.target.value })} /></label></div>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Then<select className={input} value={t.kind} onChange={(e) => setT(e.target.value === 'post' ? { kind: 'post', room: GENERAL, text: t.kind === 'task' ? t.title : '' } : { kind: 'task', title: t.kind === 'post' ? t.text.slice(0, 200) : '', who: null, dueIn: 1 })}><option value="post">Post a message</option><option value="task">Add a task</option></select></label>
        {t.kind === 'post' ? pickRoom('In', t.room, (room) => setT({ ...t, room }), true) : <div className="flex flex-wrap gap-2"><label className={label}>For<select className={some} value={chat.people.find((p) => t.who && findRef([p], t.who))?.id ?? ''} onChange={(e) => { const id = Number(e.target.value); if (id) void refTo('person', id).then((who) => setT((x) => (x.kind === 'task' ? { ...x, who } : x))); else setT({ ...t, who: null }); }}><option value="">Me</option>{chat.people.filter((p) => p.status !== 'Dormant' && p.id !== chat.me.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className={label}>Due in days<input type="number" min={0} max={365} className={`${some} w-20`} value={t.dueIn} onChange={(e) => setT({ ...t, dueIn: Number(e.target.value) })} /></label></div>}
      </div>
      <label className={label}>{t.kind === 'post' ? 'Message' : 'Task'}<textarea rows={2} className={input} maxLength={t.kind === 'post' ? 2000 : 200} value={t.kind === 'post' ? t.text : t.title} onChange={(e) => setT(t.kind === 'post' ? { ...t, text: e.target.value } : { ...t, title: e.target.value })} /></label>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">Fill in for me: {words.map((x) => <button key={x} type="button" onClick={() => put(x)} className="rounded-full bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700">{x}</button>)}</p>
      {hasMoney && <p className="text-xs text-amber-200">Everyone in your team can read that channel, so they’ll all see the amounts.</p>}
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save and switch on</button><button type="button" onClick={() => void save(false)} className={quiet}>Save, but leave off</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

// ---------------------------------------------------------------- how long messages are kept

function Keep({ chat, act }: { chat: Chat; act: Act }) {
  const [k, setK] = useState<KeepFor | null>(null), [one, setOne] = useState('');
  useEffect(() => { const s = liveQuery(loadKeep).subscribe({ next: setK, error: () => {} }); return () => s.unsubscribe(); }, []);
  const save = (days: number | undefined, channelId?: string) => act(async () => {
    const next = { id: 'keep' as const, kind: 'keep' as const, days: channelId ? k?.days ?? 0 : days ?? 0, rooms: { ...k?.rooms }, by: { id: '', name: '' }, at: '' };
    if (channelId) { if (days === undefined) delete next.rooms[channelId]; else next.rooms[channelId] = days; }
    const n = (await runOut(next)).length;
    if (n && !confirm(`${n.toLocaleString(locale())} ${n === 1 ? 'message is' : 'messages are'} already older than that and will be deleted for everyone, with their files. This can’t be undone. Carry on?`)) return;
    await saveKeep(await refTo('person', chat.me.id!), days, channelId);
    await clearOld(Date.now(), undefined, true);
  });
  const own = Object.entries(k?.rooms ?? {}).map(([id, days]) => ({ id, days, room: chat.rooms.find((r) => r.channelId === id) })), rest = chat.rooms.filter((r) => !k || !Object.hasOwn(k.rooms, r.channelId));
  const pick = (value: number, set: (n: number) => void, name: string) => <select aria-label={name} className={`${some} text-xs`} value={value} onChange={(e) => set(Number(e.target.value))}>{KEEP_DAYS.map((d) => <option key={d} value={d}>{KEEP_NAMES[d]}</option>)}</select>;
  return (
    <section aria-label="How long messages are kept" className={`${card} space-y-3`}>
      <div><h2 className="flex items-center gap-2 font-bold"><Clock className="h-4 w-4 text-amber-300" /> How long messages are kept</h2><p className="text-xs text-slate-400">Older ones are deleted for everyone, with their files, about once an hour. Documents and tasks stay. A private channel is cleared by the computers of the people in it.</p></div>
      <div className="flex flex-wrap items-center gap-2 text-sm">Every channel {pick(k?.days ?? 0, (d) => save(d), 'Keep every channel’s messages for')}</div>
      {own.map((o) => <div key={o.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="min-w-0 truncate">{o.room?.name ?? 'A private channel'}</span> {pick(o.days, (d) => save(d, o.id), `Keep messages in ${o.room?.name ?? 'a private channel'} for`)}<button className={quiet} onClick={() => save(undefined, o.id)}>Same as the rest</button></div>)}
      {rest.length > 0 && <select aria-label="Set one channel by itself" className={`${some} text-xs`} value={one} onChange={(e) => { const r = chat.rooms.find((x) => x.id === e.target.value); setOne(''); if (r) save(k?.days ?? 0, r.channelId); }}><option value="">Set one channel by itself…</option>{rest.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      <p className="text-xs text-slate-400">Your shared folder keeps its old change files, so someone with access to it could still find deleted words from channels that aren’t private. Moving to a new space and deleting the old folder clears those.</p>
    </section>
  );
}

// ---------------------------------------------------------------- bots

function Bots({ chat, act, shared }: { chat: Chat; act: Act; shared: boolean }) {
  const [edit, setEdit] = useState<Bot | 'new' | null>(null), relay = !!loadRelaySettings();
  return (
    <section aria-label="Bots" className={`${card} space-y-3`}>
      <div><h2 className="flex items-center gap-2 font-bold"><BotIcon className="h-4 w-4 text-amber-300" /> Bots and other programs</h2><p className="text-xs text-slate-400">Let your website, Zapier or your own code post in a channel, and answer a command such as /deploy. They go through your own relay.</p></div>
      {!shared ? <p className="text-sm text-slate-400">Bots need team sync.</p> : !relay && !chat.bots.length ? <p className="text-sm text-slate-400">Bots need your own free relay. You can connect it below.</p> : null}
      {chat.bots.map((b) => edit !== b && <BotCard key={b.id} b={b} chat={chat} act={act} onEdit={() => setEdit(b)} />)}
      {edit ? <BotForm key={edit === 'new' ? 'new' : edit.id} was={edit === 'new' ? null : edit} chat={chat} act={act} onClose={() => setEdit(null)} /> : shared && relay && <button className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => setEdit('new')}><Plus className="h-3.5 w-3.5" /> New bot</button>}
    </section>
  );
}
function BotCard({ b, chat, act, onEdit }: { b: Bot; chat: Chat; act: Act; onEdit: () => void }) {
  const [post, setPost] = useState<{ url: string; token: string } | null>(null), [open, setOpen] = useState(false), [key, setKey] = useState<Awaited<ReturnType<typeof botKey>>>(null), [copied, setCopied] = useState('');
  useEffect(() => { howToPost(b).then(setPost).catch(() => setPost(null)); botKey(b.id).then(setKey).catch(() => {}); }, [b, open]);
  const copy = (what: string, text: string) => navigator.clipboard.writeText(text).then(() => setCopied(what), () => {});
  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-950/50 p-3 text-sm">
      <p><b>{b.name}</b> <span className="text-xs text-slate-400">in {nameIn(chat)(b.room)}{b.command ? `, answers /${b.command}` : ''}</span></p>
      {b.command && b.host !== automationDevice() && <p className="text-xs text-amber-200">Another computer passes its commands on.</p>}
      <div className="flex flex-wrap gap-2"><button className={quiet} aria-expanded={open} onClick={() => setOpen(!open)}>How to use it</button><button className={quiet} onClick={onEdit}>Change</button><button className="p-1.5 text-slate-400 hover:text-rose-300" aria-label={`Delete ${b.name}`} onClick={() => { if (confirm(`Delete ${b.name}? What it’s already said stays.`)) act(() => removeBot(b.id)); }}><Trash2 className="h-4 w-4" /></button></div>
      {open && <div className="space-y-2 border-t border-slate-800 pt-2 text-xs">
        {!post ? <p className="text-slate-400">Open this on the computer that’s connected to your relay.</p> : <>
          <p>To post, send this to <code className="break-all text-amber-200">{post.url}</code></p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-2 text-slate-300">{`curl -X POST '${post.url}' \\\n  -H 'Authorization: Bearer YOUR_TOKEN' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"text":"Hello from my program"}'`}</pre>
          <div className="flex flex-wrap gap-2"><button className={quiet} onClick={() => copy('token', post.token)}><Copy className="h-3.5 w-3.5" /> {copied === 'token' ? 'Copied' : 'Copy the token'}</button><button className={quiet} onClick={() => { if (confirm('Change the token? The bot’s address changes too, so give your program both. Whatever uses the old ones stops working.')) act(() => newToken(b.id)); }}>Change the token</button></div>
          <p className="text-slate-400">Keep the token secret: anyone with it can post as {b.name}.</p></>}
        {key && <><p>Commands go to <code className="break-all">{key.url}</code>, signed the same way as webhooks.</p><button className={quiet} onClick={() => copy('secret', key.secret)}><Copy className="h-3.5 w-3.5" /> {copied === 'secret' ? 'Copied' : 'Copy the signing secret'}</button>{key.log.length > 0 && <ul className="space-y-0.5 text-slate-400">{key.log.slice(0, 5).map((l, i) => <li key={i} className={l.bad ? 'text-rose-300' : ''}>{when(l.at)}: {l.text}</li>)}</ul>}</>}
      </div>}
    </div>
  );
}
function BotForm({ was, chat, act, onClose }: { was: Bot | null; chat: Chat; act: Act; onClose: () => void }) {
  const [d, setD] = useState({ name: was?.name ?? '', room: was?.room ?? GENERAL, command: was?.command ?? '', url: '' });
  useEffect(() => { if (was) void botKey(was.id).then((k) => k && setD((x) => ({ ...x, url: k.url }))); }, [was]);
  return (
    <form aria-label="Bot" className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/50 p-3" onSubmit={async (e) => { e.preventDefault(); if (await act(async () => saveBot(await refTo('person', chat.me.id!), { id: was?.id, ...d }))) onClose(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Name<input className={input} maxLength={60} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Website" /></label>
        <label className={label}>Channel<select className={input} value={d.room} onChange={(e) => setD({ ...d, room: e.target.value })}>{chat.rooms.filter((r) => r.kind === 'open' && !r.closed && !r.outside).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label className={label}>Command (optional)<input className={input} maxLength={31} value={d.command} onChange={(e) => setD({ ...d, command: e.target.value })} placeholder="deploy" /></label>
        <label className={label}>Where to send commands<input className={input} type="url" value={d.url} disabled={!d.command.trim()} onChange={(e) => setD({ ...d, url: e.target.value })} placeholder="https://" /></label>
      </div>
      <p className="text-xs text-slate-400">Bots can only be in channels the whole team can read. When someone types its command, it’s sent what they wrote and their name.</p>
      <div className="flex gap-2"><button className={`${btn} bg-emerald-500 text-slate-950`}>Save</button><button type="button" onClick={onClose} className={quiet}>Cancel</button></div>
    </form>
  );
}

// ---------------------------------------------------------------- the relay

function Quicker({ chat, act, shared }: { chat: Chat; act: Act; shared: boolean }) {
  const [row, setRow] = useState<RelayLink | null>(null), [on, setOn] = useState(linked()), [said, setSaid] = useState('');
  useEffect(() => { const s = liveQuery(() => db.chatShared.get('relay')).subscribe({ next: (x) => setRow(cleanShared(x) as RelayLink | null), error: () => {} }), off = onLink(() => setOn(linked())); return () => { s.unsubscribe(); off(); }; }, []);
  const mine = !!loadRelaySettings();
  if (!shared) return null;
  return (
    <section aria-label="Quicker messages" className={`${card} space-y-2`}>
      <h2 className="font-bold">Quicker messages and calls</h2>
      <p className="text-sm text-slate-300">{row ? (on ? 'On. Messages arrive in a second or two.' : 'On, but this computer can’t reach the relay right now, so messages take a little longer.') : 'Messages take 5 to 20 seconds through your own storage. With your own free relay it’s a second or two, for the whole team.'}</p>
      <p className="text-xs text-slate-400">The relay only says there’s something new, and helps calls connect. Messages still go through your own storage.</p>
      {row ? mine && <button className={quiet} onClick={() => { if (confirm('Switch it off for everyone? Messages will still work, more slowly.')) act(unshareRelay); }}>Switch off</button>
        : mine ? <button className={`${btn} bg-emerald-500 text-slate-950`} onClick={() => act(async () => { try { const { calls } = await shareRelay(await refTo('person', chat.me.id!)); setSaid(calls ? 'On, with a call relay too.' : 'On. Calls between some networks may still need a call relay: it’s in the guide.'); } catch (e) { throw new Error(why(e)); } })}>Switch on for the team</button>
        : <p className="text-xs text-slate-400">Connect your relay below first. If you set one up before Messages was added, deploy it again.</p>}
      {said && <p role="status" className="text-xs text-emerald-200">{said}</p>}
    </section>
  );
}
